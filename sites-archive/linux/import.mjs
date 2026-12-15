import {reconcileLegacy} from "../src/lib/desk.mjs";
import {openPool,migrate,database,transaction} from './postgres.mjs';
import {integrity,importDesk} from '../lib/relational-store.mjs';
import {createArchiveApi} from '../lib/archive-core.js';
import {bucket} from './storage.mjs';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {extension} from '../src/lib/formats.mjs';
import tar from 'tar-stream';

async function unpack(file,store,created){
 const entries=tar.extract();
 const input=createReadStream(file);
 input.on("error",e=>entries.destroy(e));entries.on("close",()=>input.destroy());input.pipe(entries);
 let manifest;
 const pending=new Map();
 for await(const entry of entries){
  const {type,name,size}=entry.header;
  if(type!=='file'||size>(manifest?24:128)*1024*1024)throw Error('Unsupported member');
  if(!manifest&&name!=="manifest.json")throw Error("Manifest must be first");
  if(manifest&&!pending.has(name))throw Error("Unexpected or duplicate file");
  const chunks=[];
  for await(const part of entry)chunks.push(part);
  const data=Buffer.concat(chunks);
  if(!manifest){
   manifest=JSON.parse(data.toString("utf8"));
   if(manifest.format!=="huodian-archive-portable-v1")throw Error("Format");
   for(const task of manifest.state.tasks)for(const version of task.versions){
    const path="files/"+task.id+"/v"+version.n+".bin";
    if(pending.has(path)||!version.url?.startsWith('r2:tasks/'+encodeURIComponent(task.id)+'/v'+version.n+'-'))throw Error("Invalid version reference");
    pending.set(path,version);
   }
   if(pending.size!==manifest.files.length||new Set(manifest.files.map(f=>f.path)).size!==pending.size)throw Error("Incorrect manifest count");
   for(const f of manifest.files){
    const v=pending.get(f.path);
    if(!v||f.path!=="files/"+f.taskId+"/v"+f.version+".bin"||f.name!==v.name||f.mime!==v.mime)throw Error("Manifest mismatch");
   }
  }else{
   const v=pending.get(name);
   if(createHash('sha256').update(data).digest("hex")!==v.sha256)throw Error("SHA256 mismatch");
   const key=v.url.slice(3);
   await store.put(key,data);created.push(key);
   pending.delete(name);
  }
 }
 if(!manifest||pending.size)throw Error('Incomplete package');
 return manifest;
}

export async function initialize(pool,store,password,archive){
 if(!password||password.length<16||password.length>128)throw Error('Admin secret must be 16–128 characters');
 const created=[];
 const {hashPassword}=createArchiveApi({});
 const hash=await hashPassword(password);
 let committing=false;
 try{
  return await transaction(pool,async client=>{
   await client.query("LOCK TABLE accounts,archive_project IN ACCESS EXCLUSIVE MODE");
   const {rows}=await client.query("select 1 from accounts union all select 1 from archive_project union all select 1 from desk_state limit 1");
   if(rows.length)throw Error("Destination not empty");
   const manifest=archive?await unpack(archive,store,created):null;
   const accounts=manifest?.accounts??[{id:"site-owner",roleId:"owner_eng",displayName:"平台管理员",isAdmin:true,disabled:false}];
   const owner=accounts.find(a=>a.id==="site-owner"&&a.isAdmin&&!a.disabled);
   if(!owner)throw Error("Missing enabled administrator");
   for(const a of accounts){
    await client.query("insert into accounts(id,username,display_name,role_id,password_hash,is_admin,disabled,created_at) values($1,$2,$3,$4,$5,$6,$7,$8)",
     [a.id,a===owner?"nyocor.admin":a.username,a.displayName,a.roleId,a===owner?hash:"reset-required",Number(a.isAdmin),Number(a.disabled),Date.now()]);
   }
   if(!manifest){committing=true;return {accounts:accounts.length}}
   const db=database(client,true),state=manifest.state;
   reconcileLegacy(state);
   const metadata=[];
   for(const t of state.tasks)for(const v of t.versions){
    const f=v.fields??{};
    metadata.push([t.id,v.n,v.sha256,extension(v.name),f.method??"legacy",JSON.stringify(f.suggested??{}),f.number??"",f.date??"",f.organization??"",f.discipline??"",f.revision??"",JSON.stringify(f.keywords??[]),v.by,v.at]);
    delete v.fields;
   }
   await importDesk(db,state);
   for(const row of metadata)await client.query("insert into document_index(task_id,version,sha256,format,method,suggested,document_no,document_date,organization,discipline,revision,keywords,submitted_by,submitted_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",row);
   for(const e of manifest.events??[]){
    if(e.rev>state.rev)throw Error("Future event");
    await client.query("insert into archive_event(rev,action,actor_id,occurred_ms,task_id,version,details) values($1,$2,$3,$4,$5,$6,$7)",[e.rev,e.action,e.actor_id,e.occurred_ms,e.task_id,e.version,e.details]);
   }
   const result=await integrity(db);
   if(result.versions!==created.length||result.tasks!==state.tasks.length||result.missing_index||result.invalid_filing||result.orphan_index)throw Error('Import integrity check failed');
   committing=true;
   return result;
  });
 }catch(e){
  // An uncertain COMMIT must never remove a file referenced by a committed row.
  if(!committing)for(const key of created)await store.delete(key);
  throw e;
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [mode,archive]=process.argv.slice(2);
 if(!['init','import','migrate'].includes(mode)||(mode==='import')!==Boolean(archive))throw Error("Usage: migrate | init | import <tar>");
 const pool=openPool();
 try{
  await migrate(pool);
  if(mode!=='migrate')console.log(await initialize(pool,bucket(),(await readFile(process.env.ADMIN_PASSWORD_FILE,'utf8')).trimEnd(),archive));
 }finally{await pool.end()}
}
