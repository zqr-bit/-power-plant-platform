DROP INDEX transfer_once;
CREATE UNIQUE INDEX transfer_entry ON transfer_item(batch_id,task_id,version);
CREATE INDEX transfer_match ON transfer_item(task_id,version);
CREATE UNIQUE INDEX filing_position ON archive_filing(volume_no, ((details::jsonb #>> '{meta,item}')::integer));
CREATE VIEW archive_inventory AS
 SELECT a.volume_no,a.archive_no,a.task_id,a.version,a.sha256,a.filed_by,a.filed_at,
 (a.details::jsonb #>> '{meta,item}')::integer AS item_no, (a.details::jsonb #>> '{meta,pages}')::integer AS pages,
 a.details::jsonb #>> '{meta,title}' AS title, a.details::jsonb #>> '{meta,fonds}' AS fonds,
 a.details::jsonb #>> '{meta,year}' AS year,a.details::jsonb #>> '{meta,category}' AS category,
 a.details::jsonb #>> '{meta,retention}' AS retention,a.details::jsonb #>> '{meta,level}' AS security_level,
 a.details::jsonb #>> '{meta,medium}' AS medium,a.details::jsonb #>> '{meta,location}' AS location
 FROM archive_filing a JOIN file_version v USING(task_id,version,sha256) WHERE v.voided=0 AND v.replaced=0;

CREATE TABLE upload_chunk(actor text NOT NULL,task text NOT NULL,digest text NOT NULL,part integer NOT NULL,expires bigint NOT NULL,payload text NOT NULL,PRIMARY KEY(actor,task,digest,part));
CREATE INDEX stage_expiry ON upload_chunk(expires);
CREATE TABLE access_event(request_id text PRIMARY KEY,actor text NOT NULL,action text NOT NULL,target text NOT NULL,status integer NOT NULL,at_ms bigint NOT NULL);
CREATE INDEX access_time ON access_event(at_ms);
CREATE VIEW document_register AS SELECT f.task_id,f.version,f.sha256,f.details::jsonb ->> 'documentId' AS document_id,
 (f.details::jsonb ->> 'revisionNo')::integer AS document_revision,f.details::jsonb ->> 'drawing' AS drawing_no,
 d.document_no,d.document_date,d.discipline,d.organization,f.submitted_by,f.submitted_at,
 f.replaced,f.voided FROM file_version f JOIN document_index d USING(task_id,version,sha256);
