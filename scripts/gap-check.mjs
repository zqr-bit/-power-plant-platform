import { readFileSync } from "node:fs";
import { applyAct, ensureCatalog, viewDesk } from "../src/lib/desk.mjs";

const file = (mime, text) => `data:${mime};base64,${Buffer.from(text).toString("base64")}`;
const png = file("image/png", "png");
const txt = file("text/plain", "txt");
const docx = file("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx");
const accounts = [
  ["tf", "owner_inv", "投发部门"],
  ["ka", "kean", "科安部"],
  ["eng", "owner_eng", "工程部", true],
  ["br", "branch", "分公司"],
  ["lx", "init_body", "立项决策机构"],
  ["sjy", "design", "设计院"],
  ["zpm", "gc_pm", "总包项目经理"],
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
function seen(id, taskId, scope) {
  return viewDesk(state, me(id), [], scope || "sec:A").tasks.find((row) => row.id === taskId);
}
function raw(fileName, unitId, sec) {
  return state.tasks.find((row) => row.file === fileName && (unitId == null || row.unitId === unitId) && (sec == null || row.sec === sec));
}

const draw = seen("sjy", raw("图纸", "u1", "A").id);
check("设计院在阶段资料能上传", draw && draw.status === "待提交" && draw.caps.upload && draw.org === "设计院");
check("设计院上传图片", go("sjy", { type: "upload", taskId: draw.id, name: "图.png", mime: "image/png", url: png }).ok);
const drawn = seen("eng", draw.id);
check("审核人打开同一份", drawn && drawn.versions[0].url === png && drawn.versions[0].sha256 === seen("sjy", draw.id).versions[0].sha256);
check("设计院退回", go("eng", { type: "review", taskId: draw.id, pass: false, note: "图签不对" }).ok && seen("sjy", draw.id).returnReason === "图签不对" && seen("sjy", draw.id).status === "退回待改");
check("设计院补交文本", go("sjy", { type: "upload", taskId: draw.id, name: "图.txt", mime: "text/plain", url: txt }).ok);
const drawnBack = seen("eng", draw.id);
check("补交回到原审核人且旧版还在", drawnBack.status === "待审核" && drawnBack.versions.length === 2 && drawnBack.versions[0].url === png && drawnBack.versions[1].url === txt && drawnBack.versions[0].replaced);

const stage = seen("zpm", raw("阶段验收资料", "u1", "A").id);
check("总包在阶段资料能上传", stage && stage.caps.upload && stage.org === "总包");
check("总包上传文档", go("zpm", { type: "upload", taskId: stage.id, name: "阶段.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", url: docx }).ok);
check("总包退回", go("jl", { type: "review", taskId: stage.id, pass: false, note: "缺记录" }).ok && seen("zpm", stage.id).returnReason === "缺记录");
check("总包补交", go("zpm", { type: "upload", taskId: stage.id, name: "阶段-2.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", url: docx }).ok && seen("jl", stage.id).status === "待审核" && seen("jl", stage.id).versions.at(-1).url === docx);

const report = raw("立项报告");
const budget = raw("前期费用预算表");
check("先交齐立项", go("tf", { type: "upload", taskId: report.id, name: "立项.pdf", mime: "application/pdf", url: png }).ok && go("tf", { type: "upload", taskId: budget.id, name: "预算.pdf", mime: "application/pdf", url: txt }).ok);
check("立项审核", go("lx", { type: "review", taskId: report.id, pass: true }).ok && go("lx", { type: "review", taskId: budget.id, pass: true }).ok);
check("立项确认后开发可交", go("lx", { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" }).ok && raw("可研报告").status === "待提交");
const study = raw("可研报告");
check("免审上传", go("tf", { type: "upload", taskId: study.id, name: "可研.pdf", mime: "application/pdf", url: png }).ok && raw("可研报告").status === "已审核");
check("免审可退回", go("ka", { type: "review", taskId: study.id, pass: false, note: "缺页" }).ok && seen("tf", study.id, "project").returnReason === "缺页");
check("免审补交回到退回人", go("tf", { type: "upload", taskId: study.id, name: "可研-2.pdf", mime: "application/pdf", url: txt }).ok && seen("ka", study.id, "project").status === "待审核");
check("免审补交通过", go("ka", { type: "review", taskId: study.id, pass: true }).ok && raw("可研报告").status === "已审核");
check("提交人不能退自己的免审件", !go("tf", { type: "review", taskId: study.id, pass: false, note: "自己退" }).ok);

const land = raw("土地储备协议");
check("待分派上传", go("tf", { type: "upload", taskId: land.id, name: "土地.pdf", mime: "application/pdf", url: png }).ok && raw("土地储备协议").status === "待分派审核人");
check("待分派可退回", go("ka", { type: "review", taskId: land.id, pass: false, note: "协议缺章" }).ok && seen("tf", land.id, "project").status === "退回待改");
check("待分派补交", go("tf", { type: "upload", taskId: land.id, name: "土地-2.pdf", mime: "application/pdf", url: txt }).ok && seen("ka", land.id, "project").status === "待审核");
check("待分派通过后仍不能当已审核", go("ka", { type: "review", taskId: land.id, pass: true }).ok && raw("土地储备协议").status === "待分派审核人");
const blocked = applyAct(state, { id: "nobody", role_id: "risk", display_name: "风险部" }, { type: "confirm", nodeId: "inv-land", unitId: "", sec: "" }, accounts);
check("待分派仍不能确认", !blocked.ok && /审核人待分派/.test(blocked.message || ""), blocked.message);

const goods = raw("移交物资清单", "u2");
const hand = raw("交接事项清单", "u2");
check("移交页任务已开放", goods.status === "待提交" && hand.status === "待提交");
check("移交提交", go("eng", { type: "upload", taskId: goods.id, name: "物资.pdf", mime: "application/pdf", url: png }).ok && go("eng", { type: "upload", taskId: hand.id, name: "交接.pdf", mime: "application/pdf", url: txt }).ok);
check("提交人不能代签", !go("eng", { type: "sign", taskId: goods.id, opinion: "代签" }).ok);
check("逐件退回", go("br", { type: "handback", taskId: hand.id, note: "清单不全" }).ok && seen("eng", hand.id, "unit:u2").returnReason === "清单不全" && seen("eng", hand.id, "unit:u2").versions[0].url === txt);
check("补交后仍是同一接收人", go("eng", { type: "upload", taskId: hand.id, name: "交接-2.pdf", mime: "application/pdf", url: docx }).ok && raw("交接事项清单", "u2").status === "待签收");
const batch = go("eng", { type: "batch", taskIds: [goods.id, hand.id], archiveNo: "DA-1", volume: "卷1", receiverId: "br", unitId: "u2" });
check("组批", batch.ok, batch.message);
const partial = go("br", { type: "batchSign", batchId: batch.result.id, reject: [{ taskId: hand.id }], reason: "再退一件", opinion: "再退一件" });
check("批次逐件退回", partial.ok && raw("交接事项清单", "u2").status === "退回待改" && raw("移交物资清单", "u2").status === "待签收");
check("再补交", go("eng", { type: "upload", taskId: hand.id, name: "交接-3.pdf", mime: "application/pdf", url: png }).ok);
const reissue = go("eng", { type: "reissue", taskIds: [hand.id], archiveNo: "DA-1", volume: "卷1", receiverId: "br", unitId: "u2", supplementOf: batch.result.id });
check("补发", reissue.ok && reissue.result.supplementOf === batch.result.id, reissue.message);
const signed = go("br", { type: "batchSign", batchId: reissue.result.id, opinion: "收妥" });
const signedVersion = raw("交接事项清单", "u2").signed;
check("签收记下当时版本", signed.ok && signedVersion.version && signedVersion.sha256);
check("签收后再交旧版还在", go("eng", { type: "upload", taskId: hand.id, name: "交接-后.pdf", mime: "application/pdf", url: docx }).ok);
const kept = raw("交接事项清单", "u2");
const old = kept.versions.find((row) => row.n === kept.signed.version);
check("能还原签收版本", old && old.url === png && old.sha256 === kept.signed.sha256 && old.replaced);

const page = readFileSync(new URL("../assets/desk.js", import.meta.url), "utf8");
check("阶段资料写清交审缺退", page.includes("交 ${esc(task.org)}") && page.includes("审 ${esc(task.reviewerPost") && page.includes("科安部或工程部退回"));
check("移交页有退回补发签收", page.includes("data-back") && page.includes("补发勾选的") && page.includes("data-batch-sign") && page.includes("下载") === false || page.includes("versionLink"));

const rings = viewDesk(state, me("eng"), [], "project").tasks;
check("每个环节都有交和审", rings.every((row) => row.assignee && (row.reviewer || row.reviewerPost)));

if (fail.length) {
  console.error(fail.join("\n"));
  process.exit(1);
}
console.log("gap-check passed");
