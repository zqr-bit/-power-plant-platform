import {byMaterial} from "../src/lib/materials.mjs";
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

function pdf(content){
 const stream="BT /F1 12 Tf 20 50 Td ("+content+") Tj ET"
 const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
 let s="%PDF-1.4\n", offsets=""
 objs.forEach((o,i)=>{offsets+=String(s.length).padStart(10,"0")+" 00000 n \n";s+=(i+1)+" 0 obj\n"+o+"\nendobj\n"})
 s+="xref\n0 6\n0000000000 65535 f \n"+offsets+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+s.length+"\n%%EOF"
 return "data:application/pdf;base64,"+Buffer.from(s).toString("base64")
}
let item=0
function meta(){return {fonds:"JKXN",category:"XM·QA",year:"2026",title:"工程验收",retention:"Y",level:"内部",medium:"电子",location:"A",item:++item,pages:1,seal:"已核验",checked:true}}
import {NODES,ensureCatalog,applyAct,viewDesk} from '../src/lib/desk.mjs';
import {ROLE_OPTIONS} from '../lib/roles.js';
const fast=process.argv.includes('--memory');
let memory;
const actors=[],byRole={},used=new Set();
for (const [role,label] of [["sys","平台管理员"],...ROLE_OPTIONS,["sec_q","质检二"],["sec_pm","经理二"]]){
 const key=byRole[role]?role+"A":role;
 const account=role==="sys"?{id:"site-owner",cookie:owner}:fast?{id:key,cookie:key}:await create(role,label);
 byRole[key]=account;
 actors.push({id:account.id,role_id:role,display_name:label,disabled:false,is_admin:role==="sys"});
}
const read=async key=>{
 if(!fast)return state(byRole[key].cookie);
 memory=ensureCatalog(memory,actors).state;
 return viewDesk(memory,actors.find(a=>a.id===byRole[key].id),[],"project",actors);
};
let count=0;
async function doAct(key,body,negative=false){
 const v=await read(key);
 if(!negative && body.taskId && !["route","repeat","mandate","requestCorrection","void","trialPlan"].includes(body.type)){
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
for(const role of ["sec_q","sec_pm"])for(const sec of ["A","B"])await doAct("sys",{type:"place",accountId:byRole[role+(sec==="A"?"A":"")].id,sec});
const route={type:"route",taskId:"T-101",submit:{role:"owner_inv"},seats:[{role:"init_body",pin:"head"}],mode:"serial",basis:"验收用授权清单"};
await doAct("owner_inv",route,true);
await doAct("sys",route,true);
await doAct("sys",{type:"setHead",roleId:"init_body",accountId:byRole.init_body.id});
await doAct("sys",route);
await doAct("owner_eng",{type:"projectCode",category:"QA",project:"TEST01"},true)
await doAct("owner_arch",{type:"projectCode",category:"QA",project:"TEST01"})
if(process.env.WITH_MATERIALS==="1"){
 for(const [file,scope] of [["详细勘察报告","project"],["施工图","sec:B"],["锅炉水压试验记录及签证","unit:u2"],["档案专项验收意见","project"]]){
   const job={type:"collectMaterial",file,scope,detail:"测试01"}
   await doAct("owner_arch",job,true)
   await doAct("sys",job)
   await doAct("sys",job,true)
 }
}
for(const n of NODES){
 console.log(n.id);
 const rows=(await read("sys")).tasks.filter(t=>t.nodeId===n.id);
 assert.ok(rows.length);
 for(const scope of new Set(rows.map(t=>t.sec||t.unitId))){
 const group=rows.filter(t=>(t.sec||t.unitId)===scope);
 for(const t of group){
   assert.ok(t.opened,t.file);
   const spec=t.material?{...byMaterial.get(t.material),filing:"要归档"}:n.tasks.find(x=>x.file===t.file);
   const go=(key,type,data={},negative=false)=>doAct(key,{type,taskId:t.id,...data},negative);
   const upload={change:{ref:t.id,drawing:"GL-1",approval:"A1",execution:"E1",acceptance:"OK",revision:"B"},trial:{plan:"PLAN-1",start:"2025-01-01T00:00+08:00",end:"2025-01-10T00:00+08:00",result:"通过",witness:"测试见证人"},name:t.id+".pdf",url:pdf(t.id),voucherNo:"V-"+t.id};
   const filing={meta:meta(),vol:"0001",volume:"VOL"};
   if(t.must==="待确认" || n.id==="ex-deliver"){
     await go("owner_inv","resolve",{required:false,basis:"test"},true);
     await go("sys","resolve",{required:n.id!=="ex-deliver",basis:"隔离测试批准清单",submitId:byRole.owner_fin.id,reviewId:byRole.kean.id});
     if(n.id==="ex-deliver")continue;
   }else if(t.status==="未发生")await go("owner_eng","occur");
   if(n.id==="cm-run"&&t.file==="试运记录"){
      await go("project_lead","trialPlan",{plan:"PLAN-1",hours:168})
      await go("owner_eng","upload",{...upload,trial:{...upload.trial,result:"未通过，必须重新试运"}},true)
      await go("owner_eng","upload",{...upload,trial:{...upload.trial,end:"2025-01-01T00:01+08:00"}},true)
      await go("owner_eng","upload",{...upload,trial:null},true)
      await go("owner_eng","upload",{...upload,url:"data:application/pdf;base64,JVBERi0xLjQK"},true)
    }
    if(n.id==="cm-run")await go("sys","resolve",{required:false,basis:"跳过"},true)
   if(n.id==="st-pack"&&t===group[0]){
     const premature=(await read("sys")).tasks.find(a=>a.nodeId==="cl-accept")
     await doAct("gc_pm",{type:"upload",taskId:premature.id,...upload},true)
   }
   if(spec.closeout){
     for(const step of spec.closeout.steps){
       if(step.kind==="confirm"&&n.id!=="cl-draw"){
         await go("owner_eng","review",{pass:true},true)
         await go("project_lead","review",{pass:true},true)
         await go("sys","mandate",{accountId:byRole.project_lead.id,until:"2099-01-01",no:"QA-01"})
       }
       const type=step.kind==="confirm"?"review":step.kind;
       await go(step.roleId,type,type==="upload"?upload:type==="review"?{pass:true,checkedChanges:(await read("sys")).tasks.filter(t=>["bd-change","bd-fix"].includes(t.nodeId)).map(t=>t.id)}:filing);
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
     if(n.id==="cm-sign"&&t===group[0]){
       await doAct("owner_eng",{type:"batch",taskIds:[t.id],unitId:t.unitId,archiveNo:"OP-"+t.id,volume:"OPS",receiverId:byRole.branch.id})
       const b=(await read("branch")).batches.at(-1)
       await doAct("branch",{type:"batchSign",batchId:b.id,reject:[{taskId:t.id}],reason:"修改清单"})
       await go("owner_eng","upload",upload)
       await doAct("owner_eng",{type:"reissue",supplementOf:b.id,taskIds:[t.id],unitId:t.unitId,archiveNo:"OP-"+t.id,volume:"OPS",receiverId:byRole.branch.id})
       await doAct("branch",{type:"batchSign",batchId:(await read("branch")).batches.at(-1).id})
       assert.equal((await read("branch")).tasks.find(r=>r.id===t.id).status,"已签收")
     }else if(spec.receiverRole){
       if(n.confirmRole)await doAct(n.confirmRole,{type:"confirm",nodeId:n.id,unitId:t.unitId,sec:t.sec,evidence:"QA"},true);
       await go(spec.receiverRole,"sign",filing);
     }
     if(n.id==="sup-plan"){
       await go("owner_arch","filein",{archiveNo:"NO",vol:"VOL"},true)
       if(t!==group[0])await go("owner_arch","filein",{...filing,meta:{...filing.meta,item:item-1}},true)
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
async function deliver(){
 const before=await read("sys")
 assert.equal(before.home.stages.at(-1).complete,false)
 assert.ok(before.delivery.outstanding>0)
 const groups=Map.groupBy(before.tasks.filter(t=>t.filed&&!t.received),t=>t.unitId+"-"+t.sec)
 for(const rows of groups.values()){
 const batch={type:"batch",taskIds:rows.map(t=>t.id),receiverId:byRole.owner_arch.id,unitId:rows[0].unitId,sec:rows[0].sec}
 await doAct("sys",batch)
 const b=(await read("owner_arch")).batches.at(-1)
 const reject=rows.length>1?[{taskId:rows[0].id}]:[]
 await doAct("owner_arch",{type:"batchSign",batchId:b.id,reject,reason:"补核"})
 if(reject.length){
 assert.ok((await read("sys")).delivery.outstanding>0)
 await doAct("sys",{...batch,type:"reissue",supplementOf:b.id,taskIds:[rows[0].id]})
 await doAct("owner_arch",{type:"batchSign",batchId:(await read("owner_arch")).batches.at(-1).id})
 }
 }
 assert.equal((await read("sys")).delivery.outstanding,0)
}
await deliver()
const end=await read("sys");
assert.ok(end.home.stages.every(s=>s.complete));
assert.equal(end.queues.missing.length,0);
assert.equal(end.tasks.filter(t=>t.final).length,end.tasks.length-1);
assert.equal((await read("owner_arch")).tasks.filter(t=>t.final).length,end.tasks.length-1);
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
for(const [key,type,data] of [["sup_eng","upload",{name:"月报.pdf",url:pdf("month")}],["sup_chief","review",{pass:true}],["owner_eng","sign",{}],["owner_arch","filein",{meta:meta(),vol:"0001"}]])await doAct(key,{type,taskId:report.id,...data});
await doAct("owner_eng",{type:"confirm",nodeId:"sup-report"});
await deliver()
const again=await read("owner_arch");
assert.ok(again.home.stages.every(s=>s.complete));
assert.equal(again.tasks.filter(t=>t.final).length,end.tasks.length);
console.log("PASS monthly repeat",count,again.tasks.length,again.tasks.filter(t=>t.filed).length);

if(fast){
 const saved=structuredClone(memory)
 const test=again.tasks.find(t=>t.filed&&t.file==="试运记录")
 assert.equal(test.filed.archiveNo,"JKXN-XM·QA·TEST01-Y-0001")
 assert.equal(new Set(again.tasks.filter(t=>t.filed).map(t=>t.filed.archiveNo)).size,1)
 await doAct("owner_arch",{type:"requestCorrection",taskId:test.id,reason:"核验"})
 await doAct("owner_leader",{type:"void",taskId:test.id,reason:"重新报送",version:test.filed.version})
 const actual=await read("owner_arch")
 assert.equal(actual.delivery.filed,actual.tasks.filter(t=>t.final&&t.filed).length)
 for(const x of again.tasks.filter(t=>t.unitId&&t.unitId!==test.unitId&&t.final))assert.ok(actual.tasks.find(t=>t.id===x.id).final,x.file)
 const alert=memory.inbox.find(i=>i.taskId===test.id&&!i.ackAt)
 assert.ok(alert)
 const person=actors.find(a=>a.id===alert.receiverId)
 const sub={...person,id:"substitute"}
 const moved=applyAct(memory,actors[0],{type:"handoff",fromId:person.id,accountId:sub.id},[...actors,sub])
 assert.ok(moved.ok,moved.message)
 assert.ok(moved.state.inbox.find(i=>i.taskId===test.id&&i.receiverId===sub.id))
 console.log("PASS unit isolation, shared volume, effective counts, inbox handoff",actual.delivery)
 memory=saved
 const t=again.tasks.find(t=>t.filed&&t.nodeId==="sup-report")
 const msg={type:"void",taskId:t.id,reason:"复核",version:t.filed.version}
 await doAct("owner_arch",msg,true)
 await doAct("owner_arch",{type:"requestCorrection",taskId:t.id,reason:"补签"})
 await doAct("owner_arch",msg,true)
 await doAct("owner_leader",msg)
 const revised=await read("sys")
 assert.equal(revised.home.stages.at(-1).complete,false)
 assert.equal(revised.tasks.find(r=>r.id===t.id).final,false)
 assert.ok(revised.delivery.outstanding)
 console.log("PASS independent correction and delivery invalidation")
}
