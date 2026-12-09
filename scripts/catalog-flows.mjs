import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const PORT = 4197;
const BASE = `http://127.0.0.1:${PORT}`;
const PDF = "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0NvdW50IDEvS2lkc1szIDAgUl0+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCAyMDAgMjAwXT4+CmVuZG9iagp4cmVmCjAgNAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCnRyYWlsZXIKPDwvU2l6ZSA0L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKMjA0CiUlRU9G";
const WBS = "01-03-02-04-005-002";
const MIN = 60000;
const password = randomBytes(18).toString("base64url");
const closed = [];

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
      origin: BASE,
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
  if (res.status !== 200) throw new Error(`读状态失败 ${user.key} ${res.status}`);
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
    },
  });
  if (res.status === 200) user.state = res.data;
  return res;
}

function changed(state, id, nextCur, role, person, act, patch = {}) {
  const cases = structuredClone(state.cases);
  const doc = cases.find((item) => item.id === id);
  if (!doc) throw new Error(`找不到 ${id}`);
  const clock = state.clock + MIN;
  doc.log.push({ s: doc.cur, role, act, cm: patch.cm || "同意", t: clock, person });
  if (patch.f) Object.assign(doc.f, patch.f);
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

function file() {
  return { 0: [{ n: "记录.pdf", s: 12, mime: "application/pdf", url: PDF, text: "记录", ver: "1", k: "f_doc" }] };
}

async function start(user, pre, proc, act, fields, cur = 1) {
  await load(user);
  const id = `${pre}-B-${user.state.seq + 1}`;
  const res = await send(user, created(user.state, user.role, user.person, {
    id, p: proc, cur, act, f: { sec: "B", ...fields }, files: file(),
  }));
  if (res.status !== 200) throw new Error(`${proc} 发起失败 ${res.status} ${res.data.message || ""}`);
  const doc = find(res.data, id);
  if (!doc || doc.cur !== cur) throw new Error(`${proc} 发起后是 ${doc ? doc.cur : "没有"}`);
  return doc;
}

async function move(user, id, nextCur, act, patch) {
  await load(user);
  const res = await send(user, changed(user.state, id, nextCur, user.role, user.person, act, patch));
  if (res.status !== 200) throw new Error(`${id} ${act} 失败 ${res.status} ${res.data.message || ""}`);
  const doc = find(res.data, id);
  if (!doc || doc.cur !== nextCur) throw new Error(`${id} ${act} 后是 ${doc ? doc.cur : "没有"}`);
  return doc;
}

async function reject(user, pre, proc, act, fields, text) {
  await load(user);
  const id = `${pre}-B-${user.state.seq + 1}`;
  const res = await send(user, created(user.state, user.role, user.person, {
    id, p: proc, cur: 1, act, f: { sec: "B", ...fields }, files: file(),
  }));
  const actual = res.data.message || String(res.status);
  if (res.status === 200 || !actual.includes(text)) throw new Error(`${proc} 应拒绝「${text}」，实际 ${actual}`);
}

function mark(proc, doc) {
  if (!doc || doc.cur !== -1) throw new Error(`${proc} 没有办结`);
  closed.push({ p: proc, id: doc.id, cur: doc.cur });
}

async function main() {
  let child;
  const stop = () => { if (child && child.exitCode == null) child.kill(); };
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
      env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", CLOCK_MODE: "", DATABASE_URL: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (buf) => { log += buf; });
    child.stderr.on("data", (buf) => { log += buf; });
    await new Promise((resolve, reject) => {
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
    const users = {};
    for (const [key, role, person] of [
      ["yezhu", "owner_eng", "业主工程"],
      ["bdzj", "sec_q", "标段质检"],
      ["zbzj", "gc_q", "总包质检"],
      ["zyj", "sup_eng", "专业监理"],
      ["bdzl", "sec_doc", "标段资料"],
      ["bdjs", "sec_tech", "标段技术"],
      ["bdjl", "sec_pm", "标段经理"],
      ["day", "owner_arch", "档案员"],
      ["yzjh", "owner_plan", "业主计划"],
      ["fgld", "owner_leader", "分管领导"],
      ["yzaq", "owner_qs", "业主安质"],
      ["zjdb", "sup_dep", "总监代表"],
      ["zj", "sup_chief", "总监"],
      ["zbjl", "gc_pm", "总包经理"],
    ]) {
      users[key] = { key, role, person, cookie: await login(key) };
    }
    await load(users.yezhu);
    if (users.yezhu.state.clockKind !== "real") throw new Error(`时间不是北京时间：${users.yezhu.state.clockKind}`);
    if (Math.abs(users.yezhu.state.clock - Date.now()) > 15000) throw new Error("业务时间没有跟着当前北京时间");
    for (const [username, displayName, roleId] of [
      ["gongdai", "设计工代", "design"],
      ["tiaoshi", "调试单位", "comm"],
      ["wuzi", "物资部", "owner_mat"],
      ["jishu", "总包技术", "gc_tech"],
      ["zhuanye", "工程专业", "owner_spec"],
      ["jingban", "物资经办", "mat_clerk"],
    ]) {
      const made = await api("/api/accounts", {
        method: "POST", cookie: users.yezhu.cookie,
        body: { displayName, username, password, roleId },
      });
      if (made.status !== 201 && made.status !== 200) throw new Error(`建账号失败 ${username} ${made.status} ${made.data.message || ""}`);
      users[username] = { key: username, role: roleId, person: displayName, cookie: await login(username) };
    }

    const listed = { plane: "已列入", schedule: "已列入", resource: "已列入", safety: "已列入" };
    let doc = await start(users.jishu, "SZ", "P-01", "提交报审", { name: "锅炉安装施工组织总设计", ...listed });
    doc = await move(users.zj, doc.id, -1, "批准");
    mark("P-01", doc);

    const ready = { drawing: "已具备", scheme: "已具备", crew: "已具备", machine: "已具备", material: "已具备", site: "已具备" };
    doc = await start(users.bdjl, "KG", "P-02", "提交开工报告", { part: "锅炉本体", ...ready });
    doc = await move(users.zj, doc.id, -1, "批准开工");
    mark("P-02", doc);

    doc = await start(users.zhuanye, "HS", "P-04", "提交问题", { part: "水冷壁图", issue: "第3节点尺寸与设备不符" });
    doc = await move(users.gongdai, doc.id, 2, "提交答复", { f: { reply: "按设备外形改第3节点，其余不变" } });
    doc = await move(users.yezhu, doc.id, -1, "确认纪要");
    mark("P-04", doc);

    await reject(users.bdjs, "LX", "P-06", "提交联系单", { part: "省煤器", content: "改设计原则", principle: "是" }, "涉及设计原则");
    doc = await start(users.bdjs, "LX", "P-06", "提交联系单", { part: "省煤器", content: "平台开孔位置", principle: "否" });
    doc = await move(users.gongdai, doc.id, 2, "提交答复", { f: { reply: "开孔改到轴线外侧 200" } });
    doc = await move(users.yezhu, doc.id, -1, "确认");
    mark("P-06", doc);

    await reject(users.zbzj, "FB", "P-11", "提交验收", { level: "分项", part: "水冷壁第2段", wbs: WBS, strong: "已完成" }, "还没有已办结的检验批");
    doc = await start(users.bdzj, "CL", "P-07", "提交报验", { month: "2026-12", name: "焊材", wbs: WBS });
    doc = await move(users.zyj, doc.id, -1, "审核通过");
    doc = await start(users.bdzj, "JZ", "P-08", "提交取样", { month: "2026-12", part: "水冷壁焊口", wbs: WBS, seal: "FY-2026-018" });
    doc = await move(users.zyj, doc.id, -1, "报告已关联", { f: { reportNo: "JC-2026-044", source: "平台外代录", org: "检测机构", recorder: "专业监理", confirmer: "专业监理" } });
    doc = await start(users.bdzj, "YP", "P-10", "提交自检", { month: "2026-12", part: "水冷壁第2段", wbs: WBS, doneDay: "2026年12月1日", main: "合格", gen: "合格" });
    doc = await move(users.zbzj, doc.id, 2, "资料齐全，报监理");
    doc = await move(users.zyj, doc.id, 3, "现场已验收");
    doc = await move(users.zyj, doc.id, 4, "签认合格");
    doc = await move(users.bdzl, doc.id, -1, "归档并解锁", { f: { vol: "C-03", batch: "03" } });
    doc = await start(users.zbzj, "FB", "P-11", "提交验收", { level: "分项", part: "水冷壁第2段", wbs: WBS, strong: "已完成" });
    doc = await move(users.zjdb, doc.id, -1, "验收通过");
    mark("P-11", doc);

    doc = await start(users.zbjl, "DW", "P-12", "提交验收", { part: "锅炉本体", wbs: "01-03-02", look: "合格", paper: "合格", body: "合格" });
    doc = await move(users.zj, doc.id, 2, "签署");
    doc = await move(users.fgld, doc.id, -1, "批准");
    mark("P-12", doc);

    doc = await start(users.jingban, "KX", "P-18", "提交检验", { name: "送风机", party: "总包、标段、监理、厂家", result: "合格" });
    doc = await move(users.wuzi, doc.id, -1, "办结");
    mark("P-18", doc);

    const five = { machine: "已确认", electric: "已确认", boiler: "已确认", control: "已确认", civil: "已确认" };
    await reject(users.zbjl, "SY", "P-19", "提交条件确认", { part: "风烟系统", ...five, fault: "有" }, "未处理的异常");
    doc = await start(users.zbjl, "SY", "P-19", "提交条件确认", { part: "风烟系统", ...five, fault: "无" });
    doc = await move(users.tiaoshi, doc.id, 2, "签认");
    doc = await move(users.zjdb, doc.id, -1, "批准试运");
    mark("P-19", doc);

    doc = await start(users.yzaq, "DB", "P-20", "提交申报", { part: "锅炉", self: "金属、焊接、保温逐项已确认" });
    doc = await move(users.fgld, doc.id, -1, "批准");
    mark("P-20", doc);

    await reject(users.day, "ZX", "P-22", "提交验收", { gap: 0 }, "缺项");
    doc = await start(users.bdzl, "GD", "P-21", "上传，提交审核", { month: "2026-12", name: "锅炉安装记录", n: 1 });
    doc = await move(users.day, doc.id, -1, "审核合格，入卷", { f: { c1: "1", c2: "1", c3: "1", c4: "1" } });
    doc = await start(users.jishu, "JG", "P-30", "提交并办结", { part: "锅炉", draw: "已编制", sup: "已确认", owner: "已确认", from: "设计变更" }, -1);
    doc = await start(users.day, "ZX", "P-22", "提交验收", { k1: "已核对", k2: "已核对", k3: "已核对", k4: "已核对", k5: "已核对", gap: 0 });
    doc = await move(users.fgld, doc.id, -1, "批准移交");
    mark("P-22", doc);

    doc = await start(users.bdzl, "GD", "P-21", "上传，提交审核", { month: "2026-12", name: "锅炉安装记录", n: 1 });
    doc = await move(users.day, doc.id, -1, "审核合格，入卷", { f: { c1: "1", c2: "1", c3: "1", c4: "1" } });
    doc = await start(users.bdjl, "JS", "P-24", "提交结算", { part: "锅炉安装", amount: 100 });
    doc = await move(users.yzjh, doc.id, -1, "未超限额，办结");
    mark("P-24", doc);

    const want = ["P-01", "P-02", "P-04", "P-06", "P-11", "P-12", "P-18", "P-19", "P-20", "P-22", "P-24"];
    const got = new Set(closed.map((item) => item.p));
    const missing = want.filter((id) => !got.has(id));
    if (missing.length) throw new Error(`没有办结 ${missing.join("、")}`);
    console.log(JSON.stringify({ clockKind: "real", closed }, null, 2));
  } finally {
    stop();
  }
}

main().catch((error) => {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
