import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const root = process.env.TEST_BASE_URL || "http://127.0.0.1:5173";
if (!/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(root)) throw new Error("Local test only");
const owner = process.env.ARCHIVE_TEST_COOKIE || "__sites_local_auth=1";
const suffix = randomBytes(3).toString("hex");

async function api(path, { method = "GET", cookie = owner, body, status = 200 } = {}) {
  const response = await fetch(`${root}/api/${path}`, {
    method,
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
  return { data, response };
}

async function create(roleId, label) {
  const username = `${roleId.replaceAll("_", "").slice(0, 12)}${label.includes("二") ? "2" : "1"}${suffix}`;
  const password = `Test-${randomBytes(18).toString("base64url")}`;
  const { data } = await api("accounts", { method: "POST", body: { username, displayName: label, roleId, password } });
  const login = await api("login", { method: "POST", cookie: "", body: { username, password } });
  const session = login.response.headers.get("set-cookie").split(";")[0];
  assert.ok(session.startsWith("hd_session="));
  return { id: data.id, cookie: session, username, password };
}

async function state(cookie = owner) {
  return (await api("desk", { cookie })).data;
}

const pdf = (content) => `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n${content}\n%%EOF`).toString("base64")}`;
import {NODES,ensureCatalog,applyAct,viewDesk} from '../src/lib/desk.mjs';
import {ROLE_OPTIONS} from '../lib/roles.js';
const fast=process.argv.includes('--memory');
let memory;
const actors=[],byRole={},used=new Set();
for (const [role,label] of [...ROLE_OPTIONS,["sec_q","质检二"],["sec_pm","经理二"]]){
 const key=byRole[role]?role+"A":role;
 const account=role==="owner_eng"?{id:"site-owner",cookie:owner}:fast?{id:key,cookie:key}:await create(role,label);
 byRole[key]=account;
 actors.push({id:account.id,role_id:role,display_name:label,disabled:false,is_admin:role==="owner_eng"});
}
const read=async key=>{
 if(!fast)return state(byRole[key].cookie);
 memory=ensureCatalog(memory,actors).state;
 return viewDesk(memory,actors.find(a=>a.id===byRole[key].id),[],"project",actors);
};
let count=0;
async function doAct(key,body,negative=false){
 const v=await read(key);
 if(!negative && body.taskId && !["route","repeat"].includes(body.type)){
   const row=v.tasks.find(t=>t.id===body.taskId);
   const cap=body.type==="review"?"approve":body.type;
   assert.ok(row?.caps[cap],JSON.stringify([key,body.type,body.taskId,row?.file,row?.status,row?.assignee,row?.caps]));
 }
 if(fast){
   const r=applyAct(memory,actors.find(a=>a.id===byRole[key].id),body,actors);
   assert.equal(r.ok,!negative,body.type+" "+r.message);
   if(r.ok)memory=r.state;
 }else await api("act",{method:"POST",cookie:byRole[key].cookie,body:{...body,rev:v.rev},status:negative?400:200});
 if(!negative){count++;used.add(key)}
}
for(const role of ["sec_q","sec_pm"])for(const sec of ["A","B"])await doAct("owner_eng",{type:"place",accountId:byRole[role+(sec==="A"?"A":"")].id,sec});
const route={type:"route",taskId:"T-101",submit:{role:"owner_inv"},seats:[{role:"init_body",pin:"head"}],mode:"serial",basis:"验收用授权清单"};
await doAct("owner_inv",route,true);
await doAct("owner_eng",route,true);
await doAct("owner_eng",{type:"setHead",roleId:"init_body",accountId:byRole.init_body.id});
await doAct("owner_eng",route);
for(const n of NODES){
 console.log(n.id);
 const rows=(await read("owner_eng")).tasks.filter(t=>t.nodeId===n.id);
 assert.ok(rows.length);
 for(const scope of new Set(rows.map(t=>t.sec||t.unitId))){
 const group=rows.filter(t=>(t.sec||t.unitId)===scope);
 for(const t of group){
   assert.ok(t.opened,t.file);
   const spec=n.tasks.find(x=>x.file===t.file);
   const go=(key,type,data={},negative=false)=>doAct(key,{type,taskId:t.id,...data},negative);
   const upload={name:t.id+".pdf",url:pdf(t.id),voucherNo:"V-"+t.id};
   const filing={archiveNo:"QA-"+t.id,vol:"VOL",volume:"VOL"};
   if(t.must==="待确认" || n.id==="ex-deliver"){
     await go("owner_inv","resolve",{required:false,basis:"test"},true);
     await go("owner_eng","resolve",{required:n.id!=="ex-deliver",basis:"隔离测试批准清单",submitId:byRole.owner_fin.id,reviewId:byRole.kean.id});
     if(n.id==="ex-deliver")continue;
   }else if(t.status==="未发生")await go("owner_eng","occur");
   if(spec.closeout){
     for(const step of spec.closeout.steps){
       const type=step.kind==="confirm"?"review":step.kind;
       await go(step.roleId,type,type==="upload"?upload:type==="review"?{pass:true}:filing);
     }
   }else{
     const role=spec.submitRole||"owner_fin";
     await go(role+(role.startsWith("sec_")&&t.sec==="A"?"A":""),"upload",upload);
     if(n.id==="st-minutes"){
       await go("project_lead","review",{pass:true},true);
       await go("gm","review",{pass:true},true);
       await go("owner_inv","review",{pass:true});
       await go("strategy","review",{pass:false,note:"补充启动范围"});
       await go("kean","upload",{...upload,url:pdf("minutes-v2")});
       const revision=(await read("project_lead")).tasks.find(row=>row.id===t.id);
       assert.ok(revision.reviewers.every(r=>!r.status)&&!revision.caps.approve);
       assert.equal(revision.versions.length,2);
     }
     if(n.id==="sup-plan")await go("owner_eng","review",{pass:true},true);
     for(const reviewer of (t.must==="待确认"?["kean"]:spec.reviewRoles||(spec.reviewRole?[spec.reviewRole]:[])))await go(reviewer,"review",{pass:true});
     if(spec.receiverRole){
       if(n.confirmRole)await doAct(n.confirmRole,{type:"confirm",nodeId:n.id,unitId:t.unitId,sec:t.sec,evidence:"QA"},true);
       await go(spec.receiverRole,"sign",filing);
     }
     if(spec.filing==="要归档")await go("owner_arch","filein",filing);
   }
 }
 if(n.confirmRole&&n.release!=="待确认"){
   const v=await read(n.confirmRole);
   assert.ok(v.tasks.some(t=>t.nodeId===n.id&&(t.sec||t.unitId)===scope&&t.caps.confirm&&v.home.mine.confirm.includes(t.id)),n.id+" "+JSON.stringify(v.tasks.filter(t=>t.nodeId===n.id).map(t=>[t.file,t.status,t.fileState])));
   await doAct(n.confirmRole,{type:"confirm",nodeId:n.id,unitId:group[0].unitId,sec:group[0].sec,evidence:"测试决议及印发文件"});
 }
 }
}
const end=await read("owner_eng");
assert.ok(end.home.stages.every(s=>s.complete));
assert.equal(end.queues.missing.length,0);
assert.equal(end.tasks.filter(t=>t.final).length,88);
assert.equal((await read("owner_arch")).tasks.filter(t=>t.final).length,88);
assert.deepEqual(end.tasks.filter(t=>!["已入卷","已办结","不适用"].includes(t.fileState)).map(t=>[t.file,t.status]),[]);
for(const key of used){
 const m=(await read(key)).home.mine;
 assert.deepEqual(Object.values(m).flat(),[],key+" "+JSON.stringify(m));
}
console.log("PASS",count,"actions",used.size,"accounts",end.tasks.length,"tasks",end.confirms.length,"confirms",end.tasks.filter(t=>t.filed).length,"filed",end.home.stages.map(s=>s.complete));

const monthly=end.tasks.find(t=>t.file==="监理月报");
await doAct("sup_eng",{type:"repeat",taskId:monthly.id,period:"2026-12"});
await doAct("sup_eng",{type:"repeat",taskId:monthly.id,period:"2026-12"},true);
const report=(await read("sup_eng")).tasks.find(t=>t.period==="2026-12");
assert.ok(report.caps.upload && !report.version);
for(const [key,type,data] of [["sup_eng","upload",{name:"月报.pdf",url:pdf("month")}],["sup_chief","review",{pass:true}],["owner_eng","sign",{}],["owner_arch","filein",{archiveNo:"QA-DEC",vol:"VOL"}]])await doAct(key,{type,taskId:report.id,...data});
await doAct("owner_eng",{type:"confirm",nodeId:"sup-report"});
const again=await read("owner_arch");
assert.ok(again.home.stages.every(s=>s.complete));
assert.equal(again.tasks.filter(t=>t.final).length,89);
console.log("PASS monthly repeat",count,again.tasks.length,again.tasks.filter(t=>t.filed).length);
