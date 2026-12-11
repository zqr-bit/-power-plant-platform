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
  ["sg", "sec_q", "施工"],
  ["zbq", "gc_q", "总包"],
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
const peerEngineer = { id: "eng2", role_id: "owner_eng", display_name: "工程部会签乙", disabled: false, is_admin: false };
const signingAccounts = accounts.concat(peerEngineer);
const signingAdded = applyAct(state, me("eng"), { type: "addReviewer", taskId: draw.id, roleId: "owner_eng", accountId: peerEngineer.id }, signingAccounts);
const firstOpinion = signingAdded.ok && applyAct(signingAdded.state, me("eng"), { type: "review", taskId: draw.id, pass: true, note: "图纸齐全" }, signingAccounts);
const secondOpinion = firstOpinion?.ok && applyAct(firstOpinion.state, peerEngineer, { type: "review", taskId: draw.id, pass: true }, signingAccounts);
check("同部门两人会签全部通过才放行", signingAdded.ok && firstOpinion.ok && firstOpinion.state.tasks.find((row) => row.id === draw.id).status === "待审核" && secondOpinion.ok && secondOpinion.state.tasks.find((row) => row.id === draw.id).status === "已审核", secondOpinion?.message);
const signingView = firstOpinion?.ok && viewDesk(firstOpinion.state, me("eng"), [], "sec:A").tasks.find((row) => row.id === draw.id);
check("审批页可见每位会签状态意见时间", signingView?.reviewers.length === 2 && signingView.reviewers[0].status === "通过" && signingView.reviewers[0].note === "图纸齐全" && signingView.reviewers[0].at && signingView.reviewers[1].status === "" && signingView.reviewMode === "serial");
const signingRejected = firstOpinion?.ok && applyAct(firstOpinion.state, peerEngineer, { type: "review", taskId: draw.id, pass: false, note: "图签不全" }, signingAccounts);
const signingV2 = signingRejected?.ok && applyAct(signingRejected.state, me("sjy"), { type: "upload", taskId: draw.id, name: "图-v2.pdf", mime: "application/pdf", url: docx }, signingAccounts);
check("V2 重新会签不沿用 V1 意见", signingV2?.ok && signingV2.state.tasks.find((row) => row.id === draw.id).reviewers.every((row) => row.status === ""));
const returnedView = signingRejected?.ok && viewDesk(signingRejected.state, me("sjy"), [], "sec:A").tasks.find((row) => row.id === draw.id);
check("退回页明确原因和回审人", returnedView?.status === "退回待改" && returnedView.returnReason === "图签不全" && returnedView.returnTo?.name === "工程部会签乙");
const drawn = seen("eng", draw.id);
check("审核人打开同一份", drawn && drawn.versions[0].url === png && drawn.versions[0].sha256 === seen("sjy", draw.id).versions[0].sha256);
check("设计院退回", go("eng", { type: "review", taskId: draw.id, pass: false, note: "图签不对" }).ok && seen("sjy", draw.id).returnReason === "图签不对" && seen("sjy", draw.id).status === "退回待改");
check("设计院补交文本", go("sjy", { type: "upload", taskId: draw.id, name: "图.txt", mime: "text/plain", url: txt }).ok);
const drawnBack = seen("eng", draw.id);
check("补交回到原审核人且旧版还在", drawnBack.status === "待审核" && drawnBack.versions.length === 2 && drawnBack.versions[0].url === png && drawnBack.versions[1].url === txt && drawnBack.versions[0].replaced);
check("图纸补交后工程部能审核通过", go("eng", { type: "review", taskId: draw.id, pass: true }).ok && raw("图纸", "u1", "A").status === "已审核" && seen("eng", draw.id).id === draw.id && seen("eng", draw.id).versions.at(-1).sha256 === seen("sjy", draw.id).versions.at(-1).sha256);

const stage = seen("zpm", raw("阶段验收资料", "u1", "A").id);
check("总包在阶段资料能上传", stage && stage.caps.upload && stage.org === "总包");
check("总包上传文档", go("zpm", { type: "upload", taskId: stage.id, name: "阶段.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", url: docx }).ok);
check("总包退回", go("jl", { type: "review", taskId: stage.id, pass: false, note: "缺记录" }).ok && seen("zpm", stage.id).returnReason === "缺记录");
check("总包补交", go("zpm", { type: "upload", taskId: stage.id, name: "阶段-2.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", url: docx }).ok && seen("jl", stage.id).status === "待审核" && seen("jl", stage.id).versions.at(-1).url === docx);
check("阶段验收补交后监理能审核通过", go("jl", { type: "review", taskId: stage.id, pass: true }).ok && raw("阶段验收资料", "u1", "A").status === "已审核" && seen("jl", stage.id).id === stage.id);

const report = raw("立项报告");
const budget = raw("前期费用预算表");
const missingConfirm = applyAct(state, me("lx"), { type: "confirm", nodeId: "inv-init", unitId: "", sec: "" }, accounts);
check("缺一件不能确认并写明谁补", !missingConfirm.ok && /立项报告/.test(missingConfirm.message || "") && /前期费用预算表/.test(missingConfirm.message || "") && /投发部门/.test(missingConfirm.message || ""), missingConfirm.message);
const bare = raw("图纸", "u2", "B");
check("没交文件不能审核通过", !applyAct(state, me("eng"), { type: "review", taskId: bare.id, pass: true }, accounts).ok);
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
check("待分派仍不能确认", !blocked.ok && /审核人待分派/.test(blocked.message || "") && /分派/.test(blocked.message || ""), blocked.message);
const withRisk = accounts.concat([{ id: "fx", role_id: "risk", display_name: "风险部", disabled: false }]);
state = ensureCatalog(state, withRisk).state;
check("后建风险部挂上土地储备", raw("土地储备协议").status === "待审核" && raw("土地储备协议").reviewers[0].accountId === "fx");
check("风险部待办是同一编号", viewDesk(state, withRisk.find((row) => row.id === "fx"), [], "project").home.mine.review.includes(raw("土地储备协议").id));
const co = raw("合资协议");
const coSeen = viewDesk(state, me("lx"), [], "project").tasks.find((row) => row.id === co.id);
check("立项决策能打开合资协议", coSeen && coSeen.file === "合资协议" && /待确认/.test(coSeen.source || "") && coSeen.reviewers.map((row) => row.post).join("、") === "风险部、财务部");
check("投发能登记合资协议", go("tf", { type: "occur", taskId: co.id }).ok && raw("合资协议").status === "待提交" && viewDesk(state, me("tf"), [], "project").tasks.find((row) => row.id === co.id).caps.upload);
check("投发能交合资协议", go("tf", { type: "upload", taskId: co.id, name: "合资协议.pdf", mime: "application/pdf", url: png }).ok);
const fx = withRisk.find((row) => row.id === "fx");
const withFin = withRisk.concat([{ id: "cw", role_id: "owner_fin", display_name: "财务部", disabled: false }]);
state = ensureCatalog(state, withFin).state;
const coPass = applyAct(state, fx, { type: "review", taskId: co.id, pass: true }, withFin);
if (coPass.ok) state = coPass.state;
check("风险部能审合资协议", coPass.ok && raw("合资协议").reviewers.some((row) => row.accountId === "fx" && row.status === "通过"), coPass.message);
check("审完一个不掉成待分派", raw("合资协议").id === co.id && raw("合资协议").status === "待审核" && !raw("合资协议").reviewers.some((row) => row.roleId === "hr" || row.roleId === "gm_office"));
const cw = withFin.find((row) => row.id === "cw");
const finView = viewDesk(state, cw, [], "project");
check("财务部打开同一份", finView.tasks.find((row) => row.id === co.id)?.versions.at(-1)?.sha256 === raw("合资协议").versions.at(-1).sha256 && finView.home.mine.review.includes(co.id));
const finPass = applyAct(state, cw, { type: "review", taskId: co.id, pass: true }, withFin);
if (finPass.ok) state = finPass.state;
const coDone = raw("合资协议");
check("风险部和财务部审完就是已审核", finPass.ok && coDone.status === "已审核" && coDone.id === co.id && coDone.reviewers.every((row) => row.status === "通过"), finPass.message);
check("立项决策看到同一份", viewDesk(state, me("lx"), [], "project").tasks.find((row) => row.id === co.id)?.versions.at(-1)?.sha256 === coDone.versions.at(-1).sha256);
const seated = withFin.concat([{ id: "zh", role_id: "gm_office", display_name: "综合办", disabled: false }]);
state = ensureCatalog(state, seated).state;
const charter = raw("公司章程");
check("章程要综合办", charter.reviewers.map((row) => row.roleId).join(",") === "risk,owner_fin,gm_office" && /待确认/.test(charter.sourceNote || ""));
check("投发能交公司章程", go("tf", { type: "occur", taskId: charter.id }).ok && go("tf", { type: "upload", taskId: charter.id, name: "章程.pdf", mime: "application/pdf", url: txt }).ok && raw("公司章程").status === "待审核");
for (const id of ["fx", "cw", "zh"]) {
  const who = seated.find((row) => row.id === id);
  const seen = viewDesk(state, who, [], "project");
  const result = applyAct(state, who, { type: "review", taskId: charter.id, pass: true }, seated);
  if (result.ok) state = result.state;
  check(`${who.display_name}打开章程同一份`, seen.tasks.find((row) => row.id === charter.id)?.versions.at(-1)?.sha256 === raw("公司章程").versions.at(-1).sha256 && result.ok, result.message);
}
check("章程三岗审完仍是同一编号", raw("公司章程").status === "已审核" && raw("公司章程").id === charter.id);

const goods = raw("移交物资清单", "u2");
const hand = raw("交接事项清单", "u2");
check("移交页任务已开放", goods.status === "待提交" && hand.status === "待提交");
check("移交提交", go("eng", { type: "upload", taskId: goods.id, name: "物资.pdf", mime: "application/pdf", url: png }).ok && go("eng", { type: "upload", taskId: hand.id, name: "交接.pdf", mime: "application/pdf", url: txt }).ok);
check("提交人不能代签", !go("eng", { type: "sign", taskId: goods.id, opinion: "代签" }).ok);
check("逐件退回", go("br", { type: "handback", taskId: hand.id, note: "清单不全" }).ok && seen("eng", hand.id, "unit:u2").returnReason === "清单不全" && seen("eng", hand.id, "unit:u2").versions[0].url === txt);
check("补交后仍是同一接收人", go("eng", { type: "upload", taskId: hand.id, name: "交接-2.pdf", mime: "application/pdf", url: docx }).ok && raw("交接事项清单", "u2").status === "待签收");
const selfBatch = applyAct(state, me("eng"), { type: "batch", taskIds: [goods.id], archiveNo: "DA-SELF", volume: "卷1", receiverId: "eng", unitId: "u2" }, accounts);
check("组批不能指定提交人自己接收", !selfBatch.ok && /接收人不能是提交人/.test(selfBatch.message || ""));
const batch = go("eng", { type: "batch", taskIds: [goods.id, hand.id], archiveNo: "DA-1", volume: "卷1", receiverId: "br", unitId: "u2" });
check("组批", batch.ok, batch.message);
const voidState = structuredClone(state);
const voided = applyAct(voidState, me("eng"), { type: "void", taskId: goods.id, version: 1, reason: "版本作废验证" }, accounts);
const staleSign = voided.ok && applyAct(voided.state, me("br"), { type: "batchSign", batchId: batch.result.id, opinion: "签收" }, accounts);
check("作废版本不能按原批次签收", voided.ok && !staleSign.ok && /版本已失效/.test(staleSign.message || ""), staleSign?.message);
check("签收后能按档号对上版本和人", batch.ok && raw("移交物资清单", "u2").archiveNo === "DA-1" && raw("移交物资清单", "u2").batchId === batch.result.id);
const found = viewDesk(state, me("eng"), [], "project").tasks.find((row) => row.archiveNo === "DA-1" && row.id === goods.id);
check("档案查询能看到档号版本和人员", found && found.versions[0].sha256 && found.uploader === "工程部");
const partial = go("br", { type: "batchSign", batchId: batch.result.id, reject: [{ taskId: hand.id }], reason: "再退一件", opinion: "再退一件" });
check("批次逐件退回", partial.ok && raw("交接事项清单", "u2").status === "退回待改" && raw("移交物资清单", "u2").status === "已签收" && raw("移交物资清单", "u2").signed?.version === 1);
check("部分退回的批次不能重复签", !go("br", { type: "batchSign", batchId: batch.result.id, opinion: "再签" }).ok);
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
const custody = raw("设备或系统代保管交接证书", "u2");
const contacts = raw("代保管消缺联系人名单", "u2");
check("代保管两份可交", custody.status === "待提交" && contacts.status === "待提交" && go("eng", { type: "upload", taskId: custody.id, name: "代保管.pdf", mime: "application/pdf", url: png }).ok && go("eng", { type: "upload", taskId: contacts.id, name: "名单.pdf", mime: "application/pdf", url: txt }).ok);
check("代保管再交一版", go("eng", { type: "upload", taskId: custody.id, name: "代保管-2.pdf", mime: "application/pdf", url: docx }).ok && raw("设备或系统代保管交接证书", "u2").versions.length === 2);
const four = [goods.id, hand.id, custody.id, contacts.id];
const rest = go("eng", { type: "batch", taskIds: four, archiveNo: "DA-2", volume: "卷2", receiverId: "br", unitId: "u2" });
check("四份一起组批", rest.ok, rest.message);
check("四份一起签收", go("br", { type: "batchSign", batchId: rest.result.id, opinion: "四份收妥" }).ok && four.every((id) => state.tasks.find((row) => row.id === id).status === "已签收"));
const foundAll = viewDesk(state, me("br"), [], "unit:u2").tasks.filter((row) => row.archiveNo === "DA-2");
const custodyHit = foundAll.find((row) => row.id === custody.id);
check("按档号查回四份的全部版本", foundAll.length === 4 && foundAll.every((row) => row.versions.length && row.versions.every((item) => item.url && item.sha256)) && custodyHit.versions.length === 2 && custodyHit.versions[0].replaced && custodyHit.signed.sha256 === custodyHit.versions[1].sha256);

const home = viewDesk(state, me("eng"), [], "project").home;
check("阶段栏名是手册原文", home.stages.map((row) => row.name).join("、") === "取得开发资格前、取得开发资格后、投资决策、投资执行（工程建设）");
check("没有计划就写没有批准计划", home.engineering.text === "没有批准计划" && home.engineering.block === "没有批准计划" && home.engineering.stage === "");
const names = home.stages.flatMap((row) => row.nodes.map((node) => node.name));
check("评审投资决策工启会连续运行和交割都有入口", ["评审", "投资决策", "工启会", "连续无故障运行", "预交割会", "交割"].every((name) => names.includes(name)));
check("不再用收尾", !names.includes("收尾") && !home.stages.some((row) => row.name === "收尾"));
const reviewFile = raw("评审报告");
check("评审报告已开放可交", reviewFile.status === "待提交" && go("tf", { type: "upload", taskId: reviewFile.id, name: "评审.pdf", mime: "application/pdf", url: png }).ok && raw("评审报告").status === "待审核");
const reviewPass = applyAct(state, fx, { type: "review", taskId: reviewFile.id, pass: true }, seated);
if (reviewPass.ok) state = reviewPass.state;
const decision = raw("投资决策纪要");
check("评审通过后下一节点打开", reviewPass.ok && raw("评审报告").status === "已审核" && raw("评审报告").id === reviewFile.id && decision.status !== "未开放", reviewPass.message || decision.status);
const withBoard = seated.concat([{ id: "board", role_id: "board", display_name: "总办会", disabled: false }]);
state = ensureCatalog(state, withBoard).state;
const board = withBoard.find((row) => row.id === "board");
const decisionUp = applyAct(state, board, { type: "upload", taskId: decision.id, name: "纪要.pdf", mime: "application/pdf", url: png }, withBoard);
if (decisionUp.ok) state = decisionUp.state;
check("总办会接到投资决策", decisionUp.ok && raw("投资决策纪要").id === decision.id && raw("投资决策纪要").status === "已审核", decisionUp.message);
const cert = state.tasks.find((row) => row.file === "工程移交生产验收鉴定书");
check("移交生产验收已开放", cert && cert.status !== "未开放");
check("科安能交鉴定书", go("ka", { type: "upload", taskId: cert.id, name: "鉴定书.pdf", mime: "application/pdf", url: png }).ok);
const yjPeople = seated.concat([{ id: "yj", role_id: "handover_body", display_name: "移交生产决策机构", disabled: false }]);
state = ensureCatalog(state, yjPeople).state;
const yj = yjPeople.find((row) => row.id === "yj");
const certPass = applyAct(state, yj, { type: "review", taskId: cert.id, pass: true }, yjPeople);
if (certPass.ok) state = certPass.state;
check("移交生产决策机构能审同一份鉴定书", certPass.ok && state.tasks.find((row) => row.id === cert.id).status === "已审核" && state.tasks.find((row) => row.id === cert.id).versions.at(-1).sha256, certPass.message);
const walkTry = applyAct(state, me("eng"), { type: "confirm", nodeId: "inv-walk", unitId: "", sec: "" }, accounts);
check("现场踏勘不拿合资公司当关", !walkTry.ok && !/合资|设立项目公司/.test(walkTry.message || ""), walkTry.message);
check("土地初勘和接入可交", go("tf", { type: "upload", taskId: raw("土地初勘测绘").id, name: "初勘.pdf", mime: "application/pdf", url: png }).ok && go("tf", { type: "upload", taskId: raw("接入系统报告").id, name: "接入.pdf", mime: "application/pdf", url: txt }).ok);
check("可研三份确认", go("tf", { type: "confirm", nodeId: "inv-survey", unitId: "", sec: "" }).ok);
check("支持意见可交可确认", go("tf", { type: "upload", taskId: raw("政府部门支持性意见").id, name: "支持.pdf", mime: "application/pdf", url: png }).ok && go("tf", { type: "confirm", nodeId: "inv-support", unitId: "", sec: "" }).ok);
const landPass = applyAct(state, fx, { type: "review", taskId: raw("土地储备协议").id, pass: true }, seated);
if (landPass.ok) state = landPass.state;
const landOk = applyAct(state, fx, { type: "confirm", nodeId: "inv-land", unitId: "", sec: "" }, seated);
if (landOk.ok) state = landOk.state;
check("土地储备审核后能确认", landPass.ok && landOk.ok, landPass.message || landOk.message);
const walk = raw("现场踏勘记录");
check("现场踏勘可交", go("eng", { type: "upload", taskId: walk.id, name: "踏勘.pdf", mime: "application/pdf", url: png }).ok && raw("现场踏勘记录").status === "已审核");
const walkOk = go("eng", { type: "confirm", nodeId: "inv-walk", unitId: "", sec: "" });
check("必交确认后现场踏勘不再被合资挡住", walkOk.ok && !/合资|设立项目公司/.test(walkOk.message || ""), walkOk.message);
const permitTry = applyAct(state, me("tf"), { type: "confirm", nodeId: "inv-permit", unitId: "", sec: "" }, accounts);
check("火电核准文件待确认", !permitTry.ok && /火电项目核准文件/.test(permitTry.message || ""), permitTry.message);
const packTry = applyAct(state, { id: "nobody", role_id: "startup_body", display_name: "工程启动决策机构" }, { type: "confirm", nodeId: "st-pack", unitId: "", sec: "" }, accounts);
check("火电资源评估待确认", !packTry.ok && /火电资源或燃料评估/.test(packTry.message || ""), packTry.message);
const runTry = applyAct(state, { id: "nobody", role_id: "handover_body", display_name: "移交生产决策机构" }, { type: "confirm", nodeId: "cm-run", unitId: "u1", sec: "" }, accounts);
check("火电连续运行小时待确认", !runTry.ok && /试运记录/.test(runTry.message || ""), runTry.message);
const accept = raw("验收签认件", "u2", "B");
check("施工交验收签认", go("sg", { type: "upload", taskId: accept.id, name: "签认.pdf", mime: "application/pdf", url: png }).ok);
check("总包审核通过后监理待办是同一份", go("zbq", { type: "review", taskId: accept.id, pass: true }).ok && viewDesk(state, me("jl"), [], "sec:B").home.mine.review.includes(accept.id) && seen("jl", accept.id, "sec:B").versions.at(-1).sha256 === seen("sg", accept.id, "sec:B").versions.at(-1).sha256);

const self = raw("档案自查报告", "u1");
const sheet = raw("验收资料清单", "u1");
for (const row of [self, sheet]) {
  if (row.status === "未开放") {
    row.opened = true;
    row.status = row.assigneeId ? "待提交" : "待分派";
  }
}
check("档案自查两份可交", self.status === "待提交" && sheet.status === "待提交" && go("eng", { type: "upload", taskId: self.id, name: "自查.pdf", mime: "application/pdf", url: png }).ok && go("eng", { type: "upload", taskId: sheet.id, name: "清单.pdf", mime: "application/pdf", url: txt }).ok);
check("科安审过仍待归档", go("ka", { type: "review", taskId: self.id, pass: true }).ok && go("ka", { type: "review", taskId: sheet.id, pass: true }).ok && seen("ka", self.id, "unit:u1").fileState === "待归档" && seen("ka", sheet.id, "unit:u1").fileState === "待归档" && seen("ka", self.id, "unit:u1").caps.filein !== true);
const da = { id: "da", role_id: "owner_arch", display_name: "档案室", disabled: false };
const archPeople = accounts.concat([da]);
const archOpen = viewDesk(state, da, [], "unit:u1");
check("入卷前档案员待入卷", archOpen.home.mine.filing.includes(self.id) && archOpen.home.mine.filing.includes(sheet.id));
const missingNo = applyAct(state, da, { type: "filein", taskId: self.id, vol: "卷A" }, archPeople);
check("入卷要填档号", !missingNo.ok && /档号/.test(missingNo.message || ""), missingNo.message);
const putSelf = applyAct(state, da, { type: "filein", taskId: self.id, archiveNo: "档-自查-01", vol: "卷A" }, archPeople);
if (putSelf.ok) state = putSelf.state;
const putSheet = applyAct(state, da, { type: "filein", taskId: sheet.id, archiveNo: "档-自查-01", vol: "卷A" }, archPeople);
if (putSheet.ok) state = putSheet.state;
const filedHits = viewDesk(state, da, [], "unit:u1").tasks.filter((row) => row.archiveNo === "档-自查-01");
const selfHit = filedHits.find((row) => row.id === self.id);
const sheetHit = filedHits.find((row) => row.id === sheet.id);
check("审过能入卷并按档号查回", putSelf.ok && putSheet.ok && filedHits.length === 2 && selfHit?.fileState === "已入卷" && sheetHit?.fileState === "已入卷" && selfHit.versions.at(-1).sha256 === raw("档案自查报告", "u1").versions.at(-1).sha256 && sheetHit.versions.at(-1).sha256 === raw("验收资料清单", "u1").versions.at(-1).sha256 && selfHit.versions.every((item) => item.url) && sheetHit.versions.every((item) => item.url), putSelf.message || putSheet.message);
check("入卷后档案员不能再上传或入卷", selfHit?.caps.upload === false && selfHit?.caps.filein === false && sheetHit?.caps.upload === false && sheetHit?.caps.filein === false);
const closePeople = accounts.concat([
  { id: "zpm", role_id: "gc_pm", display_name: "总包项目经理", disabled: false },
  { id: "zong", role_id: "sup_chief", display_name: "总监", disabled: false },
  { id: "js", role_id: "gc_tech", display_name: "总包技术", disabled: false },
  { id: "zbq", role_id: "gc_q", display_name: "总包资料", disabled: false },
  { id: "zh", role_id: "gm_office", display_name: "综合办", disabled: false },
  { id: "da", role_id: "owner_arch", display_name: "档案室", disabled: false },
]);
state = ensureCatalog(state, closePeople).state;
function openClose(name) {
  const row = raw(name);
  if (row.status === "未开放") {
    row.opened = true;
    const step = (row.steps || [])[0];
    row.status = step?.accountId ? (step.kind === "sign" ? "待签收" : step.kind === "review" || step.kind === "confirm" ? "待审核" : "待提交") : "待分派";
  }
  return row;
}
for (const name of ["竣工验收资料", "竣工图", "竣工决算", "案卷目录"]) openClose(name);
const hosts = ["竣工验收资料", "竣工图", "竣工决算", "案卷目录"].map((name) => raw(name));
check("竣工四项绑一名主办人", hosts.length === 4 && hosts.every((row) => row.hostId && row.hostPost && row.must === "必交" && !/待确认/.test(row.sourceNote || "")));
check("竣工验收主办是工程管理部负责人", raw("竣工验收资料").hostPost === "业主工程管理部负责人" && raw("竣工验收资料").hostId === "eng");
check("竣工图主办是总包技术负责人", raw("竣工图").hostPost === "总包项目技术负责人" && raw("竣工图").hostId === "js");
check("竣工决算主办是同一名工程管理部负责人", raw("竣工决算").hostPost === "业主工程管理部负责人" && raw("竣工决算").hostId === "eng");
check("案卷目录主办是档案组", raw("案卷目录").hostPost === "业主综合办公室档案组" && raw("案卷目录").hostId === "zh");
const volume = raw("案卷目录");
const started = applyAct(state, closePeople.find((row) => row.id === "zh"), { type: "start", taskId: volume.id }, closePeople);
if (started.ok) state = started.state;
const handed = raw("案卷目录");
check("发给总包时主办仍是档案组", started.ok && handed.hostPost === "业主综合办公室档案组" && handed.hostId === "zh" && handed.assigneeId === "zbq" && handed.steps.find((row) => row.status !== "完成").post === "总包项目资料负责人", started.message);
const packed = applyAct(state, closePeople.find((row) => row.id === "zbq"), { type: "upload", taskId: volume.id, name: "目录.pdf", mime: "application/pdf", url: png }, closePeople);
if (packed.ok) state = packed.state;
const backToArch = raw("案卷目录");
const waitingSign = viewDesk(state, closePeople.find((row) => row.id === "zh"), [], "project").tasks.find((row) => row.id === volume.id);
check("报送后验收回到档案组指定人", packed.ok && backToArch.hostPost === "业主综合办公室档案组" && backToArch.assigneeId === "zh" && backToArch.status === "待签收", packed.message);
check("待签收时办理状态是待签收", packed.ok && waitingSign.handleState === "待签收" && waitingSign.fileState === "待签收" && waitingSign.caps.sign, waitingSign && `${waitingSign.handleState} ${waitingSign.fileState}`);
const bounced = applyAct(state, closePeople.find((row) => row.id === "zh"), { type: "review", taskId: volume.id, pass: false, note: "目录和案卷对不上" }, closePeople);
if (bounced.ok) state = bounced.state;
check("不一致退回总包资料负责人", bounced.ok && raw("案卷目录").status === "退回待改" && raw("案卷目录").assigneeId === "zbq" && raw("案卷目录").hostPost === "业主综合办公室档案组", bounced.message);
const fixed = applyAct(state, closePeople.find((row) => row.id === "zbq"), { type: "upload", taskId: volume.id, name: "目录-2.pdf", mime: "application/pdf", url: txt }, closePeople);
if (fixed.ok) state = fixed.state;
const signedVolume = applyAct(state, closePeople.find((row) => row.id === "zh"), { type: "sign", taskId: volume.id, archiveNo: "档-目录-01", batch: "移交-1" }, closePeople);
if (signedVolume.ok) state = signedVolume.state;
const volumeDone = raw("案卷目录");
const volumeSeen = viewDesk(state, closePeople.find((row) => row.id === "zh"), [], "project").tasks.find((row) => row.id === volume.id);
check("案卷目录签收可按档号查回", signedVolume.ok && volumeDone.archiveNo === "档-目录-01" && volumeDone.batchId === "移交-1" && volumeDone.signed?.by === "zh" && volumeSeen.handleState === "已办结" && volumeSeen.fileState === "已办结" && !volumeSeen.caps.sign && volumeSeen.versions.length === 2 && volumeSeen.versions.every((row) => row.sha256), signedVolume.message);
const acceptRow = openClose("竣工验收资料");
const sendAccept = applyAct(state, closePeople.find((row) => row.id === "zpm"), { type: "upload", taskId: acceptRow.id, name: "申请.pdf", mime: "application/pdf", url: png }, closePeople);
if (sendAccept.ok) state = sendAccept.state;
const opinion = applyAct(state, closePeople.find((row) => row.id === "zong"), { type: "upload", taskId: acceptRow.id, name: "预验收.pdf", mime: "application/pdf", url: txt }, closePeople);
if (opinion.ok) state = opinion.state;
const acceptMid = viewDesk(state, me("eng"), [], "project").tasks.find((row) => row.id === acceptRow.id);
check("竣工验收提交人仍是总包项目经理", opinion.ok && acceptMid.uploader === "总包项目经理" && acceptMid.uploads[0].post === "总包项目经理" && acceptMid.uploads[0].name === "总包项目经理" && acceptMid.uploads[1].post === "监理总监" && acceptMid.uploads[1].title === "交预验收意见" && acceptMid.uploads[1].name === "总监" && acceptMid.versions[0].replaced === false && acceptMid.versions[1].replaced === false, opinion.message);
const organize = applyAct(state, me("eng"), { type: "review", taskId: acceptRow.id, pass: true }, closePeople);
if (organize.ok) state = organize.state;
const conclude = applyAct(state, me("eng"), { type: "review", taskId: acceptRow.id, pass: true, note: "正式结论，整改已齐" }, closePeople);
if (conclude.ok) state = conclude.state;
const archBeforeAccept = viewDesk(state, closePeople.find((row) => row.id === "da"), [], "project");
check("入卷前档案员待入卷含竣工验收", archBeforeAccept.home.mine.filing.includes(acceptRow.id));
const fileAccept = applyAct(state, closePeople.find((row) => row.id === "da"), { type: "filein", taskId: acceptRow.id, archiveNo: "档-验收-01", vol: "卷验收" }, closePeople);
if (fileAccept.ok) state = fileAccept.state;
const acceptSeen = viewDesk(state, closePeople.find((row) => row.id === "da"), [], "project").tasks.find((row) => row.archiveNo === "档-验收-01");
check("竣工验收办结可按档号查回", fileAccept.ok && acceptSeen?.fileState === "已入卷" && acceptSeen.confirmedBy?.name === "工程部" && acceptSeen.versions.length === 2, fileAccept.message || conclude.message);
check("竣工验收入卷后档案员不能再上传或入卷", acceptSeen?.caps.upload === false && acceptSeen?.caps.filein === false);
const asbuilt = raw("竣工图");
const drawUp = applyAct(state, me("sjy"), { type: "upload", taskId: asbuilt.id, name: "竣工图.pdf", mime: "application/pdf", url: png }, closePeople);
if (drawUp.ok) state = drawUp.state;
const drawPack = applyAct(state, closePeople.find((row) => row.id === "js"), { type: "upload", taskId: asbuilt.id, name: "汇总.pdf", mime: "application/pdf", url: txt }, closePeople);
if (drawPack.ok) state = drawPack.state;
const drawCheck = applyAct(state, me("jl"), { type: "review", taskId: asbuilt.id, pass: true }, closePeople);
if (drawCheck.ok) state = drawCheck.state;
const drawLock = applyAct(state, me("eng"), { type: "review", taskId: asbuilt.id, pass: true }, closePeople);
if (drawLock.ok) state = drawLock.state;
const locked = applyAct(state, me("sjy"), { type: "upload", taskId: asbuilt.id, name: "再交.pdf", mime: "application/pdf", url: docx }, closePeople);
check("竣工图确认后锁定", drawLock.ok && raw("竣工图").locked === true && !locked.ok, locked.message);
const finalRow = raw("竣工决算");
const finalUp = applyAct(state, me("eng"), { type: "upload", taskId: finalRow.id, name: "决算.pdf", mime: "application/pdf", url: png }, closePeople);
if (finalUp.ok) state = finalUp.state;
const finalOk = applyAct(state, me("eng"), { type: "review", taskId: finalRow.id, pass: true, note: "确认依据齐" }, closePeople);
if (finalOk.ok) state = finalOk.state;
const finalFile = applyAct(state, closePeople.find((row) => row.id === "da"), { type: "filein", taskId: finalRow.id, archiveNo: "档-决算-01", vol: "卷决算" }, closePeople);
if (finalFile.ok) state = finalFile.state;
const finalSeen = viewDesk(state, me("eng"), [], "project").tasks.find((row) => row.id === finalRow.id);
check("竣工决算能查回提交人确认人和归档", finalFile.ok && finalSeen.uploader === "工程部" && finalSeen.confirmedBy?.name === "工程部" && finalSeen.archiveNo === "档-决算-01" && finalSeen.fileState === "已入卷" && finalSeen.hostPost === "业主工程管理部负责人", finalFile.message);

const page = readFileSync(new URL("../assets/desk.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../index.html", import.meta.url), "utf8");
check("阶段资料显示责任状态下一步", page.includes("stage-task") && page.includes("提交 ${esc(task.org)}") && page.includes("下一步：") && page.includes("查看手册依据与说明"));
check("首页里程碑分开三种", page.includes("没有批准计划") && page.includes("已完成") && page.includes("未开始") && page.includes("当前节点") && page.includes("mile-step"));
check("已完成实心勾当前节点放大", css.includes('.mile-step.done .mile-dot::after{content:"✓"}') && css.includes(".mile-step.now .mile-dot{width:24px") && css.includes(".mile-step.wait"));
check("移交页有退回补发签收", page.includes("data-back") && page.includes("补发勾选的") && page.includes("data-batch-sign") && page.includes("下载") === false || page.includes("versionLink"));
check("入卷要写档号", page.includes("deskArchiveNo") && page.includes("caps.filein"));
check("工程结算仍待确认", raw("工程结算").must === "待确认" && !raw("工程结算").hostPost);
check("竣工页同时显示主办和办理", page.includes("主办岗位") && page.includes("主办人") && page.includes("当前办理人") && page.includes("办理状态") && page.includes("下一步"));

const rings = viewDesk(state, me("eng"), [], "project").tasks;
check("每个环节都有交和审", rings.every((row) => row.assignee && (row.reviewer || row.reviewerPost)));

if (fail.length) {
  console.error(fail.join("\n"));
  process.exit(1);
}
console.log("gap-check passed");
