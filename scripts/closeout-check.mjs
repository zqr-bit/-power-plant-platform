import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { formatBeijing } from "../src/lib/rules.mjs";

const PORT = 4193;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = BASE;
const WALL = "01-03-02-04-005-002";
const ECO = "01-03-02-04-006-001";
const TOWER = "01-07-01-01-002-004";
const LOW = "01-03-02-04-007-001";
const PDF = "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0NvdW50IDEvS2lkc1szIDAgUl0+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAyMDAgMjAwXT4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCnRyYWlsZXIKPDwvU2l6ZSA0L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMjA0CiUlRU9G";
const DAY = 86400000;
const MIN = 60000;
const results = [];
const password = randomBytes(18).toString("base64url");

function dayText(ms) {
  return formatBeijing(ms).split(" ")[0];
}

function record(row) {
  results.push(row);
  const mark = row.ok ? "OK" : "FAIL";
  console.log(`${mark} ${row.name} | ${row.role} | ${row.id || "-"} | ${String(row.actual).slice(0, 220)}`);
}

function cookieOf(res) {
  const lines = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const hit = lines.find((line) => line.startsWith("hd_session="));
  return hit ? hit.split(";")[0] : "";
}

async function api(path, { method = "GET", cookie = "", body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      cookie,
      origin: ORIGIN,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: cookieOf(res) || cookie };
}

async function login(username) {
  const res = await api("/api/login", { method: "POST", body: { username, password } });
  if (res.status !== 200) throw new Error(`登录失败 ${username} ${res.status} ${res.data.message || ""}`);
  return res.cookie;
}

async function load(user) {
  const res = await api("/api/state", { cookie: user.cookie });
  if (res.status !== 200) throw new Error(`读状态失败 ${user.key} ${res.data.message || res.status}`);
  user.state = res.data;
  return res.data;
}

async function send(user, built) {
  await load(user);
  const res = await api("/api/state", {
    method: "PUT",
    cookie: user.cookie,
    body: {
      rev: user.state.rev,
      seq: built.seq,
      clock: built.clock,
      notices: user.state.notices || [],
      cases: built.cases,
      ...(built.reset ? { reset: true } : {}),
    },
  });
  if (res.status === 200) user.state = res.data;
  return res;
}

function changed(state, id, nextCur, role, person, act, patch = {}) {
  const cases = structuredClone(state.cases);
  const doc = cases.find((item) => item.id === id);
  if (!doc) throw new Error(`找不到 ${id}`);
  const from = doc.cur;
  const clock = state.clock + MIN;
  doc.log.push({ s: from, role, act, cm: patch.cm || "", t: clock, person });
  if (patch.f) Object.assign(doc.f, patch.f);
  if (patch.files) {
    doc.files = doc.files || {};
    for (const [key, files] of Object.entries(patch.files)) doc.files[key] = files;
  }
  doc.cur = nextCur;
  return { cases, seq: state.seq, clock };
}

function created(state, role, person, doc) {
  const cases = structuredClone(state.cases);
  const clock = state.clock + MIN;
  cases.unshift({
    id: doc.id,
    p: doc.p,
    cur: doc.cur,
    creator: role,
    f: doc.f,
    files: doc.files || {},
    log: [{ s: 0, role, act: doc.act, cm: doc.cm || "", t: clock, person }],
    created: clock,
  });
  return { cases, seq: state.seq + 1, clock };
}

function find(data, id) {
  return (data.cases || []).find((item) => item.id === id);
}

async function expectOk(name, user, build, check) {
  await load(user);
  const res = await send(user, build(user.state, user));
  const doc = check.id ? find(res.data, check.id) : null;
  const actual = res.status === 200 ? check.read(res.data, doc) : (res.data.message || String(res.status));
  const ok = res.status === 200 && check.pass(res.data, doc, actual);
  record({ name, role: user.roleName, id: check.id || "", expected: check.expected, actual, ok });
  if (!ok) throw new Error(name);
  return doc;
}

async function expectFail(name, user, build, includes, id = "") {
  await load(user);
  const res = await send(user, build(user.state, user));
  const actual = res.data.message || String(res.status);
  const ok = res.status !== 200 && includes.every((text) => actual.includes(text));
  record({ name, role: user.roleName, id, expected: `拒绝，并说明：${includes.join("；")}`, actual, ok });
  if (!ok) throw new Error(name);
  return actual;
}

async function post(name, user, path, body, includes, okStatus = 200) {
  const res = await api(path, { method: "POST", cookie: user.cookie, body });
  const actual = res.status === okStatus ? JSON.stringify(res.data) : (res.data.message || String(res.status));
  const ok = res.status === okStatus && (okStatus === 200 || okStatus === 201 || includes.length === 0 || includes.every((text) => actual.includes(text)));
  const failOk = okStatus >= 400 && res.status === okStatus && includes.every((text) => actual.includes(text));
  record({
    name,
    role: user.roleName,
    id: body?.id || "",
    expected: okStatus >= 400 ? `拒绝，并说明：${includes.join("；")}` : "成功",
    actual,
    ok: okStatus >= 400 ? failOk : ok,
  });
  if (!(okStatus >= 400 ? failOk : ok)) throw new Error(name);
  return res;
}

function payFile() {
  return { 6: [{ n: "支付凭证.pdf", s: 320, mime: "application/pdf", url: PDF, text: "支付回执", ver: "1", k: "f_pay" }] };
}

async function closeAcceptance(users, id, wbs, part) {
  const q = users.bdzj;
  await load(q);
  const cover = formatBeijing(q.state.clock + MIN + 24 * 60 * MIN);
  await expectOk("隐蔽验收报验", q, (state) => created(state, q.role, q.person, {
    id, p: "P-09", cur: 1, act: "提交报验",
    f: { sec: "B", month: "2026-12", part, wbs, content: "焊口检测后覆盖", cover, data: 6 },
  }), {
    id, expected: "进入总包复核，月份写成 2026年12月",
    read: (_data, doc) => `第 ${doc.cur} 步，月份 ${doc.f.month}，覆盖 ${doc.f.cover}`,
    pass: (_data, doc) => doc && doc.cur === 1 && doc.f.month === "2026年12月" && doc.f.coverCheck === "ok",
  });
  await expectOk("总包复核通过", users.zbzj, (state) => changed(state, id, 2, users.zbzj.role, users.zbzj.person, "复核通过，报监理"), {
    id, expected: "进入监理查验",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 2,
  });
  await expectOk("监理查验", users.zyj, (state) => changed(state, id, 3, users.zyj.role, users.zyj.person, "已查验，上传照片", {
    files: { 2: [{ n: "现场照片.jpg", s: 1, mime: "image/jpeg", text: "现场照片", k: "f_photo", ord: 1 }] },
  }), {
    id, expected: "进入签认",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("监理签认", users.zyj, (state) => changed(state, id, -1, users.zyj.role, users.zyj.person, "合格，签认（允许覆盖）"), {
    id, expected: "验收办结，只带出一张归档任务",
    read: (data, doc) => {
      const arcs = data.cases.filter((item) => item.p === "P-21" && item.f?.acceptNo === id);
      const arc = arcs[0];
      return `验收 ${doc.cur === -1 ? "已办结" : doc.cur}，归档 ${arcs.length} 张${arc ? "，案卷 " + (arc.f?.vol || "空") : ""}`;
    },
    pass: (data, doc) => {
      const arcs = data.cases.filter((item) => item.p === "P-21" && item.f?.acceptNo === id);
      const arc = arcs[0];
      const code = wbs.endsWith("005-002") ? "C-03-0215" : "C-03-0216";
      return doc?.cur === -1 && arcs.length === 1 && arc.cur === 0 && arc.f?.vol === code && arc.f?.name === "隐蔽工程验收记录" && ((arc.files || {})["0"] || []).length > 0;
    },
  });
  await load(users.bdzl);
  const arc = users.bdzl.state.cases.find((item) => item.p === "P-21" && item.f?.acceptNo === id);
  await expectOk("资料员提交归档", users.bdzl, (state) => changed(state, arc.id, 1, users.bdzl.role, users.bdzl.person, "上传，提交审核"), {
    id: arc.id, expected: "进入档案室审核",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 1,
  });
  await expectOk("档案室入卷", users.day, (state) => changed(state, arc.id, -1, users.day.role, users.day.person, "审核合格，入卷", { f: { c1: "1", c2: "1", c3: "1", c4: "1" } }), {
    id: arc.id, expected: "过程文件办结",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1,
  });
  const progressId = id.replace("HB", "JD");
  await expectOk("填报形象进度", users.bdjs, (state) => created(state, users.bdjs.role, users.bdjs.person, {
    id: progressId, p: "P-14", cur: 1, act: "提交",
    f: { sec: "B", month: "2026-12", wbs, items: 12, acceptNo: id },
  }), {
    id: progressId, expected: "进入监理审核",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 1,
  });
  await expectOk("监理审核形象进度", users.zyj, (state) => changed(state, progressId, 2, users.zyj.role, users.zyj.person, "审核通过"), {
    id: progressId, expected: "进入业主确认",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 2,
  });
  await expectOk("业主确认形象进度", users.yezhu, (state) => changed(state, progressId, -1, users.yezhu.role, users.yezhu.person, "确认"), {
    id: progressId, expected: "形象进度办结",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1,
  });
  return { acceptId: id, archiveId: arc.id, progressId };
}

async function main() {
  let child;
  let child2;
  const stop = () => {
    if (child && child.exitCode == null) child.kill();
    if (child2 && child2.exitCode == null) child2.kill();
  };
  try {
  await rm(".data/pglite", { recursive: true, force: true });
  await mkdir(".data", { recursive: true });
  const seeds = [
    ["acc-yezhu", "yezhu", "业主工程", "owner_eng", true],
    ["acc-bdzj", "bdzj", "标段质检", "sec_q", false],
    ["acc-zbzj", "zbzj", "总包质检", "gc_q", false],
    ["acc-zyj", "zyj", "专业监理", "sup_eng", false],
    ["acc-bdzl", "bdzl", "标段资料", "sec_doc", false],
    ["acc-bdjs", "bdjs", "标段技术", "sec_tech", false],
    ["acc-bdjl", "bdjl", "标段经理", "sec_pm", false],
    ["acc-day", "day", "档案员", "owner_arch", false],
    ["acc-yzjh", "yzjh", "业主计划", "owner_plan", false],
    ["acc-fgld", "fgld", "分管领导", "owner_leader", false],
    ["acc-yzaq", "yzaq", "业主安质", "owner_qs", false],
    ["acc-zjdb", "zjdb", "总监代表", "sup_dep", false],
    ["acc-zj", "zj", "总监", "sup_chief", false],
    ["acc-zbjl", "zbjl", "总包经理", "gc_pm", false],
  ].map(([id, username, displayName, roleId, isAdmin]) => ({ id, username, password, displayName, roleId, isAdmin }));
  await writeFile(".data/seed-accounts.json", JSON.stringify(seeds, null, 2));
  child = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", CLOCK_MODE: "drill", DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (buf) => { log += buf; });
  child.stderr.on("data", (buf) => { log += buf; });
  const ready = await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => finish(reject, new Error(log || "服务没有起来")), 20000);
    child.on("exit", () => finish(reject, new Error(log || "服务退出了")));
    const wait = () => {
      if (settled) return;
      if (log.includes("listening")) { finish(resolve); return; }
      setTimeout(wait, 100);
    };
    wait();
  });
  void ready;
  const names = {
    yezhu: ["业主 · 工程管理部（负责人）", "业主工程", "owner_eng"],
    bdzj: ["施工标段 · 质检员", "标段质检", "sec_q"],
    zbzj: ["总包 · 质量负责人", "总包质检", "gc_q"],
    zyj: ["监理 · 专业监理工程师", "专业监理", "sup_eng"],
    bdzl: ["施工标段 · 资料员", "标段资料", "sec_doc"],
    bdjs: ["施工标段 · 技术负责人", "标段技术", "sec_tech"],
    bdjl: ["施工标段 · 项目经理", "标段经理", "sec_pm"],
    day: ["业主 · 综合档案室", "档案员", "owner_arch"],
    yzjh: ["业主 · 计划合同部", "业主计划", "owner_plan"],
    fgld: ["业主 · 分管领导", "分管领导", "owner_leader"],
    yzaq: ["业主 · 安全质量部", "业主安质", "owner_qs"],
    zjdb: ["监理 · 总监理工程师代表", "总监代表", "sup_dep"],
    zj: ["监理 · 总监理工程师", "总监", "sup_chief"],
    zbjl: ["总包 · 项目经理", "总包经理", "gc_pm"],
  };
  const users = {};
  for (const [key, [roleName, person, role]] of Object.entries(names)) {
    users[key] = { key, roleName, person, role, cookie: await login(key === "yezhu" ? "yezhu" : key) };
  }
  await load(users.yezhu);
  record({
    name: "业务时间起点",
    role: users.yezhu.roleName,
    id: "",
    expected: "演练时间，2026年12月7日 09:00，演示授权 2000 万元",
    actual: `${users.yezhu.state.clockKind} ${formatBeijing(users.yezhu.state.clock)} 限额 ${users.yezhu.state.auth.limitWan} ${users.yezhu.state.auth.kind}`,
    ok: users.yezhu.state.clockKind === "drill" && formatBeijing(users.yezhu.state.clock) === "2026年12月7日 09:00" && users.yezhu.state.auth.kind === "演示" && users.yezhu.state.auth.limitWan === 2000,
  });

  await load(users.bdzj);
  await expectFail("覆盖不足 24 小时", users.bdzj, (state) => created(state, users.bdzj.role, users.bdzj.person, {
    id: "HB-B-1", p: "P-09", cur: 1, act: "提交报验",
    f: { sec: "B", month: "2026-12", part: "冷却塔环基", wbs: TOWER, content: "钢筋", cover: formatBeijing(state.clock + MIN + 23 * 60 * MIN), data: 4 },
  }), ["至少要提前 24 小时"], "HB-B-1");
  await expectOk("覆盖刚好 24 小时", users.bdzj, (state) => created(state, users.bdzj.role, users.bdzj.person, {
    id: "HB-B-1", p: "P-09", cur: 1, act: "提交报验",
    f: { sec: "B", month: "2026-12", part: "冷却塔环基", wbs: TOWER, content: "钢筋", cover: formatBeijing(state.clock + MIN + 24 * 60 * MIN), data: 4 },
  }), {
    id: "HB-B-1", expected: "刚好提前 24 小时可以报验",
    read: (_d, doc) => doc.f.cover,
    pass: (_d, doc) => doc?.cur === 1,
  });
  await expectFail("月份不写年份", users.bdzj, (state) => created(state, users.bdzj.role, users.bdzj.person, {
    id: "HB-B-2", p: "P-09", cur: 1, act: "提交报验",
    f: { sec: "B", month: "11月", part: "低过", wbs: LOW, content: "焊口", cover: formatBeijing(state.clock + MIN + 48 * 60 * MIN), data: 4 },
  }), ["缺年份"], "HB-B-2");

  const wall = await closeAcceptance(users, "HB-B-3", WALL, "1号炉 水冷壁第2段");
  await expectFail("没有安全排查不能计量", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-1", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: WALL, amount: 100, done: 200 },
  }), ["不能把没有记录当成无未整改问题"], "JL-B-1");
  await expectOk("安全排查无隐患办结", users.yzaq, (state) => created(state, users.yzaq.role, users.yzaq.person, {
    id: "YH-B-1", p: "P-16", cur: -1, act: "无隐患，办结",
    f: { sec: "B", month: "2026-12", part: "B标锅炉安装", desc: "本月排查未发现隐患", hit: "无隐患", wbs: "" },
  }), {
    id: "YH-B-1", expected: "安全排查办结，可作为计量依据",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1 && doc.f.month === "2026年12月",
  });
  await expectFail("跨年月份对不上", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-1", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2025-12", scope: WALL, amount: 100, done: 200 },
  }), ["2025年12月", "形象进度"], "JL-B-1");
  await expectOk("申报计量", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-1", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: WALL, amount: 100, done: 200 },
  }), {
    id: "JL-B-1", expected: "系统复核后转到监理，并记下四类凭证",
    read: (_d, doc) => `第 ${doc.cur} 步，验收 ${doc.f.acceptNo}，进度 ${doc.f.progressNo}，归档 ${doc.f.archiveNo}，安全 ${doc.f.safetyNo}`,
    pass: (_d, doc) => doc?.cur === 2 && doc.f.acceptNo === wall.acceptId && doc.f.progressNo === wall.progressId && doc.f.safetyNo === "YH-B-1" && doc.log.some((item) => item.act === "四项齐全，自动转监理"),
  });
  await expectFail("偏差超过 3%", users.zyj, (state) => changed(state, "JL-B-1", 3, users.zyj.role, users.zyj.person, "核实无误，转总监代表", { f: { decl: 100, meas: 103.1 } }), ["超过 3%", "只能退回"], "JL-B-1");
  await load(users.zyj);
  const still = find(users.zyj.state, "JL-B-1");
  record({
    name: "超差没有改掉原单",
    role: users.zyj.roleName,
    id: "JL-B-1",
    expected: "仍停在核实工程量，申报记录还在",
    actual: `第 ${still.cur} 步，日志 ${still.log.map((item) => item.act).join("、")}`,
    ok: still.cur === 2 && still.log.some((item) => item.act === "提交监理审核"),
  });
  await expectOk("偏差等于 3%", users.zyj, (state) => changed(state, "JL-B-1", 3, users.zyj.role, users.zyj.person, "核实无误，转总监代表", { f: { decl: 100, meas: 103 } }), {
    id: "JL-B-1", expected: "等于 3% 可以通过，偏差记为 3",
    read: (_d, doc) => `第 ${doc.cur} 步，偏差 ${doc.f.dev}`,
    pass: (_d, doc) => doc?.cur === 3 && doc.f.dev === 3,
  });
  await expectOk("监理审核计量", users.zjdb, (state) => changed(state, "JL-B-1", 4, users.zjdb.role, users.zjdb.person, "审核通过，报业主"), {
    id: "JL-B-1", expected: "进入业主批准",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 4,
  });
  await expectFail("未超限额不能上报", users.yzjh, (state) => changed(state, "JL-B-1", 5, users.yzjh.role, users.yzjh.person, "超限额，报分管领导"), ["不超过", "无需上报"], "JL-B-1");
  await expectOk("未超限额批准", users.yzjh, (state) => changed(state, "JL-B-1", 6, users.yzjh.role, users.yzjh.person, "批准，待支付"), {
    id: "JL-B-1", expected: "已批准，待支付。还没有支付标记",
    read: (_d, doc) => `第 ${doc.cur} 步，支付阶段 ${doc.f.payPhase || ""}，支付 ${doc.f.pay || "无"}`,
    pass: (_d, doc) => doc?.cur === 6 && doc.f.payPhase === "已批准" && !doc.f.pay,
  });
  await expectOk("登记支付结果", users.yzjh, (state) => changed(state, "JL-B-1", -1, users.yzjh.role, users.yzjh.person, "登记支付结果", {
    f: { payNo: "CW-2026-001", payDay: dayText(state.clock + MIN), payAmt: 100 },
    files: payFile(),
  }), {
    id: "JL-B-1", expected: "已支付，记下凭证号、登记人和时间",
    read: (_d, doc) => `${doc.f.pay} ${doc.f.payNo} 由 ${doc.f.payBy} 于 ${formatBeijing(doc.f.payAt)}`,
    pass: (_d, doc) => doc?.cur === -1 && doc.f.pay === "已支付" && doc.f.payNo === "CW-2026-001" && doc.f.payBy === "业主计划" && Number.isFinite(doc.f.payAt),
  });
  await expectFail("重复登记支付", users.yzjh, (state) => changed(state, "JL-B-1", -1, users.yzjh.role, users.yzjh.person, "登记支付结果", {
    f: { payNo: "CW-2026-009", payDay: dayText(state.clock + MIN), payAmt: 1 },
    files: payFile(),
  }), ["不会重复记账"], "JL-B-1");
  await post("作废已被支付引用的验收", users.yezhu, "/api/cases/HB-B-3/void", { reason: "想改验收结论" }, ["已支付", "不能作废"], 400);

  await expectOk("等于限额的计量申报", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-2", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: WALL, amount: 2000, done: 2000 },
  }), {
    id: "JL-B-2", expected: "可以申报",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 2,
  });
  await expectOk("等于限额核实", users.zyj, (state) => changed(state, "JL-B-2", 3, users.zyj.role, users.zyj.person, "核实无误，转总监代表", { f: { decl: 2000, meas: 2000 } }), {
    id: "JL-B-2", expected: "偏差 0 通过",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("等于限额监理审核", users.zjdb, (state) => changed(state, "JL-B-2", 4, users.zjdb.role, users.zjdb.person, "审核通过，报业主"), {
    id: "JL-B-2", expected: "进入批准",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 4,
  });
  await expectOk("等于限额不需上报", users.yzjh, (state) => changed(state, "JL-B-2", 6, users.yzjh.role, users.yzjh.person, "批准，待支付"), {
    id: "JL-B-2", expected: "等于 2000 万元直接待支付",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 6,
  });
  await expectFail("支付凭证号不能重复", users.yzjh, (state) => changed(state, "JL-B-2", -1, users.yzjh.role, users.yzjh.person, "登记支付结果", {
    f: { payNo: "CW-2026-001", payDay: dayText(state.clock + MIN), payAmt: 2000 },
    files: payFile(),
  }), ["已经记在", "不会重复记账"], "JL-B-2");
  await load(users.yzjh);
  record({
    name: "重复凭证没有记成已支付",
    role: users.yzjh.roleName,
    id: "JL-B-2",
    expected: "仍是已批准，待支付",
    actual: `第 ${find(users.yzjh.state, "JL-B-2").cur} 步，支付 ${find(users.yzjh.state, "JL-B-2").f.pay || "无"}`,
    ok: find(users.yzjh.state, "JL-B-2").cur === 6 && !find(users.yzjh.state, "JL-B-2").f.pay,
  });

  await expectOk("超过限额的计量申报", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-3", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: WALL, amount: 2000.1, done: 2200 },
  }), {
    id: "JL-B-3", expected: "可以申报",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 2,
  });
  await expectOk("超过限额核实", users.zyj, (state) => changed(state, "JL-B-3", 3, users.zyj.role, users.zyj.person, "核实无误，转总监代表", { f: { decl: 100, meas: 100 } }), {
    id: "JL-B-3", expected: "进入监理审核",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("超过限额监理审核", users.zjdb, (state) => changed(state, "JL-B-3", 4, users.zjdb.role, users.zjdb.person, "审核通过，报业主"), {
    id: "JL-B-3", expected: "进入批准",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 4,
  });
  await expectFail("超过限额不能直接待支付", users.yzjh, (state) => changed(state, "JL-B-3", 6, users.yzjh.role, users.yzjh.person, "批准，待支付"), ["超过", "须报分管领导"], "JL-B-3");
  await expectOk("超过限额报分管领导", users.yzjh, (state) => changed(state, "JL-B-3", 5, users.yzjh.role, users.yzjh.person, "超限额，报分管领导"), {
    id: "JL-B-3", expected: "进入分管领导批准",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 5,
  });

  const eco = await closeAcceptance(users, "HB-B-4", ECO, "1号炉 省煤器管排");
  await expectOk("省煤器计量申报", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-4", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: ECO, amount: 80, done: 90 },
  }), {
    id: "JL-B-4", expected: "引用省煤器验收",
    read: (_d, doc) => `验收 ${doc.f.acceptNo}`,
    pass: (_d, doc) => doc?.cur === 2 && doc.f.acceptNo === eco.acceptId,
  });
  const preview = await api("/api/cases/HB-B-4/void", { method: "POST", cookie: users.bdzj.cookie, body: { preview: true } });
  const affected = (preview.data.affected || []).map((item) => item.id).join("、");
  record({
    name: "作废前说明下游",
    role: users.bdzj.roleName,
    id: "HB-B-4",
    expected: "列出计量、形象进度和归档",
    actual: affected || preview.data.message || String(preview.status),
    ok: preview.status === 200 && affected.includes("JL-B-4") && affected.includes(eco.progressId) && affected.includes(eco.archiveId),
  });
  const voided = await api("/api/cases/HB-B-4/void", { method: "POST", cookie: users.bdzj.cookie, body: { reason: "验收部位记错" } });
  record({
    name: "作废验收并留下理由",
    role: users.bdzj.roleName,
    id: "HB-B-4",
    expected: "作废成功",
    actual: voided.status === 200 ? "已作废" : (voided.data.message || String(voided.status)),
    ok: voided.status === 200,
  });
  await expectFail("凭证作废后不能核实", users.zyj, (state) => changed(state, "JL-B-4", 3, users.zyj.role, users.zyj.person, "核实无误，转总监代表", { f: { decl: 80, meas: 80 } }), ["已作废"], "JL-B-4");
  await load(users.bdjl);
  const mid = find(users.bdjl.state, "JL-B-4");
  record({
    name: "作废后原申报还在",
    role: users.bdjl.roleName,
    id: "JL-B-4",
    expected: "仍停在核实，提交记录还在",
    actual: `第 ${mid.cur} 步，日志 ${mid.log.filter((item) => !item.sys).map((item) => item.act).join("、")}`,
    ok: mid.cur === 2 && mid.log.some((item) => item.act === "提交监理审核" && item.person === "标段经理"),
  });

  const createdAccount = await api("/api/accounts", {
    method: "POST", cookie: users.yezhu.cookie,
    body: { displayName: "标段经理乙", username: "bdjl2", password, roleId: "sec_pm" },
  });
  record({
    name: "新建同岗位账号",
    role: users.yezhu.roleName,
    id: createdAccount.data.id || "",
    expected: "标段经理乙可以登录",
    actual: createdAccount.status === 201 ? createdAccount.data.display_name || createdAccount.data.displayName || "已建" : (createdAccount.data.message || String(createdAccount.status)),
    ok: createdAccount.status === 201,
  });
  users.bdjl2 = { key: "bdjl2", roleName: "施工标段 · 项目经理", person: "标段经理乙", role: "sec_pm", cookie: await login("bdjl2") };
  await expectOk("登记质量问题", users.zyj, (state) => created(state, users.zyj.role, users.zyj.person, {
    id: "QI-B-1", p: "P-15", cur: 1, act: "登记完成",
    f: { sec: "B", part: "水冷壁", desc: "保温钉间距不符", sev: "一般" },
  }), {
    id: "QI-B-1", expected: "进入派单",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 1,
  });
  await expectOk("派单", users.zyj, (state) => changed(state, "QI-B-1", 2, users.zyj.role, users.zyj.person, "派单给施工标段", { f: { owner: "施工标段项目经理" } }), {
    id: "QI-B-1", expected: "交给标段项目经理，两个同岗位的人都能看见",
    read: (data, doc) => `第 ${doc.cur} 步，办理人 ${doc.holderName || "未指定"}`,
    pass: (data, doc) => doc?.cur === 2 && !doc.holderId && data.cases.some((item) => item.id === "QI-B-1"),
  });
  await load(users.bdjl);
  await load(users.bdjl2);
  const seenByBoth = users.bdjl.state.cases.some((item) => item.id === "QI-B-1") && users.bdjl2.state.cases.some((item) => item.id === "QI-B-1");
  record({
    name: "同岗位都能看见",
    role: "施工标段 · 项目经理",
    id: "QI-B-1",
    expected: "标段经理和标段经理乙都能看到这张单",
    actual: seenByBoth ? "两个人都看得到" : "有人看不到",
    ok: seenByBoth,
  });
  const moved = await api("/api/cases/QI-B-1/transfer", { method: "POST", cookie: users.bdjl.cookie, body: { toId: createdAccount.data.id } });
  record({
    name: "转派给同岗位",
    role: users.bdjl.roleName,
    id: "QI-B-1",
    expected: "交给标段经理乙",
    actual: moved.status === 200 ? `交给 ${moved.data.to}` : (moved.data.message || String(moved.status)),
    ok: moved.status === 200 && moved.data.to === "标段经理乙",
  });
  await expectFail("转派后原办理人不能办", users.bdjl, (state) => changed(state, "QI-B-1", 3, users.bdjl.role, users.bdjl.person, "整改完成，提交回复"), ["已交给同岗位的另一位"], "QI-B-1");
  await expectFail("未关闭问题不能再计量", users.bdjl, (state) => created(state, users.bdjl.role, users.bdjl.person, {
    id: "JL-B-8", p: "P-23", cur: 2, act: "提交监理审核",
    f: { sec: "B", month: "2026-12", scope: WALL, amount: 10, done: 20 },
  }), ["未关闭的质量问题"], "JL-B-8");
  await load(users.yezhu);
  const due = find(users.yezhu.state, "QI-B-1").dispatchAt + 3 * DAY;
  const jump = await send(users.yezhu, { cases: structuredClone(users.yezhu.state.cases), seq: users.yezhu.state.seq, clock: due });
  const atDue = find(jump.data, "QI-B-1");
  record({
    name: "刚好到整改截止",
    role: users.yezhu.roleName,
    id: "QI-B-1",
    expected: "刚好到截止，仍在期限内，不升级",
    actual: (atDue?.log || []).filter((item) => item.sys).map((item) => item.act).join("、"),
    ok: jump.status === 200 && atDue.log.some((item) => item.act === "刚好到截止") && !atDue.log.some((item) => item.act === "超时提醒" || String(item.act).includes("升级")),
  });
  const late = await send(users.yezhu, { cases: structuredClone(users.yezhu.state.cases), seq: users.yezhu.state.seq, clock: due + MIN });
  const afterDue = find(late.data, "QI-B-1");
  record({
    name: "过截止一分钟",
    role: users.yezhu.roleName,
    id: "QI-B-1",
    expected: "已超期，但还没到升级天数",
    actual: (afterDue?.log || []).filter((item) => item.sys).map((item) => item.act).join("、"),
    ok: late.status === 200 && afterDue.log.some((item) => item.act === "超时提醒") && !afterDue.log.some((item) => String(item.act).includes("升级")),
  });
  const escalated = await send(users.yezhu, { cases: structuredClone(users.yezhu.state.cases), seq: users.yezhu.state.seq, clock: due + MIN + 3 * DAY });
  const up = find(escalated.data, "QI-B-1");
  record({
    name: "超期达到 3 天升级",
    role: users.yezhu.roleName,
    id: "QI-B-1",
    expected: "达到 3 天就升级，不是超过 3 天才升级",
    actual: (up?.log || []).filter((item) => item.sys).map((item) => item.act).join("、"),
    ok: escalated.status === 200 && up.log.some((item) => item.act === "超期 3 天自动升级") && !up.log.some((item) => item.act === "超期 7 天自动升级"),
  });
  await expectOk("接手的人整改回复", users.bdjl2, (state) => changed(state, "QI-B-1", 3, users.bdjl2.role, users.bdjl2.person, "整改完成，提交回复"), {
    id: "QI-B-1", expected: "进入复查",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("复查不合格退回", users.zyj, (state) => changed(state, "QI-B-1", 2, users.zyj.role, users.zyj.person, "复查不合格，退回重改", { cm: "间距仍不合格" }), {
    id: "QI-B-1", expected: "退回整改，并留下升级通知",
    read: (_d, doc) => doc.log.map((item) => item.act).join("、"),
    pass: (_d, doc) => doc?.cur === 2 && doc.log.some((item) => item.act === "复查不合格，升级通知总包项目经理") && doc.log.some((item) => item.act === "派单给施工标段" && item.person === "专业监理"),
  });
  await load(users.yezhu);
  const again = await api("/api/cases/QI-B-1/transfer", { method: "POST", cookie: users.yezhu.cookie, body: { toId: createdAccount.data.id } });
  record({
    name: "退回后再次转派",
    role: users.yezhu.roleName,
    id: "QI-B-1",
    expected: "仍交给标段经理乙，原来的签认人不变",
    actual: again.status === 200 ? "已转派" : (again.data.message || String(again.status)),
    ok: again.status === 200,
  });
  await expectOk("再次整改回复", users.bdjl2, (state) => changed(state, "QI-B-1", 3, users.bdjl2.role, users.bdjl2.person, "整改完成，提交回复"), {
    id: "QI-B-1", expected: "再次进入复查",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3 && doc.log.filter((item) => item.act === "整改完成，提交回复").length === 2,
  });
  await expectOk("复查合格", users.zyj, (state) => changed(state, "QI-B-1", 4, users.zyj.role, users.zyj.person, "复查合格"), {
    id: "QI-B-1", expected: "进入关闭",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 4,
  });
  await expectOk("关闭一般问题", users.zyj, (state) => changed(state, "QI-B-1", -1, users.zyj.role, users.zyj.person, "关闭问题"), {
    id: "QI-B-1", expected: "问题办结，派单记录仍是专业监理",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1 && doc.log.some((item) => item.act === "派单给施工标段" && item.person === "专业监理"),
  });

  await load(users.bdjl);
  record({
    name: "被拦住的计量没有生成",
    role: users.bdjl.roleName,
    id: "JL-B-8",
    expected: "单据列表里没有这张单",
    actual: find(users.bdjl.state, "JL-B-8") ? "生成了" : "没有生成",
    ok: !find(users.bdjl.state, "JL-B-8"),
  });

  await expectOk("登记重大问题", users.zyj, (state) => created(state, users.zyj.role, users.zyj.person, {
    id: "QI-B-2", p: "P-15", cur: 1, act: "登记完成",
    f: { sec: "B", part: "省煤器", desc: "承压焊口未检", sev: "重大" },
  }), {
    id: "QI-B-2", expected: "进入派单",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 1,
  });
  await expectOk("重大问题派单", users.zyj, (state) => changed(state, "QI-B-2", 2, users.zyj.role, users.zyj.person, "派单给施工标段", { f: { owner: "施工标段项目经理" } }), {
    id: "QI-B-2", expected: "生成停工单，两张单互相能对上",
    read: (data, doc) => {
      const stop = data.cases.find((item) => item.p === "P-17" && item.f?.qiNo === "QI-B-2");
      return `${doc.log.some((item) => item.act === "重大问题须停工") ? "已写须停工" : "没有停工记录"}，停工单 ${stop ? stop.id : "没有"}`;
    },
    pass: (data, doc) => doc.log.some((item) => item.act === "重大问题须停工") && data.cases.some((item) => item.p === "P-17" && item.f?.qiNo === "QI-B-2"),
  });
  await load(users.zj);
  const stop = users.zj.state.cases.find((item) => item.p === "P-17" && item.f?.qiNo === "QI-B-2");
  await expectOk("批准停工", users.zj, (state) => changed(state, stop.id, 2, users.zj.role, users.zj.person, "批准停工"), {
    id: stop.id, expected: "停工已批准",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 2,
  });
  await expectOk("申请复工", users.zyj, (state) => changed(state, stop.id, 3, users.zyj.role, users.zyj.person, "申请复工"), {
    id: stop.id, expected: "进入批准复工",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("重大问题整改回复", users.bdjl2, (state) => changed(state, "QI-B-2", 3, users.bdjl2.role, users.bdjl2.person, "整改完成，提交回复"), {
    id: "QI-B-2", expected: "进入复查",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 3,
  });
  await expectOk("重大问题复查合格", users.zyj, (state) => changed(state, "QI-B-2", 4, users.zyj.role, users.zyj.person, "复查合格"), {
    id: "QI-B-2", expected: "进入关闭",
    read: (_d, doc) => `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === 4,
  });
  await expectFail("停工未办结不能关闭", users.zyj, (state) => changed(state, "QI-B-2", -1, users.zyj.role, users.zyj.person, "关闭问题"), ["停工复工"], "QI-B-2");
  await expectOk("批准复工", users.zj, (state) => changed(state, stop.id, -1, users.zj.role, users.zj.person, "批准复工"), {
    id: stop.id, expected: "停工单办结",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1 && doc.f.qiNo === "QI-B-2",
  });
  await expectOk("关闭重大问题", users.zyj, (state) => changed(state, "QI-B-2", -1, users.zyj.role, users.zyj.person, "关闭问题"), {
    id: "QI-B-2", expected: "重大问题办结",
    read: (_d, doc) => doc.cur === -1 ? "已办结" : `第 ${doc.cur} 步`,
    pass: (_d, doc) => doc?.cur === -1,
  });

  const second = await api("/api/accounts", {
    method: "POST", cookie: users.yezhu.cookie,
    body: { displayName: "专业监理乙", username: "zyj2", password, roleId: "sup_eng" },
  });
  users.zyj2 = { key: "zyj2", roleName: "监理 · 专业监理工程师", person: "专业监理乙", role: "sup_eng", cookie: await login("zyj2") };
  await expectOk("另一位监理登记问题", users.zyj2, (state) => created(state, users.zyj2.role, users.zyj2.person, {
    id: "QI-B-3", p: "P-15", cur: 1, act: "登记完成",
    f: { sec: "B", part: "平台栏杆", desc: "踢脚板缺失", sev: "一般" },
  }), {
    id: "QI-B-3", expected: "派单还在登记人名下",
    read: (_d, doc) => `${doc.holderName || "未指定"}，登记人 ${doc.log[0].person}`,
    pass: (_d, doc) => doc?.holderId === second.data.id && doc.log[0].person === "专业监理乙",
  });
  const disabled = await api(`/api/accounts/${second.data.id}/disable`, {
    method: "POST", cookie: users.yezhu.cookie, body: { toId: "acc-zyj" },
  });
  record({
    name: "停用并移交未办结",
    role: users.yezhu.roleName,
    id: "QI-B-3",
    expected: "未办结的单交给专业监理",
    actual: disabled.status === 200 ? `移交 ${disabled.data.transferred} 张给 ${disabled.data.to}` : (disabled.data.message || String(disabled.status)),
    ok: disabled.status === 200 && disabled.data.transferred >= 1 && disabled.data.to === "专业监理",
  });
  const oldLogin = await api("/api/login", { method: "POST", body: { username: "zyj2", password } });
  record({
    name: "停用后不能登录",
    role: "监理 · 专业监理工程师",
    id: second.data.id,
    expected: "账号或密码不对",
    actual: oldLogin.data.message || String(oldLogin.status),
    ok: oldLogin.status === 401,
  });
  await load(users.yezhu);
  const handed = find(users.yezhu.state, "QI-B-3");
  record({
    name: "移交不改历史签认",
    role: users.yezhu.roleName,
    id: "QI-B-3",
    expected: "办理人已换，登记仍是专业监理乙",
    actual: `办理人 ${handed.holderName}，登记 ${handed.log.find((item) => item.act === "登记完成").person}，移交 ${handed.log.some((item) => item.act === "移交") ? "有" : "无"}`,
    ok: handed.holderName === "专业监理" && handed.log.find((item) => item.act === "登记完成").person === "专业监理乙" && handed.log.some((item) => item.act === "移交"),
  });
  const enabled = await api(`/api/accounts/${second.data.id}/enable`, { method: "POST", cookie: users.yezhu.cookie, body: {} });
  const nextPassword = randomBytes(18).toString("base64url");
  const reset = await api(`/api/accounts/${second.data.id}/password`, { method: "POST", cookie: users.yezhu.cookie, body: { password: nextPassword } });
  const oldPass = await api("/api/login", { method: "POST", body: { username: "zyj2", password } });
  const newPass = await api("/api/login", { method: "POST", body: { username: "zyj2", password: nextPassword } });
  record({
    name: "恢复并重置密码",
    role: users.yezhu.roleName,
    id: second.data.id,
    expected: "恢复后旧密码不能登录，新密码可以",
    actual: `恢复 ${enabled.status}，重置 ${reset.status}，旧密码 ${oldPass.status}，新密码 ${newPass.status}`,
    ok: enabled.status === 200 && reset.status === 200 && oldPass.status === 401 && newPass.status === 200,
  });
  const alone = await api("/api/accounts", {
    method: "POST", cookie: users.yezhu.cookie,
    body: { displayName: "设计工代", username: "gongdai", password, roleId: "design" },
  });
  users.design = { key: "gongdai", roleName: "设计院 · 专业工代", person: "设计工代", role: "design", cookie: await login("gongdai") };
  await expectOk("设计工代提出变更", users.design, (state) => created(state, users.design.role, users.design.person, {
    id: "DC-B-1", p: "P-05", cur: 1, act: "提交变更申请",
    f: { sec: "B", part: "吊车梁预埋件", cause: "c", why: "与设备基础冲突", wbs: "01-02-01-03-001-001" },
  }), {
    id: "DC-B-1", expected: "变更单在设计工代手里",
    read: (_d, doc) => doc.holderName || "未指定",
    pass: (_d, doc) => doc?.holderId === alone.data.id,
  });
  const blockedLeave = await api(`/api/accounts/${alone.data.id}/disable`, { method: "POST", cookie: users.yezhu.cookie, body: {} });
  record({
    name: "没有接替的人不能停用",
    role: users.yezhu.roleName,
    id: "DC-B-1",
    expected: "先让另一个人挂到这个岗位",
    actual: blockedLeave.data.message || String(blockedLeave.status),
    ok: blockedLeave.status === 400 && String(blockedLeave.data.message || "").includes("另一个人"),
  });
  const changedRole = await api(`/api/accounts/${second.data.id}/role`, {
    method: "POST", cookie: users.yezhu.cookie, body: { roleId: "comm" },
  });
  record({
    name: "换岗",
    role: users.yezhu.roleName,
    id: second.data.id,
    expected: "岗位可以改成调试单位",
    actual: changedRole.status === 200 ? "已换岗" : (changedRole.data.message || String(changedRole.status)),
    ok: changedRole.status === 200,
  });

  const yearEve = Date.parse("2026-12-31T23:59:00+08:00");
  await load(users.yezhu);
  const eve = await send(users.yezhu, { cases: structuredClone(users.yezhu.state.cases), seq: users.yezhu.state.seq, clock: yearEve });
  const nextYear = await send(users.yezhu, { cases: structuredClone(users.yezhu.state.cases), seq: users.yezhu.state.seq, clock: yearEve + 2 * MIN });
  record({
    name: "跨年业务时间",
    role: users.yezhu.roleName,
    id: "",
    expected: "从 2026年12月31日 23:59 拨到 2027年1月1日 00:01",
    actual: `${formatBeijing(eve.data.clock)} → ${formatBeijing(nextYear.data.clock)}`,
    ok: eve.status === 200 && nextYear.status === 200 && formatBeijing(eve.data.clock) === "2026年12月31日 23:59" && formatBeijing(nextYear.data.clock) === "2027年1月1日 00:01",
  });
  const traced = await api("/api/auth-limit", {
    method: "POST", cookie: users.yezhu.cookie,
    body: { limitWan: 1800, kind: "演示", basis: "只核对留痕，不是正式授权" },
  });
  record({
    name: "演示限额调整留痕",
    role: users.yezhu.roleName,
    id: "",
    expected: "从 2000 调到 1800，口径仍是演示，日志留着",
    actual: traced.status === 200 ? `${traced.data.kind} ${traced.data.limitWan}，日志 ${traced.data.log?.length || 0} 条` : (traced.data.message || String(traced.status)),
    ok: traced.status === 200 && traced.data.kind === "演示" && traced.data.limitWan === 1800 && traced.data.log.some((item) => item.fromLimit === 2000 && item.toLimit === 1800),
  });

  child.kill();
  await new Promise((resolve) => child.once("exit", resolve));
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(".data/pglite");
  const oldRows = [
    ["JD-B-9101", "2026-11-15T09:00:00+08:00", "11月", "P-14"],
    ["JD-B-9102", "2026-12-07T09:00:00+08:00", "11月", "P-14"],
  ];
  for (const [id, createdAt, month, proc] of oldRows) {
    const stamp = Date.parse(createdAt);
    await db.query("insert into documents (id, role_id, ord, body) values ($1, $2, $3, $4::jsonb)", [
      id, "sec_tech", 0, JSON.stringify({
        id, p: proc, creator: "sec_tech", cur: -1, log: [], files: {},
        f: { sec: "B", month, items: 1 }, created: stamp, stepStart: stamp, title: id,
      }),
    ]);
  }
  const coverStamp = Date.parse("2026-12-09T09:00:00+08:00");
  await db.query("insert into documents (id, role_id, ord, body) values ($1, $2, $3, $4::jsonb)", [
    "HB-B-9103", "sec_q", 0, JSON.stringify({
      id: "HB-B-9103", p: "P-09", creator: "sec_q", cur: -1, log: [], files: {},
      f: { sec: "B", month: "2026年1月", part: "低过", wbs: LOW, cover: "12月9日 09:00", content: "旧记录", data: 1 },
      created: coverStamp, stepStart: coverStamp, title: "旧覆盖时间",
    }),
  ]);
  await db.close();
  log = "";
  child2 = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", CLOCK_MODE: "drill", DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child2.stdout.on("data", (buf) => { log += buf; });
  child2.stderr.on("data", (buf) => { log += buf; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(log || "服务没有重新起来")), 20000);
    const wait = () => {
      if (log.includes("listening")) {
        clearTimeout(timer);
        resolve();
        return;
      }
      setTimeout(wait, 100);
    };
    wait();
  });
  users.yezhu.cookie = await login("yezhu");
  await load(users.yezhu);
  const matched = find(users.yezhu.state, "JD-B-9101");
  const unmatched = find(users.yezhu.state, "JD-B-9102");
  const oldCover = find(users.yezhu.state, "HB-B-9103");
  record({
    name: "旧月份能对上就补年份",
    role: users.yezhu.roleName,
    id: "JD-B-9101",
    expected: "11月补成 2026年11月",
    actual: `${matched?.f?.month || ""} ${matched?.f?.monthSource || ""}`,
    ok: matched?.f?.month === "2026年11月" && String(matched?.f?.monthSource || "").includes("补上年份"),
  });
  record({
    name: "旧月份对不上就待核对",
    role: users.yezhu.roleName,
    id: "JD-B-9102",
    expected: "仍是 11月，待核对，不能当计量凭证",
    actual: `${unmatched?.f?.month || ""} ${unmatched?.f?.monthCheck || ""}`,
    ok: unmatched?.f?.month === "11月" && unmatched?.f?.monthCheck === "待核对",
  });
  record({
    name: "旧覆盖时间补年份",
    role: users.yezhu.roleName,
    id: "HB-B-9103",
    expected: "12月9日 09:00 补成 2026年12月9日 09:00",
    actual: `${oldCover?.f?.cover || ""} ${oldCover?.f?.coverCheck || ""}`,
    ok: oldCover?.f?.cover === "2026年12月9日 09:00" && oldCover?.f?.coverCheck === "ok",
  });
  child2.kill();
  await new Promise((resolve) => child2.once("exit", resolve));
  await writeFile(".data/closeout-results.json", JSON.stringify(results, null, 2));
  const failed = results.filter((item) => !item.ok);
  console.log(`合计 ${results.length} 项，失败 ${failed.length} 项`);
  if (failed.length) process.exitCode = 1;
  } finally {
    stop();
  }
}

main().catch((error) => {
  console.error(error);
  writeFile(".data/closeout-results.json", JSON.stringify(results, null, 2)).catch(() => {});
  process.exitCode = 1;
});
