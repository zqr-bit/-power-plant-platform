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

  function home() {
    const h = VIEW.home;
    const stages = h.stages.map((stage) => {
      const nodes = stage.nodes.map((node) => {
        const mark = node.id === h.current ? "当前" : node.id === h.next ? "下一节点" : "";
        return `<div class="ms ${node.id === h.next ? "next-node" : ""}"><b>${esc(node.name)} ${mark ? `<span class="tag t-b">${mark}</span>` : ""} ${stateTag(node.state)}</b><small>${node.release === "待确认" ? "放行条件待确认" : "放行按手册"}</small></div>`;
      }).join("");
      const open = stage.nodes.some((node) => node.id === h.current);
      return `<details class="card" ${open ? "open" : ""} style="margin-bottom:12px"><summary><b>${esc(stage.name)}</b></summary><div class="ms-list">${nodes}</div></details>`;
    }).join("");
    const cur = VIEW.tasks.find((row) => row.nodeId === h.current);
    const nxt = VIEW.tasks.find((row) => row.nodeId === h.next);
    const prog = h.progress;
    const plan = prog.plan.text === "没有批准计划" ? "没有批准计划" : `${prog.plan.text} ${prog.plan.date || ""}`;
    const lead = APPROVE.test(ROLE) ? `<div class="card" style="margin-bottom:12px"><h3>待确认节点</h3>${h.stages.flatMap((stage) => stage.nodes.filter((node) => node.release === "待确认").map((node) => `<a class="duty-row" href="#stages">${esc(stage.name)} · ${esc(node.name)}</a>`)).join("") || "<p class=\"look\">没有</p>"}<h3>审核任务</h3>${h.mine.review.map((id) => { const t = taskBy(id); return t ? `<a class="duty-row" href="#task/${esc(id)}">${esc(t.action)}</a>` : ""; }).join("") || "<p class=\"look\">没有</p>"}</div>` : "";
    return `${hero()}${lead}<div class="home-first"><div class="card"><h3>${esc(cur ? cur.stage : "")}</h3><p>${esc(cur ? cur.node : "没有当前节点")}</p>${scopeBar()}</div><div class="card"><h3>下一节点</h3><p>${esc(nxt ? nxt.node : "没有下一节点")}</p></div></div>
<div class="grid3" style="margin-bottom:12px"><div class="card"><h3>工程计划</h3><p>${esc(plan)}</p></div><div class="card"><h3>档案齐备</h3><p>${prog.archive.num}/${prog.archive.den}</p><p class="look">待确认 ${prog.archive.pending} 项，不算已齐</p></div><div class="card"><h3>节点确认</h3><p>${prog.confirm.num}/${prog.confirm.den}</p></div></div>
<div class="grid3" style="margin-bottom:12px"><div class="card"><h3>已上传</h3><p class="kpi">${h.counts.uploaded}</p></div><div class="card"><h3>待审核</h3><p class="kpi">${h.counts.review}</p></div><div class="card"><h3>已确认</h3><p class="kpi">${h.counts.confirmed}</p></div></div>
<div class="card" style="margin-bottom:12px"><h3>我的资料任务</h3><p><a href="#tasks">待我提交 ${h.mine.submit.length}</a> · <a href="#queue/returned">退回待改 ${h.mine.returned.length}</a> · <a href="#tasks">待我审核 ${h.mine.review.length}</a> · <a href="#handover">待我签收 ${h.mine.sign.length}</a></p></div>
<div class="grid2"><div class="card"><h3><a href="#queue/missing">缺件</a></h3>${queueTable(VIEW.queues.missing.slice(0, 8))}</div><div class="card"><h3><a href="#queue/unassigned">待分派</a></h3>${queueTable(VIEW.queues.unassigned.slice(0, 8))}</div></div>
<div class="grid2" style="margin-top:12px"><div class="card"><h3><a href="#queue/returned">退回</a></h3>${queueTable(VIEW.queues.returned.slice(0, 6))}</div><div class="card"><h3><a href="#queue/overdue">逾期</a></h3>${queueTable(VIEW.queues.overdue.slice(0, 6))}</div></div>
<div style="margin-top:12px">${stages}</div>`;
  }

  function tasks() {
    const mine = VIEW.home.mine;
    const block = (title, ids) => `<div class="card" style="margin-bottom:12px"><h3>${title}</h3>${ids.map((id) => { const t = taskBy(id); return t ? `<a class="duty-row" href="#task/${esc(id)}"><b>${esc(t.action)}</b><small>${esc(t.unit)} · ${esc(t.status)} · ${esc(t.version ? "第 " + t.version.n + " 次提交" : "还没有提交")}</small></a>` : ""; }).join("") || "<p class=\"look\">没有</p>"}</div>`;
    return `<h1>我的资料任务</h1>${block("待我提交", mine.submit)}${block("退回待改", mine.returned)}${block("待我审核", mine.review)}${block("待我签收", mine.sign)}`;
  }

  function stages() {
    return `<h1>阶段资料</h1>${scopeBar()}${VIEW.home.stages.map((stage) => `<details class="card" open style="margin-bottom:12px"><summary><b>${esc(stage.name)}</b></summary>${stage.nodes.map((node) => `<div class="item"><div class="body"><b>${esc(node.name)}</b> ${stateTag(node.state)} ${node.release === "待确认" ? "<span class=\"tag t-tbd\">待确认</span>" : ""}<div>${VIEW.tasks.filter((task) => task.nodeId === node.id).map((task) => `<a href="#task/${esc(task.id)}">${esc(task.file)}</a> ${esc(task.status)} `).join("<br>")}</div></div></div>`).join("")}</details>`).join("")}`;
  }

  function search() {
    return `<h1>档案查询</h1><div class="card" style="margin-bottom:12px"><input id="deskQ" placeholder="文件、单号、档号"></div><div id="deskHits" class="card"></div>`;
  }

  function fillSearch() {
    const q = (document.getElementById("deskQ") || {}).value || "";
    const box = document.getElementById("deskHits");
    if (!box) return;
    const rows = VIEW.tasks.filter((task) => !q || `${task.file} ${task.action} ${task.id} ${task.sourceCaseId} ${task.voucherNo}`.includes(q));
    box.innerHTML = rows.map((task) => `<a class="duty-row" href="#task/${esc(task.id)}"><b>${esc(task.file)}</b><small>${esc(task.status)} · ${esc(task.filing || "")} · ${task.version ? esc(task.version.sha256.slice(0, 12)) : "还没有版本"} · ${esc(task.sourceCaseId || "")}</small></a>`).join("") || "<p class=\"look\">没有</p>";
    const input = document.getElementById("deskQ");
    if (input && !input.dataset.bound) { input.dataset.bound = "1"; input.addEventListener("input", fillSearch); }
  }

  function handover() {
    const rows = VIEW.tasks.filter((task) => task.receiver);
    return `<h1>移交签收</h1><div class="card">${rows.map((task) => `<a class="duty-row" href="#task/${esc(task.id)}"><b>${esc(task.action)}</b><small>${esc(task.status)} · 接收 ${esc(task.receiver)} · ${esc(task.version ? "第 " + task.version.n + " 次提交" : "还没有提交")}</small></a>`).join("") || "<p class=\"look\">没有</p>"}</div>`;
  }

  function oneTask(id) {
    const task = taskBy(id);
    if (!task) return `<div class="deny">没有这份资料</div>`;
    const file = task.caps.upload ? `<div class="form"><label>${esc(task.action)}</label><div><input id="deskFile" type="file" accept="application/pdf,image/png,image/jpeg">${task.kind === "voucher" ? `<input id="deskVoucher" placeholder="凭证号">` : ""}<button class="btn p" id="deskUpload" type="button">${esc(task.action)}</button></div></div>` : "";
    const review = task.caps.approve ? `<div><button class="btn p" id="deskPass" type="button">审核通过</button> <input id="deskBack" placeholder="退回原因"> <button class="btn r" id="deskReturn" type="button">退回</button></div>` : "";
    const sign = task.caps.sign && task.status === "待签收" ? `<button class="btn p" id="deskSign" type="button">签收${esc(task.file)}</button>` : "";
    const confirm = task.caps.confirm ? `<button class="btn" id="deskConfirm" type="button">确认节点</button>` : "";
    const filein = task.filing === "待归档" ? `<div><input id="deskVol" placeholder="案卷号"><button class="btn" id="deskFileIn" type="button">入卷</button></div>` : "";
    const ver = task.version ? `<p>第 ${task.version.n} 次提交 · ${esc(task.version.at)} · ${esc(task.version.sha256)}</p>${task.version.url ? `<a href="${esc(task.version.url)}" download="${esc(task.version.name)}">下载</a>` : ""}` : `<p>还没有提交</p>`;
    return `<h1>${esc(task.action)}</h1><div class="card"><p>${esc(task.file)} · ${esc(task.status)} · ${esc(task.filing || "")}</p><p>责任单位 ${esc(task.org)} · 当前任务责任人 ${esc(task.assignee)} · 实际上传人 ${esc(task.uploader || "还没有")} · 审核 ${esc(task.reviewer || "不设会签")} · 接收 ${esc(task.receiver || "无")}</p><p>模板 ${esc(task.template)} · 签章 ${esc(task.seal)} · 交给 ${esc(task.handTo || "无")}</p>${task.returnReason ? `<p>退回原因 ${esc(task.returnReason)}</p>` : ""}${ver}${task.sourceCaseId ? `<p><a href="#case/${esc(task.sourceCaseId)}">${esc(task.sourceCaseId)}</a></p>` : ""}${file}${review}${sign}${filein}${confirm}<div class="err" id="deskErr"></div><div class="tl">${task.logs.map((row) => `<div class="ti"><b>${esc(row.act)}</b> ${esc(row.name)} <small>${esc(row.at)} ${esc(row.identity)}</small><div>${esc(row.note)}</div></div>`).join("")}</div></div>`;
  }

  function queue(kind) {
    const title = { missing: "缺件", returned: "退回", overdue: "逾期", unassigned: "待分派" }[kind] || "清单";
    return `<h1>${title}</h1><div class="card">${queueTable(VIEW.queues[kind] || [])}</div>`;
  }

  function admin() {
    if (!VIEW.me || !["owner_eng", "owner_leader", "kean"].includes(VIEW.me.roleId) && !(typeof ME !== "undefined" && ME && ME.isAdmin)) return `<div class="deny">没有权限</div>`;
    return `<h1>管理</h1><div class="card"><p><a href="#history">历史业务</a></p><p>模板：待配置</p><p>项目 ${esc(VIEW.project.name)} · ${esc(VIEW.project.type)}</p><h3>待分派</h3>${queueTable(VIEW.queues.unassigned.slice(0, 12))}</div>`;
  }

  function history() {
    return `<h1>历史业务</h1><div class="card"><p><a href="#lines">历史单据</a></p><p><a href="#all">可查看记录</a></p>${(VIEW.inbox || []).map((row) => `<p>待整理 ${esc(row.caseId)} ${esc(row.reason)}</p>`).join("")}</div>`;
  }

  function paintNav(cur) {
    const n = document.getElementById("nav");
    if (!n || !ME) return;
    const item = (href, text) => `<a class="ni ${cur === href ? "on" : ""}" href="${href}"><span>${text}</span></a>`;
    let html = `<div class="grp">档案</div>${item("#home", "项目总览")}${item("#tasks", "我的资料任务")}${item("#stages", "阶段资料")}${item("#search", "档案查询")}${item("#handover", "移交签收")}`;
    if (ME.isAdmin || ["owner_eng", "owner_leader", "kean", "owner_arch"].includes(ROLE)) html += `<div class="grp">管理</div>${item("#admin", "模板、授权、项目配置")}${item("#history", "历史业务")}`;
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
    const html = page.k === "tasks" ? tasks() : page.k === "stages" ? stages() : page.k === "search" ? search() : page.k === "handover" ? handover() : page.k === "task" ? oneTask(page.a) : page.k === "queue" ? queue(page.a) : page.k === "admin" ? admin() : page.k === "history" ? history() : home();
    main.innerHTML = html;
    bind();
    if (page.k === "search") fillSearch();
  }

  function bind() {
    const scope = document.getElementById("deskScope");
    if (scope) scope.onchange = () => { sessionStorage.setItem("deskScope", scope.value); show(hash()); };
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
    if (back) back.onclick = () => act({ type: "review", taskId: hash().a, pass: false, note: (document.getElementById("deskBack") || {}).value || "" });
    const sign = document.getElementById("deskSign");
    if (sign) sign.onclick = () => act({ type: "sign", taskId: hash().a });
    const confirm = document.getElementById("deskConfirm");
    if (confirm) confirm.onclick = () => { const task = taskBy(hash().a); act({ type: "confirm", nodeId: task.nodeId, unitId: task.unitId, sec: task.sec }); };
    const fileIn = document.getElementById("deskFileIn");
    if (fileIn) fileIn.onclick = () => act({ type: "filein", taskId: hash().a, vol: (document.getElementById("deskVol") || {}).value || "" });
  }

  function owns(k) {
    return ["home", "overview", "tasks", "stages", "search", "handover", "admin", "history", "queue", "task", "batch"].includes(k);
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
    if (page.k === "home" && PARTY.test(ROLE)) location.hash = "#tasks";
    else if (page.k === "home" && APPROVE.test(ROLE)) location.hash = "#home";
  };
})();
