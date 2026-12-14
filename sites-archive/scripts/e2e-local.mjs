import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const root = process.env.TEST_BASE_URL || "http://127.0.0.1:5173";
if (!/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(root)) throw new Error("Local test only");
const owner = "__sites_local_auth=1";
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

async function act(cookie, body, status = 200) {
  const rev = (await state(cookie)).rev;
  return (await api("act", { method: "POST", cookie, body: { ...body, rev }, status })).data;
}

const submitter = await create("sec_q", "测试标段质检员");
const gc1 = await create("gc_q", "测试总包资料一");
const gc2 = await create("gc_q", "测试总包资料二");
const supervisor = await create("sup_eng", "测试监理工程师");
const archivist = await create("owner_arch", "测试档案组");
const pdf = (content) => `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n${content}\n%%EOF`).toString("base64")}`;
const taskId = "T-145";
const extra = await create("digital","账号测试");
const patch = (body,status=200)=>api("accounts/"+extra.id,{method:"PATCH",body,status});
await patch({roleId:"invalid_role"},400);
await patch({roleId:"hr",password:"bad"},400);
await patch({disabled:true});
await api("me",{cookie:extra.cookie,status:401});
await patch({disabled:false,roleId:"digital",password:extra.password+"x"});
await api("login",{method:"POST",cookie:"",body:{username:extra.username,password:extra.password},status:401});
const login = await api("login",{method:"POST",cookie:"",body:{username:extra.username,password:extra.password+"x"}});
assert.ok(login.response.headers.get("set-cookie"));
console.log("PASS: account validation, disable, revoke session, reset and restore");
const users = {owner_eng:owner};
const { NODES } = await import("../src/lib/handbook.mjs");
const gates = NODES.filter(n=>n.stage!=="execute" && n.tasks.some(t=>t.must==="必交"));
for(const node of gates) for (const role of [node.confirmRole,...node.tasks.flatMap(t=>[t.submitRole,...(t.reviewRoles||[t.reviewRole])])]) {
  if(role && !users[role]) users[role]=(await create(role,"流程"+role)).cookie;
}
assert.equal((await state()).tasks.find(t=>t.id===taskId).opened,false);
await act(submitter.cookie,{type:"upload",taskId,name:"提前.pdf",url:pdf("early")},400);
for(const node of gates) {
  console.log("Checking",node.id);
  for(const spec of node.tasks) {
    const row=(await state()).tasks.find(t=>t.nodeId===node.id && t.file===spec.file);
    assert.ok(row.opened,row.file);
    if(spec.must==="待确认"){await act(owner,{type:"resolve",taskId:row.id,required:false,basis:"测试批准清单"});continue}
    await act(users[spec.submitRole],{type:"upload",taskId:row.id,name:spec.file+".pdf",url:pdf("stage")});
    for(const role of spec.reviewRoles || (spec.reviewRole?[spec.reviewRole]:[])) await act(users[role],{type:"review",taskId:row.id,pass:true});
  }
  await act(users[node.confirmRole],{type:"confirm",nodeId:node.id,unitId:"",sec:""});
  if(node.id==="inv-init") assert.equal((await state()).tasks.find(t=>t.nodeId==="inv-walk").opened,false);
}
console.log("PASS: gates through construction");

await api("export-package", { cookie: "", status: 401 });
await api("export-package", { cookie: submitter.cookie, status: 403 });

await act(owner, { type: "assign", taskId, slot: "submit", accountId: gc1.id }, 400);
if ((await state()).tasks.find((row) => row.id === taskId).assigneeId !== submitter.id) {
  await act(owner, { type: "assign", taskId, slot: "submit", accountId: submitter.id });
}
await act(owner, { type: "assign", taskId, slot: "review", accountId: submitter.id }, 400);
if (!(await state()).tasks.find((row) => row.id === taskId).reviewers.some((row) => row.accountId === gc1.id)) {
  await act(owner, { type: "assign", taskId, slot: "review", accountId: gc1.id });
}
await act(owner, { type: "addReviewer", taskId, roleId: "gc_q", accountId: gc2.id });
if (!(await state()).tasks.find((row) => row.id === taskId).reviewers.some((row) => row.accountId === supervisor.id)) {
  await act(owner, { type: "assign", taskId, slot: "review", accountId: supervisor.id });
}

await act(submitter.cookie, { type: "upload", taskId, name: "验收签认件.pdf", url: pdf("first") });
await act(gc1.cookie, { type: "review", taskId, pass: false, note: "缺少监理签字页" });
let task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.status, "退回待改");
assert.equal(task.returns.length, 1);
await act(submitter.cookie, { type: "upload", taskId, name: "验收签认件-修订.pdf", url: pdf("second"),fields:{keywords:"锅炉、热控 锅炉",number:"JK-22",date:"2026-12-12"} });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.versions.length, 2);
assert.equal(task.versions[0].replaced, true);
assert.equal(task.versions[1].n, 2);
assert.ok(task.versions[1].url.includes("/api/file/"));
await act(gc1.cookie, { type: "review", taskId, pass: true, note: "通过" });
await act(gc2.cookie, { type: "review", taskId, pass: true, note: "通过" });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.status, "待审核");
await act(supervisor.cookie, { type: "review", taskId, pass: true, note: "通过" });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.status, "已审核");
await act(archivist.cookie, { type: "filein", taskId, archiveNo: "TEST-001", vol: "TEST-VOL" });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.filed.version, 2);
assert.deepEqual(task.version.fields.keywords,["锅炉","热控"]);
assert.equal(task.version.fields.number,"JK-22");
assert.equal(task.fileState, "已入卷");
const file = await fetch(`${root}${task.versions[1].url}`, { headers: { cookie: archivist.cookie } });
assert.equal(file.status, 200);
assert.ok((await file.text()).includes("second"));
const archived = (await state(archivist.cookie)).tasks.find((row) => row.id === taskId);
assert.equal(archived.fileState, "已入卷");
await act(gc1.cookie, { type: "review", taskId, pass: false, note: "迟来的退回" }, 400);
await act(owner, { type: "void", taskId, version: 2, reason: "正式盖章页有误" });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.fileState, "退回待改");
assert.equal(task.filed, null);
await act(submitter.cookie, { type: "upload", taskId, name: "验收签认件-最终.pdf", url: pdf("third") });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.versions.at(-1).n, 3);
await act(gc1.cookie, { type: "review", taskId, pass: true, note: "重审通过" });
await act(gc2.cookie, { type: "review", taskId, pass: true, note: "重审通过" });
await act(supervisor.cookie, { type: "review", taskId, pass: true, note: "重审通过" });
await act(archivist.cookie, { type: "filein", taskId, archiveNo: "TEST-002", vol: "TEST-VOL" });
task = (await state()).tasks.find((row) => row.id === taskId);
assert.equal(task.filed.version, 3);
assert.equal(task.version.fields.number,"");
const batch = await act(owner, { type: "batch", taskIds: [taskId], receiverId: archivist.id, archiveNo: "TEST-002", volume: "TEST-VOL", unitId: task.unitId, sec: task.sec });
assert.equal(batch.result.status, "待签收");
await act(owner, { type: "batchSign", batchId: batch.result.id, reject: [], opinion: "自签" }, 400);
await act(archivist.cookie, { type: "batchSign", batchId: batch.result.id, reject: [], opinion: "核对无误" });
assert.equal((await state()).batches.find((row) => row.id === batch.result.id).status, "已签收");
const duplicate = await act(owner, { type: "batch", taskIds: [taskId], receiverId: archivist.id, archiveNo: "TEST-002", volume: "TEST-VOL", unitId: task.unitId, sec: task.sec }, 400);
assert.match(duplicate.message, /不能重复移交/);
console.log("PASS: account roles, assignment, R2 upload, return, V2, three-person signoff, archive, authorized download, void and V3 re-archive, independent batch receipt, duplicate batch rejection");
