import assert from "node:assert/strict"
import {ROLE_OPTIONS} from "../lib/roles.js"
import {applyAct,ensureCatalog,viewDesk,NODES} from "../src/lib/desk.mjs"
import {materials,byMaterial} from "../src/lib/materials.mjs"
function pdf(content){
 const stream="BT /F1 12 Tf 20 50 Td ("+content+") Tj ET"
 const objs=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
 let s="%PDF-1.4\n", offsets=""
 objs.forEach((o,i)=>{offsets+=String(s.length).padStart(10,"0")+" 00000 n \n";s+=(i+1)+" 0 obj\n"+o+"\nendobj\n"})
 s+="xref\n0 6\n0000000000 65535 f \n"+offsets+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+s.length+"\n%%EOF"
 return "data:application/pdf;base64,"+Buffer.from(s).toString("base64")
}

const admin={id:"admin",is_admin:true,role_id:"owner_eng",display_name:"测试管理员"}
const people=[admin,...ROLE_OPTIONS.map(([id,name])=>({id,role_id:id,display_name:name}))]
let state=ensureCatalog(null,people).state
function act(key,body,ok=true){
 const r=applyAct(state,people.find(p=>p.id===key),body,people)
 assert.equal(r.ok,ok,JSON.stringify([key,body,r.message]))
 if(ok)state=ensureCatalog(r.state,people).state
 return r.result
}
assert.equal(materials.length,68)
assert.equal(byMaterial.size,148)
const base=state.tasks.length
const job={type:"collectMaterial",file:"详细勘察报告",scope:"project",detail:"场址勘察"}
act("owner_eng",job,false)
act("admin",{...job,scope:"unit:u1"},false)
act("admin",{...job,file:"未知资料"},false)
const {taskId}=act("admin",job)
act("admin",job,false)
act("design",{type:"upload",taskId,name:"勘察.pdf",url:pdf("design")})
act("owner_eng",{type:"review",taskId,pass:true})
act("owner_arch",{type:"projectCode",category:"QA",project:"TEST"})
act("owner_arch",{type:"filein",taskId,vol:"1",meta:{year:"2026",title:"勘察",retention:"Y",level:"内部",medium:"电子",location:"A",item:1,pages:1,seal:"已核验",checked:true}})
act("admin",{type:"batch",taskIds:[taskId],receiverId:"owner_arch",unitId:"",sec:""})
act("owner_arch",{type:"batchSign",batchId:state.batches.at(-1).id})
assert.ok(viewDesk(state,admin,[],"project",people).tasks.find(t=>t.id===taskId).received)
for(const [file,m] of byMaterial){
 const anchor=NODES.find(n=>n.id===m.nodeId)
 assert.ok(anchor,file)
 if(m.related)assert.ok(NODES.some(n=>n.tasks.some(t=>t.file===m.related)),m.related)
 const scope={section:"sec:B",project:"project",unit:"unit:u1"}[anchor.scope]
 const extra=act("admin",{...job,file,scope,detail:"测试01"})
 const task=state.tasks.find(t=>t.id===extra.taskId)
 assert.equal(task.submitRole,m.submitRole)
 assert.equal(task.material,file)
 assert.deepEqual(task.reviewers.map(r=>r.roleId),m.reviewRoles)
 if(anchor.stage==="execute")assert.equal(task.status,"未开放")
}
assert.equal(state.tasks.length,base+149)
console.log("PASS 68 groups, 148 types, scopes, duplicates, roles, filing, receipt")
