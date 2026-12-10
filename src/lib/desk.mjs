import { createHash } from "node:crypto";
import { NODES, PROJECT, STAGES, TBD } from "./handbook.mjs";

export { NODES, PROJECT, STAGES, TBD };

export function emptyDesk() {
  return {
    project: PROJECT,
    units: [
      { id: "u1", name: "1号机组" },
      { id: "u2", name: "2号机组" },
    ],
    sections: [
      { id: "A", name: "A 标 · 土建", unitId: "u1" },
      { id: "B", name: "B 标 · 锅炉安装", unitId: "u2" },
    ],
    tasks: [],
    confirms: [],
    waivers: [],
    batches: [],
    voids: [],
    inbox: [],
    grants: [],
    seq: 100,
  };
}

function person(accounts, role) {
  if (!role) return null;
  return (accounts || []).find((row) => row.role_id === role && row.disabled !== true) || null;
}

function scopeRows(state, node) {
  if (node.scope === "project") return [{ unitId: "", sec: "" }];
  if (node.scope === "unit") return state.units.map((unit) => ({ unitId: unit.id, sec: "" }));
  return state.sections.map((sec) => ({ unitId: sec.unitId, sec: sec.id }));
}

function newTask(state, node, spec, scope, accounts) {
  state.seq += 1;
  const submitter = person(accounts, spec.submitRole);
  const receiver = person(accounts, spec.receiverRole);
  const roles = spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : []);
  const reviewers = roles.map((roleId, index) => {
    const reviewer = person(accounts, roleId);
    return {
      accountId: reviewer?.id || "",
      name: reviewer?.display_name || "",
      roleId,
      order: index + 1,
      mode: spec.reviewMode || "serial",
      status: "",
      at: 0,
      note: "",
      post: TBD,
    };
  });
  return {
    id: `T-${state.seq}`,
    nodeId: node.id,
    unitId: scope.unitId,
    sec: scope.sec,
    action: spec.action,
    file: spec.file,
    must: spec.must,
    org: spec.org,
    post: spec.post,
    submitRole: spec.submitRole || "",
    assigneeId: submitter?.id || "",
    assigneeName: submitter?.display_name || "",
    uploaderId: "",
    uploaderName: "",
    reviewMode: spec.reviewMode || "serial",
    reviewers,
    receiverId: receiver?.id || "",
    receiverName: receiver?.display_name || "",
    receiverRole: spec.receiverRole || "",
    status: spec.occur === "when" ? "未发生" : (submitter ? "待提交" : "待分派"),
    versions: [],
    seal: spec.seal,
    filing: spec.filing,
    filed: null,
    handTo: spec.handTo,
    kind: spec.kind,
    discipline: spec.discipline || "",
    level: spec.level || "内部",
    sourceProc: spec.sourceProc || "",
    sourceCaseId: "",
    sourceNote: spec.sourceNote || "",
    returnReason: "",
    due: 0,
    voucherNo: "",
    proxy: null,
    logs: [],
  };
}

export function ensureCatalog(state, accounts) {
  const next = state && Array.isArray(state.tasks) ? structuredClone(state) : emptyDesk();
  if (!next.project) next.project = PROJECT;
  if (!Array.isArray(next.inbox)) next.inbox = [];
  if (!Array.isArray(next.confirms)) next.confirms = [];
  if (!Array.isArray(next.waivers)) next.waivers = [];
  if (!Array.isArray(next.batches)) next.batches = [];
  if (!Array.isArray(next.voids)) next.voids = [];
  if (!Array.isArray(next.grants)) next.grants = [];
  let changed = !state || !Array.isArray(state.tasks);
  for (const node of NODES) {
    for (const scope of scopeRows(next, node)) {
      node.tasks.forEach((spec, index) => {
        const hit = next.tasks.find((row) => row.nodeId === node.id && row.unitId === scope.unitId && row.sec === scope.sec && row.file === spec.file);
        if (hit) return;
        next.tasks.push(newTask(next, node, spec, scope, accounts));
        changed = true;
        void index;
      });
    }
  }
  return { state: next, changed };
}

export function linkLegacy(state, cases) {
  const next = structuredClone(state);
  const used = new Set(next.tasks.map((row) => row.sourceCaseId).filter(Boolean));
  for (const item of cases || []) {
    if (!item || !item.id || !item.p) continue;
    const sec = String(item.f?.sec || "");
    const candidates = next.tasks.filter((row) => row.sourceProc === item.p && !row.sourceCaseId && (!sec || !row.sec || row.sec === sec));
    const open = candidates[0];
    if (open) {
      open.sourceCaseId = item.id;
      used.add(item.id);
      continue;
    }
    if (used.has(item.id)) continue;
    if (!next.inbox.some((row) => row.caseId === item.id)) {
      next.inbox.push({ caseId: item.id, proc: item.p, reason: "对不上现有资料任务", at: Date.now() });
    }
  }
  return next;
}

function party(me, task) {
  if (!task || !me) return false;
  if (task.assigneeId === me.id || task.uploaderId === me.id || task.receiverId === me.id) return true;
  if (task.proxy && task.proxy.accountId === me.id) return true;
  return (task.reviewers || []).some((row) => row.accountId === me.id);
}

function currentReviewer(task) {
  const pending = (task.reviewers || []).find((row) => row.status !== "通过");
  return pending ? pending.accountId : "";
}

export function capsFor(me, task) {
  const role = me?.role_id || "";
  const admin = me?.is_admin === true || me?.isAdmin === true;
  const wide = admin || ["owner_leader", "owner_eng", "owner_arch", "owner_inv", "owner_qs", "owner_plan", "owner_mat", "owner_fin"].includes(role);
  const secRole = role.startsWith("sec_");
  const sectionOk = !task?.sec || !secRole || task.sec === "B";
  const levelOk = !task || task.level !== "限制" || wide || party(me, task);
  const orgOk = !task || wide || party(me, task) || task.submitRole === role || task.receiverRole === role || (task.reviewers || []).some((row) => row.roleId === role);
  const see = sectionOk && levelOk && orgOk;
  return {
    search: see,
    preview: see && (wide || party(me, task)),
    download: see && (admin || role === "owner_arch" || role === "owner_leader" || party(me, task)),
    export: (admin || role === "owner_arch" || role === "owner_leader") && sectionOk && levelOk,
    upload: !!(task && sectionOk && levelOk && (task.assigneeId === me.id || task.proxy?.accountId === me.id)),
    approve: !!(task && sectionOk && levelOk && currentReviewer(task) === me.id),
    sign: !!(task && sectionOk && levelOk && task.receiverId === me.id && task.receiverId !== task.uploaderId),
    assign: admin || role === "owner_leader" || role === "owner_eng" || role === "kean",
    confirm: admin || ["init_body", "startup_body", "handover_body", "board", "gm", "kean", "owner_inv", "owner_eng", "risk", "capital", "pmo", "branch"].includes(role),
  };
}

function sha256(url) {
  const raw = String(url || "");
  const comma = raw.indexOf(",");
  const body = comma >= 0 ? raw.slice(comma + 1) : raw;
  try {
    return createHash("sha256").update(Buffer.from(body, "base64")).digest("hex");
  } catch {
    return createHash("sha256").update(raw).digest("hex");
  }
}

function log(task, me, act, note, identity) {
  task.logs.push({
    at: Date.now(),
    act,
    note: String(note || "").slice(0, 500),
    accountId: me.id,
    name: me.display_name || "",
    roleId: me.role_id,
    identity: identity || me.display_name || "",
  });
}

function fail(message) {
  return { ok: false, message };
}

function currentVersion(task) {
  return [...(task.versions || [])].reverse().find((row) => !row.replaced && !row.voided) || null;
}

function reviewed(task) {
  return ["已审核", "待签收", "已签收"].includes(task.status) || (task.kind === "voucher" && task.status === "已回写");
}

function taskScopeOk(task, scope) {
  if (!scope || scope === "project") return true;
  if (scope.startsWith("unit:")) return !task.unitId || task.unitId === scope.slice(5);
  if (scope.startsWith("sec:")) return !task.sec || task.sec === scope.slice(4);
  return true;
}

function nodeById(id) {
  return NODES.find((node) => node.id === id) || null;
}

function unitName(state, id) {
  return state.units.find((row) => row.id === id)?.name || "";
}

function secName(state, id) {
  return state.sections.find((row) => row.id === id)?.name || "";
}

function place(state, task) {
  const unit = unitName(state, task.unitId);
  const sec = secName(state, task.sec);
  return [unit, sec].filter(Boolean).join(" · ") || state.project.name;
}

export function applyAct(state, me, body, accounts) {
  const next = structuredClone(state);
  const type = String(body?.type || "");
  const task = next.tasks.find((row) => row.id === body?.taskId);
  const caps = capsFor(me, task);
  if (type === "upload" || type === "submit" || type === "review" || type === "sign" || type === "filein" || type === "void" || type === "occur") {
    if (!task) return fail("没有这份资料");
  }
  if (type === "upload") {
    if (!caps.upload) return fail(task.assigneeId ? "不能代传。当前任务责任人不是你。" : "待分派");
    if (task.status === "未发生") return fail("还没登记发生");
    const name = String(body.name || "").trim();
    const url = String(body.url || "");
    if (!name || !url.startsWith("data:")) return fail("请上传文件");
    if (task.kind === "voucher" && !String(body.voucherNo || "").trim()) return fail("请回写凭证号");
    const version = {
      n: (task.versions.at(-1)?.n || 0) + 1,
      name,
      mime: String(body.mime || ""),
      url,
      sha256: sha256(url),
      by: me.id,
      byName: me.display_name || "",
      at: Date.now(),
      replaced: false,
      voided: false,
    };
    for (const row of task.versions) if (!row.voided) row.replaced = true;
    task.versions.push(version);
    task.uploaderId = me.id;
    task.uploaderName = me.display_name || "";
    if (body.voucherNo) task.voucherNo = String(body.voucherNo).slice(0, 80);
    task.returnReason = "";
    task.status = task.reviewers.some((row) => row.accountId) ? "待审核" : (task.receiverId ? "待签收" : (task.kind === "voucher" ? "已回写" : "已审核"));
    for (const row of task.reviewers) row.status = "";
    log(task, me, task.kind === "voucher" ? "回写凭证" : "上传", `${task.file} 第 ${version.n} 次提交`, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, version: version.n, sha256: version.sha256 } };
  }
  if (type === "review") {
    if (!caps.approve) return fail(currentReviewer(task) ? "这一步不是你审核" : "审核人待分派");
    const row = task.reviewers.find((item) => item.accountId === me.id && item.status !== "通过");
    if (!row) return fail("这一步不是你审核");
    const pass = body.pass === true;
    if (!pass && !String(body.note || "").trim()) return fail("请写退回原因");
    row.status = pass ? "通过" : "退回";
    row.at = Date.now();
    row.note = String(body.note || "").slice(0, 500);
    if (!pass) {
      task.status = "退回待改";
      task.returnReason = row.note;
      log(task, me, "退回", row.note, me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
    }
    const done = task.reviewMode === "conditional"
      ? task.reviewers.some((item) => item.status === "通过")
      : task.reviewers.every((item) => item.accountId && item.status === "通过");
    if (done) {
      task.status = task.receiverId ? "待签收" : "已审核";
      log(task, me, "审核通过", row.note, me.display_name || "");
    } else {
      log(task, me, "审核通过", "下一位继续", me.display_name || "");
    }
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "sign") {
    if (!task.receiverId) return fail("接收人待分派");
    if (me.id !== task.receiverId) return fail("指定接收人才能签收");
    if (task.uploaderId && me.id === task.uploaderId) return fail("接收签收不能由提交人办理");
    if (task.assigneeId && me.id === task.assigneeId && task.uploaderId === me.id) return fail("接收签收不能由提交人办理");
    if (task.status !== "待签收") return fail("还不能签收");
    const ver = currentVersion(task);
    if (!ver) return fail("没有可签收的版本");
    task.status = "已签收";
    task.signed = { by: me.id, name: me.display_name || "", at: Date.now(), version: ver.n, sha256: ver.sha256 };
    log(task, me, "签收", `第 ${ver.n} 次提交`, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "filein") {
    if (![me.role_id, ""].includes("owner_arch") && me.role_id !== "owner_arch" && me.is_admin !== true) return fail("档案室办理入卷");
    if (me.role_id !== "owner_arch" && me.is_admin !== true) return fail("档案室办理入卷");
    if (task.filing !== "要归档") return fail(task.filing === TBD ? "归档要求待确认" : "这份不入卷");
    if (!reviewed(task) && task.status !== "已签收") return fail("资料还没审核");
    const vol = String(body.vol || "").trim();
    if (!vol) return fail("请填写案卷号");
    const ver = currentVersion(task);
    task.filed = { vol, by: me.id, name: me.display_name || "", at: Date.now(), version: ver?.n || 0 };
    log(task, me, "入卷", vol, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, filed: task.filed } };
  }
  if (type === "occur") {
    if (!caps.upload && !caps.assign) return fail("不能登记");
    if (task.status !== "未发生") return fail("已经在办");
    task.status = task.assigneeId ? "待提交" : "待分派";
    log(task, me, "登记发生", "", me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "assign" || type === "transfer" || type === "proxy" || type === "leave") {
    if (!capsFor(me, task).assign) return fail("不能分派");
    if (!task) return fail("没有这份资料");
    const who = (accounts || []).find((row) => row.id === body.accountId && row.disabled !== true);
    if (!who) return fail("没有这个人");
    const slot = body.slot === "review" ? "review" : body.slot === "receive" ? "receive" : "submit";
    const previous = slot === "receive" ? task.receiverName : slot === "review" ? (task.reviewers[0]?.name || "") : task.assigneeName;
    if (slot === "receive") {
      if (who.id === task.uploaderId || who.id === task.assigneeId) return fail("接收人不能是提交人");
      task.receiverId = who.id;
      task.receiverName = who.display_name || "";
      task.receiverRole = who.role_id;
    } else if (slot === "review") {
      if (!task.reviewers.length) task.reviewers.push({ accountId: "", name: "", roleId: who.role_id, order: 1, mode: task.reviewMode, status: "", at: 0, note: "", post: TBD });
      task.reviewers[0].accountId = who.id;
      task.reviewers[0].name = who.display_name || "";
      task.reviewers[0].roleId = who.role_id;
      task.reviewers[0].post = TBD;
    } else {
      task.assigneeId = who.id;
      task.assigneeName = who.display_name || "";
      task.submitRole = who.role_id;
      if (task.status === "待分派") task.status = "待提交";
    }
    if (type === "proxy") {
      task.proxy = { accountId: who.id, name: who.display_name || "", forId: me.id, forName: previous, at: Date.now() };
    }
    log(task, me, type === "leave" ? "离岗交接" : type === "proxy" ? "代办" : type === "transfer" ? "转派" : "分派", `${previous || "待分派"} → ${who.display_name || ""}`, previous || "待分派");
    return { ok: true, state: next, result: { taskId: task.id } };
  }
  if (type === "confirm") {
    if (!capsFor(me, null).confirm) return fail("不能确认节点");
    const node = nodeById(body.nodeId);
    if (!node) return fail("没有这个节点");
    if (node.release === TBD || !node.confirmRole) return fail("放行条件待确认，不能确认");
    if (me.role_id !== node.confirmRole) return fail("节点确认人不是这个岗位");
    if ((node.needs || []).some((id) => !next.confirms.some((row) => row.nodeId === id))) return fail("前置节点还没有确认");
    const rows = next.tasks.filter((row) => row.nodeId === node.id && row.unitId === (body.unitId || "") && row.sec === (body.sec || ""));
    if (rows.some((row) => row.must === "必交" && !reviewed(row) && row.status !== "已签收")) return fail("缺件不能确认");
    if (rows.some((row) => row.must === "条件适用" && row.status !== "未发生" && !reviewed(row) && row.status !== "已签收")) return fail("已发生的资料还没办完");
    if (rows.some((row) => row.must === TBD)) return fail("待确认事项不能当成已经允许");
    if (rows.some((row) => row.filing === "要归档" && (reviewed(row) || row.status === "已签收") && !row.filed)) return fail("还有待归档，不能确认");
    const versions = rows.filter((row) => row.must === "必交").map((row) => ({ taskId: row.id, n: currentVersion(row)?.n || 0 }));
    const key = [node.id, body.unitId || "", body.sec || "", ...versions.map((row) => `${row.taskId}:${row.n}`).sort()].join("|");
    const prev = next.confirms.find((row) => row.key === key);
    if (prev) return { ok: true, state: next, result: prev, replay: true };
    const record = {
      id: `NC-${next.confirms.length + 1}`,
      key,
      nodeId: node.id,
      unitId: body.unitId || "",
      sec: body.sec || "",
      by: me.id,
      name: me.display_name || "",
      at: Date.now(),
      versions,
    };
    next.confirms.push(record);
    return { ok: true, state: next, result: record };
  }
  if (type === "waiver") {
    if (!capsFor(me, null).confirm) return fail("不能登记");
    const basis = String(body.basis || "").trim();
    if (!basis || !body.ownerId || !body.due) return fail("要有依据、责任人和期限");
    const row = {
      id: `W-${next.waivers.length + 1}`,
      taskId: body.taskId || "",
      nodeId: body.nodeId || "",
      basis,
      approverId: me.id,
      approverName: me.display_name || "",
      ownerId: body.ownerId,
      due: String(body.due),
      closed: false,
      at: Date.now(),
    };
    next.waivers.push(row);
    return { ok: true, state: next, result: row };
  }
  if (type === "void") {
    if (!caps.assign && me.role_id !== "owner_arch") return fail("不能作废");
    const ver = task.versions.find((row) => row.n === Number(body.version));
    if (!ver) return fail("没有这个版本");
    const reason = String(body.reason || "").trim();
    if (!reason) return fail("请写明原因");
    ver.voided = true;
    const affected = [task.nodeId];
    next.voids.push({ taskId: task.id, version: ver.n, reason, by: me.id, name: me.display_name || "", at: Date.now(), affected });
    log(task, me, "作废", reason, me.display_name || "");
    return { ok: true, state: next, result: { affected } };
  }
  if (type === "batch") {
    if (!caps.upload && !caps.assign) return fail("不能组批");
    const ids = Array.isArray(body.taskIds) ? body.taskIds : [];
    const items = [];
    for (const id of ids) {
      const row = next.tasks.find((item) => item.id === id);
      if (!row) return fail("清单里有不存在的资料");
      const ver = currentVersion(row);
      if (!ver) return fail(`${row.file}还没有版本`);
      items.push({
        taskId: row.id,
        file: row.file,
        version: ver.n,
        sha256: ver.sha256,
        archiveNo: String(body.archiveNo || "").trim(),
        volume: String(body.volume || "").trim(),
        fileNo: row.id,
      });
    }
    if (!items.length) return fail("批次是空的");
    if (items.some((item) => !item.archiveNo || !item.volume)) return fail("要有档号和案卷目录");
    const receiverId = String(body.receiverId || "");
    if (!receiverId) return fail("接收人待分派");
    next.seq += 1;
    const batch = {
      id: `B-${next.seq}`,
      items,
      receiverId,
      status: "待签收",
      supplementOf: String(body.supplementOf || ""),
      returns: [],
      at: Date.now(),
    };
    next.batches.push(batch);
    return { ok: true, state: next, result: batch };
  }
  if (type === "batchSign") {
    const batch = next.batches.find((row) => row.id === body.batchId);
    if (!batch) return fail("没有这个批次");
    if (me.id !== batch.receiverId) return fail("指定接收人才能签收");
    const rejectIds = new Set(Array.isArray(body.reject) ? body.reject.map((row) => row.taskId) : []);
    if (rejectIds.size && ![...rejectIds].every((id) => batch.items.some((item) => item.taskId === id))) return fail("退回的不在这个批次里");
    if (rejectIds.size && (!String(body.reason || "").trim())) return fail("请写退回原因");
    if (rejectIds.size && rejectIds.size < batch.items.length) {
      batch.status = "部分退回";
      batch.returns = [...rejectIds].map((id) => ({ taskId: id, reason: String(body.reason || "") }));
    } else if (rejectIds.size === batch.items.length) {
      batch.status = "已退回";
      batch.returns = [...rejectIds].map((id) => ({ taskId: id, reason: String(body.reason || "") }));
    } else {
      batch.status = "已签收";
      batch.signed = { by: me.id, name: me.display_name || "", at: Date.now() };
    }
    return { ok: true, state: next, result: batch };
  }
  if (type === "grant") {
    if (!capsFor(me, null).assign) return fail("不能改授权");
    const row = {
      accountId: String(body.accountId || ""),
      search: body.search === true,
      preview: body.preview === true,
      download: body.download === true,
      export: body.export === true,
      upload: body.upload === true,
      approve: body.approve === true,
    };
    next.grants = next.grants.filter((item) => item.accountId !== row.accountId);
    next.grants.push(row);
    return { ok: true, state: next, result: row };
  }
  return fail("没有这个动作");
}

function planLine(plans, scopeLabel) {
  const approved = (plans || []).map((row) => row.effective).filter(Boolean);
  if (!approved.length) return { text: "没有批准计划", date: "", gap: "" };
  const hit = approved.find((row) => scopeLabel.includes(row.unit) || scopeLabel.includes(row.sec)) || approved[0];
  return { text: "已批准", date: hit.nodes?.[0]?.approved || "", gap: "完成只认节点确认，计划日期不算完成" };
}

function queueRow(state, task) {
  const ver = currentVersion(task);
  return {
    id: task.id,
    action: task.action,
    file: task.file,
    unit: place(state, task),
    owner: task.assigneeName || "待分派",
    due: task.due ? bj(task.due) : "没有截止",
    version: ver ? `第 ${ver.n} 次提交` : "还没有提交",
    status: task.status,
    overdue: !!(task.due && task.due < Date.now() && !reviewed(task) && task.status !== "已签收"),
  };
}

export function bj(ts) {
  if (!ts) return "";
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function publicTask(state, me, task) {
  const caps = capsFor(me, task);
  const ver = currentVersion(task);
  const node = nodeById(task.nodeId);
  return {
    id: task.id,
    nodeId: task.nodeId,
    node: node?.name || "",
    stage: STAGES.find((row) => row.id === node?.stage)?.name || "",
    unit: place(state, task),
    unitId: task.unitId,
    sec: task.sec,
    action: task.action,
    file: task.file,
    must: task.must,
    org: task.org,
    post: task.post,
    assignee: task.assigneeName || "待分派",
    assigneeId: task.assigneeId,
    uploader: task.uploaderName || "",
    reviewer: task.reviewers?.[0]?.name || (task.reviewers?.length ? "待分派" : ""),
    reviewerPost: task.reviewers?.length ? TBD : "",
    receiver: task.receiverRole ? (task.receiverName || "待分派") : "",
    status: task.status,
    filing: task.filing === "要归档" ? (task.filed ? "已入卷" : "待归档") : (task.filing === TBD ? "归档要求待确认" : ""),
    filed: task.filed ? { vol: task.filed.vol, at: bj(task.filed.at), version: task.filed.version } : null,
    signed: task.signed ? { name: task.signed.name, at: bj(task.signed.at), version: task.signed.version } : null,
    seal: task.seal,
    handTo: task.handTo,
    returnReason: task.returnReason || "",
    version: ver ? { n: ver.n, name: ver.name, sha256: ver.sha256, at: bj(ver.at), url: caps.preview ? ver.url : "" } : null,
    versions: (task.versions || []).map((row) => ({ n: row.n, name: row.name, sha256: row.sha256, at: bj(row.at), replaced: row.replaced, voided: !!row.voided })),
    sourceCaseId: task.sourceCaseId || "",
    voucherNo: task.voucherNo || "",
    template: "待配置",
    due: task.due ? bj(task.due) : "没有截止",
    caps,
    logs: (task.logs || []).map((row) => ({ at: bj(row.at), act: row.act, note: row.note, name: row.name, identity: row.identity })),
    release: node?.release || TBD,
  };
}

function nodeState(state, node, scope) {
  const rows = state.tasks.filter((task) => task.nodeId === node.id && taskScopeOk(task, scope));
  const confirmed = state.confirms.some((row) => row.nodeId === node.id && taskScopeOk({ unitId: row.unitId, sec: row.sec }, scope));
  if (confirmed) return "已完成";
  if (node.id === "st-bt") return "等前置";
  const live = rows.some((task) => task.status !== "未发生" && task.status !== "待提交" && task.status !== "待分派");
  return live ? "进行中" : "未开始";
}

export function viewDesk(state, me, plans, scope) {
  const chosen = scope || "project";
  const visible = state.tasks.filter((task) => capsFor(me, task).search && taskScopeOk(task, chosen));
  const required = visible.filter((task) => task.must === "必交" && task.status !== "未发生");
  const ready = required.filter((task) => reviewed(task) || task.status === "已签收");
  const nodes = NODES.map((node) => ({
    id: node.id,
    stage: node.stage,
    name: node.name,
    parallel: node.parallel,
    order: node.order,
    state: nodeState(state, node, chosen),
    release: node.release,
  }));
  const current = nodes.find((node) => node.state === "进行中") || nodes.find((node) => node.state === "未开始") || nodes[0];
  const next = nodes.find((node) => node.order > (current?.order || 0) && node.state !== "已完成") || null;
  const mine = {
    submit: visible.filter((task) => (task.assigneeId === me.id || task.proxy?.accountId === me.id) && (task.status === "待提交" || task.status === "待分派")).map((task) => task.id),
    returned: visible.filter((task) => task.assigneeId === me.id && task.status === "退回待改").map((task) => task.id),
    review: visible.filter((task) => currentReviewer(task) === me.id && task.status === "待审核").map((task) => task.id),
    sign: visible.filter((task) => task.receiverId === me.id && task.status === "待签收").map((task) => task.id),
  };
  const scopes = [
    { id: "project", label: state.project.name },
    ...state.units.map((unit) => ({ id: `unit:${unit.id}`, label: unit.name })),
    ...state.sections.map((sec) => ({ id: `sec:${sec.id}`, label: sec.name })),
  ];
  return {
    rev: state.rev || 0,
    project: state.project,
    scope: chosen,
    scopes,
    me: { id: me.id, name: me.display_name || "", roleId: me.role_id },
    home: {
      current: current?.id || "",
      next: next?.id || "",
      stages: STAGES.map((stage) => ({
        ...stage,
        nodes: nodes.filter((node) => node.stage === stage.id),
      })),
      progress: {
        plan: planLine(plans, scopes.find((row) => row.id === chosen)?.label || ""),
        archive: { num: ready.length, den: required.length, pending: visible.filter((task) => task.must === TBD).length },
        confirm: {
          num: state.confirms.filter((row) => visible.some((task) => task.nodeId === row.nodeId)).length,
          den: new Set(visible.map((task) => task.nodeId)).size,
        },
      },
      counts: {
        uploaded: visible.filter((task) => task.versions?.length).length,
        review: visible.filter((task) => task.status === "待审核").length,
        confirmed: visible.filter((task) => reviewed(task) || task.status === "已签收" || task.status === "已回写").length,
      },
      mine,
    },
    queues: {
      missing: visible.filter((task) => task.must === "必交" && !reviewed(task) && task.status !== "已签收" && task.status !== "未发生").map((task) => queueRow(state, task)),
      returned: visible.filter((task) => task.status === "退回待改").map((task) => queueRow(state, task)),
      overdue: visible.filter((task) => task.due && task.due < Date.now() && !reviewed(task)).map((task) => queueRow(state, task)),
      unassigned: visible.filter((task) => !task.assigneeId || task.status === "待分派" || (task.reviewers || []).some((row) => row.roleId && !row.accountId) || (task.receiverRole && !task.receiverId)).map((task) => queueRow(state, task)),
    },
    tasks: visible.map((task) => publicTask(state, me, task)),
    batches: (state.batches || []).filter((batch) => batch.receiverId === me.id || capsFor(me, null).assign).map((batch) => ({
      ...batch,
      items: batch.items.map((item) => ({ ...item })),
    })),
    inbox: capsFor(me, null).assign || me.role_id === "owner_arch" ? state.inbox : [],
    confirms: state.confirms,
    voids: state.voids,
  };
}

const ROLE_LABEL = {
  owner_inv: "投发部门", kean: "科安部", owner_eng: "工程部", risk: "风险部", owner_fin: "财务部", capital: "资本部",
  purchase: "采购部", strategy: "战略部", market: "营销部", gm_office: "综合办", hr: "人力部", digital: "数科部",
  audit: "审计部", branch: "分公司", init_body: "立项决策机构", startup_body: "工程启动决策机构", handover_body: "移交生产决策机构",
  board: "总办会", gm: "总经理", pmo: "项目部", owner_leader: "分管领导", design: "设计院",
};

export function matrixRows() {
  const rows = [];
  for (const node of NODES) {
    const stage = STAGES.find((item) => item.id === node.stage)?.name || "";
    for (const spec of node.tasks) {
      const reviewers = spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : []);
      const review = reviewers.length ? reviewers.map((id) => ROLE_LABEL[id] || id).join(spec.reviewMode === "parallel" ? "、" : " → ") : (spec.kind === "voucher" ? "外部完成，只回写凭证" : "不设会签");
      rows.push({
        stage,
        node: node.name,
        file: spec.file,
        submit: `${spec.org}／${spec.post}`,
        review,
        confirmer: node.confirmRole ? (ROLE_LABEL[node.confirmRole] || node.confirmRole) : TBD,
        receiver: spec.receiverRole ? (ROLE_LABEL[spec.receiverRole] || spec.handTo) : "无",
        release: spec.must === TBD || node.release === TBD ? "待确认，不能当成已经允许" : "必交审核或签收后才能确认节点；条件适用未发生不挡",
        source: spec.sourceNote || "",
        projectType: /风电|光伏|火电没有|火电连续|图4-1没有|手册已读页没有|只写了节点名/.test(spec.sourceNote || "") ? "火电新建。手册该条按风电、光伏或未写细目" : "自开发、合作开发；火电参照流程分册印刷页1-111",
        range: node.scope === "project" ? "项目 1 份" : node.scope === "unit" ? "每台机组 1 份" : "每个标段 1 份",
        must: spec.must,
      });
    }
  }
  return rows;
}
