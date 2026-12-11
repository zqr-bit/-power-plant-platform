(function () {
  const esc = (s) => String(s ?? "").replaceAll("业主", "金开").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let VIEW = null;
  let deskHash = "";
  const PARTY = /^(sec_|gc_|sup_|design|comm|vendor|lab|mat_clerk|purchase|pmo)/;
  const APPROVE = /^(init_body|startup_body|handover_body|board|gm|owner_leader|kean|risk)$/;

  async function load() {
    const scope = sessionStorage.getItem("deskScope") || "project";
    const res = await fetch("/api/desk?scope=" + encodeURIComponent(scope), { credentials: "same-origin" });
    if (res.status === 401) { await dropSession("登录已失效，请重新登录"); return null; }
    VIEW = await res.json();
    return VIEW;
  }

  async function act(body) {
    body.rev = VIEW.rev;
    const res = await fetch("/api/desk/act", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) { toast(data.message || "别人刚保存过"); await show(hash()); return data; }
    if (!res.ok) { toast(data.message || "没有办成"); return data; }
    toast("已记下");
    await show(hash());
    return data;
  }

  function hash() {
    const h = (location.hash || "#home").split("?")[0];
    const [k, a] = h.slice(1).split("/");
    return { k: k || "home", a: a || "" };
  }

  function taskBy(id) { return (VIEW.tasks || []).find((row) => row.id === id); }

  function stateTag(state) {
    const cls = state === "已完成" ? "t-g" : state === "进行中" ? "t-b" : state === "等前置" ? "t-a" : "t-n";
    return `<span class="tag ${cls}">${esc(state)}</span>`;
  }

  function scopeBar() {
    return `<div class="plan-pick"><span>范围</span><select class="f" id="deskScope">${VIEW.scopes.map((row) => `<option value="${esc(row.id)}" ${row.id === VIEW.scope ? "selected" : ""}>${esc(row.label)}</option>`).join("")}</select></div>`;
  }

  function hero() {
    return `<div class="hero"><div class="hero-photo"></div><div class="hero-copy"><h1>我的工作台</h1></div></div>`;
  }

  function queueTable(rows) {
    if (!rows.length) return `<p class="look">没有</p>`;
    return `<table><tr><th>单位</th><th>负责人</th><th>截止</th><th>版本</th><th>动作</th></tr>${rows.map((row) => `<tr><td>${esc(row.unit)}</td><td>${esc(row.owner)}</td><td>${esc(row.due)}</td><td>${esc(row.version)}</td><td><a href="#task/${esc(row.id)}">${esc(row.action)}</a></td></tr>`).join("")}</table>`;
  }

  const OFF_STAGE = new Set(["收尾", "试运"]);
  const OFF_NODE = new Set(["预交割会", "交割"]);

  function stageLabel(name) {
    if (!name || OFF_STAGE.has(name)) return "";
    return name;
  }

  function nodeLabel(name) {
    if (!name || OFF_NODE.has(name)) return "";
    return name;
  }

  function axis() {
    const eng = VIEW.home.engineering || {};
    const stages = (VIEW.home.stages || []).filter((stage) => stageLabel(stage.name));
    const planned = !!(eng.stage || (eng.done || []).length);
    if (!planned) {
      const words = eng.block || eng.text || "没有批准计划";
      return `<section class="card mile-card" style="margin-bottom:12px"><h3>里程碑</h3><p class="mile-none">${esc(words)}</p></section>`;
    }
    const currentName = stageLabel(eng.stage);
    const currentAt = stages.findIndex((stage) => stage.name === currentName);
    const nextName = nodeLabel(eng.node);
    const steps = stages.map((stage, index) => {
      const current = index === currentAt;
      const done = !current && (currentAt > index || (eng.done || []).includes(stage.name));
      const kind = current ? "now" : done ? "done" : "wait";
      const mark = current ? "当前" : done ? "已完成" : "未开始";
      const node = current && nextName ? `<span class="mile-node"><i>当前节点</i>${esc(nextName)}${eng.date ? `<small>${esc(eng.date)}</small>` : ""}</span>` : "";
      return `<button type="button" class="mile-step ${kind} desk-stage" data-stage="${esc(stage.id)}"><span class="mile-dot" aria-hidden="true"></span><b>${esc(stage.name)}</b><span class="mile-mark">${mark}</span>${node}</button>`;
    }).join("");
    return `<section class="card mile-card" style="margin-bottom:12px"><h3>里程碑</h3><div class="mile">${steps}</div></section>`;
  }

  function home() {
    const h = VIEW.home;
    const eng = h.engineering || {};
    const hints = [h.hints.plan, h.hints.owner, h.hints.material].filter(Boolean).map((text) => `<p>${esc(text)}</p>`).join("");
    const archive = h.archive || { confirmed: 0, review: 0, missing: 0 };
    const shownStage = stageLabel(eng.stage) || (!eng.stage ? (eng.block || "没有批准计划") : "");
    const shownNode = nodeLabel(eng.node);
    const finalCount = VIEW.tasks.filter((task) => task.filed && task.version && task.filed.version === task.version.n && task.fileState === "已入卷").length;
    const due = h.mine.submit.length + h.mine.returned.length + h.mine.review.length + (h.mine.confirm || []).length + h.mine.sign.length + (h.mine.filing || []).length;
    return `<div class="desk-page"><div class="desk-title"><div><span class="desk-eyebrow">项目档案 · ${esc(VIEW.project.name)}</span><h1>项目总览</h1><p>从应交资料到最终入卷，查看当前卡点和下一步办理人。</p></div><a class="btn p" href="#tasks">处理我的任务 <b>${due}</b></a></div>${scopeBar()}
<div class="desk-metrics"><a class="desk-metric" href="#final"><span>最终档案</span><strong>${finalCount}</strong><small>有效且已入卷</small></a><a class="desk-metric" href="#queue/review"><span>待审核</span><strong>${archive.review}</strong><small>等待指定审核人</small></a><a class="desk-metric" href="#queue/missing"><span>应交缺件</span><strong>${archive.missing}</strong><small>按当前范围统计</small></a><a class="desk-metric" href="#tasks"><span>我的待办</span><strong>${due}</strong><small>提交 · 审核 · 确认 · 签收 · 入卷</small></a></div>
<div class="desk-overview"><section class="card"><span class="desk-eyebrow">当前进度</span><h2>${esc(shownStage || "阶段待确认")}</h2><p>当前节点：${esc(shownNode || "待确认")}${eng.date ? ` · ${esc(eng.date)}` : ""}</p><p class="look">${esc(eng.text || "没有批准计划")}</p><a href="#stages">查看阶段资料 →</a></section><section class="card"><span class="desk-eyebrow">需要处理</span><div class="desk-shortcuts"><a href="#tasks">待我提交 <b>${h.mine.submit.length}</b></a><a href="#queue/returned">退回待改 <b>${h.mine.returned.length}</b></a><a href="#tasks">待我审核 <b>${h.mine.review.length}</b></a><a href="#tasks">待我确认 <b>${(h.mine.confirm || []).length}</b></a><a href="#handover">待我签收 <b>${h.mine.sign.length}</b></a><a href="#tasks">待我入卷 <b>${(h.mine.filing || []).length}</b></a><a href="#queue/unassigned">待分派 <b>${VIEW.queues.unassigned.length}</b></a></div></section></div>
${axis()}<section class="card desk-confirm"><h3>节点确认 <b>${h.confirm.num}/${h.confirm.den}</b></h3>${h.confirm.review ? `<p>需复核 ${h.confirm.review}</p>` : ""}${hints || '<p class="look">节点依据与责任信息在阶段资料中查看。</p>'}</section></div>`;
  }

  function finalArchive() {
    const rows = VIEW.tasks.filter((task) => task.filed && task.version && task.filed.version === task.version.n && task.fileState === "已入卷");
    return `<div class="desk-page"><div class="desk-title"><div><span class="desk-eyebrow">档案组正式工作区</span><h1>最终档案库</h1><p>仅列出已审核、编目入卷的当前有效版本；历史版本和操作记录在资料详情中查看。</p></div><span class="desk-total">${rows.length} 份正式档案</span></div>${scopeBar()}<div class="card desk-filter"><label for="finalQ">检索最终档案</label><input id="finalQ" class="f" type="search" placeholder="文件名、档号、阶段、标段或责任单位"></div><div id="finalHits" class="desk-final-list"></div></div>`;
  }

  function fillFinalArchive() {
    const box = document.getElementById("finalHits");
    if (!box) return;
    const input = document.getElementById("finalQ");
    const q = (input?.value || "").trim().toLowerCase();
    const rows = VIEW.tasks.filter((task) => task.filed && task.version && task.filed.version === task.version.n && task.fileState === "已入卷" && `${task.file} ${task.archiveNo} ${task.stage} ${task.node} ${task.unit} ${task.org} ${task.id}`.toLowerCase().includes(q));
    box.innerHTML = rows.length ? rows.map((task) => `<a class="desk-final-row" href="#task/${esc(task.id)}"><span class="desk-file-icon" aria-hidden="true">档</span><span class="desk-final-main"><b>${esc(task.file)}</b><small>${esc(task.stage)} · ${esc(task.node)} · ${esc(task.unit)}</small><small>责任单位 ${esc(task.org)} · 入卷人 ${esc(task.filed.name || "待核实")} · ${esc(task.filed.at)}</small></span><span class="desk-final-tail"><strong>${esc(task.archiveNo || task.filed.archiveNo)}</strong><small>V${esc(task.version.n)} · 当前有效版</small></span></a>`).join("") : `<div class="card desk-empty">${q ? "没有匹配的最终档案，请调整关键词。" : "当前范围还没有正式入卷的档案。"}</div>`;
    if (input && !input.dataset.bound) { input.dataset.bound = "1"; input.addEventListener("input", fillFinalArchive); }
  }

  function tasks() {
    const mine = VIEW.home.mine;
    const block = (title, ids) => `<div class="card" style="margin-bottom:12px"><h3>${title}</h3>${ids.map((id) => { const t = taskBy(id); return `<a class="duty-row" href="#task/${esc(id)}"><b>${esc(t.action)}</b><small>${esc(t.unit)} · ${esc(t.status)} · ${esc(t.version ? "第 " + t.version.n + " 次提交" : "还没有提交")}</small></a>`; }).join("")}</div>`;
    const groups = [
      ["待我提交", mine.submit],
      ["退回待改", mine.returned],
      ["待我审核", mine.review],
      ["待我确认", mine.confirm],
      ["待我签收", mine.sign],
      ["待我入卷", mine.filing],
    ].map(([title, ids]) => [title, (ids || []).filter((id) => taskBy(id))]).filter(([, ids]) => ids.length);
    if (!groups.length) return `<h1>我的资料任务</h1><div class="card desk-empty"><p class="look">没有待办</p><a href="#stages">查看阶段资料 →</a></div>`;
    return `<h1>我的资料任务</h1>${groups.map(([title, ids]) => block(title, ids)).join("")}`;
  }

  function nodeCard(node) {
    const rows = VIEW.tasks.filter((task) => task.nodeId === node.id);
    const files = rows.map((task) => {
      const state = task.fileState || task.status;
      const good = ["已办结", "已入卷", "已签收"].includes(state);
      const missing = task.must === "必交" && !good;
      const current = task.handlerName || task.assignee || "待分派";
      const next = task.nextStep || (task.status === "退回待改" ? `由 ${task.assignee} 补交新版` : task.status === "待分派审核人" ? "分派审核人" : task.status === "待审核" ? `由 ${task.reviewer || "指定审核人"} 审核` : task.filing === "待归档" ? "档案组编目入卷" : good ? "可查阅归档记录" : `由 ${current} 办理`);
      const action = task.caps.upload ? "上传资料" : task.caps.approve ? "去审核" : task.caps.filein ? "办理入卷" : task.caps.sign ? "去签收" : task.caps.start ? "发起" : "查看详情";
      return `<a class="stage-task" href="#task/${esc(task.id)}"><span class="stage-task-main"><b>${esc(task.file)}</b><small>${esc(task.must)} · 提交 ${esc(task.org)}／${esc(task.assignee)}${task.hostPost ? ` · 主办 ${esc(task.hostPost)}／${esc(task.hostName)}` : ""}</small><small>下一步：${esc(next)}</small></span><span class="stage-task-side"><span class="tag ${good ? "t-g" : missing ? "t-a" : "t-n"}">${esc(state)}</span><span class="stage-task-action">${action} →</span></span></a>`;
    }).join("");
    const source = rows[0] ? rows[0].source : "";
    return `<section class="stage-node"><header class="stage-node-head"><div><h3>${esc(node.name)}</h3><small>${rows.length} 项资料</small></div>${stateTag(node.state)}${node.release === "待确认" ? "<span class=\"tag t-tbd\">条件待确认</span>" : ""}</header><div class="stage-task-list">${files || '<p class="look">当前范围暂无应交资料</p>'}</div>${source ? `<details class="stage-source"><summary>查看手册依据与说明</summary><p>${esc(source)}</p></details>` : ""}</section>`;
  }

  const CHECKPOINTS = [
    ["inv-init", "立项"], ["inv-land", "开发资格"], ["inv-decision", "投决评审"], ["inv-decide", "投资决策"],
    ["st-minutes", "工启会"], ["bd-plan", "工程建设"], ["cm-check", "移交生产"],
    ["cl-settle", "工程结算"], ["cl-accept", "竣工验收"], ["cl-final", "竣工决算"], ["cl-volume", "案卷目录"],
  ];

  function stages(id) {
    const stages = VIEW.home.stages || [];
    const pendingStage = stages.findIndex((stage) => stage.nodes.some((node) => node.state !== "已完成"));
    const activeAt = pendingStage < 0 ? stages.length : pendingStage;
    const shown = stages.slice(activeAt, activeAt + 2);
    const nodeMap = new Map(stages.flatMap((stage) => stage.nodes.map((node) => [node.id, { ...node, stage: stage.name }])));
    const completedCount = CHECKPOINTS.filter(([key]) => nodeMap.get(key)?.state === "已完成").length;
    const currentCheckpoint = Math.max(0, CHECKPOINTS.findIndex(([key]) => nodeMap.get(key)?.state !== "已完成"));
    const checkpoints = CHECKPOINTS.map(([key, label], index) => {
      const node = nodeMap.get(key);
      const state = node?.state || "未开始";
      const cls = state === "已完成" ? "complete" : index === currentCheckpoint ? "active" : "upcoming";
      return `<button class="journey-point ${cls}" type="button" data-checkpoint="${esc(key)}" aria-label="${esc(label)}：${esc(state)}"><span class="journey-dot">${state === "已完成" ? "✓" : String(index + 1).padStart(2, "0")}</span><b>${esc(label)}</b><small>${esc(state)}</small></button>`;
    }).join("");
    const blocks = shown.map((stage, index) => {
      const parallel = stage.nodes.filter((node) => node.parallel);
      const single = stage.nodes.filter((node) => !node.parallel);
      const side = parallel.length ? `<div class="grid2">${parallel.map((node) => `<div class="card">${nodeCard(node)}</div>`).join("")}</div>` : "";
      const open = index === 0 ? "open" : "";
      const tag = index === 0 ? "当前阶段" : "下一阶段";
      return `<details class="card journey-stage" ${open} id="stage-${esc(stage.id)}"><summary><span class="journey-stage-num">0${index + 1}</span><span><small>${tag}</small><b>${esc(stage.name)}</b></span><span class="journey-stage-count">${stage.nodes.length} 个节点 · ${stage.nodes.filter((node) => node.state === "已完成").length} 个已确认</span></summary>${single.map(nodeCard).join("")}${side}</details>`;
    }).join("");
    const filing = (VIEW.queues.filing || []).length;
    return `<div class="desk-page"><section class="journey-hero"><div><span class="desk-eyebrow">PROJECT ARCHIVE JOURNEY · 全过程档案</span><h1>阶段资料</h1><p>先办好当前阶段，再准备下一阶段。每份资料都有责任人、审核意见与最终归档版本。</p></div><div class="journey-hero-mark" aria-hidden="true">档案<br>脉络</div></section>${scopeBar()}<section class="journey-board" aria-label="项目全过程大节点"><div class="journey-board-head"><div><span class="desk-eyebrow">项目全过程</span><h2>关键节点进度</h2></div><span>点击节点查看状态与依据 · 已确认 ${completedCount}/${CHECKPOINTS.length}</span></div><div class="journey-track" style="--journey-progress:${Math.round(completedCount / CHECKPOINTS.length * 100)}%">${checkpoints}</div><div class="journey-node-info" id="checkpointInfo" aria-live="polite">当前阶段：${esc(shown[0]?.name || "全部阶段已确认")} · 下一阶段：${esc(shown[1]?.name || "进入最终档案库")}</div></section><div class="journey-section-heading"><div><span class="desk-eyebrow">FOCUS ON NOW</span><h2>当前与下一阶段</h2></div><a href="#queue/filing">待入卷 ${filing} 项 →</a></div><div class="desk-stages">${blocks}</div>${!shown.length ? '<a class="btn p" href="#final">查看最终档案库</a>' : ""}</div>`;
  }

  function search() {
    return `<h1>档案查询</h1><div class="card" style="margin-bottom:12px"><input id="deskQ" placeholder="文件、单号、档号"> <button class="btn" id="deskExport" type="button">导出清单</button></div><div id="deskHits" class="card"></div>`;
  }

  function fillSearch() {
    const q = (document.getElementById("deskQ") || {}).value || "";
    const box = document.getElementById("deskHits");
    if (!box) return;
    const rows = VIEW.tasks.filter((task) => {
      const signed = task.signed ? `${task.signed.version} ${task.signed.sha256 || ""} ${task.signed.name || ""} ${task.signed.deliverer || ""}` : "";
      const uploadBlob = (task.uploads || []).map((row) => `${row.post} ${row.title} ${row.name}`).join(" ");
      const blob = `${task.file} ${task.action} ${task.id} ${task.archiveNo || ""} ${task.batchId || ""} ${task.volume || ""} ${task.sourceCaseId || ""} ${task.voucherNo || ""} ${task.uploader || ""} ${task.assignee || ""} ${uploadBlob} ${signed} ${(task.versions || []).map((row) => `${row.n} ${row.sha256} ${row.byName || ""}`).join(" ")}`;
      return !q || blob.includes(q);
    });
    box.innerHTML = rows.map((task) => {
      const versions = (task.versions || []).map((row) => `${row.url ? `<a href="${esc(row.url)}" download="${esc(row.name)}">第 ${row.n} 次提交</a>` : `第 ${row.n} 次提交`} ${esc(row.sha256 || "")}${row.stepPost ? ` ${esc(row.stepPost)} ${esc(row.stepTitle || "")} ${esc(row.byName || "")}` : ""}${row.replaced ? " 旧版本" : ""}`).join("<br>");
      const people = (task.uploads || []).length ? (task.uploads || []).map((row, index) => index === 0 ? `提交人 ${row.post} ${row.name}` : `${row.post} ${row.title} ${row.name}`).join(" · ") : `交 ${task.uploader || task.assignee || ""}`;
      return `<div class="duty-row"><a href="#task/${esc(task.id)}"><b>${esc(task.file)}</b> ${esc(task.id)}</a><small>${esc(task.archiveNo ? "档号 " + task.archiveNo : "还没有档号")} · ${esc(task.batchId || "")} · ${esc(people)} · 签 ${esc(task.signed ? task.signed.name : "还没有")}</small><div>${versions || "还没有版本"}</div></div>`;
    }).join("") || "<p class=\"look\">没有</p>";
    const input = document.getElementById("deskQ");
    if (input && !input.dataset.bound) { input.dataset.bound = "1"; input.addEventListener("input", fillSearch); }
  }

  function versionLink(task, n) {
    const row = (task.versions || []).find((item) => item.n === n);
    if (!row) return `第 ${esc(n)} 次提交`;
    return row.url ? `<a href="${esc(row.url)}" download="${esc(row.name)}">第 ${esc(n)} 次提交</a>` : `第 ${esc(n)} 次提交`;
  }

  function handover() {
    const rows = VIEW.tasks.filter((task) => task.receiver);
    const lines = rows.map((task) => {
      const signed = task.signed ? `<p>签收 ${esc(task.signed.name)} ${esc(task.signed.at)} ${versionLink(task, task.signed.version)} ${esc(task.signed.sha256 || "")}</p>` : "";
      const reason = task.returnReason ? `<p>退回原因 ${esc(task.returnReason)}</p>` : "";
      const upload = task.caps.upload ? `<div><input type="file" data-up="${esc(task.id)}"> <button class="btn" type="button" data-send="${esc(task.id)}">${task.status === "退回待改" ? "补交" : "提交"}</button></div>` : "";
      const back = task.caps.return && task.status === "待签收" ? `<input data-why="${esc(task.id)}" placeholder="退回原因"> <button class="btn r" type="button" data-back="${esc(task.id)}">退回</button>` : "";
      const sign = task.caps.sign && task.status === "待签收" ? `<button class="btn p" type="button" data-sign="${esc(task.id)}">签收</button>` : "";
      const pick = task.status === "待签收" ? `<input type="checkbox" data-pick="${esc(task.id)}">` : "";
      return `<div class="item"><div class="body">${pick} <b>${esc(task.file)}</b> <a href="#task/${esc(task.id)}">${esc(task.status)}</a><p>交 ${esc(task.org)} ${esc(task.assignee)} · 审 ${esc(task.reviewerPost || "")} ${esc(task.reviewer || "免审")} · 收 ${esc(task.receiver)}</p>${reason}${signed}${upload}${back} ${sign}</div></div>`;
    }).join("");
    const batches = (VIEW.batches || []).map((batch) => {
      const items = (batch.items || []).map((item) => {
        const task = taskBy(item.taskId);
        return `<label><input type="checkbox" data-reject="${esc(batch.id)}" value="${esc(item.taskId)}"> ${esc(item.file)} ${task ? versionLink(task, item.version) : ""}</label>`;
      }).join("<br>");
      const sign = batch.status === "待签收" ? `<div><input data-opinion="${esc(batch.id)}" placeholder="签收意见"> <button class="btn p" type="button" data-batch-sign="${esc(batch.id)}">签收没勾退回的</button></div>` : "";
      return `<div class="item"><b>${esc(batch.id)} ${esc(batch.status)}${batch.supplementOf ? " 补发" : ""}</b><div>${items}</div>${sign}</div>`;
    }).join("");
    return `<h1>移交签收</h1><div class="card">${lines || "<p class=\"look\">没有</p>"}<div><input id="deskArchive" placeholder="档号"> <input id="deskVolume" placeholder="案卷号"> <button class="btn" id="deskBatch" type="button">把勾选的组成一批</button> <button class="btn" id="deskReissue" type="button">补发勾选的</button></div>${batches}</div>`;
  }

  function oneTask(id) {
    const task = taskBy(id);
    if (!task) return `<div class="deny">没有这份资料</div>`;
    const occur = task.caps.occur ? `<button class="btn p" id="deskOccur" type="button">登记发生</button>` : "";
    const file = task.caps.upload ? `<div class="approval-form"><label for="deskFile">${esc(task.status === "退回待改" ? "上传修订版" : task.action)}</label><input id="deskFile" type="file">${task.kind === "voucher" ? `<input id="deskVoucher" placeholder="凭证号" aria-label="凭证号">` : ""}<button class="btn p" id="deskUpload" type="button">${esc(task.status === "退回待改" ? "提交修订版" : task.action)}</button><small>退回后再次提交会生成新版本；旧版及退回记录保留。</small></div>` : "";
    const review = task.caps.approve || task.caps.return ? `<div class="approval-form">${task.caps.approve ? `<label for="deskReviewNote">审核意见（可选）</label><textarea id="deskReviewNote" rows="2" placeholder="写明通过意见，便于后续追溯"></textarea><button class="btn p" id="deskPass" type="button">${esc(task.stepTitle || "审核通过")}</button>` : ""}${task.caps.return ? `<label for="deskBack">退回原因（必填）</label><textarea id="deskBack" rows="2" placeholder="写清需要修改的内容"></textarea><button class="btn r" id="deskReturn" type="button">退回提交人修改</button>` : ""}<small>退回后由提交人修订并重传，再按审批规则继续办理。</small></div>` : "";
    const sign = task.caps.sign && task.status === "待签收" ? (task.stepKind === "sign" ? `<div><input id="deskSignNo" placeholder="档号"> <input id="deskSignBatch" placeholder="移交批次"> <button class="btn p" id="deskSign" type="button">签收${esc(task.file)}</button></div>` : `<button class="btn p" id="deskSign" type="button">签收${esc(task.file)}</button>`) : "";
    const start = task.caps.start ? `<button class="btn p" id="deskStart" type="button">${esc(task.stepTitle || "发起")}</button>` : "";
    const confirm = task.caps.confirm ? `<button class="btn" id="deskConfirm" type="button">确认节点</button>` : "";
    const who = (VIEW.people || []).map((row) => `<option value="${esc(row.id)}">${esc(row.name)} ${esc(row.post || "")}</option>`).join("");
    const assign = task.caps.assign && who ? `<div><select id="deskWho">${who}</select> <button class="btn" type="button" data-slot="submit">分派提交人</button> <button class="btn" type="button" data-slot="review">分派审核人</button> <button class="btn" type="button" data-slot="receive">分派接收人</button><p>分派补上还空着的岗位。已经办过的记录仍记原来的人。</p></div>` : "";
    const signRoles = [...new Map((task.reviewers || []).map((row) => [row.roleId, row])).values()];
    const countersign = task.caps.assign && signRoles.length && VIEW.people?.length ? `<div class="desk-countersign"><h3>部门多人会签</h3><p class="look">同一审核部门可指定多名必签人；全部通过后才能放行。请在本版开始审核前配置。</p><select id="deskSignRole" class="f">${signRoles.map((row) => `<option value="${esc(row.roleId)}">${esc(row.post)}</option>`).join("")}</select><select id="deskSignWho" class="f">${(VIEW.people || []).map((row) => `<option value="${esc(row.id)}">${esc(row.name)} · ${esc(row.post)}</option>`).join("")}</select><button class="btn" id="deskAddReviewer" type="button">加入会签</button></div>` : "";
    const filein = task.caps.filein ? `<div><input id="deskArchiveNo" placeholder="档号"> <input id="deskVol" placeholder="案卷号"><button class="btn" id="deskFileIn" type="button">入卷</button></div>` : "";
    const missing = (VIEW.tasks || []).filter((row) => row.nodeId === task.nodeId && row.unitId === task.unitId && row.sec === task.sec && row.must === "必交" && !["已办结", "已入卷"].includes(row.fileState));
    const steps = (task.approvalSteps || []).length ? task.approvalSteps.map((row) => ({ title: row.title || row.kind || "办理", person: `${row.post} · ${row.name}`, done: row.status === "完成", active: row.order === (task.approvalSteps.find((part) => part.status !== "完成") || {}).order, detail: row.at || "" })) : [
      { title: "提交资料", person: `${task.org} · ${task.assignee}`, done: !!task.version && task.status !== "退回待改", active: task.status === "退回待改" || (!task.version && task.status !== "未开放"), detail: task.version ? `第 ${task.version.n} 次提交 · ${task.version.at}` : "" },
      { title: task.reviewMode === "parallel" ? "并行会签" : task.reviewMode === "conditional" ? "条件审核" : (task.reviewers || []).length > 1 ? "依次会签" : "审核", person: (task.reviewers || []).length ? "" : `${task.reviewerPost || ""} · ${task.reviewer || "待分派"}`, done: ["已审核", "待签收", "已签收"].includes(task.status) || !!task.filed, active: task.status === "待审核" || task.status === "待分派审核人", detail: "" },
      ...(task.receiver ? [{ title: "接收签收", person: task.receiver, done: !!task.signed, active: task.status === "待签收", detail: task.signed ? `${task.signed.at} · 第 ${task.signed.version} 次提交` : "" }] : []),
      ...(["待归档", "已入卷"].includes(task.filing) ? [{ title: "档案组入卷", person: "档案组 · 最终有效版本", done: !!task.filed, active: task.status === "已审核" && !task.filed, detail: task.filed ? `档号 ${task.filed.archiveNo || task.archiveNo || ""} · 第 ${task.filed.version} 次提交` : "" }] : []),
    ];
    const reviewers = !(task.approvalSteps || []).length && (task.reviewers || []).length ? `<div class="approval-reviewers">${(task.reviewers || []).map((row, index) => `<div class="approval-reviewer"><span class="approval-avatar">${esc(index + 1)}</span><div><b>${esc(row.post)} · ${esc(row.name)}</b><small>${esc(row.status || (!row.accountId ? "待分派" : task.reviewMode === "serial" && (task.reviewers || []).slice(0, index).some((part) => part.status !== "通过") ? "待轮到" : "待审核"))}${row.at ? ` · ${esc(row.at)}` : ""}${row.note ? `<br>意见：${esc(row.note)}` : ""}</small></div></div>`).join("")}</div>` : "";
    const flow = `<div class="approval-route">${steps.map((row, index) => `<div class="approval-step ${row.done ? "done" : row.active ? "active" : "waiting"}"><span class="approval-index">${row.done ? "✓" : index + 1}</span><div><b>${esc(row.title)}</b><small>${esc(row.person)}${row.detail ? ` · ${esc(row.detail)}` : ""}</small>${index === 1 ? reviewers : ""}</div><em>${row.done ? "已完成" : row.active ? "办理中" : "待开始"}</em></div>`).join("")}</div>`;
    const ver = (task.versions || []).length ? (task.versions || []).map((row) => `<div class="approval-version"><b>V${esc(row.n)}</b><div>${esc(row.name)} <small>${esc(row.at)} · ${esc(row.replaced || row.voided ? "历史版本" : "当前版本")}</small></div>${row.url ? `<a href="${esc(row.url)}" download="${esc(row.name)}">下载</a>` : ""}</div>`).join("") : `<p class="look">还没有提交</p>`;
    const signInfo = task.signed ? `<p>交付 ${esc(task.signed.deliverer || task.uploader || "")} · 接收 ${esc(task.signed.name)} · ${esc(task.signed.at)} · ${esc(task.signed.opinion || "")} · ${versionLink(task, task.signed.version)} ${esc(task.signed.sha256 || "")}</p>` : "";
    const close = task.hostPost ? `<p>主办岗位 ${esc(task.hostPost)} · 主办人 ${esc(task.hostName)} · 当前办理人 ${esc(task.handlerPost)} ${esc(task.handlerName)} · 办理状态 ${esc(task.handleState)} · 下一步 ${esc(task.nextStep)}</p>` : "";
    const uploadPeople = (task.uploads || []).length > 1 ? `<p>${(task.uploads || []).map((row, index) => index === 0 ? `提交人 ${esc(row.post)} ${esc(row.name)}` : `${esc(row.post)} ${esc(row.title)} ${esc(row.name)}`).join(" · ")}</p>` : "";
    const current = task.status === "退回待改" ? `退回 ${task.assignee} 修改并重传` : task.status === "待审核" ? `轮到 ${task.returnTo ? `${task.returnTo.post} ${task.returnTo.name}` : (task.reviewMode === "parallel" ? "各位未完成的会签人" : (task.reviewers || []).find((row) => row.status !== "通过")?.name || task.reviewer || "审核人")} 审核` : task.status === "待签收" ? `轮到 ${task.receiver || task.handlerName || "接收人"} 签收` : task.caps.filein ? "轮到档案组核对最终版并入卷" : task.handlerName ? `轮到 ${task.handlerPost} ${task.handlerName} 办理` : task.status === "已审核" && task.filing === "待归档" ? "审核已完成，等待档案组入卷" : task.status === "未开放" ? "等待所属阶段开放" : task.filed ? "最终版已入卷" : `当前状态：${task.fileState || task.status}`;
    const actions = `${occur}${start}${file}${review}${sign}${filein}${confirm && !missing.length ? confirm : ""}${assign || countersign ? `<details class="approval-config"><summary>流程配置与人员分派</summary>${assign}${countersign}</details>` : ""}`;
    return `<div class="approval-head"><div><a class="approval-back" href="#stages">← 返回阶段资料</a><p class="approval-kicker">资料审批 · ${esc(task.id)}</p><h1>${esc(task.file)}</h1><p>${esc(task.stage)} / ${esc(task.node)} · ${esc(task.unit)} · ${esc(task.org)}</p></div><span class="tag ${task.status === "退回待改" ? "t-r" : task.filed ? "t-g" : "t-b"}">${esc(task.fileState || task.status)}</span></div><div class="approval-grid"><div><section class="card approval-current"><small>当前办理</small><h2>${esc(current)}</h2><p>${task.returnReason ? `退回原因：${esc(task.returnReason)}` : `当前版本：${task.version ? `V${esc(task.version.n)} · ${esc(task.version.name)}` : "待提交"}`}</p></section><section class="card approval-panel"><h3>审批路径</h3><p class="look">${esc(task.reviewMode === "parallel" ? "并行会签：所有指定人员通过后继续。" : task.reviewMode === "conditional" ? "条件审核：满足指定审核条件后继续。" : "依次办理：前一人通过后轮到下一人。")}退回需写原因；重传形成新版本并保留旧记录。</p>${flow}</section><section class="card approval-panel"><h3>版本与退回</h3>${ver}${(task.returns || []).map((row) => `<div class="approval-return"><b>V${esc(row.version)} 被退回</b> · ${esc(row.name)} · ${esc(row.at)}<p>${esc(row.reason)}</p></div>`).join("")}${signInfo}</section><details class="card approval-panel"><summary>查看操作日志（${task.logs.length}）</summary><div class="tl">${task.logs.map((row) => `<div class="ti"><b>${esc(row.act)}</b> ${esc(row.name)} <small>${esc(row.at)} ${esc(row.identity)}</small><div>${esc(row.note)}</div></div>`).join("")}</div></details></div><div class="card approval-actions"><h3>办理操作</h3>${actions || `<p class="look">当前无需你操作。可在左侧查看办理进度。</p>`}<div class="err" id="deskErr"></div><div class="approval-rule"><b>入卷条件</b><p>审核完成后，档案组核对最终有效版本并登记档号、案卷号。旧版留痕，不作为最终版入库。</p>${missing.length ? `<small>本节点另有 ${missing.length} 份必交资料未办结。</small>` : ""}</div>${task.source ? `<p class="approval-source">依据：${esc(task.source)}</p>` : ""}${task.sourceCaseId ? `<a href="#case/${esc(task.sourceCaseId)}">关联业务单 ${esc(task.sourceCaseId)}</a>` : ""}</div></div>`;
  }

  function queue(kind) {
    const title = { missing: "缺件", returned: "退回", overdue: "逾期", unassigned: "待分派", confirmed: "必交已确认", review: "待审核", filing: "待归档" }[kind] || "清单";
    return `<h1>${title}</h1><div class="card">${queueTable(VIEW.queues[kind] || [])}</div>`;
  }

  const ACCOUNT_ROLES = [["design", "设计院"], ["sup_eng", "监理"], ["sup_chief", "总监"], ["gc_pm", "总包项目经理"], ["gc_tech", "总包项目技术负责人"], ["gc_q", "总包"], ["sec_q", "施工"], ["sec_pm", "施工项目经理"], ["comm", "调试"], ["owner_eng", "工程部"], ["owner_inv", "投发部门"], ["kean", "科安部"], ["branch", "分公司"], ["init_body", "立项决策机构"], ["startup_body", "工程启动决策机构"], ["handover_body", "移交生产决策机构"], ["risk", "风险部"], ["owner_fin", "财务部"], ["capital", "资本部"], ["purchase", "采购部"], ["gm", "总经理"], ["board", "总办会"], ["pmo", "项目部"], ["owner_leader", "分管领导"], ["gm_office", "综合办"], ["hr", "人力部"], ["audit", "审计部"], ["owner_mat", "物资部"], ["owner_arch", "档案室"]];

  async function accountsPage() {
    if (!ME || !ME.isAdmin) return `<div class="deny">没有权限</div>`;
    const res = await fetch("/api/accounts", { credentials: "same-origin" });
    if (!res.ok) return `<div class="deny">账号名单没有读出来</div>`;
    const list = await res.json();
    const roleSel = (id, current) => `<select class="f" data-role="${esc(id)}">${ACCOUNT_ROLES.map(([value, name]) => `<option value="${value}" ${value === current ? "selected" : ""}>${name}</option>`).join("")}</select>`;
    const secSel = (id) => `<select class="f" data-sec="${esc(id)}"><option value="">项目</option><option value="A">A 标</option><option value="B">B 标</option></select>`;
    const peer = (row) => list.filter((item) => item.roleId === row.roleId && item.id !== row.id && !item.disabled).map((item) => `<option value="${esc(item.id)}">${esc(item.displayName)}</option>`).join("");
    const rows = list.map((row) => `<tr><td>${esc(row.displayName)}<br><small>${esc(row.username)}</small></td><td>${roleSel(row.id, row.roleId)}</td><td>${secSel(row.id)}</td><td>${row.disabled ? "已停用" : "可以登录"}</td><td><button class="btn" type="button" data-acc="${esc(row.id)}" data-act="${row.disabled ? "enable" : "disable"}">${row.disabled ? "恢复" : "停用"}</button> <select class="f" data-hand="${esc(row.id)}"><option value="">交给</option>${peer(row)}</select> <button class="btn" type="button" data-acc="${esc(row.id)}" data-act="handoff">移交未完成任务</button></td><td><input class="f" type="password" data-pass="${esc(row.id)}" autocomplete="new-password"> <button class="btn" type="button" data-acc="${esc(row.id)}" data-act="password">重置密码</button></td></tr>`).join("");
    return `<h1>账号管理</h1><div class="card" style="margin-bottom:12px"><div class="form"><input class="f" id="accName" placeholder="显示名"><input class="f" id="accUser" placeholder="账号"><input class="f" id="accPass" type="password" autocomplete="new-password" placeholder="密码">${roleSel("new", "design")}${secSel("new")}<button class="btn p" id="accCreate" type="button">创建账号</button></div></div><div class="card"><table><tr><th>账号</th><th>岗位</th><th>标段</th><th></th><th></th><th></th></tr>${rows}</table></div>`;
  }

  function materials() {
    if (ROLE !== "platform_admin") return `<div class="deny">没有权限</div>`;
    const rows = (VIEW.catalog || []).flatMap((node) => (node.tasks || []).map((spec) => `<tr><td>${esc(node.stage)}</td><td>${esc(node.name)}</td><td><input class="f" data-file="${esc(spec.key)}" value="${esc(spec.file)}"></td><td>${esc(spec.post || "")}</td><td>${esc(spec.review || "待分派")}</td><td>${esc(spec.must || "")}</td><td><button class="btn" type="button" data-save="${esc(spec.key)}">保存</button></td></tr>`)).join("");
    return `<h1>材料清单</h1><div class="card"><table><tr><th>阶段</th><th>节点</th><th>材料</th><th>上传</th><th>审核</th><th></th><th></th></tr>${rows}</table></div>`;
  }

  function logs() {
    if (ROLE !== "platform_admin") return `<div class="deny">没有权限</div>`;
    const rows = (VIEW.logs || []).map((row) => `<tr><td>${esc(row.at)}</td><td>${esc(row.file)}</td><td>${esc(row.act)}</td><td>${esc(row.name)}</td><td>${esc(row.note)}</td></tr>`).join("");
    return `<h1>办理日志</h1><div class="card"><table><tr><th>时间</th><th>材料</th><th>动作</th><th>人</th><th>记录</th></tr>${rows || ""}</table></div>`;
  }

  function history() {
    return `<h1>历史业务</h1><div class="card"><p><a href="#lines">历史单据</a></p><p><a href="#all">可查看记录</a></p>${(VIEW.inbox || []).map((row) => `<p>待整理 ${esc(row.caseId)} ${esc(row.reason)}</p>`).join("")}</div>`;
  }

  function paintNav(cur) {
    const n = document.getElementById("nav");
    if (!n || !ME) return;
    const item = (href, text) => `<a class="ni ${cur === href ? "on" : ""}" href="${href}"><span>${text}</span></a>`;
    if (ROLE === "platform_admin") {
      n.innerHTML = `<div class="grp">管理</div>${item("#materials", "材料清单")}${item("#accounts", "账号管理")}${item("#logs", "办理日志")}`;
      return;
    }
    let html = `<div class="grp">档案工作</div>${item("#home", "项目总览")}${item("#tasks", "我的资料任务")}${item("#stages", "阶段资料")}${item("#final", "最终档案库")}${item("#handover", "案卷与移交")}<div class="grp">查询追溯</div>${item("#search", "全部资料与版本")}`;
    if (ME.isAdmin) html += `<div class="grp">管理</div>${item("#accounts", "账号管理")}`;
    if (ME.isAdmin || ROLE === "owner_arch") html += item("#history", "历史业务");
    n.innerHTML = html;
  }

  async function show(where) {
    document.body.classList.remove("guest");
    if (typeof head === "function") head();
    const data = await load();
    if (!data) return;
    const page = where || hash();
    paintNav("#" + page.k);
    const main = document.getElementById("main");
    const html = page.k === "tasks" ? tasks() : page.k === "stages" ? stages(page.a) : page.k === "final" ? finalArchive() : page.k === "search" ? search() : page.k === "handover" ? handover() : page.k === "task" ? oneTask(page.a) : page.k === "queue" ? queue(page.a) : page.k === "materials" ? materials() : page.k === "logs" ? logs() : page.k === "accounts" || page.k === "admin" ? await accountsPage() : page.k === "history" ? history() : home();
    main.innerHTML = html;
    bind();
    if (page.k === "search") fillSearch();
    if (page.k === "final") fillFinalArchive();
    if (page.k === "stages") {
      document.querySelectorAll("[data-checkpoint]").forEach((button) => button.onclick = () => {
        document.querySelectorAll(".journey-point").forEach((point) => point.classList.toggle("selected", point === button));
        const node = (VIEW.home.stages || []).flatMap((stage) => stage.nodes).find((item) => item.id === button.dataset.checkpoint);
        const box = document.getElementById("checkpointInfo");
        if (box && node) box.innerHTML = `<b>${esc(node.name)}</b><span>${esc(node.state)} · ${esc(node.source || "节点依据见当前阶段资料")}</span>`;
      });
    }
    const routeKey = `${page.k}/${page.a}`;
    if (routeKey !== deskHash) {
      deskHash = routeKey;
      scrollTo(0, 0);
    }
  }

  function bind() {
    const scope = document.getElementById("deskScope");
    if (scope) scope.onchange = () => { sessionStorage.setItem("deskScope", scope.value); show(hash()); };
    const occur = document.getElementById("deskOccur");
    if (occur) occur.onclick = () => act({ type: "occur", taskId: hash().a });
    const up = document.getElementById("deskUpload");
    if (up) up.onclick = async () => {
      const input = document.getElementById("deskFile");
      const file = input && input.files && input.files[0];
      if (!file) { toast("请上传文件"); return; }
      const url = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(file); });
      const voucher = document.getElementById("deskVoucher");
      await act({ type: "upload", taskId: hash().a, name: file.name, mime: file.type, url, voucherNo: voucher ? voucher.value : "" });
    };
    const pass = document.getElementById("deskPass");
    if (pass) pass.onclick = () => act({ type: "review", taskId: hash().a, pass: true, note: (document.getElementById("deskReviewNote") || {}).value || "" });
    const back = document.getElementById("deskReturn");
    if (back) back.onclick = () => {
      const task = taskBy(hash().a);
      act({ type: task && task.status === "待签收" ? "handback" : "review", taskId: hash().a, pass: false, note: (document.getElementById("deskBack") || {}).value || "" });
    };
    const readPicked = (input) => new Promise((resolve) => {
      const file = input && input.files && input.files[0];
      if (!file) { resolve(null); return; }
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, mime: file.type || "application/octet-stream", url: reader.result });
      reader.readAsDataURL(file);
    });
    document.querySelectorAll("[data-send]").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute("data-send");
        const picked = await readPicked(document.querySelector(`[data-up="${id}"]`));
        if (!picked) { toast("请上传文件"); return; }
        await act({ type: "upload", taskId: id, name: picked.name, mime: picked.mime, url: picked.url });
      };
    });
    document.querySelectorAll("[data-back]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-back");
        act({ type: "handback", taskId: id, note: (document.querySelector(`[data-why="${id}"]`) || {}).value || "" });
      };
    });
    document.querySelectorAll("[data-sign]").forEach((btn) => {
      btn.onclick = () => act({ type: "sign", taskId: btn.getAttribute("data-sign"), opinion: "签收" });
    });
    const pickedIds = () => [...document.querySelectorAll("[data-pick]:checked")].map((el) => el.getAttribute("data-pick"));
    const batchBtn = document.getElementById("deskBatch");
    if (batchBtn) batchBtn.onclick = () => {
      const taskIds = pickedIds();
      const first = taskBy(taskIds[0]);
      act({ type: "batch", taskIds, archiveNo: (document.getElementById("deskArchive") || {}).value || "", volume: (document.getElementById("deskVolume") || {}).value || "", receiverId: first ? first.receiverId : "", unitId: first ? first.unitId : "" });
    };
    const reissueBtn = document.getElementById("deskReissue");
    if (reissueBtn) reissueBtn.onclick = () => {
      const taskIds = pickedIds();
      const first = taskBy(taskIds[0]);
      const prev = (VIEW.batches || []).find((row) => row.status === "部分退回" || row.status === "已退回");
      act({ type: "reissue", taskIds, archiveNo: (document.getElementById("deskArchive") || {}).value || "", volume: (document.getElementById("deskVolume") || {}).value || "", receiverId: first ? first.receiverId : "", unitId: first ? first.unitId : "", supplementOf: prev ? prev.id : "" });
    };
    document.querySelectorAll("[data-batch-sign]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-batch-sign");
        const reject = [...document.querySelectorAll(`[data-reject="${id}"]:checked`)].map((el) => ({ taskId: el.value }));
        const opinion = (document.querySelector(`[data-opinion="${id}"]`) || {}).value || "";
        act({ type: "batchSign", batchId: id, reject, opinion, reason: opinion });
      };
    });
    document.querySelectorAll("[data-slot]").forEach((btn) => {
      btn.onclick = () => {
        const accountId = (document.getElementById("deskWho") || {}).value || "";
        if (!accountId) { toast("先选人"); return; }
        act({ type: "assign", taskId: hash().a, accountId, slot: btn.getAttribute("data-slot") });
      };
    });
    const addReviewer = document.getElementById("deskAddReviewer");
    if (addReviewer) addReviewer.onclick = () => act({ type: "addReviewer", taskId: hash().a, roleId: document.getElementById("deskSignRole").value, accountId: document.getElementById("deskSignWho").value });
    const sign = document.getElementById("deskSign");
    if (sign) sign.onclick = () => act({ type: "sign", taskId: hash().a, archiveNo: (document.getElementById("deskSignNo") || {}).value || "", batch: (document.getElementById("deskSignBatch") || {}).value || "" });
    const startBtn = document.getElementById("deskStart");
    if (startBtn) startBtn.onclick = () => act({ type: "start", taskId: hash().a });
    const confirm = document.getElementById("deskConfirm");
    if (confirm) confirm.onclick = () => { const task = taskBy(hash().a); act({ type: "confirm", nodeId: task.nodeId, unitId: task.unitId, sec: task.sec }); };
    const fileIn = document.getElementById("deskFileIn");
    if (fileIn) fileIn.onclick = () => act({ type: "filein", taskId: hash().a, archiveNo: (document.getElementById("deskArchiveNo") || {}).value || "", vol: (document.getElementById("deskVol") || {}).value || "" });
    document.querySelectorAll(".desk-stage").forEach((btn) => { btn.onclick = () => { location.hash = "#stages/" + btn.getAttribute("data-stage"); }; });
    const nowStep = document.querySelector(".mile-step.now");
    if (nowStep && nowStep.scrollIntoView) nowStep.scrollIntoView({ inline: "center", block: "nearest" });
    const exp = document.getElementById("deskExport");
    if (exp) exp.onclick = () => {
      const lines = ["火电项目建设档案管理平台", VIEW.project.name, "文件,状态,版本,校验值,单号"];
      for (const task of VIEW.tasks) lines.push([task.file, task.fileState || task.status, task.version ? task.version.n : "", task.version ? task.version.sha256 : "", task.sourceCaseId || ""].join(","));
      const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "档案清单.txt";
      link.click();
    };
    const create = document.getElementById("accCreate");
    if (create) create.onclick = async () => {
      const role = document.querySelector("[data-role='new']").value;
      const sec = document.querySelector("[data-sec='new']").value;
      const body = { displayName: document.getElementById("accName").value, username: document.getElementById("accUser").value, password: document.getElementById("accPass").value, roleId: role };
      const res = await fetch("/api/accounts", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { toast(data.message || "没有建成"); return; }
      document.getElementById("accPass").value = "";
      await act({ type: "place", accountId: data.id, org: data.displayName, post: role, projectId: VIEW.project.id, sec });
    };
    document.querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute("data-acc");
        const kind = btn.getAttribute("data-act");
        if (kind === "password") {
          const password = document.querySelector(`[data-pass="${id}"]`).value;
          const res = await fetch("/api/accounts/" + encodeURIComponent(id) + "/password", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
          const data = await res.json().catch(() => ({}));
          document.querySelector(`[data-pass="${id}"]`).value = "";
          toast(res.ok ? "已记下" : (data.message || "没有办成"));
          return;
        }
        if (kind === "handoff") {
          const accountId = document.querySelector(`[data-hand="${id}"]`).value;
          if (!accountId) { toast("交给"); return; }
          await act({ type: "handoff", fromId: id, accountId });
          return;
        }
        if (kind === "disable" || kind === "enable") {
          const res = await fetch("/api/accounts/" + encodeURIComponent(id) + "/" + kind, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { toast(data.message || "没有办成"); return; }
          await show(hash());
        }
      };
    });
    document.querySelectorAll("[data-role]").forEach((sel) => {
      if (sel.getAttribute("data-role") === "new") return;
      sel.onchange = async () => {
        const id = sel.getAttribute("data-role");
        const res = await fetch("/api/accounts/" + encodeURIComponent(id) + "/role", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ roleId: sel.value }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) toast(data.message || "没有办成");
      };
    });
    document.querySelectorAll("[data-save]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.getAttribute("data-save");
        const input = [...document.querySelectorAll("[data-file]")].find((el) => el.getAttribute("data-file") === key);
        act({ type: "catalog", key, file: input ? input.value : "" });
      };
    });
    document.querySelectorAll("[data-sec]").forEach((sel) => {
      if (sel.getAttribute("data-sec") === "new") return;
      sel.onchange = () => act({ type: "place", accountId: sel.getAttribute("data-sec"), org: "", post: "", projectId: VIEW.project.id, sec: sel.value });
    });
  }

  function owns(k) {
    return ["home", "overview", "tasks", "stages", "final", "search", "handover", "admin", "accounts", "materials", "logs", "history", "queue", "task", "batch"].includes(k);
  }

  const previousRoute = route;
  route = async function () {
    document.body.classList.toggle("guest", !ME);
    document.body.classList.remove("nav-open");
    if (!ME) return previousRoute();
    const page = hash();
    if (!page.k || page.k === "login" || owns(page.k)) return show(page);
    paintNav("");
    return previousRoute();
  };

  const previousLogin = doLogin;
  doLogin = async function () {
    await previousLogin();
    if (!ME) return;
    const page = hash();
    if (ROLE === "platform_admin") location.hash = "#materials";
    else if (page.k === "home" && PARTY.test(ROLE)) location.hash = "#tasks";
    else if (page.k === "home" && APPROVE.test(ROLE)) location.hash = "#home";
  };
})();
