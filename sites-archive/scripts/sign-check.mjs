import assert from "node:assert/strict";
import {applyAct,ensureCatalog,viewDesk} from "../src/lib/desk.mjs";
const users=["owner_inv","init_body","init_body","init_body","owner_fin"].map((role_id,i)=>({role_id,id:"u"+i,display_name:"测试"+i,disabled:false}));
let state=ensureCatalog(null,users).state;
const taskId=state.tasks.find(t=>t.file==="立项报告").id;
function read(i){
 state=ensureCatalog(state,users).state;
 return viewDesk(state,users[i],[],"project",users).tasks.find(t=>t.id===taskId);
}
function send(i,b,ok=true){
 const r=applyAct(state,users[i],{taskId,...b},users);
 assert.equal(r.ok,ok,JSON.stringify([i,b.type,r.message]));
 if(r.ok)state=r.state;
}
const upload={type:"upload",name:"立项报告.pdf",url:"data:application/pdf;base64,JVBERi0xLjQ="};
assert.deepEqual(read(0).coSigners.map(a=>a.id),["u2","u3"]);
for(const ids of [["u0"],["u2","u2"],["u4"]])send(0,{...upload,coSigners:ids},false);
send(0,{...upload,coSigners:["u2"]});
assert.equal(read(1).reviewers.length,2);
assert.deepEqual(read(1).coSigners.map(a=>a.id),["u3"]);
const extra={type:"addReviewer",roleId:"init_body",accountId:"u3"};
send(4,extra,false);
send(1,extra);
send(1,extra,false);
const pass={type:"review",pass:true};
send(3,pass,false);
send(1,pass);
assert.equal(read(2).status,"待审核");
assert.equal(read(2).coSigners.length,0);
send(2,{type:"review",pass:false,note:"需补正"});
assert.equal(read(0).returnReason,"需补正");
send(0,upload);
assert.equal(read(1).version.n,2);
for(const i of [1,2,3])send(i,pass);
assert.equal(read(0).status,"已审核");
console.log("PASS submit, invite, reject, V2, complete, permission checks");
