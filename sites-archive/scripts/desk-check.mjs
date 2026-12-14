import { applyAct, ensureCatalog, viewDesk } from "../src/lib/desk.mjs";

const pdf = "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
const accounts = [
  ["tf", "owner_inv", "投发部门"],
  ["ka", "kean", "科安部"],
  ["eng", "owner_eng", "工程部", true],
  ["br", "branch", "分公司"],
  ["lx", "init_body", "立项决策机构"],
  ["qd", "startup_body", "工程启动决策机构"],
  ["cw", "owner_fin", "财务部"],
  ["zb", "capital", "资本部"],
  ["cg", "purchase", "采购部"],
  ["sjy", "design", "设计院"],
  ["jl", "sup_eng", "监理"],
].map(([id, role_id, display_name, is_admin]) => ({ id, role_id, display_name, disabled: false, is_admin: !!is_admin }));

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
function task(file, unitId, sec) {
  return state.tasks.find((row) => row.file === file && (unitId == null || row.unitId === unitId) && (sec == null || row.sec === sec));
}
function count(file) {
  return state.tasks.filter((row) => row.file === file).length;
}

const plans = [{
  effective: {
    unit: "1号机组",
    sec: "A",
    nodes: [
      { stage: "立项", node: "立项通过", approved: "2026-12-01", forecast: "2026-12-01", actual: "" },
      { stage: "开发", node: "可研", approved: "2026-12-20", forecast: "2026-12-20", actual: "" },
    ],
  },
}];

const report = task("立项报告");
const budget = task("前期费用预算表");
check("立项待审核", go("tf", { type: "upload", taskId: report.id, name: "立项报告.pdf", mime: "application/pdf", url: pdf }).ok && task("立项报告").status === "待审核");
check("预算待审核", go("tf", { type: "upload", taskId: budget.id, name: "前期费用预算表.pdf", mime: "application/pdf", url: pdf }).ok);
check("立项审核", go("lx", { type: "review", taskId: report.id, pass: true }).ok && task("立项报告").status === "已审核");
check("预算审核", go("lx", { type: "review", taskId: budget.id, pass: true }).ok);
const before = count("可研报告");
const initOk = go("lx", { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" });
check("立项节点确认", initOk.ok, initOk.message);
const opened = task("可研报告");
const view = viewDesk(state, me("tf"), plans, "project");
check("下一阶段到投发部门", opened.opened === true && opened.status === "待提交" && opened.assigneeId === "tf" && view.home.mine.submit.includes(opened.id));
check("开发任务只有一套", count("可研报告") === before && count("可研报告") === 1);
const replay = go("lx", { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" });
check("重复确认不另开", replay.ok && replay.replay === true && count("可研报告") === 1 && task("可研报告").id === opened.id);

const later = task("初设收口文件");
const pushed = go("ka", { type: "upload", taskId: later.id, name: "初设收口.pdf", mime: "application/pdf", url: pdf });
check("后续文件不能提前上传", !pushed.ok, pushed.message);
check("工程阶段仍是批准计划", viewDesk(state, me("tf"), plans, "project").home.engineering.stage === "立项");
check("没有计划就不另算当前阶段", viewDesk(state, me("tf"), [], "project").home.engineering.block === "没有批准计划");

go("tf", { type: "upload", taskId: opened.id, name: "可研报告.pdf", mime: "application/pdf", url: pdf });
check("上传后工程阶段不变", viewDesk(state, me("tf"), plans, "project").home.engineering.stage === "立项");

const co = go("lx", { type: "confirm", nodeId: "inv-co", unitId: "", sec: "" });
check("合资公司未发生可确认", co.ok, co.message);
const land = task("土地储备协议");
check("缺审核人上传", go("tf", { type: "upload", taskId: land.id, name: "土地储备协议.pdf", mime: "application/pdf", url: pdf }).ok && task("土地储备协议").status === "待分派审核人");
const blocked = applyAct(state, { id: "nobody", role_id: "risk", display_name: "风险部" }, { type: "confirm", nodeId: "inv-land", unitId: "", sec: "" }, accounts);
check("缺审核人不能确认", !blocked.ok && /审核人待分派/.test(blocked.message || ""), blocked.message);

const again = go("tf", { type: "upload", taskId: report.id, name: "立项报告-2.pdf", mime: "application/pdf", url: pdf });
check("替换后需复核", again.ok && state.confirms.some((row) => row.nodeId === "inv-init" && row.needsReview) && viewDesk(state, me("lx"), plans, "project").home.stages.find((row) => row.id === "before").nodes.find((row) => row.id === "inv-init").state === "需复核");

const goods = task("移交物资清单", "u2");
const hand = task("交接事项清单", "u2");
goods.opened = true;
goods.status = "待提交";
hand.opened = true;
hand.status = "待提交";
check("移交清单提交", go("eng", { type: "upload", taskId: goods.id, name: "移交物资清单.pdf", mime: "application/pdf", url: pdf }).ok && task("移交物资清单", "u2").status === "待签收");
check("交接清单提交", go("eng", { type: "upload", taskId: hand.id, name: "交接事项清单.pdf", mime: "application/pdf", url: pdf }).ok);
const self = go("eng", { type: "sign", taskId: goods.id, opinion: "签收" });
check("提交人不能签收", !self.ok, self.message);
const batch = go("eng", { type: "batch", taskIds: [goods.id, hand.id], archiveNo: "DA-1", volume: "卷1", receiverId: "br", unitId: "u2" });
check("组批", batch.ok && batch.result.items.every((item) => item.sha256 && item.version && item.archiveNo === "DA-1"), batch.message);
const partial = go("br", { type: "batchSign", batchId: batch.result.id, reject: [{ taskId: hand.id }], reason: "这份退回" });
check("逐件退回", partial.ok && partial.result.status === "部分退回" && task("交接事项清单", "u2").status === "退回待改");
check("补交", go("eng", { type: "upload", taskId: hand.id, name: "交接事项清单-2.pdf", mime: "application/pdf", url: pdf }).ok && task("交接事项清单", "u2").status === "待签收");
const reissue = go("eng", { type: "reissue", taskIds: [hand.id], archiveNo: "DA-1", volume: "卷1", receiverId: "br", unitId: "u2", supplementOf: batch.result.id });
check("补发新批次", reissue.ok && reissue.result.supplementOf === batch.result.id && state.batches[0].status === "部分退回");
const finalSign = go("br", { type: "batchSign", batchId: reissue.result.id, opinion: "收妥" });
check("最终签收", finalSign.ok && finalSign.result.status === "已签收" && task("交接事项清单", "u2").signed.by === "br" && task("交接事项清单", "u2").signed.delivererId === "eng");

const hidden = task("验收签认件", "u1", "A");
hidden.sourceCaseId = "HB-A-1";
const seen = viewDesk(state, me("eng"), [], "sec:A");
const row = seen.tasks.find((item) => item.file === "验收签认件" && item.sec === "A");
check("隐蔽待归档口径一致", row && row.fileState === "待归档" && seen.queues.filing.some((item) => item.id === hidden.id) && seen.home.stages.flatMap((stage) => stage.nodes).find((node) => node.id === "bd-accept").state !== "已完成");

if (fail.length) {
  console.error(fail.join("\n"));
  process.exit(1);
}
console.log("desk-check passed");
