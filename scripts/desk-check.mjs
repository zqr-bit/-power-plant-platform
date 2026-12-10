import { applyAct, ensureCatalog } from "../src/lib/desk.mjs";

const pdf = "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
const accounts = [
  ["tf", "owner_inv", "投发部门"],
  ["ka", "kean", "科安部"],
  ["eng", "owner_eng", "工程部"],
  ["br", "branch", "分公司"],
  ["lx", "init_body", "立项决策机构"],
  ["qd", "startup_body", "工程启动决策机构"],
  ["fx", "risk", "风险部"],
  ["cw", "owner_fin", "财务部"],
  ["zb", "capital", "资本部"],
  ["cg", "purchase", "采购部"],
  ["rs", "hr", "人力部"],
  ["zh", "gm_office", "综合办"],
  ["ld", "owner_leader", "分管领导"],
  ["gm", "gm", "总经理"],
  ["sj", "audit", "审计部"],
  ["zbh", "board", "总办会"],
].map(([id, role_id, display_name]) => ({ id, role_id, display_name, disabled: false }));

const me = (id) => accounts.find((row) => row.id === id);
let state = ensureCatalog(null, accounts).state;
const fail = [];
function check(name, cond, extra) {
  if (!cond) fail.push(name + (extra ? " " + extra : ""));
  else console.log("OK", name);
}
function go(id, body) {
  const result = applyAct(state, me(id), body, accounts);
  if (result.ok) state = result.state;
  return result;
}
function task(file, unitId) {
  return state.tasks.find((row) => row.file === file && (unitId == null || row.unitId === unitId));
}

const report = task("立项报告");
const budget = task("前期费用预算表");
check("立项待审核", go("tf", { type: "upload", taskId: report.id, name: "立项报告.pdf", mime: "application/pdf", url: pdf }).ok);
check("预算待审核", go("tf", { type: "upload", taskId: budget.id, name: "前期费用预算表.pdf", mime: "application/pdf", url: pdf }).ok);
check("立项审核", go("lx", { type: "review", taskId: report.id, pass: true }).ok && task("立项报告").status === "已审核");
check("预算审核", go("lx", { type: "review", taskId: budget.id, pass: true }).ok);
const initOk = go("lx", { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" });
check("立项节点确认", initOk.ok, initOk.message);
const replay = go("lx", { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" });
check("重复确认不另开", replay.ok && replay.replay === true);

const close = task("初设收口文件");
check("初设收口", go("ka", { type: "upload", taskId: close.id, name: "初设收口.pdf", mime: "application/pdf", url: pdf }).ok && task("初设收口文件").status === "已审核");
const blocked = go("qd", { type: "confirm", nodeId: "st-pack", unitId: "", sec: "" });
check("工启待确认不能确认", !blocked.ok && /待确认|前置/.test(blocked.message || ""), blocked.message);

const goods = task("移交物资清单", "u2");
check("移交清单提交", go("eng", { type: "upload", taskId: goods.id, name: "移交物资清单.pdf", mime: "application/pdf", url: pdf }).ok && task("移交物资清单", "u2").status === "待签收");
const self = go("eng", { type: "sign", taskId: goods.id });
check("提交人不能签收", !self.ok, self.message);
const signed = go("br", { type: "sign", taskId: goods.id });
check("分公司签收", signed.ok && task("移交物资清单", "u2").status === "已签收", signed.message);
check("签收人不是工程部", task("移交物资清单", "u2").receiverId === "br" && task("移交物资清单", "u2").signed.by === "br");

if (fail.length) {
  console.error(fail.join("\n"));
  process.exit(1);
}
console.log("desk-check passed");
