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

  function axis() {
    const eng = VIEW.home.engineering || {};
    const buttons = VIEW.home.stages.map((stage) => {
      const current = eng.stage && eng.stage === stage.name;
      const done = !current && (eng.done || []).includes(stage.name);
      const mark = current ? "当前阶段" : done ? "已完成" : "";
      return `<button type="button" class="ms desk-stage" data-stage="${esc(stage.id)}"><b>${esc(stage.name)}</b>${mark ? ` <span class="tag ${current ? "t-b" : "t-g"}">${mark}</span>` : ""}</button>`;
    }).join("");
    const block = eng.block || VIEW.home.hints.plan || "";
    return `<div class="card" style="margin-bottom:12px"><div class="ms-list">${buttons}</div><p>${esc(eng.text || "")} ${esc(eng.node || "")} ${esc(eng.date || "")}</p>${block ? `<p>${esc(block)}</p>` : ""}</div>`;
  }

  function home() {
    const h = VIEW.home;
    const eng = h.engineering || {};
    const hints = [h.hints.plan, h.hints.owner, h.hints.material].filter(Boolean).map((text) => `<p>${esc(text)}</p>`).join("");
    const archive = h.archive || { confirmed: 0, review: 0, missing: 0 };
    return `${hero()}${scopeBar()}${axis()}<div class="home-first"><div class="card"><h3>当前阶段</h3><p>${esc(eng.stage || eng.block || "没有批准计划")}</p></div><div class="card"><h3>下一节点</h3><p>${esc(eng.node || "没有")}</p><p>${esc(eng.date || "")}</p></div></div>
<div class="card" style="margin:12px 0"><h3>工程进度</h3><p>${esc(eng.text || "没有批准计划")} ${esc(eng.date || "")}</p></div>
<div class="grid3" style="margin-bottom:12px"><div class="card"><h3><a href="#queue/confirmed">必交已确认</a></h3><p class="kpi">${archive.confirmed}</p></div><div class="card"><h3><a href="#queue/review">待审核</a></h3><p class="kpi">${archive.review}</p></div><div class="card"><h3><a href="#queue/missing">缺件</a></h3><p class="kpi">${archive.missing}</p></div></div>
<div class="card" style="margin-bottom:12px"><h3>节点确认</h3><p>${h.confirm.num}/${h.confirm.den}</p>${h.confirm.review ? `<p>需复核 ${h.confirm.review}</p>` : ""}${hints}</div>
<div class="card" style="margin-bottom:12px"><p><a href="#tasks">待我提交 ${h.mine.submit.length}</a> · <a href="#queue/returned">退回待改 ${h.mine.returned.length}</a> · <a href="#tasks">待我审核 ${h.mine.review.length}</a> · <a href="#handover">待我签收 ${h.mine.sign.length}</a> · <a href="#queue/unassigned">待分派 ${VIEW.queues.unassigned.length}</a></p></div>`;
  }

  function tasks() {
    const mine = VIEW.home.mine;
    const block = (title, ids) => `<div class="card" style="margin-bottom:12px"><h3>${title}</h3>${ids.map((id) => { const t = taskBy(id); return t ? `<a class="duty-row" href="#task/${esc(id)}"><b>${esc(t.action)}</b><small>${esc(t.unit)} · ${esc(t.status)} · ${esc(t.version ? "第 " + t.version.n + " 次提交" : "还没有提交")}</small></a>` : ""; }).join("") || "<p class=\"look\">没有</p>"}</div>`;
    return `<h1>我的资料任务</h1>${block("待我提交", mine.submit)}${block("退回待改", mine.returned)}${block("待我审核", mine.review)}${block("待我签收", mine.sign)}`;
  }

  function nodeCard(node) {
    const rows = VIEW.tasks.filter((task) => task.nodeId === node.id);
    const files = rows.map((task) => `<a href="#task/${esc(task.id)}">${esc(task.file)}</a> ${esc(task.fileState || task.status)} · ${esc(task.must)} · ${esc(task.assignee)} · ${esc(task.reviewer || "免审")} · ${esc(task.receiver || "无")}`).join("<br>");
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
    const signInfo = task.signed ? `<p>交付 ${esc(task.signed.deliverer || task.uploader || "")} · 接收 ${esc(task.signed.name)} · ${esc(task.signed.at)} · ${esc(task.signed.opinion || "")} · 第 ${esc(task.signed.version)} 次提交</p>` : "";
    return `<h1>${esc(task.action)}</h1><div class="card"><p>${esc(task.file)} · ${esc(task.fileState || task.status)} · ${esc(task.filing || "")}</p><p>责任单位 ${esc(task.org)} · 当前任务责任人 ${esc(task.assignee)} · 实际上传人 ${esc(task.uploader || "还没有")} · 审核 ${esc(task.reviewer || "免审")} · 接收 ${esc(task.receiver || "无")}</p><p>模板 ${esc(task.template)} · 签章 ${esc(task.seal)} · 交给 ${esc(task.handTo || "无")}</p><p>${esc(task.source || "")}</p>${task.returnReason ? `<p>退回原因 ${esc(task.returnReason)}</p>` : ""}${ver}${signInfo}${task.sourceCaseId ? `<p><a href="#case/${esc(task.sourceCaseId)}">${esc(task.sourceCaseId)}</a></p>` : ""}${file}${review}${sign}${filein}${confirm}<div class="err" id="deskErr"></div><div class="tl">${task.logs.map((row) => `<div class="ti"><b>${esc(row.act)}</b> ${esc(row.name)} <small>${esc(row.at)} ${esc(row.identity)}</small><div>${esc(row.note)}</div></div>`).join("")}</div></div>`;
  }

  function queue(kind) {
    const title = { missing: "缺件", returned: "退回", overdue: "逾期", unassigned: "待分派", confirmed: "必交已确认", review: "待审核", filing: "待归档" }[kind] || "清单";
    return `<h1>${title}</h1><div class="card">${queueTable(VIEW.queues[kind] || [])}</div>`;
  }

  const ACCOUNT_ROLES = [["design", "设计院"], ["sup_eng", "监理"], ["gc_pm", "总包"], ["sec_q", "施工"], ["owner_eng", "工程部"], ["owner_inv", "投发部门"], ["kean", "科安部"], ["branch", "分公司"], ["init_body", "立项决策机构"], ["risk", "风险部"], ["owner_arch", "档案室"]];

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

  function history() {
    return `<h1>历史业务</h1><div class="card"><p><a href="#lines">历史单据</a></p><p><a href="#all">可查看记录</a></p>${(VIEW.inbox || []).map((row) => `<p>待整理 ${esc(row.caseId)} ${esc(row.reason)}</p>`).join("")}</div>`;
  }

  function paintNav(cur) {
    const n = document.getElementById("nav");
    if (!n || !ME) return;
    const item = (href, text) => `<a class="ni ${cur === href ? "on" : ""}" href="${href}"><span>${text}</span></a>`;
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
    const html = page.k === "tasks" ? tasks() : page.k === "stages" ? stages(page.a) : page.k === "search" ? search() : page.k === "handover" ? handover() : page.k === "task" ? oneTask(page.a) : page.k === "queue" ? queue(page.a) : page.k === "accounts" || page.k === "admin" ? await accountsPage() : page.k === "history" ? history() : home();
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
    document.querySelectorAll(".desk-stage").forEach((btn) => { btn.onclick = () => { location.hash = "#stages/" + btn.getAttribute("data-stage"); }; });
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
    document.querySelectorAll("[data-sec]").forEach((sel) => {
      if (sel.getAttribute("data-sec") === "new") return;
      sel.onchange = () => act({ type: "place", accountId: sel.getAttribute("data-sec"), org: "", post: "", projectId: VIEW.project.id, sec: sel.value });
    });
  }

  function owns(k) {
    return ["home", "overview", "tasks", "stages", "search", "handover", "admin", "accounts", "history", "queue", "task", "batch"].includes(k);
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
