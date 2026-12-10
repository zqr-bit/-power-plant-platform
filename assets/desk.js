(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let VIEW = null;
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
    return `${hero()}${scopeBar()}${axis()}<div class="home-first"><div class="card"><h3>当前阶段</h3><p>${esc(shownStage)}</p></div><div class="card"><h3>当前节点</h3><p>${esc(shownNode || (eng.node ? "" : "没有"))}</p><p>${esc(eng.date || "")}</p></div></div>
<div class="card" style="margin:12px 0"><h3>工程进度</h3><p>${esc(eng.text || "没有批准计划")} ${esc(eng.date || "")}</p></div>
<div class="grid3" style="margin-bottom:12px"><div class="card"><h3><a href="#queue/confirmed">必交已确认</a></h3><p class="kpi">${archive.confirmed}</p></div><div class="card"><h3><a href="#queue/review">待审核</a></h3><p class="kpi">${archive.review}</p></div><div class="card"><h3><a href="#queue/missing">缺件</a></h3><p class="kpi">${archive.missing}</p></div></div>
<div class="card" style="margin-bottom:12px"><h3>节点确认</h3><p>${h.confirm.num}/${h.confirm.den}</p>${h.confirm.review ? `<p>需复核 ${h.confirm.review}</p>` : ""}${hints}</div>
<div class="card" style="margin-bottom:12px"><p><a href="#tasks">待我提交 ${h.mine.submit.length}</a> · <a href="#queue/returned">退回待改 ${h.mine.returned.length}</a> · <a href="#tasks">待我审核 ${h.mine.review.length}</a> · <a href="#handover">待我签收 ${h.mine.sign.length}</a> · <a href="#queue/unassigned">待分派 ${VIEW.queues.unassigned.length}</a></p></div>`;
  }

  function tasks() {
    const mine = VIEW.home.mine;
    const block = (title, ids) => `<div class="card" style="margin-bottom:12px"><h3>${title}</h3>${ids.map((id) => { const t = taskBy(id); return t ? `<a class="duty-row" href="#task/${esc(id)}"><b>${esc(t.action)}</b><small>${esc(t.unit)} · ${esc(t.status)} · ${esc(t.version ? "第 " + t.version.n + " 次提交" : "还没有提交")}</small></a>` : ""; }).join("") || "<p class=\"look\">没有</p>"}</div>`;
    return `<h1>我的资料任务</h1>${block("待我提交", mine.submit)}${block("退回待改", mine.returned)}${block("待我审核", mine.review)}${block("待我确认", mine.confirm || [])}${block("待我签收", mine.sign)}`;
  }

  function nodeCard(node) {
    const rows = VIEW.tasks.filter((task) => task.nodeId === node.id);
    const files = rows.map((task) => {
      const missing = task.must === "必交" && !["已办结", "已入卷"].includes(task.fileState);
      const backTo = task.returnTo ? `${task.returnTo.post} ${task.returnTo.name}` : (task.reviewer || "待分派");
      const how = task.reviewer === "免审" || task.status === "待分派审核人" ? "科安部或工程部退回，补交回到退回的人" : `退回给 ${task.assignee}，改完回到 ${backTo}`;
      const posts = (task.reviewers || []).map((row) => `${row.post} ${row.name}${row.status ? " " + row.status : ""}`).join("、");
      const reviewText = posts || `${task.reviewerPost || ""} ${task.reviewer || "待分派"}`;
      const close = task.hostPost ? `<div>主办岗位 ${esc(task.hostPost)} · 主办人 ${esc(task.hostName)} · 当前办理人 ${esc(task.handlerPost)} ${esc(task.handlerName)} · 办理状态 ${esc(task.handleState)} · 下一步 ${esc(task.nextStep)}</div>` : "";
      return `<div><a href="#task/${esc(task.id)}">${esc(task.file)}</a> ${esc(task.fileState || task.status)} · 交 ${esc(task.org)} ${esc(task.assignee)} · 审 ${esc(task.reviewerPost || "")} ${esc(reviewText)} · ${missing ? "缺" : "不缺"} · ${esc(how)}${task.caps.occur ? ` · <a href="#task/${esc(task.id)}">登记发生</a>` : ""}${task.caps.upload ? ` · <a href="#task/${esc(task.id)}">上传</a>` : ""}${task.caps.start ? ` · <a href="#task/${esc(task.id)}">发起</a>` : ""}</div>${close}`;
    }).join("");
    const source = rows[0] ? rows[0].source : "";
    return `<div class="item"><div class="body"><b>${esc(node.name)}</b> ${stateTag(node.state)} ${node.release === "待确认" ? "<span class=\"tag t-tbd\">待确认</span>" : ""}<div>${files || "没有"}</div><small>${esc(source)}</small></div></div>`;
  }

  function stages(id) {
    const blocks = VIEW.home.stages.map((stage) => {
      const parallel = stage.nodes.filter((node) => node.parallel);
      const single = stage.nodes.filter((node) => !node.parallel);
      const side = parallel.length ? `<div class="grid2">${parallel.map((node) => `<div class="card">${nodeCard(node)}</div>`).join("")}</div>` : "";
      return `<details class="card" ${!id || id === stage.id ? "open" : ""} id="stage-${esc(stage.id)}" style="margin-bottom:12px"><summary><b>${esc(stage.name)}</b></summary>${single.map(nodeCard).join("")}${side}</details>`;
    }).join("");
    const filing = (VIEW.queues.filing || []).length;
    return `<h1>阶段资料</h1>${scopeBar()}${blocks}<div class="card"><h3><a href="#queue/filing">待归档 ${filing}</a></h3></div>`;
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
    const file = task.caps.upload ? `<div class="form"><label>${esc(task.action)}</label><div><input id="deskFile" type="file">${task.kind === "voucher" ? `<input id="deskVoucher" placeholder="凭证号">` : ""}<button class="btn p" id="deskUpload" type="button">${esc(task.action)}</button></div></div>` : "";
    const review = task.caps.approve || task.caps.return ? `<div>${task.caps.approve ? `<button class="btn p" id="deskPass" type="button">${esc(task.stepTitle || "审核通过")}</button>` : ""} <input id="deskBack" placeholder="退回原因"> <button class="btn r" id="deskReturn" type="button">退回</button></div>` : "";
    const sign = task.caps.sign && task.status === "待签收" ? (task.stepKind === "sign" ? `<div><input id="deskSignNo" placeholder="档号"> <input id="deskSignBatch" placeholder="移交批次"> <button class="btn p" id="deskSign" type="button">签收${esc(task.file)}</button></div>` : `<button class="btn p" id="deskSign" type="button">签收${esc(task.file)}</button>`) : "";
    const start = task.caps.start ? `<button class="btn p" id="deskStart" type="button">${esc(task.stepTitle || "发起")}</button>` : "";
    const confirm = task.caps.confirm ? `<button class="btn" id="deskConfirm" type="button">确认节点</button>` : "";
    const who = (VIEW.people || []).map((row) => `<option value="${esc(row.id)}">${esc(row.name)} ${esc(row.post || "")}</option>`).join("");
    const assign = task.caps.assign && who ? `<div><select id="deskWho">${who}</select> <button class="btn" type="button" data-slot="submit">分派提交人</button> <button class="btn" type="button" data-slot="review">分派审核人</button> <button class="btn" type="button" data-slot="receive">分派接收人</button><p>分派补上还空着的岗位。已经办过的记录仍记原来的人。</p></div>` : "";
    const filein = task.caps.filein ? `<div><input id="deskArchiveNo" placeholder="档号"> <input id="deskVol" placeholder="案卷号"><button class="btn" id="deskFileIn" type="button">入卷</button></div>` : "";
    const missing = (VIEW.tasks || []).filter((row) => row.nodeId === task.nodeId && row.unitId === task.unitId && row.sec === task.sec && row.must === "必交" && !["已办结", "已入卷"].includes(row.fileState));
    const posts = (task.reviewers || []).map((row) => `${esc(row.post)} ${esc(row.name)}${row.status ? " " + esc(row.status) : ""}`).join("、");
    const flow = `<p>上传 ${esc(task.org)}／${esc(task.post)} ${esc(task.assignee)}</p><p>审核 ${posts || `${esc(task.reviewerPost || "")} ${esc(task.reviewer || "待分派")}`}</p><p>缺 ${missing.length ? missing.map((row) => `${esc(row.file)} ${esc(row.assignee)}`).join("、") : "没有"}</p><p>退回后修改 ${esc(task.assignee)}</p><p>改完回到 ${esc(task.returnTo ? `${task.returnTo.post} ${task.returnTo.name}` : (task.reviewer || "待分派"))}</p>${(task.returns || []).map((row) => `<p>退回 ${esc(row.name)} ${esc(row.reason)} 第 ${esc(row.version)} 次提交</p>`).join("")}`;
    const ver = (task.versions || []).length ? (task.versions || []).map((row) => `<p>第 ${row.n} 次提交${row.replaced ? " 旧版本" : ""} · ${esc(row.name)} · ${esc(row.mime || "")} · ${esc(row.sha256 || "")}${row.url ? ` · <a href="${esc(row.url)}" download="${esc(row.name)}">下载</a>` : ""}</p>`).join("") : `<p>还没有提交</p>`;
    const signInfo = task.signed ? `<p>交付 ${esc(task.signed.deliverer || task.uploader || "")} · 接收 ${esc(task.signed.name)} · ${esc(task.signed.at)} · ${esc(task.signed.opinion || "")} · ${versionLink(task, task.signed.version)} ${esc(task.signed.sha256 || "")}</p>` : "";
    const close = task.hostPost ? `<p>主办岗位 ${esc(task.hostPost)} · 主办人 ${esc(task.hostName)} · 当前办理人 ${esc(task.handlerPost)} ${esc(task.handlerName)} · 办理状态 ${esc(task.handleState)} · 下一步 ${esc(task.nextStep)}</p>` : "";
    const uploadPeople = (task.uploads || []).length > 1 ? `<p>${(task.uploads || []).map((row, index) => index === 0 ? `提交人 ${esc(row.post)} ${esc(row.name)}` : `${esc(row.post)} ${esc(row.title)} ${esc(row.name)}`).join(" · ")}</p>` : "";
    return `<h1>${esc(task.action)}</h1><div class="card"><p>${esc(task.id)} · ${esc(task.file)} · ${esc(task.fileState || task.status)} · ${esc(task.filing || "")}${task.archiveNo ? ` · 档号 ${esc(task.archiveNo)}` : ""}</p>${close}${uploadPeople}${flow}<p>责任单位 ${esc(task.org)} · 当前任务责任人 ${esc(task.assignee)} · 实际上传人 ${esc(task.uploader || "还没有")} · 接收 ${esc(task.receiver || "无")}</p><p>${esc(task.source || "")}</p>${task.returnReason ? `<p>退回原因 ${esc(task.returnReason)}</p>` : ""}${ver}${signInfo}${task.sourceCaseId ? `<p><a href="#case/${esc(task.sourceCaseId)}">${esc(task.sourceCaseId)}</a></p>` : ""}${occur}${start}${file}${review}${sign}${filein}${confirm}${assign}<div class="err" id="deskErr"></div><div class="tl">${task.logs.map((row) => `<div class="ti"><b>${esc(row.act)}</b> ${esc(row.name)} <small>${esc(row.at)} ${esc(row.identity)}</small><div>${esc(row.note)}</div></div>`).join("")}</div></div>`;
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
    let html = `<div class="grp">档案</div>${item("#home", "项目总览")}${item("#tasks", "我的资料任务")}${item("#stages", "阶段资料")}${item("#search", "档案查询")}${item("#handover", "移交签收")}`;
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
    const html = page.k === "tasks" ? tasks() : page.k === "stages" ? stages(page.a) : page.k === "search" ? search() : page.k === "handover" ? handover() : page.k === "task" ? oneTask(page.a) : page.k === "queue" ? queue(page.a) : page.k === "materials" ? materials() : page.k === "logs" ? logs() : page.k === "accounts" || page.k === "admin" ? await accountsPage() : page.k === "history" ? history() : home();
    main.innerHTML = html;
    bind();
    if (page.k === "search") fillSearch();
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
    if (pass) pass.onclick = () => act({ type: "review", taskId: hash().a, pass: true, note: "" });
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
    return ["home", "overview", "tasks", "stages", "search", "handover", "admin", "accounts", "materials", "logs", "history", "queue", "task", "batch"].includes(k);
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
