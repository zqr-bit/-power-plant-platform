DROP INDEX filing_number;
CREATE INDEX filing_number ON archive_filing(archive_no);
ALTER VIEW document_register RENAME COLUMN document_id TO legacy_document_id;
CREATE VIEW project_archive_numbers AS
 SELECT task_id, version, archive_no, right(archive_no,4) AS volume_serial,
 lpad(details::jsonb #>> '{meta,item}',4,'0') AS item_serial
 FROM archive_filing WHERE details::jsonb ->> 'scheme'='XM';
