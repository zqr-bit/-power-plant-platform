// Node 24. Local SQL and object storage only. Exercises actual HTTP handlers.
import {DatabaseSync} from "node:sqlite";
import {registerHooks} from "node:module";
import {readFileSync,writeFileSync,mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const db=new DatabaseSync(":memory:"), files=new Map();
const schema=readFileSync(new URL("../drizzle/0000_busy_mad_thinker.sql",import.meta.url),"utf8");
db.exec(schema);
db.exec(readFileSync(new URL("../drizzle/0001_spooky_wendell_vaughn.sql",import.meta.url),"utf8"));
const DB={prepare(sql){
 const q=db.prepare(sql);let args=[];
 return {bind(...params){args=params;return this},async first(){return q.get(...args)},
 async all(){return {results:q.all(...args)}},run(){return {meta:q.run(...args)}}};
}};
DB.batch=async queries=>{
 db.exec("begin");
 try {const results=[];for(const q of queries)results.push(q.run());db.exec("commit");return results}
 catch(err){db.exec("rollback");throw err}
};
const BUCKET={
 async put(k,v){files.set(k,v)},async delete(k){files.delete(k)},
 async get(k){const data=files.get(k);return data && {size:data.length,body:new Response(data).body}}
};
globalThis.testBindings={DB,BUCKET,OWNER_EMAIL:"test@example.invalid"};
registerHooks({resolve(spec,context,next){
 if(spec==="cloudflare:workers")return {url:"data:text/javascript,export const env=globalThis.testBindings",shortCircuit:true};
 return next(spec,context);
}});
const {handleArchiveApi}=await import("../lib/archive-api.js");
globalThis.fetch=async (url,opts={})=>{
 const req=new Request(url,opts);
 assert.ok(["127.0.0.1","localhost"].includes(new URL(req.url).hostname));
 if(req.headers.get("cookie")==="__sites_local_auth=1")req.headers.set("oai-authenticated-user-email",testBindings.OWNER_EMAIL);
 return handleArchiveApi(req);
};
const api=(path,cookie="",body)=>fetch("http://localhost/api/"+path,{headers:{cookie},...body&&{method:"POST",body:JSON.stringify(body)}});
assert.equal((await api("desk")).status,401);
for(const role of ["owner_inv","init_body"]){
 db.prepare("insert into accounts values(?,?,?,?,?,0,0,0)").run(role,role,role,role,"");
 db.prepare("insert into sessions values(?,?,?)").run(role,role,Date.now()+100000);
}
const c="hd_session=owner_inv";
assert.equal((await api("export-package",c)).status,403);
const {rev}=await (await api("desk",c)).json();
const send=url=>api("act",c,{rev,type:"upload",taskId:"T-101",name:"业主签章.pdf",remark:"本次补充说明",url,method:"ocr",suggested:{number:"JK-01"},fields:{number:"JK-02",organization:"设计院",revision:"A"}});
const prefix="data:application/pdf;base64,";
assert.equal((await send(prefix+"A".repeat(32*1024*1024+4))).status,413);
const exact=await send(prefix+"A".repeat(32*1024*1024));
assert.equal(exact.status,200);
for(const role of ["owner_inv","init_body"]){
 const desk=await (await api("desk","hd_session="+role)).json();
 assert.ok(desk.tasks.length);
 assert.equal(JSON.stringify(desk).includes('"logs":'),false);
 assert.equal((await api("export","hd_session="+role)).status,403);
}
db.prepare("insert into accounts values(?,?,?,?,?,1,0,0)").run("logtest","logtest","logtest","platform_admin","");
db.prepare("insert into sessions values(?,?,?)").run("logtest","logtest",Date.now()+100000);
const auditView=await (await api("desk","hd_session=logtest")).json();
assert.ok(auditView.logs.some(row=>row.taskId==="T-101"));
assert.ok(auditView.tasks.find(t=>t.id==="T-101").logs.length);
db.exec("delete from sessions where account_id='logtest';delete from accounts where id='logtest'");
assert.equal([...files.values()][0].length,24*1024*1024);
files.clear();
db.exec("delete from document_index;delete from desk_state");
await api("desk",c);
const res=await Promise.all([send(prefix+"YQ=="),send(prefix+"Yg==")]);
assert.deepEqual(res.map(r=>r.status).sort(),[200,409]);
assert.equal(files.size,1);
const metadata=(await (await api("desk",c)).json()).tasks.find(t=>t.id==="T-101").version.fields;
assert.equal(metadata.suggested.number,"JK-01");
assert.equal(metadata.number,"JK-02");
assert.equal((await (await api("desk",c)).json()).tasks.find(t=>t.id==="T-101").versions[0].remark,"本次补充说明");
assert.equal(metadata.organization,"设计院");
assert.equal(db.prepare("select count(*) n from document_index").get().n,1);
console.log("PASS atomic document index, suggested and confirmed fields");
assert.equal((await (await api("desk",c)).json()).tasks.find(t=>t.id==="T-101").version.name,"业主签章.pdf");
assert.equal((await api("file/T-101/1",c)).status,200);
await api("logout",c,{});
assert.equal((await api("desk",c)).status,401);
const patch=body=>fetch("http://localhost/api/accounts/owner_inv",{method:"PATCH",headers:{cookie:"__sites_local_auth=1"},body:JSON.stringify(body)});
db.exec("delete from document_index;delete from desk_state");
db.prepare("insert into sessions values(?,?,?)").run("fresh","owner_inv",Date.now()+60000);
assert.equal((await patch({disabled:true})).status,200);
assert.equal((await api("desk","hd_session=fresh")).status,401);
const password=crypto.randomUUID();
assert.equal((await patch({disabled:false,password})).status,200);
assert.equal((await api("desk","hd_session=fresh")).status,401);
assert.equal((await api("login","",{username:"owner_inv",password})).status,200);
console.log("PASS disable, re-enable, reset, session invalidation");
console.log("PASS conflict, storage cleanup, permissions, logout, filename");
db.exec("delete from document_index;delete from sessions;delete from accounts;delete from desk_state");
files.clear();
await import("./full-cycle.mjs");
const pack=await api("export-package","__sites_local_auth=1");
assert.equal(pack.status,200);
const dir=mkdtempSync(join(tmpdir(),"archive-check-")),name=join(dir,"test.tar");
try{
 writeFileSync(name,new Uint8Array(await pack.arrayBuffer()));
 const snapshot=join(dir,"snapshot.db");
 const args=["scripts/verify-package.py",name,"--snapshot",snapshot];
 console.log(execFileSync("python",args,{encoding:"utf8"}));
 try{
   const copy=new DatabaseSync(snapshot,{readOnly:true});
   assert.equal(copy.prepare("select count(*) n from document_index").get().n,files.size);
   assert.equal(copy.prepare("select count(*) n from documents").get().n,files.size);
   assert.equal(copy.prepare("select count(*) n from accounts where is_admin=1").get().n,1);
   copy.close();
   assert.notEqual(spawnSync("python",args).status,0);
 }finally{unlinkSync(snapshot)}
 const damaged=readFileSync(name);
 const fileStart=damaged.indexOf(Buffer.from("%PDF-"));
 assert.ok(fileStart>0);damaged[fileStart]^=1;writeFileSync(name,damaged);
 const invalid=spawnSync("python",args);
 assert.notEqual(invalid.status,0);
 assert.match(invalid.stderr.toString(),/ValueError/);
 console.log("PASS offline snapshot, overwrite protection, corrupt file rejection");
}finally{unlinkSync(name);rmdirSync(dir)}
console.log("state bytes",db.prepare("select length(cast(body as blob)) n from desk_state").get().n,"objects",files.size);
