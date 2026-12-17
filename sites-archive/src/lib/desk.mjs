import {byMaterial} from "./materials.mjs";
import {chain,hasMandate,validReceipt,manifest,cleanVolume,quality,trialRecord,volumeCode,projectCode} from "./controls.mjs";
import {formats,cleanFields} from "./formats.mjs";
import { createHash } from "node:crypto";
import { NODES, PROJECT, STAGES, TBD, catalogFromHandbook } from "./handbook.mjs";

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
    assignments: [],
    seq: 100,
  };
}

function person(accounts, role) {
  if (!role) return null;
  return (accounts || []).find((row) => row.role_id === role && row.disabled !== true) || null;
}

function boundPerson(state, accounts, roleId, post) {
  if (!Array.isArray(state.grants)) state.grants = [];
  const grant = state.grants.find((row) => row.roleId === roleId && row.post === post);
  if (grant) {
    const pinned = (accounts || []).find((row) => row.id === grant.accountId && row.disabled !== true);
    if (pinned?.role_id===roleId) return pinned;
  }
  const person = personFor(state, accounts, roleId, "");
  if (person && !state.grants.some((row) => row.roleId === roleId && row.post === post)) {
    state.grants.push({ roleId, post, accountId: person.id });
  }
  return person;
}

function currentStep(task) {
  return (task?.steps || []).find((row) => row.status !== "完成") || null;
}

function statusForStep(step) {
  if (!step) return "已审核";
  if (step.kind === "upload" || step.kind === "start") return "待提交";
  if (step.kind === "sign") return "待签收";
  if (step.kind === "filein") return "已审核";
  return "待审核";
}

function finishStep(task, me) {
  const step = currentStep(task);
  if (step) {
    step.status = "完成";
    step.at = Date.now();
    step.by = me.id;
  }
  const next = currentStep(task);
  task.returnTo = null;
  task.returnReason = "";
  task.returnKind = "";
  if (!next) {
    task.status = task.filed ? "已签收" : "已审核";
    if (task.lockOnDone) task.locked = true;
    return;
  }
  task.assigneeId = next.accountId || "";
  task.assigneeName = next.name || "";
  task.status = next.accountId ? statusForStep(next) : "待分派";
}

function installCloseout(state, task, spec, accounts) {
  const flow = spec.closeout;
  if (!flow) return false;
  const wanted = flow.steps.map((row) => `${row.post}:${row.kind}`).join("|");
  const have = (task.steps || []).map((row) => `${row.post}:${row.kind}`).join("|");
  const started = (task.steps || []).some((row) => row.status);
  let changed = false;
  if ((!started && (task.hostPost !== flow.hostPost || have !== wanted)) || !task.steps) {
    task.steps = flow.steps.map((row, index) => {
      const person = boundPerson(state, accounts, row.roleId, row.post);
      return { order: index + 1, post: row.post, roleId: row.roleId, kind: row.kind, title: row.title, accountId: person?.id || "", name: person?.display_name || "", status: "", at: 0, by: "" };
    });
    const host = boundPerson(state, accounts, flow.hostRole, flow.hostPost);
    task.hostPost = flow.hostPost;
    task.hostRole = flow.hostRole;
    task.hostId = host?.id || "";
    task.hostName = host?.display_name || "";
    task.doneText = flow.done || "";
    task.lockOnDone = flow.lock === true;
    task.must = spec.must || "必交";
    task.org = flow.hostPost;
    task.post = flow.hostPost;
    task.filing = spec.filing || "不归档";
    task.reviewers = [];
    task.reviewMode = "serial";
    task.exempt = false;
    task.kind = spec.kind || "file";
    const first = task.steps[0];
    task.submitRole = first?.roleId || "";
    task.assigneeId = first?.accountId || "";
    task.assigneeName = first?.name || "";
    if (task.opened && ["未开放", "待分派", "待确认"].includes(task.status) && !task.versions?.length) {
      task.status = first?.accountId ? statusForStep(first) : "待分派";
    }
    changed = true;
  } else {
    for (const row of task.steps || []) {
      if (!row.accountId) {
        const person = boundPerson(state, accounts, row.roleId, row.post);
        if (person) {
          row.accountId = person.id;
          row.name = person.display_name || "";
          changed = true;
        }
      }
    }
    if (!task.hostId) {
      const host = boundPerson(state, accounts, flow.hostRole, flow.hostPost);
      if (host) {
        task.hostId = host.id;
        task.hostName = host.display_name || "";
        changed = true;
      }
    }
  }
  const pending=currentStep(task);
  if(pending?.accountId && task.status==="待分派"){
    task.assigneeId=pending.accountId; task.assigneeName=pending.name; task.status=statusForStep(pending); changed=true;
  }
  if (attributeCloseout(task)) changed = true;
  return changed;
}

function attributeCloseout(task) {
  if (!task.steps?.length || !task.versions?.length) return false;
  let changed = false;
  const uploads = task.steps.filter((row) => row.kind === "upload");
  for (const version of task.versions) {
    if (version.stepOrder) continue;
    const hits = uploads.filter((row) => row.accountId && row.accountId === version.by);
    if (hits.length !== 1) continue;
    version.stepOrder = hits[0].order;
    version.stepPost = hits[0].post;
    version.stepTitle = hits[0].title;
    changed = true;
  }
  const latest = new Map();
  for (const version of task.versions) {
    if (version.voided || !version.stepOrder) continue;
    const prev = latest.get(version.stepOrder);
    if (!prev || version.n > prev.n) latest.set(version.stepOrder, version);
  }
  for (const version of task.versions) {
    if (version.voided || !version.stepOrder) continue;
    const keep = latest.get(version.stepOrder) === version;
    if (version.replaced !== !keep) {
      version.replaced = !keep;
      changed = true;
    }
  }
  const first = uploads[0];
  const firstVer = first && task.versions.find((row) => !row.voided && row.stepOrder === first.order && !row.replaced);
  if (firstVer && (task.uploaderId !== firstVer.by || task.uploaderName !== (firstVer.byName || ""))) {
    task.uploaderId = firstVer.by || "";
    task.uploaderName = firstVer.byName || first.name || "";
    changed = true;
  }
  return changed;
}

function personFor(state, accounts, role, sec) {
  const rows = (accounts || []).filter((row) => row.role_id === role && row.disabled !== true);
  if (!rows.length) return null;
  if (!sec) return rows[0];
  const mine = (state.assignments || []).filter((row) => row.sec === sec).map((row) => row.accountId);
  const scoped = rows.find((row) => mine.includes(row.id));
  if (scoped) return scoped;
  return rows.find((row) => {
    const owned = (state.assignments || []).filter((item) => item.accountId === row.id && item.sec);
    return (!owned.length && (!role.startsWith("sec_") || sec==="B")) || owned.some((item) => item.sec === sec);
  }) || null;
}

function startsOpen(node) {
  return node.stage === STAGES[0].id;
}

function settled(t) {
  return !!currentVersion(t) && reviewed(t) && !currentStep(t) && t.status!=="待签收" &&
    (!t.receiverRole || t.status==="已签收") && (t.filing!=="要归档" || effectiveFiling(t));
}

function repeatable(t,me){
 if(!t||t.material||!settled(t))return false
 return (["sup-report","sup-record"].includes(t.nodeId)&&(me.is_admin||me.role_id==="sup_eng"))||
 (["bd-change","bd-fix","bd-accept","bd-stage","bd-box","bd-draw"].includes(t.nodeId)&&(me.is_admin||me.id===t.assigneeId))
}
function trialTask(t){return t?.nodeId==="cm-run"&&t.file==="试运记录"}
function passed(t){
 if(!trialTask(t))return true
 const v=currentVersion(t)
 return !!(v&&v.by!==t.trialPlan?.by&&trialRecord(v.trial,t.trialPlan))
}
function pendingLegacy(t){
 const f=t?.legacyFiling,v=t&&currentVersion(t)
 return !t?.filed&&f&&v&&v.n===f.version&&v.sha256===f.sha256?f:null
}
function sameTransfer(row,item,ver){
 if(item.taskId!==row.id||item.version!==ver.n)return false
 const old=row.legacyFiling
 // A receipt for a pre-XM filing does not cover the new inventory entry.
 return !(old&&row.filed?.scheme==="XM"&&!item.operational&&item.itemNo==null&&
   old.version===ver.n&&old.sha256===item.sha256&&old.archiveNo===item.archiveNo&&old.vol===item.volume)
}
function validFiled(s,t){
 return !!(effectiveFiling(t)&&t.filed.meta?.checked&&t.filed.scheme==="XM"&&!t.correction&&passed(t)&&!blockers(s,t).length&&settled(t))
}
function blockers(s,t) {
 if(!t||nodeById(t.nodeId)?.stage!=="execute")return []
 const missing=[]
 const visited=new Set()
 function requireNode(id){
 if(visited.has(id))return
 visited.add(id)
 const n=nodeById(id)
 const rows=s.tasks.filter(r=>r.nodeId===id&&(!t.unitId||!r.unitId||r.unitId===t.unitId))
 if(!rows.length)missing.push(n.name)
 for(const r of rows){
 if(r.must==="不适用"&&id==="cl-settle")continue
 if(!settled(r)||r.correction||id==="cm-run"&&(!passed(r)||r.must!=="必交")||
 (stageGate(n)&&!needMet(s.confirms,id,r.unitId,r.sec))){
 missing.push((r.unitId?unitName(s,r.unitId)+" · ":"")+r.file)
 }
 }
 for(const p of chain[id]||[])requireNode(p)
 }
 for(const id of chain[t.nodeId]||[])requireNode(id)
 if(/^cm-(ready|grid|run|prod|check|sign)$|^cl-(accept|volume|final)$/.test(t.nodeId)){
 for(const r of s.tasks)if(["bd-change","bd-fix","bd-stage","bd-accept"].includes(r.nodeId)&&(!t.unitId||r.unitId===t.unitId)&&!["未发生","不适用","未开放"].includes(r.status)&&!settled(r))missing.push(r.file)
 }
 return [...new Set(missing)]
}
function delivery(s,rows=s.tasks){
 const required=rows.filter(t=>t.filing==="要归档"&&t.must!=="不适用"&&(t.must==="必交"||!["未发生","未开放"].includes(t.status)))
 const filed=required.filter(t=>validFiled(s,t))
 const received=filed.filter(t=>validReceipt(s,t)).length
 return {expected:required.length,filed:filed.length,received,outstanding:required.length-received}
}
function protectedStep(t){return ["cl-accept","cl-final"].includes(t?.nodeId)}
function allowDecision(t,me){
 return !protectedStep(t)||currentStep(t)?.kind!=="confirm"||
 (!me.is_admin&&hasMandate(t,me.id)&&me.role_id==="project_lead"&&!t.versions.some(v=>v.by===me.id))
}
function stageComplete(state, stage) {
  if(stage.id==="execute"){
    const d=delivery(state)
    if(STAGES.slice(0,-1).some(st=>!stageComplete(state,st))||!d.expected||d.outstanding||state.inbox.some(i=>i.batchId&&i.version&&!i.ackAt)||state.tasks.some(t=>t.correction||blockers(state,t).length||
      (protectedStep(t)&&!t.steps?.some(r=>r.kind==="confirm"&&r.by&&r.by===t.mandate?.id&&r.at<=t.mandate.until&&r.at>=t.mandate.from&&!t.versions.some(v=>v.by===r.by)))))return false
  }
  const gates = NODES.filter(n=>n.stage===stage.id && stageGate(n));
  const rows = state.tasks.filter(t=>nodeById(t.nodeId)?.stage===stage.id);
  if(rows.some(t=>t.must==="条件适用"&&t.status!=="未发生"&&t.status!=="未开放"&&nodeById(t.nodeId)?.confirmRole&&!needMet(state.confirms,t.nodeId,t.unitId,t.sec))) return false;
  if (rows.some(t=>t.must===TBD || (t.must==="条件适用" && t.status!=="未发生" && t.status!=="未开放" && !settled(t)) || (t.must==="必交" && !settled(t)))) return false;
  return gates.length > 0 && gates.every(n=>scopeRows(state,n).every(sc=>needMet(state.confirms,n.id,sc.unitId,sc.sec)));
}

function scopeRows(state, node) {
  if (node.scope === "project") return [{ unitId: "", sec: "" }];
  if (node.scope === "unit") return state.units.map((unit) => ({ unitId: unit.id, sec: "" }));
  return state.sections.map((sec) => ({ unitId: sec.unitId, sec: sec.id }));
}

function newTask(state, node, spec, scope, accounts) {
  state.seq += 1;
  const submitter = personFor(state, accounts, spec.submitRole, scope.sec);
  const receiver = personFor(state, accounts, spec.receiverRole, scope.sec);
  const roles = spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : []);
  const reviewers = roles.map((roleId, index) => {
    const reviewer = personFor(state, accounts, roleId, scope.sec);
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
  const opened = startsOpen(node);
  const occur = spec.occur || "always";
  const assigneeId = submitter?.id || "";
  const status = !opened ? "未开放" : occur === "when" ? "未发生" : assigneeId ? "待提交" : "待分派";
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
    assigneeId,
    assigneeName: submitter?.display_name || "",
    uploaderId: "",
    uploaderName: "",
    reviewMode: spec.reviewMode || "serial",
    reviewers,
    receiverId: receiver?.id || "",
    receiverName: receiver?.display_name || "",
    receiverRole: spec.receiverRole || "",
    status,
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
    specKey: spec.key || "",
    returns: [],
    returnTo: null,
    returnKind: "",
    needsReviewer: false,
    exempt: spec.exempt === true,
    occur,
    opened,
    openedBy: "",
  };
}

// Keep the original evidence. An old signature is not approval under a new scheme.
export function reconcileLegacy(s){
 let changed=false
 for(const t of s.tasks){
   const old=t.filed&&t.filed.scheme!=="XM"
   if(old){
     t.legacyFiling=t.filed;t.filed=null;t.archiveNo="";t.volume=""
     const fileStep=t.steps?.find(r=>r.kind==="filein")
     if(fileStep){
       t.legacySteps=structuredClone(t.steps)
       const restart=protectedStep(t)&&!t.mandate
       for(const r of t.steps)if(restart||r===fileStep)Object.assign(r,{status:"",at:0,by:""})
       const st=currentStep(t)
       t.locked=false;t.status=restart?"待提交":"已审核";t.assigneeId=st?.accountId||"";t.assigneeName=st?.name||""
     }
     changed=true
   }
   if(trialTask(t)){
     if(t.must!=="必交"||t.filing!=="要归档"){t.must="必交";t.filing="要归档";delete t.decision;changed=true}
     if(t.versions.length&&!passed(t)&&t.status!=="退回待改"){
       t.status="退回待改";t.returnReason="请按批准方案重新核验试运记录";t.signed=null;t.locked=false
       for(const r of t.reviewers||[])Object.assign(r,{status:"",at:0,note:""})
       changed=true
     }
   }
   if(old||trialTask(t)&&t.status==="退回待改"){
     for(const c of s.confirms||[])if(!c.needsReview&&c.nodeId===t.nodeId&&inConfirmedScope(t,c.unitId,c.sec)){c.needsReview=true;changed=true}
   }
 }
 return changed
}
export function ensureCatalog(state, accounts) {
  accounts=accounts.filter(a=>!a.is_admin)
  const next = state && Array.isArray(state.tasks) ? structuredClone(state) : emptyDesk();
  if (!next.project) next.project = PROJECT;
  if (!Array.isArray(next.inbox)) next.inbox = [];
  if (!Array.isArray(next.confirms)) next.confirms = [];
  if (!Array.isArray(next.waivers)) next.waivers = [];
  if (!Array.isArray(next.batches)) next.batches = [];
  if (!Array.isArray(next.voids)) next.voids = [];
  if (!Array.isArray(next.grants)) next.grants = [];
  if (!Array.isArray(next.assignments)) next.assignments = [];
  let changed = !state || !Array.isArray(state.tasks) || !Array.isArray(state.catalog) || !state.catalog.length;
  if(reconcileLegacy(next))changed=true
  if (next.project.name === "2×660MW 新建工程") {
    next.project = { ...next.project, name: PROJECT.name, type: PROJECT.type };
    changed = true;
  }
  if (!Array.isArray(next.catalog) || !next.catalog.length) {
    next.catalog = catalogFromHandbook();
    changed = true;
  }
  for(const fresh of catalogFromHandbook()){
    const prior=next.catalog.find(n=>n.id===fresh.id);
    if(!prior){next.catalog.push(fresh); changed=true;}
    else if(["cm-run","cl-final","cl-accept"].includes(fresh.id)&&(prior.release!==fresh.release||prior.confirmRole!==fresh.confirmRole||prior.tasks.length!==fresh.tasks.length||prior.tasks[0].closeout?.steps.some(r=>r.kind==="confirm"&&r.roleId!=="project_lead"))){
      Object.assign(prior,fresh);changed=true
    }
    else if(fresh.id==="st-minutes" && prior.tasks[0].receiverRole!=="project_lead"){
      prior.tasks=fresh.tasks;changed=true;
    }
  }
  const nodes = next.catalog.length ? next.catalog : NODES;
  for (const node of nodes) {
    const fresh = NODES.find((item) => item.id === node.id);
    if (fresh && (node.stage !== fresh.stage || node.name !== fresh.name)) {
      node.stage = fresh.stage;
      node.name = fresh.name;
      changed = true;
    }
    for (const scope of scopeRows(next, node)) {
      node.tasks.forEach((spec, index) => {
        const key = spec.key || `${node.id}:${index}`;
        const hit = next.tasks.find((row) => row.specKey === key && row.unitId === scope.unitId && row.sec === scope.sec)
          || next.tasks.find((row) => !row.specKey && row.nodeId === node.id && row.unitId === scope.unitId && row.sec === scope.sec && row.file === spec.file)
          || (spec.closeout ? next.tasks.find((row) => row.file === spec.file && row.unitId === scope.unitId && row.sec === scope.sec) : null);
        if (hit) {
          if(node.id==="cm-run"&&(hit.must!=="必交"||hit.filing!=="要归档")){
            hit.must="必交";hit.filing="要归档";delete hit.decision
            if(!hit.versions.length)hit.status=hit.opened?"待分派":"未开放"
            changed=true
          }
          if(node.id==="st-minutes" && hit.receiverRole!=="project_lead"){
            if(hit.versions.length) return;
            hit.receiverRole="project_lead"; hit.receiverId=""; hit.receiverName="";hit.reviewMode="parallel";changed=true;
          }
          if(hit.route){
            spec={...spec,reviewRoles:hit.reviewers.map(r=>r.roleId),reviewMode:hit.reviewMode,submitRole:hit.submitRole,exempt:hit.exempt};
          }
          if (hit.decision) {
            if (!hit.decision.required) return;
            spec={...spec,submitRole:hit.submitRole,reviewRoles:hit.reviewers.map(r=>r.roleId)};
          }
          if (spec.closeout) {
            hit.nodeId = node.id;
            hit.specKey = key;
            hit.file = spec.file;
            hit.action = spec.action || hit.action;
            if (spec.sourceNote && hit.sourceNote !== spec.sourceNote) hit.sourceNote = spec.sourceNote;
            if (installCloseout(next, hit, spec, accounts)) changed = true;
            return;
          }
          if (hit.specKey !== key || hit.file !== spec.file || hit.action !== spec.action) {
            hit.specKey = key;
            hit.file = spec.file;
            hit.action = spec.action || `上传${spec.file}`;
            changed = true;
          }
          const roles = spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : []);
          const wanted = roles.join(",");
          const current = (hit.reviewers || []).map((row) => row.roleId).join(",");
          let matched = 0;
          for (const row of hit.reviewers || []) if (row.roleId === roles[matched]) matched++;
          const keepsExtraSigners = matched === roles.length && (hit.reviewers || []).every((row) => roles.includes(row.roleId));
          if (current !== wanted && !keepsExtraSigners) {
            const old = hit.reviewers || [];
            hit.reviewers = roles.map((roleId, order) => {
              const prev = old.find((row) => row.roleId === roleId);
              if (prev) return { ...prev, order: order + 1, mode: spec.reviewMode || "serial", post: roleId };
              const reviewer = personFor(next, accounts, roleId, scope.sec);
              return { accountId: reviewer?.id || "", name: reviewer?.display_name || "", roleId, order: order + 1, mode: spec.reviewMode || "serial", status: "", at: 0, note: "", post: roleId };
            });
            hit.reviewMode = spec.reviewMode || "serial";
            if (currentVersion(hit) && ["待审核", "待分派审核人"].includes(hit.status)) {
              if (reviewComplete(hit)) {
                hit.status = hit.receiverId ? "待签收" : "已审核";
                hit.needsReviewer = false;
              } else if (hit.reviewers.some((row) => row.accountId)) {
                hit.status = "待审核";
                hit.needsReviewer = false;
              }
            }
            changed = true;
          }
          if (!hit.versions?.length && hit.submitRole !== (spec.submitRole || "")) {
            const submitter = personFor(next, accounts, spec.submitRole, scope.sec);
            hit.submitRole = spec.submitRole || "";
            hit.org = spec.org || hit.org;
            hit.post = spec.post || hit.post;
            hit.assigneeId = submitter?.id || "";
            hit.assigneeName = submitter?.display_name || "";
            if (hit.opened && hit.status !== "未发生") hit.status = hit.assigneeId ? "待提交" : "待分派";
            changed = true;
          }
          if (!hit.assigneeId && hit.submitRole && !hit.route?.submitId) {
            const submitter = personFor(next, accounts, hit.submitRole, hit.sec);
            if (submitter) {
              hit.assigneeId = submitter.id;
              hit.assigneeName = submitter.display_name || "";
              if (hit.opened && hit.status === "待分派") hit.status = "待提交";
              changed = true;
            }
          }
          if (hit.sec && hit.assigneeId && !(hit.versions || []).length && !["退回待改", "待审核", "已审核"].includes(hit.status)) {
            const owned = (next.assignments || []).filter((item) => item.accountId === hit.assigneeId && item.sec).map((item) => item.sec);
            if (owned.length && !owned.includes(hit.sec)) {
              const submitter = personFor(next, accounts, hit.submitRole, hit.sec);
              hit.assigneeId = submitter?.id || "";
              hit.assigneeName = submitter?.display_name || "";
              if (hit.opened && hit.status !== "未发生") hit.status = hit.assigneeId ? "待提交" : "待分派";
              changed = true;
            }
          }
          for (const row of hit.reviewers || []) {
            if (!row.accountId && !row.status && !hit.route) {
              const reviewer = personFor(next, accounts, row.roleId, hit.sec);
              if (reviewer) {
                row.accountId = reviewer.id;
                row.name = reviewer.display_name || "";
                changed = true;
              }
            }
          }
          if ((hit.reviewers || []).length && (hit.reviewers || []).every((row) => row.accountId)) {
            if (hit.needsReviewer) hit.needsReviewer = false;
            if (hit.status === "待分派审核人" && currentVersion(hit)) {
              hit.status = "待审核";
              changed = true;
            }
          }
          if (!hit.receiverId && hit.receiverRole && !hit.route?.receiveId) {
            const receiver = personFor(next, accounts, hit.receiverRole, hit.sec);
            if (receiver) {
              hit.receiverId = receiver.id;
              hit.receiverName = receiver.display_name || "";
              changed = true;
            }
          }
          if (hit.exempt !== (spec.exempt === true)) {
            hit.exempt = spec.exempt === true;
            changed = true;
          }
          const freshTask = (fresh?.tasks || []).find((row) => row.file === hit.file);
          if (freshTask?.sourceNote && hit.sourceNote !== freshTask.sourceNote) {
            hit.sourceNote = freshTask.sourceNote;
            changed = true;
          }
          if (!Array.isArray(hit.returns)) hit.returns = [];
          if (hit.opened == null) {
            hit.opened = startsOpen(node) || (hit.versions || []).length > 0;
            hit.openedBy = hit.openedBy || "";
            hit.occur = spec.occur || "always";
            if (!hit.opened && (hit.status === "待提交" || hit.status === "待分派")) hit.status = "未开放";
            changed = true;
          }
          if (startsOpen(node) && hit.status === "未开放") {
            hit.opened = true;
            hit.status = (hit.occur || spec.occur) === "when" ? "未发生" : (hit.assigneeId ? "待提交" : "待分派");
            changed = true;
          }
          return;
        }
        const created = newTask(next, node, { ...spec, key }, scope, accounts);
        if (spec.closeout) installCloseout(next, created, spec, accounts);
        next.tasks.push(created);
        changed = true;
      });
    }
  }
  const valid = (id,role) => accounts?.some(a=>a.id===id && a.role_id===role && !a.disabled);
  if (accounts?.length) for (const t of next.tasks) {
    if(t.route && !t.versions.length){
      const choose=(role,pin,excluded=[])=>{
        if(!role) return;
        const id=pin==="head"?next.heads?.[role]:pin;
        const person=pin?accounts.find(a=>a.id===id && a.role_id===role && !a.disabled):personFor(next,accounts,role,t.sec);
        if(!person || excluded.includes(person.id) || (t.sec && (actor(next,person).assignment?.sec || (role.startsWith("sec_")?"B":t.sec))!==t.sec))return;
        return person;
      };
      const bind=(row,field,name,person)=>{
        if(row[field]!== (person?.id||"")||row[name]!== (person?.display_name||"")){
          row[field]=person?.id||"";row[name]=person?.display_name||"";changed=true;
        }
      };
      bind(t,"assigneeId","assigneeName",choose(t.submitRole,t.route.submitId));
      const taken=[t.assigneeId];
      for(const r of t.reviewers){
        bind(r,"accountId","name",choose(r.roleId,r.pin,taken));taken.push(r.accountId);
      }
      bind(t,"receiverId","receiverName",choose(t.receiverRole,t.route.receiveId,[t.assigneeId]));
      if(["待提交","待分派"].includes(t.status) && (t.status==="待提交")!==!!t.assigneeId){t.status=t.assigneeId?"待提交":"待分派";changed=true;}
      continue;
    }
    if ((t.versions?.length && !(t.legacyFiling&&t.status==="退回待改")) || t.filed) continue;
    for (const r of [...(t.reviewers||[]),...(t.steps||[])]) {
      if (r.accountId && !r.status && !valid(r.accountId,r.roleId)) {
        r.accountId=""; r.name=""; changed=true;
      }
    }
    for (const [slot,role] of [["assignee",currentStep(t)?.roleId||t.submitRole],["receiver",t.receiverRole],["host",t.hostRole]]) {
      if (role && t[slot+"Id"] && !valid(t[slot+"Id"],role)) {
        const replacement = personFor(next,accounts,role,t.sec);
        t[slot+"Id"]=replacement?.id||""; t[slot+"Name"]=replacement?.display_name||"";
        if(slot==="assignee" && t.status==="待提交" && !replacement) t.status="待分派";
        changed=true;
      }
    }
    if(t.steps?.length && currentStep(t)?.accountId && !t.assigneeId){
      const step=currentStep(t); t.assigneeId=step.accountId;t.assigneeName=step.name;
      if(t.status==="待分派") t.status=statusForStep(step);
      changed=true;
    }

  }
  let released = true;
  for (const stage of STAGES) {
    for (const row of next.tasks) {
      if (nodeById(row.nodeId)?.stage !== stage.id || row.versions?.length || (row.logs?.length&&!row.material)) continue;
      if (!released && row.opened && ["待提交","待分派","未发生"].includes(row.status)) {
        row.opened = false; row.openedBy = ""; row.status = "未开放"; changed = true;
      } else if (released && !row.opened && row.status === "未开放") {
        row.opened = true; row.status = row.occur === "when" ? "未发生" : row.assigneeId ? "待提交" : "待分派"; changed = true;
      }
    }
    released = released && stageComplete(next,stage);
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
  if (task.assigneeId === me.id || task.uploaderId === me.id || task.receiverId === me.id || task.returnTo?.accountId === me.id) return true;
  if (task.proxy && task.proxy.accountId === me.id) return true;
  return (task.reviewers || []).some((row) => row.accountId === me.id);
}

// A co-signer can only supplement an existing review seat. Configured routes remain fixed.
function extraSeats(state, me, task, accounts, caps) {
  if (!task || task.route || task.steps?.length || task.exempt || task.locked || task.filed ||
      task.opened===false || task.reviewMode==="conditional" || task.must===TBD || task.must==="不适用") return [];
  const sending=caps.upload && ["待提交","退回待改"].includes(task.status);
  const receiving=caps.approve && task.status==="待审核";
  if(!sending && !receiving && !(caps.assign && ["待提交","待审核","待分派审核人","退回待改"].includes(task.status)))return [];
  const rows=task.reviewers||[];
  if(task.status==="待审核" && rows.some(r=>r.status))return [];
  return (accounts||[]).filter(a=>!a.disabled && a.id!==me.id &&
    ![task.uploaderId,task.assigneeId,task.proxy?.accountId,task.receiverId].includes(a.id) &&
    !(task.nodeId==="st-minutes" && a.role_id==="project_lead") &&
    (!receiving || a.role_id===me.role_id) &&
    rows.some(r=>r.roleId===a.role_id && r.accountId) && !rows.some(r=>r.accountId===a.id) &&
    capsFor(actor(state,a),task).search);
}

function appendSeat(task,account,me){
  const role=account.role_id, reviewers=task.reviewers;
  const after=Math.max(...reviewers.filter(r=>r.roleId===role).map(r=>r.order||0));
  for(const r of reviewers)if(r.order>after)r.order++;
  reviewers.push({pin:account.id,accountId:account.id,name:account.display_name||"",roleId:role,order:after+1,mode:task.reviewMode,status:"",at:0,note:"",post:role});
  reviewers.sort((a,b)=>a.order-b.order);
  log(task,me,"增加会签人",ROLE_LABEL[role]+" "+account.display_name,me.display_name||"");
}

function activeSeats(task){
  if(!task || task.status!=="待审核") return [];
  const pending=task.reviewers.filter(r=>r.status!=="通过");
  if(task.reviewMode!=="parallel") return pending.slice(0,1);
  if(task.nodeId==="st-minutes" && pending.some(r=>r.roleId!=="project_lead")) return pending.filter(r=>r.roleId!=="project_lead");
  return pending;
}
function onReviewTurn(me,task){return activeSeats(task).some(r=>r.accountId===me.id)}
function canSendBack(me, task) {
  if (!task || !me || !currentVersion(task)) return false;
  if (task.uploaderId && me.id === task.uploaderId) return false;
  if (task.assigneeId && me.id === task.assigneeId) return false;
  if (onReviewTurn(me,task)) return true;
  if (task.receiverId === me.id && task.status === "待签收") return true;
  const loose = task.exempt || task.needsReviewer || task.status === "待分派审核人" || task.status === "已审核" || task.status === "已回写";
  if (!loose || !["已审核", "待分派审核人", "已回写"].includes(task.status)) return false;
  const node = nodeById(task.nodeId);
  return me.role_id === node?.confirmRole || ["kean", "owner_eng", "owner_leader"].includes(me.role_id);
}

export function capsFor(me, task) {
  const role = me?.is_admin?"system":me?.role_id || "";
  if (role === "platform_admin") {
    return { search: true, preview: false, download: false, export: false, upload: false, approve: false, return: false, sign: false, assign: false, confirm: false, catalog: true };
  }
  const admin = me?.is_admin === true || me?.isAdmin === true;
  const wide = admin || ["owner_leader", "owner_eng", "owner_arch", "owner_inv", "owner_qs", "owner_plan", "owner_mat", "owner_fin"].includes(role);
  const assignedSec = me?.assignment?.sec || "";
  const secRole = role.startsWith("sec_");
  const sectionOk = !task?.sec || (assignedSec ? task.sec === assignedSec : (!secRole || task.sec === "B"));
  const levelOk = !task || task.level !== "限制" || wide || party(me, task);
  const node = task ? nodeById(task.nodeId) : null;
  const orgOk = !task || wide || party(me, task) || task.submitRole === role || task.receiverRole === role || task.hostRole === role || (task.reviewers || []).some((row) => row.roleId === role) || (task.steps || []).some((row) => row.roleId === role) || node?.confirmRole === role;
  const see = sectionOk && levelOk && orgOk;
  const hasSteps = !!task?.steps?.length;
  const step = hasSteps ? currentStep(task) : null;
  const onStep = !!(step && step.accountId && step.accountId === me?.id);
  return {
    search: see || (role==="project_lead"&&trialTask(task)&&sectionOk),
    preview: see && (wide || party(me, task) || node?.confirmRole === role || (task?.reviewers || []).some((row) => row.roleId === role)),
    download: see && (admin || role === "owner_arch" || role === "owner_leader" || party(me, task) || node?.confirmRole === role || (task?.reviewers || []).some((row) => row.roleId === role)),
    export: (admin || role === "owner_arch" || role === "owner_leader") && sectionOk && levelOk,
    upload: hasSteps
      ? !!(onStep && step.kind === "upload" && task.opened !== false && task.status !== "未开放" && task.status !== "未发生" && !task.locked && (task.status === "待提交" || task.status === "退回待改"))
      : !!(task && (!task.versions.length||task.status==="退回待改"||node?.stage!=="execute") && !task.filed && sectionOk && levelOk && (task.assigneeId === me.id || task.proxy?.accountId === me.id) && task.status !== "未开放" && task.status !== "未发生"),
    occur: !!(task && sectionOk && levelOk && task.status === "未发生" && (task.assigneeId === me.id || task.proxy?.accountId === me.id || admin || role === "owner_leader" || role === "owner_eng" || role === "kean")),
    approve: step
      ? !!(onStep && (step.kind === "review" || step.kind === "confirm") && task.status === "待审核" && currentVersion(task))
      : !!(task && sectionOk && levelOk && task.status === "待审核" && currentVersion(task) && onReviewTurn(me, task)),
    return: step
      ? !!(onStep && ["review", "confirm", "sign"].includes(step.kind) && currentVersion(task) && (task.steps || []).some((row) => row.order < step.order && row.kind === "upload"))
      : !!(task && sectionOk && levelOk && canSendBack(me, task)),
    sign: step
      ? !!(onStep && step.kind === "sign" && task.status === "待签收")
      : !!(task && sectionOk && levelOk && task.status === "待签收" && currentVersion(task) && task.receiverId === me.id && task.receiverId !== task.uploaderId && task.receiverId !== task.assigneeId),
    filein: step
      ? !!(onStep && step.kind === "filein" && task.filing === "要归档" && !task.filed && (reviewed(task) || task.status === "已签收"))
      : !!(task && see && (role === "owner_arch" || admin) && task.filing === "要归档" && !task.filed && (reviewed(task) || task.status === "已签收")),
    start: !!(onStep && step.kind === "start" && task.opened !== false && task.status === "待提交"),
    assign: admin || role === "owner_leader" || role === "owner_eng" || role === "kean",
    confirm: task
      ? !!(task.opened !== false && node?.confirmRole === role && currentVersion(task) && ["已审核", "已签收", "已回写"].includes(task.status))
      : admin || ["project_lead","gc_tech","gm_office","init_body", "startup_body", "handover_body", "board", "gm", "kean", "owner_inv", "owner_eng", "risk", "capital", "pmo", "branch"].includes(role),
  };
}

export function sha256(url) {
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

function effectiveFiling(task) {
  const version = currentVersion(task);
  return !!(version && task.filed && task.filed.version === version.n && task.filed.sha256 === version.sha256 && reviewed(task));
}

function reviewed(task) {
  return ["已审核", "待签收", "已签收"].includes(task.status) || (task.kind === "voucher" && task.status === "已回写");
}

function reviewComplete(task) {
  const reviewers = task.reviewers || [];
  if (task.reviewMode === "conditional") return reviewers.some((item) => item.accountId && item.status === "通过");
  return reviewers.every((item) => item.accountId && item.status === "通过");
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

export function fileAccess(state, me, task) {
  return capsFor(actor(state, me), task);
}

function actor(state, me) {
  const assignment = (state.assignments || []).find((row) => row.accountId === me.id) || null;
  return { ...me, assignment };
}

function markNeedsReview(state, task, versionN) {
  for (const row of state.confirms || []) {
    if ((row.versions || []).some((item) => item.taskId === task.id && item.n === versionN)) row.needsReview = true;
  }
}

function stageGate(node) {
  if (!node?.confirmRole || node.release === TBD) return false;
  const tasks = node.tasks || [];
  if (!tasks.some((row) => row.must === "必交")) return false;

  return true;
}

function needMet(confirms, id, unitId, sec) {
  return (confirms || []).some((row) => row.nodeId === id && !row.needsReview && ((!row.unitId && !row.sec) || (row.unitId === (unitId || "") && row.sec === (sec || ""))));
}

function inConfirmedScope(task, unitId, sec) {
  if (sec) return task.sec === sec;
  if (unitId) return task.unitId === unitId;
  return true;
}

function openFollowers(state, task) {
  const node = nodeById(task.nodeId);
  if (!node) return;
  const siblings = state.tasks.filter((row) => row.nodeId === task.nodeId && row.unitId === task.unitId && row.sec === task.sec);
  const ready = siblings.every((row) => row.must !== "必交" || row.status === "未发生" || reviewed(row) || row.status === "已签收");
  if (!ready) return;
  const followers = NODES.filter((item) => item.stage === node.stage && (item.needs || []).includes(node.id));
  for (const follower of followers) {
    for (const row of state.tasks) {
      if (row.nodeId !== follower.id || row.opened) continue;
      row.opened = true;
      if (row.status === "未开放") row.status = row.occur === "when" ? "未发生" : row.assigneeId ? "待提交" : "待分派";
    }
  }
}

function openNext(state, node, record) {
  const idx = STAGES.findIndex((item) => item.id === node.stage);
  if (idx < 0 || idx >= STAGES.length - 1) return [];
  if (!stageComplete(state, STAGES[idx])) return [];
  const stageId = STAGES[idx + 1].id;
  const opened = [];
  for (const task of state.tasks) {
    const owner = nodeById(task.nodeId);
    if (!owner || owner.stage !== stageId || !inConfirmedScope(task, record.unitId, record.sec) || task.opened) continue;
    task.opened = true;
    task.openedBy = record.id;
    if (task.status === "未开放") task.status = task.occur === "when" ? "未发生" : task.assigneeId ? "待提交" : "待分派";
    opened.push(task.id);
  }
  return opened;
}

const DESK_MIME = new Set([...Object.values(formats),"image/jpg"]);
const DESK_FILE_MAX = 32 * 1024 * 1024;

function safeDeskUrl(url) {
  let u = String(url || "").trim();
  if (!u.startsWith("data:") || u.length > DESK_FILE_MAX + 128 || u.length - u.indexOf(",") - 1 > DESK_FILE_MAX || /[\u0000<>"']/.test(u)) return "";
  u = u.replace(/;\s+/g, ";");
  const mime = (u.slice(5).split(/[;,]/)[0] || "").trim().toLowerCase();
  if (!DESK_MIME.has(mime) || !/;base64,/i.test(u.slice(0, 120))) return "";
  return u;
}

function deskMime(url) {
  return (String(url).slice(5).split(/[;,]/)[0] || "").trim().toLowerCase();
}

export function applyAct(state, me, body, accounts, verified=new Set()) {
  const next = structuredClone(state);
  if (!Array.isArray(next.assignments)) next.assignments = [];
  if (!Array.isArray(next.grants)) next.grants = [];
  const who = actor(next, me);
  const type = String(body?.type || "");
  const task = next.tasks.find((row) => row.id === body?.taskId);
  const caps = capsFor(who, task);
  if(me.is_admin&&["upload","start","review","sign","filein","confirm","handback","batchSign"].includes(type))return fail("请使用业务岗位账号办理")
  if(type==="projectCode"){
    const code=projectCode(body.category,body.project)
    if(me.is_admin||me.role_id!=="owner_arch"||!code||next.archiveCode)return fail("请由档案组首次配置核定代码")
    next.archiveCode={...code,by:me.id,at:Date.now()}
    return {ok:true,state:next}
  }
  if(type==="trialPlan"){
    const plan=String(body.plan||"").trim(),hours=Number(body.hours)
    if(me.is_admin||me.role_id!=="project_lead"||!trialTask(task)||!plan||plan.length>120||!Number.isSafeInteger(hours)||hours<1||task.filed||passed(task))return fail("请由项目负责人登记批准方案及考核小时数")
    task.trialPlan={plan,hours,by:me.id,at:Date.now()}
    log(task,me,"试运方案",plan+" · "+hours+" 小时")
    return {ok:true,state:next}
  }
  if(type==="ackCorrection"){
    const alert=next.inbox.find(i=>i.receiverId===me.id&&i.batchId===body.batchId&&i.taskId===task?.id&&!i.ackAt)
    if(!alert)return fail("未找到通知")
    alert.ackAt=Date.now()
    log(task,me,"补正通知已读",alert.batchId)
    return {ok:true,state:next}
  }
  if(type==="mandate"){
    const a=accounts.find(a=>a.id===body.accountId&&!a.is_admin&&!a.disabled&&a.role_id==="project_lead")
    const from=Date.now(),until=Date.parse(body.until+"T23:59:59+08:00"),no=String(body.no||"").trim().slice(0,100)
    if(!me.is_admin||!protectedStep(task)||!a||!(until>from)||!no||task.versions.some(v=>v.by===a.id))return fail("请选择独立的项目负责人并填写授权文号、有效期")
    const step=task.steps.find(r=>r.kind==="confirm")
    if(!step||step.status==="完成")return fail("该步骤已办结")
    task.mandate={id:a.id,from,until,no,by:me.id}
    Object.assign(step,{accountId:a.id,roleId:a.role_id,name:a.display_name,post:"项目授权确认人"})
    if(currentStep(task)===step){task.assigneeId=a.id;task.assigneeName=a.display_name;task.status="待审核"}
    log(task,me,"指定确认人",a.display_name+" · "+no+" · "+body.until)
    return {ok:true,state:next}
  }
  if(task&&["start","review","sign","filein","upload"].includes(type)){
    const missing=blockers(next,task)
    if(missing.length)return fail("尚未办结："+missing.join("、"))
    if(task.correction)return fail("补正申请尚在处理中")
    if(nodeById(task.nodeId)?.stage==="execute"&&STAGES.slice(0,-1).some(st=>!stageComplete(next,st)))return fail("请先复核前期节点")
  }
  if(task&&trialTask(task)&&((type==="upload"&&task.trialPlan?.by===me.id)||(["review","sign","filein"].includes(type)&&!passed(task))))return fail("须按项目负责人登记的方案独立报送合格试运记录")
  if(task&&type==="review"&&!allowDecision(task,me))return fail("请由授权期内的独立确认人办理")
  if(type==="resolve"&&task?.nodeId==="cm-run")return fail("试运记录必须逐台办理")
  if(task&&type==="route"&&task.nodeId.startsWith("cm-"))return fail("机组验收岗位不可改配")
  if(type==="requestCorrection"||type==="cancelCorrection"){
    const subject=task?.filed||pendingLegacy(task)
    if(!subject||!(caps.assign||me.role_id==="owner_arch"))return fail("未入卷或无权申请")
    if(type==="requestCorrection"){
      if(!String(body.reason||"").trim()||task.correction)return fail("请核对申请原因和当前状态")
      task.correction={by:me.id,at:Date.now(),reason:String(body.reason).trim().slice(0,500),version:subject.version}
    }else{
      if(task.correction?.by!==me.id)return fail("仅申请人可撤回")
      delete task.correction
    }
    log(task,me,task.correction?"申请补正":"撤回补正",task.correction?.reason||"")
    return {ok:true,state:next}
  }

  accounts=accounts.filter(a=>!a.is_admin);
  if (type === "upload" || type === "submit" || type === "review" || type === "sign" || type === "filein" || type === "void" || type === "occur" || type === "start") {
    if (!task) return fail("没有这份资料");
  }
  if(type==="setHead"){
    if(!me.is_admin)return fail("仅管理员可设置部门负责人");
    const a=accounts.find(a=>a.id===body.accountId&&!a.disabled&&a.role_id===body.roleId&&a.role_id!=="platform_admin");
    if(!a)return fail("请选择本部门有效账号");
    next.heads={...next.heads,[a.role_id]:a.id};
    for(const t of next.tasks.filter(t=>!t.versions.length&&t.route&&[t.submitRole,t.receiverRole,...t.reviewers.map(r=>r.roleId)].includes(a.role_id)))log(t,me,"设置部门负责人",a.display_name);
    return {ok:true,state:next,result:{roleId:a.role_id}};
  }
  if(type==="collectMaterial"){
    if(!me.is_admin)return fail("仅管理员可以安排资料收集")
    const template=byMaterial.get(body.file)
    if(!template)return fail("资料类型不存在")
    const node=nodeById(template.nodeId)
    const scope=scopeRows(next,node).find(sc=>(sc.sec?"sec:"+sc.sec:sc.unitId?"unit:"+sc.unitId:"project")===body.scope)
    if(!scope)return fail("请选择对应机组或标段")
    const {unitId,sec}=scope
    const detail=String(body.detail||"").normalize("NFKC").trim().replace(/\s+/g," ")
    if(!detail||detail.length>60)return fail("请填写专业、卷册或批次，最多 60 字")
    if(needMet(next.confirms,node.id,unitId,sec)||stageComplete(next,STAGES.find(st=>st.id===node.stage)))return fail("节点已办结，不能追加收集任务")
    const file=body.file+" · "+detail
    if(next.tasks.some(t=>t.unitId===unitId&&t.sec===sec&&t.file.normalize("NFKC").toLowerCase()===file.normalize("NFKC").toLowerCase()))return fail("同一范围已有该资料和批次")
    const row=newTask(next,node,{key:"material/"+file,action:"提交"+body.file,file,
      must:"必交",filing:"要归档",post:template.title,org:template.group,kind:"file",level:"限制",
      submitRole:template.submitRole,reviewRoles:template.reviewRoles,reviewMode:"serial"},scope,accounts)
    if(!row.assigneeId||row.reviewers.some(r=>!r.accountId))return fail("请先为提交及审核岗位配置人员")
    if(new Set([row.assigneeId,...row.reviewers.map(r=>r.accountId)]).size!==row.reviewers.length+1)return fail("提交人与审核人须独立")
    row.material=body.file
    row.period=detail
    row.opened=STAGES.slice(0,STAGES.findIndex(st=>st.id===node.stage)).every(st=>stageComplete(next,st))
    row.status=row.opened?"待提交":"未开放"
    next.tasks.push(row)
    log(row,me,"安排收集",file)
    return {ok:true,state:next,result:{taskId:row.id}}
  }
  if(type==="repeat"){
    if(["bd-change","bd-fix"].includes(task?.nodeId)&&next.tasks.some(t=>t.nodeId==="cl-draw"&&t.locked))return fail("竣工图已锁定，请先办理变更复核")
    if(!repeatable(task,me)||!caps.search)return fail("无权新增报送");
    const period=String(body.period||"").trim().slice(0,40);
    const base=task.file.split(" · ")[0];
    if(!period || next.tasks.some(t=>t.nodeId===task.nodeId&&t.sec===task.sec&&t.file===base+" · "+period))return fail("请填写未使用的月份或单号");
    const spec=nodeById(task.nodeId).tasks.find(t=>t.file===base);
    if(!spec)return fail("未找到资料模板");
    const row=newTask(next,nodeById(task.nodeId),{...spec,file:base+" · "+period,occur:"always"},task,accounts);
    row.period=period;row.opened=true;row.status=row.assigneeId?"待提交":"待分派";
    if(task.route){row.route=structuredClone(task.route);row.submitRole=task.submitRole;row.reviewers=task.reviewers.map(r=>({...r,status:"",note:"",at:0}));row.receiverRole=task.receiverRole;row.reviewMode=task.reviewMode}
    for(const c of next.confirms)if(c.nodeId===row.nodeId&&c.unitId===row.unitId&&c.sec===row.sec)c.needsReview=true;
    log(row,me,"新增报送",period);next.tasks.push(row);
    return {ok:true,state:next,result:{taskId:row.id}};
  }
  if(type==="route"){
    if(!me.is_admin || !task || task.versions.length || task.steps?.length || ["待确认","不适用"].includes(task.must)||task.nodeId==="ex-deliver")return fail("仅管理员可修改未报送的普通资料");
    const {submit,receive,seats,mode}=body;
    const basis=String(body.basis||"").trim().slice(0,200);
    const valid=x=>x&&Object.hasOwn(ROLE_LABEL,x.role)&&x.role!=="platform_admin"&&(!x.pin||x.pin==="head"||accounts.some(a=>a.id===x.pin&&!a.disabled&&a.role_id===x.role));
    if(!basis||!valid(submit)||!Array.isArray(seats)||seats.length>40||!seats.every(valid)||!["serial","parallel"].includes(mode)||(receive&&!valid(receive)))return fail("请检查岗位、人员及变更说明");
    if(!seats.length && !task.exempt)return fail("不得删除全部审核岗位");
    if(task.receiverRole&&!receive)return fail("不能取消规定的签收环节");
    const required=nodeById(task.nodeId).tasks.find(t=>t.file===task.file.split(" · ")[0]);
    if(task.nodeId.startsWith("sup-") && (submit.role!=="sup_eng" || !seats.some(r=>r.role==="sup_chief")))return fail("监理资料须由监理工程师报送、监理总监复核");
    if(task.nodeId==="st-minutes"&&(mode!=="parallel"||submit.role!=="kean"||receive?.role!=="project_lead"||seats.at(-1)?.role!=="project_lead"||seats.filter(x=>x.role==="project_lead").length!==1||receive.pin!==seats.at(-1).pin||required.reviewRoles.some(id=>!seats.some(x=>x.role===id))))return fail("请保留工启会必签部门和同一项目负责人复核、签收");
    if(task.nodeId==="sup-plan"&&(mode!=="serial"||seats[0]?.role!=="sup_chief"||!seats.some(x=>x.role==="owner_eng")))return fail("监理策划须经监理总监复核后由工程部审核");
    const ids=seats.map(x=>x.pin&&x.pin!=="head"?x.pin:x.role);
    if(new Set(ids).size!==ids.length || seats.some(x=>x.role===submit.role&&(!x.pin||!submit.pin||x.pin===submit.pin))||receive?.role===submit.role)return fail("提交人须独立，会签人不得重复");
    task.route={submitId:submit.pin||"",receiveId:receive?.pin||"",basis};
    task.submitRole=submit.role;task.post=task.org=ROLE_LABEL[submit.role];task.receiverRole=receive?.role||"";task.reviewMode=mode;
    task.exempt=!seats.length;
    task.reviewers=seats.map((x,i)=>({roleId:x.role,pin:x.pin||"",name:"",accountId:"",status:"",note:"",order:i+1,mode,at:0}));
    const updated=ensureCatalog(next,accounts).state;
    const t=updated.tasks.find(r=>r.id===task.id);
    const filled=t.reviewers.map(r=>r.accountId).filter(Boolean);
    if(new Set(filled).size!==filled.length || t.reviewers.some(r=>r.pin&&!r.accountId)||!t.assigneeId&&submit.pin||receive?.pin&&!t.receiverId)return fail("负责人未设置、标段不符或办理人重复");
    log(t,me,"调整审批路线",basis+" · "+[t.post,...t.reviewers.map(r=>ROLE_LABEL[r.roleId]),ROLE_LABEL[t.receiverRole]].filter(Boolean).join(" → "));
    return {ok:true,state:updated,result:{taskId:t.id}};
  }
  if(type==="resolve"){
    if(!who.is_admin || !task?.opened || task.decision || !(task.must===TBD || task.nodeId==="ex-deliver")) return fail("当前资料无需确认或无权限");
    const basis=String(body.basis||"").trim().slice(0,300);
    if(!basis || typeof body.required!=="boolean") return fail("请填写确认说明");
    if(!body.required && task.versions.length) return fail("已有文件，不能改为不适用");
    if(body.required){
      const available=id=>accounts.find(a=>a.id===id&&!a.disabled&&a.role_id!=="platform_admin"&&!a.role_id.startsWith("sec_"));
      const submit=task.submitRole?personFor(next,accounts,task.submitRole,task.sec):available(body.submitId);
      const review=task.reviewers.length?accounts.find(a=>a.id===task.reviewers[0].accountId&&!a.disabled):available(body.reviewId);
      if(!submit||!review||submit.id===review.id) return fail("请先配置不同的提交人和审核人");
      task.submitRole=submit.role_id; task.assigneeId=submit.id; task.assigneeName=submit.display_name;
      task.post=ROLE_LABEL[submit.role_id]||submit.display_name;
      if(!task.reviewers.length) task.reviewers=[{accountId:review.id,name:review.display_name,roleId:review.role_id,order:1,status:"",mode:"serial"}];
      task.must="必交";
      if(!task.versions.length) task.status="待提交";
      else if(task.status==="待分派审核人"){task.needsReviewer=false;task.status="待审核"}
    }else{task.must="不适用";task.status="不适用";task.assigneeId="";task.assigneeName=""}
    task.decision={basis,required:body.required,by:me.id,at:Date.now()};
    log(task,me,body.required?"列为必交":"确认不适用",basis,me.display_name);
    return {ok:true,state:next,result:{taskId:task.id}};
  }
  if(type!=="confirm" && task && (task.must===TBD || task.must==="不适用" || (task.nodeId==="ex-deliver"&&!task.decision))) return fail("请先由管理员确认适用范围");
  if (type === "start") {
    const step = currentStep(task);
    if (!step || step.kind !== "start" || step.accountId !== me.id) return fail("现在不能发起");
    if (task.status === "未开放" || task.opened === false) return fail("这一阶段还没开放");
    finishStep(task, me);
    log(task, me, "发起", step.title, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "upload") {

    if (task.locked) return fail("归档版本已锁定");
    if (task.status === "未开放" || task.opened === false) return fail("这一阶段还没开放");
    if(task.route && (task.reviewers.some(r=>!r.accountId)||(task.receiverRole&&!task.receiverId))) return fail("请先在审批配置中补全审核人和签收人");
    if (task.reviewers.some(r=>r.accountId===me.id)||task.receiverId===me.id) return fail("提交人不能兼任审核或接收人");
    if (!caps.upload) return fail(task.assigneeId ? "不能代传。当前任务责任人不是你。" : "待分派");
    if (task.status === "未发生") return fail("还没登记发生");
    if(body.coSigners?.length){
      if(!Array.isArray(body.coSigners)||!["待提交","退回待改"].includes(task.status))return fail("当前不能追加会签");
      for(const id of body.coSigners){
        const account=extraSeats(next,who,task,accounts,caps).find(a=>a.id===id);
        if(!account)return fail("会签人须为审核岗位的其他在岗人员");
        appendSeat(task,account,me);
      }
    }
    const name = String(body.name || "").trim();
    const url = safeDeskUrl(body.url);
    if(url&&task.filing==="要归档"&&!quality(url))return fail("请上传可读取的完整文件")
    if (!name || !url) return fail("文件格式有误或超过 24 MB");
    if (task.kind === "voucher" && !String(body.voucherNo || "").trim()) return fail("请回写凭证号");
    const stepNow = task.steps?.length ? currentStep(task) : null;
    let change=null
    if(["bd-change","bd-fix"].includes(task.nodeId)){
      change=Object.fromEntries(["ref","drawing","approval","execution","acceptance","revision"].map(k=>[k,String(body.change?.[k]||"").trim().slice(0,80)]))
      if(Object.values(change).some(v=>!v))return fail("请补全单号、图号及闭环记录")
      if(next.tasks.some(t=>t.id!==task.id&&t.sec===task.sec&&t.nodeId===task.nodeId&&currentVersion(t)?.change?.ref===change.ref))return fail("该标段的单号已登记")
    }
    const trial=task.nodeId==="cm-run"&&task.file==="试运记录"?trialRecord(body.trial,task.trialPlan):null
    if(task.nodeId==="cm-run"&&task.file==="试运记录"&&!trial)return fail("请核对试运方案、时长及见证人，未通过须重新试运")
    const version = {
      dates:Array.isArray(body.dates)?body.dates.slice(0,10).map(d=>({value:String(d?.value||"").slice(0,10),label:String(d?.label||"").slice(0,32)})):[],
      change,trial,
      revisionNo:1+task.versions.filter(v=>(v.stepOrder||0)===(stepNow?.order||0)).length,
      quality:task.filing==="要归档"||quality(url), extractor:"local-27", suggested:cleanFields(body.suggested),
      n: (task.versions.at(-1)?.n || 0) + 1,
      name,
      remark:String(body.remark||"").trim().slice(0,500),
      fields: cleanFields(body.fields),
      mime: deskMime(url),
      url,
      sha256: sha256(url),
      by: me.id,
      byName: me.display_name || "",
      at: Date.now(),
      replaced: false,
      voided: false,
      stepOrder: stepNow?.order || 0,
      stepPost: stepNow?.post || "",
      stepTitle: stepNow?.title || "",
    };
    for (const row of task.versions) {
      if (row.voided) continue;
      const sameSlot = !stepNow || row.stepOrder === stepNow.order || (!row.stepOrder && row.by === me.id);
      if (!sameSlot) continue;
      if (!row.replaced) markNeedsReview(next, task, row.n);
      row.replaced = true;
    }
    task.versions.push(version);
    const firstUpload = (task.steps || []).find((row) => row.kind === "upload");
    if (!stepNow || !task.uploaderId || stepNow.order === firstUpload?.order) {
      task.uploaderId = me.id;
      task.uploaderName = me.display_name || "";
    }
    if (body.voucherNo) task.voucherNo = String(body.voucherNo).slice(0, 80);
    if (task.steps?.length) {
      const step = currentStep(task);
      if (!step || step.kind !== "upload" || step.accountId !== me.id) return fail("这一步不是你报送");
      finishStep(task, me);
      log(task, me, step.title, `${task.file} 第 ${version.n} 次提交`, me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, version: version.n, sha256: version.sha256 } };
    }
    task.signed=null;
    const back = task.returnTo;
    const backRow = back?.accountId ? (task.reviewers || []).find((row) => row.accountId === back.accountId) : null;
    const seated = (task.reviewers || []).filter((row) => row.accountId);
    const missingReviewer = !task.exempt && (!seated.length || seated.length !== task.reviewers.length);
    task.needsReviewer = !task.exempt && missingReviewer;
    if (!task.exempt && task.reviewers.length && back?.accountId) {
      for (const row of task.reviewers || []) {
        row.status = "";
        row.at = 0;
        row.note = "";
      }
      task.status = missingReviewer?"待分派审核人":"待审核";
      log(task, me, "重新送审", `新版已提交，${(task.reviewers || []).length} 名审核人重新会签`, me.display_name || "");
    } else if (missingReviewer) {
      task.status = "待分派审核人";
    } else if (backRow) {
      for (const row of task.reviewers) if (row.order >= backRow.order) row.status = "";
      task.status = "待审核";
    } else if (task.exempt) {
      task.status = task.receiverRole || task.receiverId ? "待签收" : (task.kind === "voucher" ? "已回写" : "已审核");
      for (const row of task.reviewers || []) row.status = "";
    } else {
      for (const row of task.reviewers) row.status = "";
      task.status = "待审核";
    }
    log(task, me, task.kind === "voucher" ? "回写凭证" : "上传", `${task.file} 第 ${version.n} 次提交`, me.display_name || "");
    if (task.exempt) log(task, me, "免审", "这份资料按配置不经审核", me.display_name || "");
    if (backRow && task.returnKind !== "review") log(task, me, "送回", `${back.name || ""}`, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, version: version.n, sha256: version.sha256 } };
  }
  if (type === "review" || type === "handback") {
    if (task.filed) return fail("资料已入卷，请先作废当前归档版本并重新办理");
    const pass = type === "handback" ? false : body.pass === true;
    if(task.nodeId==="cl-draw"&&pass&&currentStep(task)?.kind==="confirm"){
      const items=next.tasks.filter(t=>["bd-change","bd-fix"].includes(t.nodeId)&&!["未发生","未开放","不适用"].includes(t.status))
      if(items.some(t=>!settled(t)||!currentVersion(t)?.change||!body.checkedChanges?.includes(t.id)))return fail("请核对全部变更及整改记录")
      task.changeRefs=items.map(t=>({id:t.id,sha256:currentVersion(t).sha256}))
    }
    if (task.steps?.length) {
      const step = currentStep(task);
      if (!step || step.accountId !== me.id) return fail("这一步不是你办");
      if (!pass) {
        if (!["review", "confirm", "sign"].includes(step.kind)) return fail("这一步不能退回");
        const note = String(body.note || body.reason || "").trim();
        if (!note) return fail("请写退回原因");
        const prev = [...task.steps].reverse().find((row) => row.order < step.order && row.kind === "upload");
        if (!prev) return fail("没有可退回的报送");
        prev.status = "";
        step.status = "";
        task.status = "退回待改";
        task.returnReason = note.slice(0, 500);
        task.returnKind = "review";
        task.returnTo = { accountId: prev.accountId, name: prev.name, roleId: prev.roleId, post: prev.post };
        task.assigneeId = prev.accountId;
        task.assigneeName = prev.name;
        if (!Array.isArray(task.returns)) task.returns = [];
        task.returns.push({ reason: note, by: me.id, name: me.display_name || "", roleId: me.role_id || "", at: Date.now(), version: currentVersion(task)?.n || 0 });
        log(task, me, "退回", note, me.display_name || "");
        return { ok: true, state: next, result: { taskId: task.id, status: task.status, returnTo: task.returnTo } };
      }
      if (step.kind !== "review" && step.kind !== "confirm") return fail("这一步不是审核");
      if (!currentVersion(task)) return fail("还没有提交，不能审核");
      if (task.status !== "待审核") return fail("现在不能审核通过");
      if (step.kind === "confirm") task.confirmedBy = { id: me.id, name: me.display_name || "", at: Date.now(), note: String(body.note || "").slice(0, 500) };
      finishStep(task, me);
      log(task, me, step.title, body.note || "", me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
    }
    const row = (task.reviewers || []).find((item) => item.accountId === me.id && item.status !== "通过");
    if (!pass && !caps.return) return fail(task.needsReviewer || task.status === "待分派审核人" ? "审核人待分派" : "这一步不是你审核");
    if (pass && (!caps.approve || !row || task.uploaderId===me.id)) return fail("这一步不是你审核");
    if (!pass && !String(body.note || body.reason || "").trim()) return fail("请写退回原因");
    if (pass && !currentVersion(task)) return fail("还没有提交，不能审核");
    if (pass && task.status !== "待审核") return fail("现在不能审核通过");
    if (!pass) {
      const note = String(body.note || body.reason || "").trim().slice(0, 500);
      if (row) {
        row.status = "退回";
        row.at = Date.now();
        row.note = note;
      }
      task.status = "退回待改";
      task.returnReason = note;
      task.returnKind = type === "handback" || task.receiverId === me.id ? "sign" : "review";
      task.returnTo = { accountId: me.id, name: me.display_name || "", roleId: me.role_id || "" };
      if (!Array.isArray(task.returns)) task.returns = [];
      task.returns.push({ reason: note, by: me.id, name: me.display_name || "", roleId: me.role_id || "", at: Date.now(), version: currentVersion(task)?.n || 0 });
      log(task, me, "退回", note, me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status, returnTo: task.returnTo } };
    }
    if (row) {
      row.status = "通过";
      row.at = Date.now();
      row.note = String(body.note || "").slice(0, 500);
    }
    if (task.needsReviewer && !row) {
      task.status = "待分派审核人";
      task.returnTo = null;
      task.returnKind = "";
      log(task, me, "已改", "审核人仍待分派，不能确认", me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
    }
    task.returnReason = "";
    task.returnTo = null;
    task.returnKind = "";
    const reviewers = task.reviewers || [];
    const seated = reviewers.filter((item) => item.accountId);
    const openSeat = reviewers.filter((item) => !item.accountId);
    const seatedDone = task.reviewMode === "conditional"
      ? seated.some((item) => item.status === "通过")
      : seated.length > 0 && seated.every((item) => item.status === "通过");
    if (seatedDone && openSeat.length) {
      const posts = openSeat.map((item) => ROLE_LABEL[item.roleId] || item.roleId).join("、");
      log(task, me, "审核通过", `还有岗位没人：${posts}`, me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
    }
    const done = reviewComplete(task);
    if (done) {
      task.status = task.receiverRole || task.receiverId ? "待签收" : "已审核";
      log(task, me, "审核通过", row?.note || "", me.display_name || "");
      openFollowers(next, task);
    } else {
      log(task, me, "审核通过", "下一位继续", me.display_name || "");
    }
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "sign") {
    if(next.batches.some(b=>b.status==="待签收"&&b.items.some(i=>i.taskId===task.id)))return fail("请在移交批次中逐件签收")
    if (task.steps?.length) {
      const step = currentStep(task);
      if (!step || step.kind !== "sign" || step.accountId !== me.id) return fail("这一步不是你签收");
      if (me.id === task.uploaderId) return fail("接收签收不能由提交人办理");
      if (task.status !== "待签收") return fail("还不能签收");
      const ver = currentVersion(task);
      if (!ver) return fail("还没有报送");
      const archiveNo = task.filed?.archiveNo||"";
      const batch = String(body.batch || body.volume || "").trim();

      if (!batch) return fail("请填写移交批次");
      task.archiveNo = archiveNo;
      task.batchId = batch;
      // Transfer references are not volume numbers.
      task.signed = {
        by: me.id,
        name: me.display_name || "",
        at: Date.now(),
        version: ver.n,
        sha256: ver.sha256,
        opinion: String(body.opinion || body.note || "").slice(0, 500),
        delivererId: task.uploaderId || "",
        delivererName: task.uploaderName || "",
      };
      finishStep(task, me);
      log(task, me, "签收", `${archiveNo} ${batch} 第 ${ver.n} 次提交`, me.display_name || "");
      return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
    }
    if (!task.receiverId) return fail("接收人待分派");
    if (me.id !== task.receiverId) return fail("指定接收人才能签收");
    if (task.uploaderId && me.id === task.uploaderId) return fail("接收签收不能由提交人办理");
    if (task.assigneeId && me.id === task.assigneeId && task.uploaderId === me.id) return fail("接收签收不能由提交人办理");
    if (task.status !== "待签收") return fail("还不能签收");
    const ver = currentVersion(task);
    if (!ver) return fail("没有可签收的版本");
    task.status = "已签收";
    task.signed = {
      by: me.id,
      name: me.display_name || "",
      at: Date.now(),
      version: ver.n,
      sha256: ver.sha256,
      opinion: String(body.opinion || body.note || "").slice(0, 500),
      delivererId: task.uploaderId || "",
      delivererName: task.uploaderName || "",
    };
    log(task, me, "签收", `第 ${ver.n} 次提交`, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "filein") {
    if (task.status==="待签收") return fail("请先完成签收");
    if (task.steps?.length) {
      const step = currentStep(task);
      if (!step || step.kind !== "filein" || step.accountId !== me.id) return fail("这一步不是你入卷");
    }
    if (me.role_id !== "owner_arch" && me.is_admin !== true) return fail("档案室办理入卷");
    if (task.filed) return fail("该版本已入卷");
    if (task.filing !== "要归档") return fail(task.filing === TBD ? "归档要求待确认" : "这份不入卷");
    if (!reviewed(task) && task.status !== "已签收") return fail("资料还没审核");
    const archiveNo=volumeCode(next.archiveCode,body.meta?.retention,body.vol)
    if(!archiveNo||body.archiveNo&&body.archiveNo!==archiveNo)return fail("请核对项目代码、保管期限和四位案卷号")
    const vol=archiveNo
    const ver = currentVersion(task);
    if (!ver) return fail("没有有效版本，不能入卷");

    task.archiveNo = archiveNo;
    task.volume = vol;
    const meta=cleanVolume({...body.meta,fonds:"JKXN",category:"XM·"+next.archiveCode.category})
    if(!meta||meta.item>9999||!/^[0-9]{1,4}$/.test(String(body.meta?.item)))return fail("请补齐案卷信息，并核验文件与签章")
    if(task.versions.some(v=>!v.replaced&&!v.voided&&v.quality!==true&&!verified.has(v.sha256)))return fail("文件未通过格式检查，请退回补正")
    for(const row of next.tasks.filter(t=>t.filed?.vol===vol)){
      if(row.filed.meta?.item===meta.item)return fail("卷内件号已使用")
      if(row.filed.meta&&["fonds","category","year","title","retention","level","medium","location"].some(k=>row.filed.meta[k]!==meta[k]))return fail("同卷基本信息不一致")
    }
    meta.volumeSerial=archiveNo.slice(-4);meta.projectCode=next.archiveCode.project;
    task.filed = { scheme:"XM",...(verified.size?{rechecked:[...verified]}:{}),meta,manifest:manifest(task),vol, archiveNo, by: me.id, name: me.display_name || "", at: Date.now(), version: ver.n, sha256: ver.sha256 };
    if (task.steps?.length) finishStep(task, me);
    log(task, me, "入卷", `${archiveNo} ${vol}`, me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, filed: task.filed } };
  }
  if (type === "occur") {
    if(["bd-change","bd-fix"].includes(task.nodeId)&&next.tasks.some(t=>t.nodeId==="cl-draw"&&t.locked))return fail("竣工图已锁定，请先办理变更复核")
    if (!caps.occur) return fail("不能登记");
    if (task.status !== "未发生") return fail("已经在办");
    task.status = task.assigneeId ? "待提交" : "待分派";
    log(task, me, "登记发生", "", me.display_name || "");
    return { ok: true, state: next, result: { taskId: task.id, status: task.status } };
  }
  if (type === "addReviewer") {
    if(!task || (!caps.assign && !caps.approve)) return fail("当前不能追加会签");
    const account=extraSeats(next,who,task,accounts,caps).find(a=>a.id===body.accountId && a.role_id===body.roleId);
    if(!account)return fail("只能在本版首次审核前追加符合条件的会签人");
    appendSeat(task,account,me);
    const reviewers=task.reviewers;
    return { ok: true, state: next, result: { taskId: task.id, reviewers: reviewers.length } };
  }
  if (type === "assign" || type === "transfer" || type === "proxy" || type === "leave") {
    if (!capsFor(me, task).assign) return fail("不能分派");
    if (!task) return fail("没有这份资料");
    if (task.filed) return fail("资料已入卷，不能修改办理人");
    if(task.steps?.length)return fail("专项流程按步骤分派");
    const who = (accounts || []).find((row) => row.id === body.accountId && row.disabled !== true);
    if (!who) return fail("没有这个人");
    const slot = body.slot === "review" ? "review" : body.slot === "receive" ? "receive" : "submit";
    const reviewSeat = slot === "review" ? task.reviewers.find((row) => row.roleId === who.role_id && !row.accountId)
      || task.reviewers.find((row) => row.roleId === who.role_id && row.accountId === body.replaceAccountId) : null;
    const previous = slot === "receive" ? task.receiverName : slot === "review" ? (reviewSeat?.name || "") : task.assigneeName;
    if(task.route && !task.versions.length) return fail("请在审批配置中调整办理人");
    if(task.nodeId==="st-minutes" && (slot==="receive"||slot==="review") && who.role_id==="project_lead"){
      const lead=task.reviewers.find(r=>r.roleId==="project_lead");
      if(!lead || lead.status) return fail("负责人已办理");
      lead.accountId=task.receiverId=who.id;lead.name=task.receiverName=who.display_name;
      if(task.status==="待分派审核人"&&task.reviewers.every(r=>r.accountId)){task.needsReviewer=false;task.status="待审核"}
      log(task,me,"分派项目负责人",who.display_name);return {ok:true,state:next,result:{taskId:task.id}};
    }
    if (slot === "receive") {
      if (who.id === task.uploaderId || who.id === task.assigneeId) return fail("接收人不能是提交人");
      if (task.receiverRole && who.role_id !== task.receiverRole) return fail("接收岗位不匹配");
      task.receiverId = who.id;
      task.receiverName = who.display_name || "";
    } else if (slot === "review") {
      if (task.exempt || !task.reviewers.length) return fail("这份资料没有审核岗位");
      if (who.id === task.uploaderId || who.id === task.assigneeId) return fail("提交人不能审核自己的资料");
      if (reviewSeat?.status) return fail("已办理的审核记录不能替换");
      if (!reviewSeat) return fail("审核岗位不匹配，或该岗位已分派完毕");
      if (task.reviewers.some((row) => row.accountId === who.id)) return fail("这名审核人已经在名单中");
      reviewSeat.accountId = who.id;
      reviewSeat.name = who.display_name || "";
      reviewSeat.post = ROLE_LABEL[who.role_id] || who.role_id;
      if (currentVersion(task) && task.reviewers.every((row) => row.accountId)) {
        task.needsReviewer = false;
        if (task.status === "待分派审核人") task.status = "待审核";
      }
    } else {
      if(task.sec && who.role_id.startsWith("sec_") && (actor(next,who).assignment?.sec||"B")!==task.sec) return fail("账号所属标段不匹配");
      if (task.submitRole && who.role_id !== task.submitRole) return fail("提交岗位不匹配");
      if ((task.reviewers || []).some((row) => row.accountId === who.id) || task.receiverId === who.id) return fail("提交人不能兼任审核或接收人");
      task.assigneeId = who.id;
      task.assigneeName = who.display_name || "";
      if (task.status === "待分派") task.status = "待提交";
    }
    if (type === "proxy") {
      task.proxy = { accountId: who.id, name: who.display_name || "", forId: me.id, forName: previous, at: Date.now() };
    }
    log(task, me, type === "leave" ? "离岗交接" : type === "proxy" ? "代办" : type === "transfer" ? "转派" : "分派", `${previous || "待分派"} → ${who.display_name || ""}`, previous || "待分派");
    return { ok: true, state: next, result: { taskId: task.id } };
  }
  if (type === "confirm") {
    if (!capsFor(who, null).confirm) return fail("不能确认节点");
    const node = nodeById(body.nodeId);
    if(node?.id==="st-minutes"&&!String(body.evidence||"").trim())return fail("请登记决议编号和印发文件号");
    if (!node) return fail("没有这个节点");
    const unitId = body.unitId || "";
    const sec = body.sec || "";
    const rows = next.tasks.filter((row) => row.nodeId === node.id && row.unitId === unitId && row.sec === sec);
    if (!rows.length || rows.some(r=>!r.opened)) return fail("节点未开放或范围有误");
    if(node.id==="cl-final"&&rows.some(t=>!hasMandate(t,me.id)))return fail("请由有效授权的确认人办理")
    if(rows.some(t=>!passed(t)||blockers(next,t).length||t.correction))return fail("请先处理前置资料或补正申请")
    if(rows.some(t=>protectedStep(t)&&!t.steps.some(r=>r.kind==="confirm"&&r.by===t.mandate?.id&&r.by&&r.at>=t.mandate.from&&r.at<=t.mandate.until&&!t.versions.some(v=>v.by===r.by))))return fail("缺少独立确认")
    const unclear = rows.filter((row) => row.must === TBD);
    if (!node.confirmRole || node.release === TBD) {
      return fail(unclear.length ? `待确认：${unclear.map((row) => row.file).join("、")}。手册没写清这一条，不能确认` : "放行条件待确认，不能确认");
    }
    if (me.role_id !== node.confirmRole) return fail("节点确认人不是这个岗位");
    if (unclear.length) return fail(`待确认：${unclear.map((row) => row.file).join("、")}。手册没写清这一条，不能确认`);
    const unassigned = rows.filter((row) => row.needsReviewer || row.status === "待分派审核人" || (!row.exempt && (row.reviewers || []).some((item) => !item.accountId) && row.must === "必交" && row.status !== "未发生"));
    if (unassigned.length) {
      const posts = unassigned.map((row) => `${row.file} ${ROLE_LABEL[(row.reviewers || []).find((item) => !item.accountId)?.roleId] || "审核人"}`).join("、");
      return fail(`审核人待分派：${posts}。去账号管理把这个岗位分派到这份资料后再确认`);
    }
    if ((node.needs || []).some((id) => !needMet(next.confirms, id, unitId, sec))) return fail("前置节点还没有确认");
    const prevIdx = STAGES.findIndex((item) => item.id === node.stage);
    if (prevIdx > 0) {
      const prevStage = STAGES[prevIdx - 1].id;
      const gates = NODES.filter((item) => item.stage === prevStage && stageGate(item));
      const waiting = gates.filter((item) => !needMet(next.confirms, item.id, unitId, sec));
      if (waiting.length) return fail(`上一阶段还没有确认：${waiting.map((item) => item.name).join("、")}`);
    }
    const lack = rows.filter((row) => row.must === "必交" && !reviewed(row) && row.status !== "已签收" && row.status !== "未发生");
    if (lack.length) return fail(`${lack.map((row) => `缺${row.file}，由${row.assigneeName || row.post || "待分派"}补交`).join("；")}。不能确认`);
    if(rows.some(t=>t.must==="必交" && (currentStep(t)||t.status==="待签收"||(t.receiverRole && t.status!=="已签收")))) return fail("尚有未签收或未完成的步骤");
    if (rows.some((row) => row.must === "条件适用" && row.status !== "未发生" && row.status !== "未开放" && !reviewed(row) && row.status !== "已签收")) return fail("已发生的资料还没办完");
    if (rows.some((row) => row.filing === "要归档" && (reviewed(row) || row.status === "已签收") && !effectiveFiling(row))) return fail("还有待归档，不能确认");
    const participants = rows.filter((row) => row.must === "必交" || (row.must === "条件适用" && row.status !== "未发生" && row.status !== "未开放"));
    const versions = participants.map((row) => {
      const ver = currentVersion(row);
      return { taskId: row.id, file: row.file, n: ver?.n || 0, sha256: ver?.sha256 || "" };
    });
    const key = [node.id, unitId, sec, ...versions.map((row) => `${row.taskId}:${row.n}`).sort()].join("|");
    const prev = next.confirms.find((row) => row.key === key && !row.needsReview);
    if (prev) return { ok: true, state: next, result: { ...prev, opened: [] }, replay: true };
    const record = {
      id: `NC-${next.confirms.length + 1}`,
      key,
      nodeId: node.id,
      evidence:String(body.evidence||"").trim().slice(0,200),
      unitId,
      sec,
      by: me.id,
      name: me.display_name || "",
      at: Date.now(),
      versions,
      needsReview: false,
    };
    next.confirms.push(record);
    for(const t of rows)log(t,me,"节点确认",record.evidence||node.name,me.display_name);
    const openedIds = openNext(next, node, record);
    return { ok: true, state: next, result: { ...record, opened: openedIds } };
  }
  if (type === "waiver") {
    if (!capsFor(me, null).confirm) return fail("不能登记");
    const basis = String(body.basis || "").trim();
    if (!basis || !body.ownerId || !body.due) return fail("请填写原因、责任人和期限");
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
    if(!task.correction||task.correction.by===me.id||!["owner_arch","owner_leader"].includes(me.role_id)||me.is_admin||task.correction.version!==Number(body.version))return fail("需由另一名档案人员或分管领导复核补正")
    const request=task.correction
    delete task.correction
    const ver = task.versions.find((row) => row.n === Number(body.version));
    if (!ver) return fail("没有这个版本");
    const reason = String(body.reason || "").trim();
    if (!reason) return fail("请写明原因");
    const subject=task.filed||pendingLegacy(task)
    if(!subject||subject.version!==ver.n||subject.sha256!==ver.sha256)return fail("补正版本已变化")
    ver.voided = true;
    markNeedsReview(next, task, ver.n);
    if (subject.version === ver.n) {
      task.filed = null;task.archiveNo="";task.volume="";
      task.signed = null;
      task.status = "退回待改";
      task.returnReason = reason;
      task.returnKind = "review";
      for (const reviewer of task.reviewers || []) {
        reviewer.status = "";
        reviewer.at = 0;
        reviewer.note = "";
      }
    }
    const affected = [task.nodeId];
    for(const b of next.batches)if(b.items.some(i=>i.taskId===task.id&&i.version===ver.n)){
      if(b.status==="待签收")b.status="已撤销"
      next.inbox.push({receiverId:b.receiverId,taskId:task.id,batchId:b.id,version:ver.n,at:Date.now(),reason})
    }
    if(task.steps?.length){
      const start=task.steps.find(r=>r.kind==="upload")
      for(const r of task.steps)if(r.order>=start.order)Object.assign(r,{status:"",at:0,by:""})
      task.assigneeId=start.accountId;task.assigneeName=start.name;task.locked=false
    }
    for(const t of next.tasks)if(blockers(next,t).length&&!affected.includes(t.nodeId))affected.push(t.nodeId)
    for(const c of next.confirms){
      if(!affected.includes(c.nodeId)||task.unitId&&c.unitId&&task.unitId!==c.unitId||task.sec&&c.sec&&task.sec!==c.sec)continue
      if(c.nodeId===task.nodeId||next.tasks.some(r=>r.nodeId===c.nodeId&&inConfirmedScope(r,c.unitId,c.sec)&&blockers(next,r).length))c.needsReview=true
    }
    next.voids.push({ request, taskId: task.id, version: ver.n, reason, by: me.id, name: me.display_name || "", at: Date.now(), affected });
    log(task, me, "作废", reason, me.display_name || "");
    return { ok: true, state: next, result: { affected } };
  }
  if (type === "batch" || type === "reissue") {
    if (!capsFor(who, null).assign && !capsFor(who, null).upload) return fail("不能组批");
    const ids = Array.isArray(body.taskIds) ? body.taskIds : [];
    if(new Set(ids).size!==ids.length)return fail("请勿重复组批")
    const scopeUnit = body.unitId || "";
    const scopeSec = body.sec || "";
    const items = [];
    for (const id of ids) {
      const row = next.tasks.find((item) => item.id === id);
      if (!row) return fail("清单里有不存在的资料");
      if (!capsFor(who, row).search) return fail("这份资料不在授权范围里");
      if (scopeSec && row.sec && row.sec !== scopeSec) return fail("项目范围对不上");
      if (scopeUnit && row.unitId && row.unitId !== scopeUnit) return fail("项目范围对不上");
      const operational=row.nodeId==="cm-sign"&&row.status==="待签收"&&row.receiverId===body.receiverId
      if(row.correction||blockers(next,row).length||(!operational&&(!validFiled(next,row))))return fail("仅可移交有效入卷件")
      const approved = ["已审核", "已签收", "已回写", "待签收"].includes(row.status);
      if (!approved || row.status === "待分派审核人") return fail(`${row.file}还没审核`);
      if (row.filing === "要归档" && !effectiveFiling(row)) return fail(`${row.file}还没入卷`);
      const ver = currentVersion(row);
      if (!ver) return fail(`${row.file}还没有版本`);
      if (next.batches.some(batch=>batch.status!=="已撤销"&&!batch.returns.some(r=>r.taskId===row.id)&&batch.items.some(item=>sameTransfer(row,item,ver)))) {
        return fail(`${row.file}的 V${ver.n} 已组批，不能重复移交`);
      }
      items.push({
        taskId: row.id,
        file: row.file,
        version: ver.n,
        sha256: ver.sha256,
        archiveNo: row.filed?.archiveNo || String(body.archiveNo || "").trim(),
        volume: row.filed?.vol || String(body.volume || "").trim(),
        operational,itemNo:row.filed?.meta?.item||null,manifest:manifest(row),
      });
    }
    if(new Set(items.map(i=>i.operational)).size>1)return fail("移交生产和档案须分别组批")
    if (!items.length) return fail("批次是空的");
    if (items.some((item) => !item.archiveNo || !item.volume || !item.sha256)) return fail("要有档号、版本和校验值");
    const receiverId = String(body.receiverId || "");
    if (!receiverId) return fail("接收人待分派");
    const receiver = (accounts || []).find((row) => row.id === receiverId && row.disabled !== true);
    if (!receiver) return fail("接收账号不存在或已停用");
    if (receiver.id === me.id) return fail("组批人不能签收自己发出的批次");
    for (const item of items) {
      const row = next.tasks.find((taskRow) => taskRow.id === item.taskId);
      if (receiverId === row?.uploaderId || (!row?.uploaderId && receiverId === row?.assigneeId)) return fail(`${item.file}的接收人不能是提交人`);
      if(!["owner_arch","gm_office","branch"].includes(receiver.role_id))return fail("请选择档案组、综合办或接管分公司")
      if (!capsFor(actor(next, receiver), row).search) return fail(`${item.file}不在接收人的授权范围里`);
    }
    if (type === "reissue") {
      const prev = next.batches.find((row) => row.id === body.supplementOf);
      if (!prev||!items.every(i=>prev.returns.some(r=>r.taskId===i.taskId))) return fail("补发资料与原退回清单不符");
      if (prev.status === "待签收") return fail("原批次还没签完");
    }
    next.seq += 1;
    const batch = {
      id: `B-${next.seq}`,
      items,
      receiverId,
      createdBy: me.id,
      status: "待签收",
      supplementOf: type === "reissue" ? String(body.supplementOf || "") : "",
      returns: [],
      at: Date.now(),
    };
    next.batches.push(batch);
    for (const item of items) {
      const row = next.tasks.find((taskRow) => taskRow.id === item.taskId);
      if (!row) continue;
      if(!item.operational)row.archiveNo = item.archiveNo;
      row.volume = item.volume;
      row.batchId = batch.id;
    }
    return { ok: true, state: next, result: batch };
  }
  if (type === "batchSign") {
    const batch = next.batches.find((row) => row.id === body.batchId);
    if (!batch) return fail("没有这个批次");
    if (batch.status === "已签收") return fail("这个批次已经签收，更正请补发");
    if (me.id !== batch.receiverId) return fail("指定接收人才能签收");
    if (me.id === batch.createdBy) return fail("组批人不能自行签收");
    if (batch.status !== "待签收") return fail("这个批次已经办理，补正请另建补发批次");
    const rejectIds = new Set(Array.isArray(body.reject) ? body.reject.map((row) => row.taskId) : []);
    if (rejectIds.size && ![...rejectIds].every((id) => batch.items.some((item) => item.taskId === id))) return fail("退回的不在这个批次里");
    const reason = String(body.reason || "").trim();
    if (rejectIds.size && !reason) return fail("请写退回原因");
    for (const item of batch.items) {
      const row = next.tasks.find((taskRow) => taskRow.id === item.taskId);
      const version = row?.versions?.find((ver) => ver.n === item.version);
      if (!row || row.correction||blockers(next,row).length||(item.operational?row.nodeId!=="cm-sign"||row.status!=="待签收"||row.receiverId!==me.id:!validFiled(next,row)||row.filed.archiveNo!==item.archiveNo||row.filed.vol!==item.volume||row.filed.meta.item!==item.itemNo)||manifest(row)!==item.manifest|| !version || version.voided || version.replaced || currentVersion(row)?.n !== item.version || version.sha256 !== item.sha256) return fail(`${item.file}的批次版本已失效，请重新组批`);
      if (me.id === row.uploaderId || (!row.uploaderId && me.id === row.assigneeId)) return fail(`${item.file}不能由提交人签收`);
    }
    for (const item of batch.items) {
      const row = next.tasks.find((taskRow) => taskRow.id === item.taskId);
      if (!row) continue;
      if (rejectIds.has(item.taskId)) {
        if(item.operational){row.status="退回待改";row.returnReason=reason;row.returnKind="sign";row.returnTo={accountId:me.id,roleId:me.role_id,name:me.display_name||""}}
        if (!Array.isArray(row.returns)) row.returns = [];
        row.returns.push({ reason, by: me.id, name: me.display_name || "", roleId: me.role_id || "", at: Date.now(), version: item.version });
        log(row, me, "逐件退回", reason, me.display_name || "");
      } else {
        if(item.operational){
          row.status="已签收"
          row.signed={by:me.id,name:me.display_name,at:Date.now(),version:item.version,sha256:item.sha256,delivererId:row.uploaderId,delivererName:row.uploaderName}
        }
        log(row, me, "逐件签收", `批次 ${batch.id} 第 ${item.version} 次提交`, me.display_name || "");
      }
    }
    batch.receipt={by:me.id,at:Date.now(),opinion:String(body.opinion||"").slice(0,300)}
    if (rejectIds.size && rejectIds.size < batch.items.length) {
      batch.status = "部分退回";
      batch.returns = [...rejectIds].map((id) => ({ taskId: id, reason }));
    } else if (rejectIds.size === batch.items.length) {
      batch.status = "已退回";
      batch.returns = [...rejectIds].map((id) => ({ taskId: id, reason }));
    } else {
      batch.status = "已签收";
      batch.signed = { by: me.id, name: me.display_name || "", at: Date.now(), opinion: String(body.opinion || "").slice(0, 500) };
    }
    return { ok: true, state: next, result: batch };
  }
  if (type === "place") {
    if (!(who.is_admin === true || who.isAdmin === true)) return fail("不能改账号范围");
    const account = (accounts || []).find((row) => row.id === body.accountId && row.disabled !== true);
    if (!account) return fail("没有这个人");
    if(!account.role_id.startsWith("sec_") || !next.sections.some(s=>s.id===body.sec)) return fail("请选择标段岗位及标段");
    if(next.tasks.some(t=>t.sec && t.sec!==body.sec && t.assigneeId===account.id && t.versions.length)) return fail("该账号已有其他标段记录");
    const row = {
      accountId: account.id,
      org: String(body.org || "").slice(0, 40),
      post: String(body.post || "").slice(0, 40),
      projectId: String(body.projectId || next.project?.id || ""),
      sec: String(body.sec || "").slice(0, 8),
    };
    next.assignments = next.assignments.filter((item) => item.accountId !== account.id);
    next.assignments.push(row);
    return { ok: true, state: next, result: row };
  }
  if (type === "handoff") {
    if (!(who.is_admin === true || who.isAdmin === true)) return fail("不能移交任务");
    const target = (accounts || []).find((row) => row.id === body.accountId && row.disabled !== true);
    if (!target || target.id===body.fromId || !body.fromId) return fail("没有这个人");
    if(!accounts.some(a=>a.id===body.fromId && a.role_id===target.role_id))return fail("请移交给同一岗位人员");
    const from=body.fromId, to=target.id
    let moved=0
    for(const i of next.inbox)if(i.receiverId===from&&!i.ackAt){
      i.previousReceiver=from;i.receiverId=to;moved++
    }
    if(next.heads?.[target.role_id]===from){next.heads[target.role_id]=to;moved++}
    for(const b of next.batches)if(b.status==="待签收"&&b.receiverId===from){
      if(to===b.createdBy||b.items.some(i=>next.tasks.find(t=>t.id===i.taskId)?.uploaderId===to))return fail("接替人参与了该批次报送")
      b.receiverId=to;moved++
    }
    for(const row of next.tasks){
      if(row.filed||settled(row))continue
      const before=moved
      if(row.mandate?.id===from&&row.steps.some(r=>r.kind==="confirm"&&!r.status))return fail("请先重新指定授权确认人")
      const seats=[...(row.reviewers||[]),...(row.steps||[])]
      if(seats.some(r=>!r.status&&r.accountId===from)&&
        (row.uploaderId===to||row.reviewers.some(r=>r.accountId===to)))return fail("接替人存在职责冲突 · "+row.file)
      if(row.sec&&target.role_id.startsWith("sec_")&&[row.assigneeId,...seats.map(r=>r.accountId)].includes(from)&&!capsFor(actor(next,target),row).search)return fail("接替人不在对应标段")
      for(const r of seats)if(!r.status&&r.accountId===from){
        r.accountId=to;r.name=target.display_name;if(r.pin===from)r.pin=to;moved++
      }
      for(const k of ["assignee","receiver","host"])if(row[k+"Id"]===from){
        row[k+"Id"]=to;row[k+"Name"]=target.display_name;moved++
      }
      if(row.proxy?.accountId===from){row.proxy=null;moved++}
      if(row.route)for(const k of ["submitId","receiveId"])if(row.route[k]===from)row.route[k]=to
      if(before!==moved)log(row,me,"经办交接",from+" → "+to)
    }
    for(const g of next.grants)if(g.roleId&&g.accountId===from)g.accountId=to
    return { ok: true, state: next, result: { moved } };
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
  if (type === "catalog") {
    if (me.role_id !== "platform_admin") return fail("不能改材料清单");
    const key = String(body.key || "");
    const file = String(body.file || "").trim();
    if (!key || !file) return fail("要指明改哪一条");
    let spec = null;
    for (const node of next.catalog || []) {
      spec = (node.tasks || []).find((row) => row.key === key) || spec;
    }
    if (!spec) return fail("没有这条材料");
    spec.file = file.slice(0, 80);
    spec.action = String(body.action || `上传${spec.file}`).trim().slice(0, 80);
    const synced = ensureCatalog(next, accounts);
    return { ok: true, state: synced.state, result: { key, file: spec.file } };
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
    status: fileState(task),
    overdue: !!(task.due && task.due < Date.now() && !reviewed(task) && task.status !== "已签收"),
  };
}

export function bj(ts) {
  if (!ts) return "";
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function closeoutUploads(task) {
  const uploads = (task.steps || []).filter((row) => row.kind === "upload");
  if (!uploads.length) return [];
  return uploads.map((step) => {
    const version = [...(task.versions || [])].reverse().find((row) => !row.voided && !row.replaced && (row.stepOrder === step.order || (!row.stepOrder && row.by === step.accountId)));
    if (!version) return null;
    return { post: step.post, title: step.title, name: version.byName || step.name || "", n: version.n };
  }).filter(Boolean);
}

function publicTask(state, me, task, accounts) {
  const caps = capsFor(me, task);
  const missing=blockers(state,task)
  if(me.is_admin||missing.length||task.correction)for(const k of ["upload","approve","sign","filein","confirm","start","return"])caps[k]=false
  if(!allowDecision(task,me))caps.approve=caps.return=false
  if(task.must===TBD || task.must==="不适用" || (task.nodeId==="ex-deliver"&&!task.decision)){
    for(const key of ["assign","upload","occur","approve","confirm","return","sign","filein"]) caps[key]=false;
    caps.resolve=!!me.is_admin && task.opened && !task.decision;
  }
  const ver = currentVersion(task);
  const node = nodeById(task.nodeId);
  caps.confirm=!!caps.confirm && readyToConfirm(state,task);
  const step = currentStep(task);
  const upcoming = (task.steps || []).find((row) => step && row.order > step.order);
  const handleState = task.status === "待签收" ? "待签收" : task.locked && !step ? "已锁定" : task.filed && !step ? "已入卷" : !step && (reviewed(task) || task.status === "已签收") ? "已办结" : task.status === "未开放" ? "未开放" : task.status === "退回待改" ? "退回待改" : fileState(task);
  const nextStep = !step ? (task.locked ? "归档版本已锁定" : "没有") : upcoming ? `${upcoming.post}${upcoming.title}` : (task.doneText || "办结");
  return {
    id: task.id,
    trialPlan:task.trialPlan,legacyReview:!!pendingLegacy(task),renewed:!!(task.legacyFiling&&task.filed?.scheme==="XM"),changes:task.nodeId==="cl-draw"?state.tasks.filter(t=>currentVersion(t)?.change&&capsFor(me,t).search).map(t=>({id:t.id, ...currentVersion(t).change})):[],
    toDeliver:task.filing==="要归档"&&task.must!=="不适用"&&(task.must==="必交"||!["未发生","未开放"].includes(task.status)),missing,correction:task.correction,mandate:task.mandate,received:validFiled(state,task)&&validReceipt(state,task),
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
    submitRole: task.submitRole,
    receiverRole: task.receiverRole,
    coSigners:(caps.approve || (caps.upload && ["待提交","退回待改"].includes(task.status))) ?
      extraSeats(state,me,task,accounts,caps).map(a=>({id:a.id,roleId:a.role_id,name:a.display_name,post:ROLE_LABEL[a.role_id]})):[],
    route:me.is_admin?task.route:undefined,
    confirmPost:ROLE_LABEL[node?.confirmRole]||"",
    nodeDone:needMet(state.confirms,task.nodeId,task.unitId,task.sec),
    pendingPosts:activeSeats(task).map(r=>r.name||ROLE_LABEL[r.roleId]),
    period:task.period||"",
    repeatable:repeatable(task,me),
    
    assignee: task.assigneeName || "待分派",
    assigneeId: task.assigneeId,
    hostPost: task.hostPost || "",
    hostName: task.hostName || (task.hostPost ? "待绑定" : ""),
    exempt: !!task.exempt,
    handlerPost: step ? step.post : (task.hostPost ? "" : ""),
    handlerName: step ? (step.name || "待绑定") : "",
    handleState: task.hostPost ? handleState : "",
    nextStep: task.hostPost ? nextStep : "",
    stepKind: step?.kind || "",
    stepTitle: step?.title || "",
    approvalSteps: (task.steps || []).map((row) => ({ kind: row.kind || "", title: row.title || "", post: row.post || "", name: row.name || "待绑定", status: row.status || "", at: row.at ? bj(row.at) : "", order: row.order || 0 })),
    reviewMode: task.reviewMode || "serial",
    locked: task.locked === true,
    confirmedBy: task.confirmedBy ? { name: task.confirmedBy.name || "", at: bj(task.confirmedBy.at) } : null,
    uploader: task.uploaderName || "",
    uploads: closeoutUploads(task),
    reviewer: step ? (step.name || "待绑定") : (task.status === "待分派审核人" ? "待分派审核人" : (task.reviewers?.[0]?.name || (task.reviewers?.length ? "待分派" : (task.exempt ? "免审" : "")))),
    reviewerPost: step ? step.post : (task.reviewers?.length ? (ROLE_LABEL[task.reviewers[0].roleId] || task.reviewers[0].roleId) : (task.exempt ? "免审" : "待分派")),
    reviewers: (task.reviewers || []).map((row) => ({ pin:me.is_admin?row.pin:undefined, name: row.name || "待分派", post: ROLE_LABEL[row.roleId] || row.roleId || "待分派", roleId: row.roleId || "", status: row.status || "", accountId: row.accountId || "", at: row.at ? bj(row.at) : "", note: row.note || "", order: row.order || 0 })),
    returnTo: task.returnTo ? { name: task.returnTo.name || "待分派", post: ROLE_LABEL[task.returnTo.roleId] || task.returnTo.roleId || "" } : null,
    returns: (task.returns || []).map((row) => ({ reason: row.reason, name: row.name, post: ROLE_LABEL[row.roleId] || row.roleId || "", at: bj(row.at), version: row.version })),
    material:task.material,specKey: task.specKey || "",
    receiver: task.receiverRole ? (task.receiverName || "待分派") : "",
    receiverId: task.receiverId || "",
    status: task.status,
    final: passed(task)&&(!task.filed||validFiled(state,task))&&!task.correction&&!missing.length&&settled(task) && (effectiveFiling(task) || !node?.confirmRole || node.release===TBD || needMet(state.confirms,task.nodeId,task.unitId,task.sec)),
    fileState: task.must===TBD&&task.opened ? "待确认":fileState(task),
    filing: task.filing === "要归档" ? (validFiled(state,task) ? "已入卷" : task.filed?"待复核":"待归档") : (task.filing === TBD ? "归档要求待确认" : ""),
    source: task.sourceNote || "",

    opened: task.opened !== false,
    filed: effectiveFiling(task) ? { valid:validFiled(state,task),meta:task.filed.meta,vol: task.filed.vol, at: bj(task.filed.at), version: task.filed.version, name: task.filed.name || "", archiveNo: task.filed.archiveNo || "" } : null,
    signed: task.signed ? { name: task.signed.name, at: bj(task.signed.at), version: task.signed.version, sha256: task.signed.sha256 || "", opinion: task.signed.opinion || "", deliverer: task.signed.delivererName || "" } : null,
    seal: task.seal,
    handTo: task.handTo,
    returnReason: task.returnReason || "",
    version: ver ? { fields: caps.preview || caps.download ? ver.fields : undefined, n: ver.n, name: ver.name, byName: ver.byName, sha256: ver.sha256, at: bj(ver.at), url: caps.preview ? safeDeskUrl(ver.url) : "" } : null,
    versions: (task.versions || []).map((row) => ({ change:caps.preview?row.change:null,trial:caps.preview?row.trial:null,revisionNo:row.revisionNo,quality:row.quality,dates:caps.preview?row.dates:null,remark: caps.preview || caps.download ? row.remark : undefined, fields: caps.preview || caps.download ? row.fields : undefined, n: row.n, name: row.name, mime: row.mime || "", sha256: row.sha256, at: bj(row.at), replaced: !!row.replaced, voided: !!row.voided, byName: row.byName || "", stepPost: row.stepPost || "", stepTitle: row.stepTitle || "", url: caps.preview || caps.download ? safeDeskUrl(row.url) : "" })),
    archiveNo: task.filed?.archiveNo || "",
    volume: task.volume || "",
    batchId: task.batchId || "",
    sourceCaseId: task.sourceCaseId || "",
    voucherNo: task.voucherNo || "",
    template: "待配置",
    due: task.due ? bj(task.due) : "没有截止",
    caps,
    logs: me.is_admin === true || me.isAdmin === true ? (task.logs || []).map((row) => ({ at: bj(row.at), act: row.act, note: row.note, name: row.name, identity: row.identity })) : undefined,
    release: node?.release || TBD,
  };
}

export function fileState(task) {
  if (!task) return "";
  if (task.filing === "要归档" && !effectiveFiling(task) && task.sourceCaseId) return "待归档";
  if (task.status === "未开放") return "未开放";
  if (task.status === "待分派审核人") return "待分派审核人";
  if (task.status === "待签收") return "待签收";
  if (!currentVersion(task) && ["已审核", "已签收", "已回写"].includes(task.status)) return "待提交";
  if (task.filing === "要归档" && !effectiveFiling(task) && (reviewed(task) || task.status === "已签收")) return "待归档";
  if (task.filing === "要归档" && effectiveFiling(task)) return "已入卷";
  if ((reviewed(task) || task.status === "已签收" || task.status === "已回写") && currentVersion(task)) return "已办结";
  return task.status;
}

function readyToConfirm(state,t){
  if(!passed(t)||blockers(state,t).length||t.correction)return false
  const node=nodeById(t.nodeId);
  if(!node?.confirmRole || node.release===TBD || needMet(state.confirms,node.id,t.unitId,t.sec)) return false;
  if(node.needs?.some(id=>!needMet(state.confirms,id,t.unitId,t.sec))) return false;
  return state.tasks.filter(r=>r.nodeId===t.nodeId && r.unitId===t.unitId && r.sec===t.sec).every(r=>r.status==="未发生"||r.status==="不适用"||settled(r));
}

function nodeState(state, node, scope) {
  const group=state.tasks.filter(t=>t.nodeId===node.id && taskScopeOk(t,scope));
  if(group.length && group.every(t=>["未发生","不适用"].includes(t.status))) return "不适用";
  if(group.some(t=>t.must===TBD&&t.opened)) return "待确认";
  if(group.length && (!node.confirmRole||node.release===TBD) && group.every(t=>settled(t)||["未发生","不适用"].includes(t.status))) return "已完成";
  const hits = state.confirms.filter((row) => row.nodeId === node.id && taskScopeOk({ unitId: row.unitId, sec: row.sec }, scope));
  if (hits.some(row=>row.needsReview&&!needMet(hits,node.id,row.unitId,row.sec))) return "需复核";
  if (hits.length) return scopeRows(state,node).filter(sc=>taskScopeOk(sc,scope)).every(sc=>needMet(hits,node.id,sc.unitId,sc.sec)) ? "已完成" : "部分完成";
  return "未开始";
}

function engineeringFromPlans(plans, scopeLabel, scopeId) {
  const approved = (plans || []).map((row) => row.effective).filter(Boolean);
  const empty = { text: "没有批准计划", stage: "", node: "", date: "", block: "没有批准计划", done: [] };
  if (!approved.length) return empty;
  const matched = approved.filter((row) => scopeLabel && (scopeLabel.includes(row.unit) || scopeLabel.includes(row.sec)));
  const chosen = scopeId === "project" ? (approved.length === 1 ? approved : []) : matched;
  if (!chosen.length) return { ...empty, text: "没有这个范围的批准计划", block: "没有这个范围的批准计划" };
  const plan = chosen[0];
  const nodes = plan.nodes || [];
  const done = nodes.filter((row) => row.actual);
  const current = nodes.find((row) => !row.actual) || null;
  return {
    text: "已批准",
    stage: current?.stage || (done.at(-1)?.stage || ""),
    node: current?.node || "",
    date: current?.approved || "",
    block: current ? "" : "",
    done: done.map((row) => row.stage),
    planId: plan.id || "",
  };
}

export function viewDesk(state, me, plans, scope, accounts) {
  const chosen = scope || "project";
  const person = actor(state, me);
  const visible = state.tasks.filter((task) => capsFor(person, task).search && taskScopeOk(task, chosen));
  const opened = visible.filter((task) => task.opened !== false && task.status !== "未开放");
  const archiveDone = (task) => task.must === "必交" && task.status !== "待分派审核人" && ["已办结", "已入卷"].includes(fileState(task));
  const archiveMissing = (task) => task.must === "必交" && task.status !== "未发生" && task.status !== "未开放" && !archiveDone(task);
  const nodes = NODES.map((node) => ({
    id: node.id,
    stage: node.stage,
    name: node.name,
    parallel: node.parallel,
    order: node.order,
    state: nodeState(state, node, chosen),
    release: node.release,
    confirmRole: node.confirmRole || "",
    scope: node.scope,
    source: node.tasks[0]?.sourceNote || "",
  }));
  const scopes = [
    { id: "project", label: state.project.name },
    ...state.units.map((unit) => ({ id: `unit:${unit.id}`, label: unit.name })),
    ...state.sections.map((sec) => ({ id: `sec:${sec.id}`, label: sec.name })),
  ];
  const scopeLabel = scopes.find((row) => row.id === chosen)?.label || "";
  const engineering = engineeringFromPlans(plans, scopeLabel, chosen);
  const actionable=opened.filter(t=>!t.correction&&!blockers(state,t).length)
  const mine = {
    corrections:opened.filter(t=>t.correction&&t.correction.by!==me.id&&["owner_arch","owner_leader"].includes(me.role_id)).map(t=>t.id),
    plans:opened.filter(t=>me.role_id==="project_lead"&&!me.is_admin&&trialTask(t)&&!t.trialPlan).map(t=>t.id),
    mandates:opened.filter(t=>me.is_admin&&protectedStep(t)&&!t.filed&&!hasMandate(t,t.mandate?.id)).map(t=>t.id),
    resolve: opened.filter(t=>person.is_admin && t.must===TBD).map(t=>t.id),
    submit: actionable.filter((task) => task.must!==TBD && (task.assigneeId === me.id || task.proxy?.accountId === me.id) && (task.status === "待提交" || task.status === "待分派")).map((task) => task.id),
    returned: actionable.filter((task) => task.assigneeId === me.id && task.status === "退回待改").map((task) => task.id),
    review: actionable.filter((task) => onReviewTurn(me, task) || allowDecision(task,me)&& (currentStep(task)?.accountId === me.id && ["review", "confirm"].includes(currentStep(task).kind) && task.status === "待审核")).map((task) => task.id),
    sign: actionable.filter((task) => (task.receiverId === me.id && task.status === "待签收" && !task.steps?.length) || (currentStep(task)?.kind === "sign" && currentStep(task).accountId === me.id && task.status === "待签收")).map((task) => task.id),
    filing: actionable.filter((task) => capsFor(me, task).filein).map((task) => task.id),
    confirm: actionable.filter((task) => {
      const node = nodeById(task.nodeId);
      if (!node || node.confirmRole !== me.role_id || !readyToConfirm(state,task)) return false;
      if (!["已审核", "已签收", "已回写"].includes(task.status) || !currentVersion(task)) return false;
      return !state.confirms.some((row) => row.nodeId === node.id && !row.needsReview && (row.unitId || "") === (task.unitId || "") && (row.sec || "") === (task.sec || ""));
    }).map((task) => task.id),
  };
  const confirmedIds = opened.filter(archiveDone).map((task) => task.id);
  const reviewIds = opened.filter((task) => task.status === "待审核").map((task) => task.id);
  const missingIds = opened.filter(archiveMissing).map((task) => task.id);
  return {
    rev: state.rev || 0,delivery:delivery(state,visible),
    archiveCode:state.archiveCode||null,project: state.project,
    scope: chosen,
    scopes,
    me: { id: me.id, name: me.display_name || "", roleId: me.role_id, admin: me.is_admin === true || me.isAdmin === true },
    home: {
      engineering,
      stages: STAGES.map((stage) => ({
        ...stage,
        complete: stageComplete(state,stage),
        nodes: nodes.filter((node) => node.stage === stage.id),
        parallel: [...new Set(nodes.filter((node) => node.stage === stage.id && node.parallel).map((node) => node.parallel))],
      })),
      archive: {
        confirmed: confirmedIds.length,
        review: reviewIds.length,
        missing: missingIds.length,
      },
      confirm: {
        num: nodes.filter(n=>n.state==="已完成" && visible.some(t=>t.nodeId===n.id)).length,
        den: nodes.filter(n=>n.state!=="不适用"&&visible.some(t=>t.nodeId===n.id)).length,
        review: state.confirms.filter(row=>row.needsReview&&!needMet(state.confirms,row.nodeId,row.unitId,row.sec)).length,
      },
      hints: {
        plan: engineering.block || "",
        owner: opened.some((task) => !task.assigneeId) ? "无责任人" : "",
        material: missingIds.length ? "待补资料" : "",
      },
      mine:me.is_admin?{resolve:mine.resolve,mandates:mine.mandates}:mine,
    },
    queues: {
      confirmed: opened.filter(archiveDone).map((task) => queueRow(state, task)),
      review: opened.filter((task) => task.status === "待审核").map((task) => queueRow(state, task)),
      missing: opened.filter(archiveMissing).map((task) => queueRow(state, task)),
      returned: opened.filter((task) => task.status === "退回待改").map((task) => queueRow(state, task)),
      overdue: opened.filter((task) => task.due && task.due < Date.now() && !archiveDone(task)).map((task) => queueRow(state, task)),
      unassigned: opened.filter((task) => !task.assigneeId || task.status === "待分派" || task.status === "待分派审核人").map((task) => queueRow(state, task)),
      filing: visible.filter((task) => fileState(task) === "待归档").map((task) => queueRow(state, task)),
    },
    tasks: visible.map((task) => publicTask(state, person, task, accounts)),
    heads:person.is_admin?state.heads||{}:{},
    people: capsFor(person, null).assign ? (accounts || []).filter((row) => row.disabled !== true).map((row) => ({ id: row.id, name: row.display_name || "", roleId: row.role_id, post: ROLE_LABEL[row.role_id] || row.role_id })) : [],
    batches: (state.batches || []).filter((batch) => batch.receiverId === me.id || capsFor(person, null).assign).map((batch) => ({
      ...batch,
      items: batch.items.map((item) => ({ ...item })),
    })),
    inbox: state.inbox.filter(i=>i.receiverId===me.id&&!i.ackAt),
    confirms: state.confirms,
    voids: state.voids,
    assignments: (me.is_admin === true || me.isAdmin === true) ? (state.assignments || []) : (state.assignments || []).filter((row) => row.accountId === me.id),
    catalog: me.role_id === "platform_admin" ? (state.catalog || []).map((node) => ({
      id: node.id,
      name: node.name,
      stage: STAGES.find((row) => row.id === node.stage)?.name || node.stage,
      tasks: (node.tasks || []).map((spec) => ({
        key: spec.key,
        file: spec.file,
        must: spec.must,
        org: spec.org,
        post: spec.post,
        review: (spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : [])).map((id) => ROLE_LABEL[id] || id).join(spec.reviewMode === "parallel" ? "、" : " → ") || (spec.exempt ? "免审" : "待分派"),
      })),
    })) : [],
    logs: (me.is_admin === true || me.isAdmin === true) ? state.tasks.flatMap(task => (task.logs || []).map(row => ({
      taskId: task.id, file: task.file, act: row.act, name: row.name, note: row.note, at: row.at,
    }))).sort((a,b)=>b.at-a.at).slice(0,80).map(row=>({...row,at:bj(row.at)})) : undefined,
  };
}

const ROLE_LABEL = {
  owner_inv: "投发部门", kean: "科安部", owner_eng: "金开工程管理部", owner_arch: "金开档案组", owner_qs: "金开质量管理", owner_plan: "金开计划管理", owner_mat: "金开物资管理", risk: "风险部", owner_fin: "财务部", capital: "资本部",
  purchase: "采购部", strategy: "战略部", market: "营销部", gm_office: "综合办", hr: "人力部", digital: "数科部",
  audit: "审计部", branch: "分公司", init_body: "立项审核人", startup_body: "工程启动决议经办人", handover_body: "移交生产决议经办人",
  board: "总办会纪要经办人", gm: "总经理", project_lead:"项目负责人", pmo: "项目部", owner_leader: "分管领导", design: "设计院", sup_eng: "监理",
  sec_q: "标段质检员", sec_pm: "标段项目经理", sec_tech: "标段技术负责人", sec_doc: "标段资料员", sec_safe: "标段安全员", gc_q: "总包资料负责人", gc_pm: "总包项目经理", gc_tech: "总包技术负责人", sup_chief: "监理总监", platform_admin: "平台管理员",
};

export function matrixRows() {
  const rows = [];
  for (const node of NODES) {
    const stage = STAGES.find((item) => item.id === node.stage)?.name || "";
    for (const spec of node.tasks) {
      const reviewers = spec.reviewRoles || (spec.reviewRole ? [spec.reviewRole] : []);
      const review = reviewers.length ? reviewers.map((id) => ROLE_LABEL[id] || id).join(spec.reviewMode === "parallel" ? "、" : " → ") : (spec.exempt ? "免审" : (spec.kind === "voucher" ? "外部完成，只回写凭证" : "待分派审核人"));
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
