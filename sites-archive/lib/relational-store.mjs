import {ensureCatalog,STAGES} from "../src/lib/desk.mjs";

// A projection per entity, not one JSON document per project. Keep template-specific
// attributes in details. All identifiers used for relationships are typed columns.
const encode=JSON.stringify, decode=JSON.parse;
const tables={
 archive_stage:"id project_id title",
 archive_node:"id stage_id position title details",
 archive_task:"id node_id position title status rev details",
 file_version:"task_id version sha256 object_key name mime submitted_by submitted_at remark replaced voided details",
 review_seat:"task_id position kind role_id account_id status details",
 task_log:"task_id position action actor_id at_ms details",
 task_return:"task_id position version reason actor_id at_ms details",
 archive_volume:"volume_no",
 archive_filing:"task_id version sha256 archive_no volume_no filed_by filed_at details",
 transfer_batch:"id position receiver_id status details",
 transfer_item:"batch_id position task_id version sha256 details",
 node_confirmation:"id position node_id actor_id at_ms details",
 project_record:"category position details"
};
const names=Object.keys(tables);
const revisions=new WeakMap();
const same=(a,b)=>encode(a)===encode(b);
const collections=['units','sections','confirms','waivers','batches','voids','inbox','grants','assignments','catalog','tasks'];
function header(s){
 const data={...s};delete data.rev;
 for(const k of collections)delete data[k];
 return encode(data);
}
function projectRows(s,old,rev){
 const rows=Object.fromEntries(names.map(k=>[k,[]]));
 const previous=new Map(old?.tasks.map(t=>[t.id,t]));
 if(!old)for(const stage of STAGES) rows.archive_stage.push([stage.id,s.project.id,stage.name]);
 if(!same(s.catalog,old?.catalog))s.catalog.forEach(({id,stage,name,...rest},i)=>rows.archive_node.push([id,stage,i,name,encode(rest)]));
 s.tasks.forEach((task,i)=>{
  const before=previous.get(task.id);
  if(same(task,before))return;
  const {id,nodeId,file,status,versions,reviewers,steps,logs,returns,filed,...attrs}=task;
  rows.archive_task.push([id,nodeId,i,file,status,rev,encode(attrs)]);
  for(const v of versions){
   const prior=before?.versions.find(x=>x.n===v.n);
   if(same(prior,v))continue;
   const {n,sha256,url,name,mime,by,at,remark,replaced,voided,...more}=v;
   if(prior && (prior.sha256!==sha256||prior.url!==url||prior.by!==by||prior.at!==at))throw Error("immutable version");
   rows.file_version.push([id,n,sha256,url,name,mime,by,at,remark??"",+!!replaced,+!!voided,encode(more)]);
  }
  if(!same(before?.reviewers,reviewers)||!same(before?.steps,steps)){
   for(const [kind,list] of Object.entries({reviewers,steps}))list?.forEach(({roleId,accountId,status,...rest},j)=>
     rows.review_seat.push([id,j,kind,roleId??"",accountId??"",status??"",encode(rest)]));
  }
  logs.forEach(({act,accountId,at,...rest},j)=>{
   if(j>=(before?.logs.length||0))rows.task_log.push([id,j,act,accountId??"",at,encode(rest)]);
  });
  returns?.forEach(({version,reason,by,at,...rest},j)=>{
   if(j>=(before?.returns?.length||0))rows.task_return.push([id,j,version,reason,by,at,encode(rest)]);
  });
  if(filed&&!same(filed,before?.filed)){
   const {version,sha256,archiveNo,vol,by,at,...rest}=filed;
   rows.archive_volume.push([vol]);
   rows.archive_filing.push([id,version,sha256,archiveNo,vol,by,at,encode(rest)]);
  }
 });
 if(!same(s.batches,old?.batches))s.batches.forEach(({id,receiverId,status,items,...rest},i)=>{
  rows.transfer_batch.push([id,i,receiverId,status,encode(rest)]);
  items.forEach(({taskId,version,sha256,...other},j)=>rows.transfer_item.push([id,j,taskId,version,sha256,encode(other)]));
 });
 if(!same(s.confirms,old?.confirms))s.confirms.forEach(({id,nodeId,by,at,...rest},i)=>
  rows.node_confirmation.push([id,i,nodeId,by,at,encode(rest)]));
 for(const k of collections.slice(0,9)){
  if(k==="confirms"||k==="batches"||same(s[k],old?.[k]))continue;
  s[k]?.forEach((value,i)=>rows.project_record.push([k,i,encode(value)]));
 }
 return rows;
}

function hydrate(head,rows){
 const s={...decode(head.details),rev:head.rev};
 for(const k of collections)s[k]=[];
 for(const r of rows.project_record)s[r.category].push(decode(r.details));
 for(const r of rows.archive_node)s.catalog.push({...decode(r.details),id:r.id,stage:r.stage_id,name:r.title});
 const map=new Map(),stamps=new Map();
 for(const r of rows.archive_task){
  const t={...decode(r.details),id:r.id,nodeId:r.node_id,file:r.title,status:r.status,
    versions:[],logs:[],returns:[],reviewers:[],filed:null};
  map.set(t.id,t);stamps.set(t.id,r.rev);s.tasks.push(t);
 }
 revisions.set(s,stamps);
 for(const r of rows.file_version)map.get(r.task_id).versions.push({...decode(r.details),n:r.version,sha256:r.sha256,
  url:r.object_key,name:r.name,mime:r.mime,by:r.submitted_by,at:r.submitted_at,remark:r.remark,replaced:!!r.replaced,voided:!!r.voided});
 for(const r of rows.review_seat)(map.get(r.task_id)[r.kind]??=[]).push({...decode(r.details),roleId:r.role_id,accountId:r.account_id,status:r.status});
 for(const r of rows.task_log)map.get(r.task_id).logs.push({...decode(r.details),act:r.action,accountId:r.actor_id,at:r.at_ms});
 for(const r of rows.task_return)map.get(r.task_id).returns.push({...decode(r.details),version:r.version,reason:r.reason,by:r.actor_id,at:r.at_ms});
 for(const r of rows.archive_filing)map.get(r.task_id).filed={...decode(r.details),version:r.version,sha256:r.sha256,archiveNo:r.archive_no,vol:r.volume_no,by:r.filed_by,at:r.filed_at};
 const batches=new Map();
 for(const r of rows.transfer_batch){
  const b={...decode(r.details),id:r.id,receiverId:r.receiver_id,status:r.status,items:[]};
  s.batches.push(b);batches.set(b.id,b);
 }
 for(const r of rows.transfer_item)batches.get(r.batch_id).items.push({...decode(r.details),taskId:r.task_id,version:r.version,sha256:r.sha256});
 for(const r of rows.node_confirmation)s.confirms.push({...decode(r.details),id:r.id,nodeId:r.node_id,by:r.actor_id,at:r.at_ms});
 return s;
}

// Identifiers below are exclusively from the static table map.
function writeRows(db,old,s,rev){
 const out=[],rows=projectRows(s,old,rev);
 const stmt=(sql,...args)=>out.push(db.prepare(sql).bind(...args));
 if(old){
  const prior=new Map(old.tasks.map(t=>[t.id,t]));
  const seats=[],unfile=[];
  for(const t of s.tasks){
   const p=prior.get(t.id);
   if(!p)continue;
   if(!same(t.reviewers,p.reviewers)||!same(t.steps,p.steps))seats.push(t.id);
   if(p.filed&&!t.filed)unfile.push(t.id);
  }
  if(seats.length)stmt("delete from review_seat where task_id in (select value from json_each(?))",encode(seats));
  if(unfile.length)stmt("delete from archive_filing where task_id in (select value from json_each(?))",encode(unfile));
  if(!same(s.batches,old.batches))out.push(db.prepare("delete from transfer_item"),db.prepare("delete from transfer_batch"));
  if(!same(s.confirms,old.confirms))out.push(db.prepare("delete from node_confirmation"));
  for(const k of collections.slice(0,9))if(k!=="confirms"&&k!=="batches"&&!same(s[k],old[k]))stmt("delete from project_record where category=?",k);
 }
 for(const name of names){
  const columns=tables[name].split(" ");
  const values=columns.map((_,i)=>"json_extract(value,'$["+i+"]')");
  let tail="";
  if(name==="archive_volume")tail=" on conflict(volume_no) do nothing";
  if(name==="file_version")tail=" on conflict(task_id,version) do update set replaced=excluded.replaced,voided=excluded.voided";
  if(name==="archive_node"||name==="archive_task")tail=" on conflict(id) do update set "+columns.slice(1).map(c=>c+"=excluded."+c).join(",");
  for(let i=0;i<rows[name].length;i+=100){
   if(db.insertRows){
    out.push(db.insertRows(name,columns,rows[name].slice(i,i+100),tail));
    continue;
   }
   stmt("insert into "+name+" ("+columns+") select "+values+" from json_each(?) where 1"+tail,encode(rows[name].slice(i,i+100)));
  }
 }
 return out;
}

export function freshEnough(state,body){
 const n=Number(body.rev);
 if(n===state.rev)return true;
 // Re-evaluate ownership and all workflow conditions on the newest state.
 const stamp=revisions.get(state)?.get(body.taskId);
 return Number.isSafeInteger(n)&&n>=stamp&&n<state.rev&&
  ["upload","review","submit","sign","filein","handback"].includes(body.type);
}

export async function saveDesk(db,old,next,actor,body,index){
 const rev=old.rev+1;
 // CHECK(rev >= 0) aborts the entire batch on a race, including the index insert.
 const guard=db.prepare("update archive_project set rev=case when rev=? then rev+1 else -1 end, details=? where id=?")
   .bind(old.rev,header(next),old.project.id);
 const work=[guard,...writeRows(db,old,next,rev)];
 if(index)work.push(index);
 const task=next.tasks.find(t=>t.id===body.taskId);
 const ver=body.type==="void"?Number(body.version):task?.versions.findLast(v=>!v.replaced&&!v.voided)?.n;
 const info={projectId:next.project.id,templateVersion:27,schemaVersion:2,nodeId:task?.nodeId??body.nodeId,batchId:body.batchId,pass:body.type==="review"?body.pass===true:undefined,note:String(body.note||body.reason||body.opinion||"").slice(0,500)};
 work.push(db.prepare("insert into archive_event(rev,action,actor_id,occurred_ms,task_id,version,details) values(?,?,?,?,?,?,?)")
  .bind(rev,body.type,actor,Date.now(),task?.id??null,ver??null,encode(info)));
 try{await db.batch(work);return true}
 catch(e){
  if(/revision_guard/.test(String(e)))return false;
  throw e;
 }
}

const reads=names.filter(k=>k!=="archive_volume"&&k!=="archive_stage");
// The importer owns an empty database transaction and checks all files before committing.
export async function importDesk(db,state){
 const init=db.prepare("insert into archive_project(id,rev,legacy_rev,details) values(?,?,?,?)")
   .bind(state.project.id,state.rev,state.rev,header(state));
 await db.batch([init,...writeRows(db,null,state,state.rev)]);
}

export async function loadDesk(db,accounts){
 for(let retry=0;retry<4;retry++){
  const [first,...results]=await db.batch([db.prepare("select * from archive_project"),
   ...reads.map(k=>db.prepare("select * from "+k+(k==="file_version"?" order by version":tables[k].includes("position")?" order by position":"")))]);
  const head=first.results[0];
  if(!head){
   // Preserve the pre-cutover row. A concurrent initializer loses the unique key.
   const legacy=await db.prepare("select rev,body from desk_state where id=1").first();
   const raw=decode(legacy?.body||"{}");
   // Only seed empty stores. Malformed nonempty snapshots must never be silently reset.
   if(Object.keys(raw).length&&!Array.isArray(raw.tasks))throw Error("legacy tasks unavailable");
   const versions=new Map();
   for(const t of raw.tasks??[])for(const v of t.versions)versions.set(t.id+":"+v.n,v.sha256);
   const metadata=await db.prepare("select task_id,version,sha256 from document_index").all();
   for(const r of metadata.results){
    if(versions.get(r.task_id+":"+r.version)!==r.sha256)throw Error("legacy document index mismatch");
   }
   const {state,changed}=ensureCatalog(raw,accounts);
   const rev=(legacy?.rev??0)+Number(changed);
   const init=db.prepare("insert into archive_project(id,rev,legacy_rev,details) values(?,case when coalesce((select rev from desk_state where id=1),0)=? then ? else -1 end,?,?)")
      .bind(state.project.id,legacy?.rev??0,rev,legacy?.rev??0,header(state));
   try{await db.batch([init,...writeRows(db,null,state,rev)])}
   catch(e){if(!/archive_project.id|revision_guard/.test(String(e)))throw e}
   continue;
  }
  const state=hydrate(head,Object.fromEntries(reads.map((k,i)=>[k,results[i].results])));
  const ensured=ensureCatalog(state,accounts);
  if(!ensured.changed)return state;
  await saveDesk(db,state,ensured.state,"system",{type:"catalog"});
 }
 throw Error("catalog changed concurrently");
}

// Admin-only reconciliation. Each result describes a single committed snapshot.
export async function integrity(db){
 const [result]=await db.batch([db.prepare(`SELECT
  (SELECT rev FROM archive_project) AS rev,
  (SELECT count(*) FROM archive_task) AS tasks,
  (SELECT count(*) FROM file_version) AS versions,
  (SELECT count(*) FROM archive_filing) AS filings,
  (SELECT count(*) FROM node_confirmation) AS confirmations,
  (SELECT count(*) FROM archive_event) AS events,
  (SELECT count(*) FROM document_index i LEFT JOIN file_version f
   ON (i.task_id,i.version,i.sha256)=(f.task_id,f.version,f.sha256) WHERE f.task_id IS NULL) AS orphan_index,
  (SELECT count(*) FROM file_version f LEFT JOIN document_index i
   ON (i.task_id,i.version,i.sha256)=(f.task_id,f.version,f.sha256) WHERE i.task_id IS NULL) AS missing_index,
  (SELECT count(*) FROM archive_filing a JOIN file_version f
   ON a.task_id=f.task_id AND a.version=f.version WHERE f.voided=1 OR f.replaced=1 OR a.sha256<>f.sha256) AS invalid_filing,
  (SELECT count(*) FROM archive_task WHERE json_extract(details,'$.batchId')=json_extract(details,'$.volume')
   AND length(json_extract(details,'$.batchId'))>0) AS volume_review,
  (SELECT count(*) FROM archive_project p JOIN desk_state d ON d.id=1 WHERE d.rev<>p.legacy_rev) AS legacy_drift`)]);
 return result.results[0];
}

// Allowlisted revision feed. Audit notes and storage keys stay in the archive.
export async function changes(db,cursor){
 const {results}=await db.prepare("select rev,action,occurred_ms,task_id,version from archive_event where rev>? order by rev limit 101").bind(cursor).all();
 const items=results.slice(0,100);
 return {items,next:items.at(-1)?.rev??cursor,hasMore:results.length>100};
}
