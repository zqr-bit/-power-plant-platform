import {NODES} from "../src/lib/desk.mjs";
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
 const pool=openPool("-c search_path="+schema);connections.push(pool);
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
function pdf(content){
 const stream="BT /F1 12 Tf 20 50 Td ("+content+") Tj ET"
 const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
 let s="%PDF-1.4\n", offsets=""
 objs.forEach((o,i)=>{offsets+=String(s.length).padStart(10,"0")+" 00000 n \n";s+=(i+1)+" 0 obj\n"+o+"\nendobj\n"})
 s+="xref\n0 6\n0000000000 65535 f \n"+offsets+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+s.length+"\n%%EOF"
 return "data:application/pdf;base64,"+Buffer.from(s).toString("base64")
}
try{
for(const v of [26,27,28]){
 const db=await fresh();await initialize(...db,password,process.env['PACK'+v])
 const h=await start(...db,25200+v)
 const state=async()=> (await (await h.get('export')).json()).state
 const s=await state(),t=s.tasks.find(t=>t.nodeId==='sup-report'&&(t.legacyFiling||t.filed))
 console.log('version',v,'historical',s.tasks.filter(t=>t.legacyFiling&&!t.filed).length,'target',t?.id)
 assert.ok(t)
 const pool=db[0]
 const ar=(await pool.query("select id,username from accounts where role_id='owner_arch' and disabled=0 limit 1")).rows[0]
 await pool.query("update accounts set password_hash=(select password_hash from accounts where id='site-owner') where id=$1",[ar.id])
 const login=await fetch(h.origin+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:ar.username,password})})
 assert.equal(login.status,200)
 const cookie=login.headers.get('set-cookie').split(';')[0]
 async function act(type,body={},c=cookie){
 const desk=await (await fetch(h.origin+'/api/desk',{headers:{cookie:c}})).json()
 const r=await fetch(h.origin+'/api/act',{method:'POST',headers:{'content-type':'application/json',cookie:c},body:JSON.stringify({type,rev:desk.rev,...body})})
 console.log(type,r.status,r.ok?'OK':(await r.text()).slice(0,135));return r.ok
 }
 const taskId=t.id
 const sessions={}
 const role=async role=>{
  if(sessions[role])return sessions[role]
  const a=(await pool.query("select id,username from accounts where role_id=$1 and disabled=0 and is_admin=0 limit 1",[role])).rows[0]
  await pool.query("update accounts set password_hash=(select password_hash from accounts where id='site-owner') where id=$1",[a.id])
  const r=await fetch(h.origin+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:a.username,password})})
  assert.equal(r.status,200)
  return sessions[role]=r.headers.get("set-cookie").split(";")[0]
 }
 const filein=(r,item=1)=>act('filein',{taskId:r.id,vol:'1',meta:{year:'2026',title:'测试',retention:'Y',level:'内部',medium:'电子',location:'A',item,pages:1,seal:'核验',checked:true}})
 const batch=r=>act("batch",{receiverId:ar.id,taskIds:[r.id],unitId:r.unitId,sec:r.sec},h.cookie)
 if(v===28){assert.ok(!await batch(t));console.log("PASS duplicate blocked",v);continue}
 assert.ok(await act("projectCode",{category:"QA",project:"TEST"}))
 if(v===26){
   const added=await fetch(h.origin+"/api/accounts",{method:"POST",headers:{"content-type":"application/json",cookie:h.cookie},body:JSON.stringify({username:"neweng29",roleId:"owner_eng",displayName:"工程接收岗",password:"Qa1"+randomUUID().slice(0,13)})})
   assert.ok(added.ok,await added.text())
   assert.ok(!await filein(t))
   assert.ok(await act("requestCorrection",{taskId,reason:"格式复核"}))
   const msg={taskId,version:t.legacyFiling.version,reason:"原文件不完整"}
   assert.ok(!await act("void",msg))
   assert.ok(await act("void",msg,await role("owner_leader")))
   assert.ok(await act("upload",{taskId,name:"补正.pdf",url:pdf("valid")},await role("sup_eng")))
   assert.ok(await act("review",{taskId,pass:true},await role("sup_chief")))
   assert.ok(await act("sign",{taskId},await role("owner_eng")))
 }
 if(v===27){
   const get=db[1].get
   try{
     db[1].get=async()=>null
     assert.ok(!await filein(t))
   }finally{db[1].get=get}
 }
 assert.ok(await filein(t))
 assert.ok(await batch(t))
 assert.ok(!await batch(t))
 const signLast=async()=>assert.ok(await act("batchSign",{batchId:(await state()).batches.at(-1).id}))
 await signLast()
 assert.ok(!await batch(t))
 if(v===27){
  let count=1
  const rows=s.tasks.filter(x=>x.legacyFiling&&x.id!==t.id)
  for(const r of rows){
   console.log("renew",r.file,r.id)
   if(r.file==="试运记录"){
     const plan="TEST-"+r.unitId
     assert.ok(await act("trialPlan",{taskId:r.id,plan,hours:168},await role("project_lead")))
     assert.ok(await act("upload",{taskId:r.id,name:"试运复核.pdf",url:pdf(plan),trial:{plan,start:"2025-01-01T00:00",end:"2025-01-09T00:00",result:"通过",witness:"测试"}},await role("owner_eng")))
     assert.ok(await act("review",{taskId:r.id,pass:true},await role("kean")))
   }
   assert.ok(await filein(r,++count),r.file)
   const n=NODES.find(n=>n.id===r.nodeId)
   if(n.confirmRole&&n.release!=="待确认"&&r===rows.findLast(x=>x.nodeId===r.nodeId&&x.unitId===r.unitId&&x.sec===r.sec)){
    assert.ok(await act("confirm",{nodeId:r.nodeId,unitId:r.unitId,sec:r.sec},await role(n.confirmRole)))
   }
   assert.ok(await batch(r))
   await signLast()
  }
  assert.equal(count,51)
 }
 const after=await state()
 console.log('after',JSON.stringify((await (await h.get('desk')).json()).delivery),'batches',after.batches.length,'SQL filings',(await pool.query('select count(*) as n from archive_filing')).rows[0].n)
 assert.deepEqual(after.batches.slice(0,s.batches.length),s.batches)
 for(const prior of s.tasks){
  const now=after.tasks.find(x=>x.id===prior.id)
  assert.deepEqual(now.versions.slice(0,prior.versions.length).map(x=>x.sha256),prior.versions.map(x=>x.sha256))
  assert.equal(now.versions.length,prior.versions.length+Number(v===26?now.id===taskId:now.file==="试运记录"))
 }
 assert.equal((await (await h.get("desk")).json()).delivery.received,v===27?51:1)
 if(v===27)assert.ok((await (await h.get("desk")).json()).home.stages.every(s=>s.complete))
 const file=join(base,"resumed"+v+".tar")
 await writeFile(file,Buffer.from(await (await h.get("export-package")).arrayBuffer()))
 const restored=await fresh()
 await initialize(...restored,password,file)
 const check=await start(...restored,25300+v)
 const back=(await (await check.get("export")).json()).state
 assert.deepEqual(back.batches,after.batches)
 assert.deepEqual(back.tasks.map(t=>[t.id,t.filed,t.legacyFiling,t.versions.map(x=>x.sha256)]),after.tasks.map(t=>[t.id,t.filed,t.legacyFiling,t.versions.map(x=>x.sha256)]))
 assert.equal((await (await check.get("desk")).json()).delivery.received,v===27?51:1)
 console.log("PASS continuation and restore",v)
}
}finally{
 for(const s of servers)s.close();
 for(const pool of connections)await pool.end();
 for(const schema of schemas)await root.query("drop schema "+schema+" cascade");
 await root.end();
 await rm(base,{recursive:true,force:true});
}
