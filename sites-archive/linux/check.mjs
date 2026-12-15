import {openPool,migrate} from './postgres.mjs';
import {initialize} from './import.mjs';
import {bucket} from './storage.mjs';
import {server} from './server.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

if(!process.env.PGHOST?.startsWith('/')||process.env.PGDATABASE!=='postgres')throw Error("Local test socket only");
const base=await mkdtemp(join(tmpdir(),'bijie-test-'));
const root=openPool();
const schemas=[],connections=[],servers=[];
const password=randomUUID();
async function fresh(){
 const schema='test_'+randomUUID().replaceAll('-','');
 await root.query("create schema "+schema);
 schemas.push(schema);
 process.env.PGOPTIONS="-c search_path="+schema;
 const pool=openPool();connections.push(pool);
 assert.equal((await pool.query("select current_schema() s")).rows[0].s,schema);
 await migrate(pool);await migrate(pool);
 return [pool,bucket(join(base,schema))];
}
async function start(pool,store,port){
 const origin='http://127.0.0.1:'+port;
 const app=server(pool,origin,store);
 await new Promise((ok,bad)=>app.once("error",bad).listen(port,"127.0.0.1",ok));
 servers.push(app);
 const api=origin+'/api/';
 const res=await fetch(api+'login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'nyocor.admin',password})});
 assert.equal(res.status,200);
 const cookie=res.headers.get('set-cookie').split(';')[0];
 const get=async path=>{const r=await fetch(api+path,{headers:{cookie}});if(!r.ok)throw Error(path+' '+r.status+' '+await r.text());return r};
 assert.equal((await fetch(api+'desk',{headers:{'oai-authenticated-user-email':'test@example.invalid'}})).status,401);
 assert.equal((await fetch(origin)).status,200);
 return {cookie,get,origin};
}
try{
 const db=await fresh();
 await initialize(...db,password);
 const {cookie,get,origin}=await start(...db,25173);
 process.env.TEST_BASE_URL=origin;process.env.ARCHIVE_TEST_COOKIE=cookie;
 await get("desk");
 await import("../scripts/full-cycle.mjs");
 const old=await (await get("export")).json();
 const report=await (await get("integrity")).json();
 const data=Buffer.from(await (await get('export-package')).arrayBuffer());
 const pack=join(base,"transfer.tar");await writeFile(pack,data);
 const offset=data.lastIndexOf("%PDF-");assert.ok(offset>0);data[offset]^=1;
 const bad=join(base,"bad.tar");await writeFile(bad,data);
 const target=await fresh();
 await assert.rejects(initialize(...target,password,bad),/SHA256/);
 assert.equal((await target[0].query("select count(*) as n from accounts")).rows[0].n,0);
 const imported=await initialize(...target,password,pack);
 assert.deepEqual(imported,report);
 await assert.rejects(initialize(...target,password,pack),/not empty/);
 const restored=await start(...target,25174);
 const next=await (await restored.get("export")).json();
 assert.deepEqual(next.state,old.state);
 assert.equal(next.accounts.length,old.accounts.length);
 for(const t of next.state.tasks)for(const v of t.versions){
  const stored=await target[1].get(v.url.slice(3));
  const digest=await crypto.subtle.digest("SHA-256",await new Response(stored.body).arrayBuffer());
  assert.equal(Buffer.from(digest).toString('hex'),v.sha256);
 }
 console.log("PASS PostgreSQL import, restored data, session isolation, SHA256, rollback, overwrite guard",report);
 if(process.env.ARCHIVE_TEST_FIXTURE){
  const cross=await fresh();
  const result=await initialize(...cross,password,process.env.ARCHIVE_TEST_FIXTURE);
  const http=await start(...cross,25176);
  const state=await (await http.get("export")).json();
  const tar=await readFile(process.env.ARCHIVE_TEST_FIXTURE);
  const length=parseInt(tar.toString("ascii",124,135),8);
  const source=JSON.parse(tar.subarray(512,512+length).toString());
  assert.deepEqual(state.state,source.state);
  assert.equal(result.events,source.events.length);
  assert.equal(result.versions,source.files.length);
  console.log("PASS D1 fixture -> PostgreSQL",result.versions,result.events);
 }
 if(process.env.LEGACY26){
  const target=await fresh()
  const file=process.env.LEGACY26
  await initialize(...target,password,file)
  const http=await start(...target,25177)
  const snapshot=(await (await http.get("export")).json()).state
  const raw=await readFile(file)
  const orig=JSON.parse(raw.subarray(512,512+parseInt(raw.toString("ascii",124,135),8)).toString()).state
  for(const t of orig.tasks){
   const now=snapshot.tasks.find(x=>x.id===t.id)
   assert.deepEqual(now.versions.map(v=>[v.n,v.sha256]),t.versions.map(v=>[v.n,v.sha256]))
   if(t.filed){assert.deepEqual(now.legacyFiling,t.filed);assert.ok(!now.filed)}
  }
  const trials=snapshot.tasks.filter(t=>t.nodeId==="cm-run"&&t.file==="试运记录")
  assert.equal(trials.length,2)
  assert.ok(trials.every(t=>t.filing==="要归档"&&t.status==="退回待改"))
  const v=await (await http.get("desk")).json()
  assert.equal(v.delivery.expected,51)
  assert.equal(v.delivery.filed,0)
  console.log("PASS legacy reconciliation",orig.tasks.flatMap(t=>t.versions).length,snapshot.tasks.filter(t=>t.legacyFiling).length,v.delivery)
 }
 if(process.env.REHEARSAL_TAR){
  const live=await fresh();
  const checked=await initialize(...live,password,process.env.REHEARSAL_TAR);
  const migrated=await start(...live,25175);
  const raw=await readFile(process.env.REHEARSAL_TAR)
  const prior=JSON.parse(raw.subarray(512,512+parseInt(raw.toString("ascii",124,135),8)).toString()).state
  const latest=(await (await migrated.get("export")).json()).state
  const oldIds=new Set(prior.tasks.map(t=>t.id))
  assert.equal(oldIds.size,checked.tasks)
  for(const t of prior.tasks){
   const now=latest.tasks.find(a=>a.id===t.id)
   assert.deepEqual([now.nodeId,now.file,now.unitId,now.sec],[t.nodeId,t.file,t.unitId,t.sec])
   assert.deepEqual(now.versions.map(v=>[v.n,v.sha256]),t.versions.map(v=>[v.n,v.sha256]))
  }
  const added=latest.tasks.filter(t=>!oldIds.has(t.id))
  assert.equal(added.length,22)
  for(const unit of latest.units)assert.equal(added.filter(t=>t.unitId===unit.id&&t.nodeId.startsWith("cm-")&&t.must==="必交").length,11)
  assert.equal((await (await migrated.get("desk")).json()).tasks.length,latest.tasks.length)
  console.log("PASS snapshot",checked.tasks);
 }
 assert.equal((await fetch(origin+'/api/logout',{method:'POST',headers:{cookie}})).status,200);
 assert.equal((await fetch(origin+'/api/me',{headers:{cookie}})).status,401);
}finally{
 for(const s of servers)s.close();
 for(const pool of connections)await pool.end();
 for(const schema of schemas)await root.query("drop schema "+schema+" cascade");
 await root.end();
 await rm(base,{recursive:true,force:true});
}
