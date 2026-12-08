import { createServer } from "node:http";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { sql, transaction } from "./src/lib/db.mjs";

const scryptAsync = promisify(scrypt);
const DAY = 24 * 60 * 60;
const ROLE_IDS = new Set([
  "owner_eng", "owner_leader", "gm_office", "owner_qs", "owner_plan", "owner_mat", "owner_arch",
  "sup_eng", "sup_dep", "sup_chief",
  "gc_q", "gc_pm",
  "sec_q", "sec_tech", "sec_pm", "sec_doc",
  "design", "comm", "vendor",
]);
const SEED_FILE = new URL("./.data/seed-accounts.json", import.meta.url);
const fails = new Map();

function safeLog(error) {
  const msg = String(error?.message || error || "error").replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  console.error(msg);
}

function asBool(value) {
  return value === true;
}

function pub(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    roleId: row.role_id,
    isAdmin: asBool(row.is_admin),
    disabled: asBool(row.disabled),
  };
}

function parseJson(value) {
  if (value == null) return null;
  if (typeof value === "string") return JSON.parse(value);
  return value;
}

function num(value) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const buf = await scryptAsync(password, salt, 32);
  return `scrypt$${salt}$${buf.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [alg, salt, hex] = String(stored || "").split("$");
  if (alg !== "scrypt" || !salt || !hex) return false;
  const actual = await scryptAsync(password, salt, 32);
  const expected = Buffer.from(hex, "hex");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

function cookie(token, req) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  if (!token) return `hd_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
  return `hd_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * DAY}${secure}`;
}

function csrfOk(req) {
  const site = req.headers["sec-fetch-site"];
  if (site === "same-origin" || site === "none") return true;
  if (site) return false;
  const origin = req.headers.origin;
  if (!origin || origin === "null") return false;
  return true;
}

function tooMany(key) {
  const now = Date.now();
  const arr = (fails.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
  fails.set(key, arr);
  return arr.length >= 8;
}

function markFail(key) {
  const arr = fails.get(key) || [];
  arr.push(Date.now());
  fails.set(key, arr);
}

function clearFail(key) {
  fails.delete(key);
}

function send(res, status, body, headers = {}) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(json),
    ...headers,
  });
  res.end(json);
}

const SMALL_BODY = 64 * 1024;
const STATE_BODY = 4 * 1024 * 1024;

function readBody(req, limit = SMALL_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const declared = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(declared) && declared > limit) {
      reject(Object.assign(new Error("too big"), { status: 413 }));
      req.resume();
      return;
    }
    let tooBig = false;
    req.on("data", (chunk) => {
      if (tooBig) return;
      size += chunk.length;
      if (size > limit) {
        tooBig = true;
        reject(Object.assign(new Error("too big"), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooBig) return;
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("bad json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

async function sessionAccount(req) {
  const token = readCookie(req, "hd_session");
  if (!token) return null;
  const rows = await sql(
    `select a.id, a.username, a.display_name, a.role_id, a.is_admin, a.disabled
     from sessions s join accounts a on a.id = s.account_id
     where s.token = $1 and s.expires_at > now()`,
    [token],
  );
  const row = rows[0];
  if (!row) return null;
  if (asBool(row.disabled)) {
    await sql("delete from sessions where token = $1", [token]);
    return null;
  }
  return row;
}

async function readState(q) {
  const meta = await q("select clock_ms, seq, rev, notices from app_state where id = 1");
  const docs = await q("select account_id, body from documents order by ord asc, id asc");
  const m = meta[0];
  let notices = parseJson(m.notices);
  if (!Array.isArray(notices)) notices = [];
  const cases = docs.map((d) => {
    const body = parseJson(d.body) || {};
    if (d.account_id && !body.accountId) body.accountId = d.account_id;
    return body;
  });
  return { clock: num(m.clock_ms), seq: num(m.seq), rev: num(m.rev), notices, cases };
}

function cleanNotices(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 300).map((n) => ({
    to: String(n?.to || "").slice(0, 40),
    text: String(n?.text || "").slice(0, 500),
    cid: String(n?.cid || "").slice(0, 40),
    t: num(n?.t),
    read: n?.read === true,
    lvl: String(n?.lvl || "").slice(0, 8),
    kind: String(n?.kind || "").slice(0, 20),
  }));
}

const CASE_ID = /^(HB|DC|JL|QI|JD|GD)(-[AB])?-\d{1,9}$/;
const SEE_ALL = new Set(["owner_leader", "owner_eng", "owner_qs", "owner_plan", "sup_chief", "sup_dep", "sup_eng", "gc_pm", "gc_q", "owner_arch"]);

function cleanCases(value) {
  if (!Array.isArray(value) || value.length > 400) return null;
  const seen = new Set();
  const cases = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const id = typeof item.id === "string" ? item.id : "";
    if (!CASE_ID.test(id) || seen.has(id)) return null;
    seen.add(id);
    cases.push(item);
  }
  return cases;
}

async function accountForRole(q, roleId) {
  const rows = await q(
    "select id, display_name from accounts where role_id = $1 and disabled = false order by created_at asc limit 1",
    [roleId],
  );
  return rows[0] || null;
}

async function writeDocuments(q, cases, ownerOf) {
  await q("delete from documents");
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const owner = await ownerOf(c);
    c.accountId = owner?.id || null;
    if (owner?.display_name && !c.accountName) c.accountName = owner.display_name;
    const roleId = ROLE_IDS.has(c.creator) ? c.creator : null;
    await q(
      "insert into documents (id, account_id, role_id, ord, body) values ($1, $2, $3, $4, $5::jsonb)",
      [c.id, owner?.id || null, roleId, i, JSON.stringify(c)],
    );
  }
}

async function loadSeedAccounts() {
  let raw;
  try {
    raw = await readFile(SEED_FILE, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    console.error("本地初始账号文件读不了，这次不新建账号");
    return [];
  }
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    console.error("本地初始账号文件读不了，这次不新建账号");
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.filter((a) => a && ROLE_IDS.has(a.roleId) && a.username && a.password && a.displayName);
}

async function ensureOnlineAdmin() {
  await transaction(async (q) => {
    await q("lock table accounts in exclusive mode");
    const count = await q("select count(*)::int as n from accounts");
    if (num(count[0].n) > 0) return;
    const password = process.env.ADMIN_PASSWORD;
    const length = typeof password === "string" ? password.length : 0;
    if (length < 6 || length > 64) {
      console.error(length === 0 ? "线上还没有账号，未设置管理员密码，这次不新建" : "线上还没有账号，管理员密码长度不对，这次不新建");
      return;
    }
    await q(
      `insert into accounts (id, username, password_hash, display_name, role_id, is_admin)
       values ($1, $2, $3, $4, $5, true)`,
      ["acc-yezhu", "yezhu", await hashPassword(password), "王工", "owner_eng"],
    );
  });
}

async function ensureAccounts() {
  if (String(process.env.DATABASE_URL || "").trim()) {
    await ensureOnlineAdmin();
    return;
  }
  const seeds = await loadSeedAccounts();
  if (!seeds.length) return;
  await transaction(async (q) => {
    for (const a of seeds) {
      const id = typeof a.id === "string" && /^[\w.-]{1,40}$/.test(a.id) ? a.id : `acc-${randomBytes(8).toString("hex")}`;
      const existing = await q(
        "select id from accounts where id = $1 or lower(username) = lower($2)",
        [id, String(a.username)],
      );
      if (existing.length) continue;
      await q(
        `insert into accounts (id, username, password_hash, display_name, role_id, is_admin)
         values ($1, $2, $3, $4, $5, $6)`,
        [id, String(a.username).trim(), await hashPassword(String(a.password)), String(a.displayName).trim(), a.roleId, a.isAdmin === true],
      );
    }
  });
}

const DAY_MS = 86400000;
const STEP_MS = 60000;
const FLOW = {
  "P-09": { starter: ["sec_q"], steps: [
    { role: "starter", next: [1] },
    { role: "gc_q", next: [2, 0] },
    { role: "sup_eng", next: [3] },
    { role: "sup_eng", next: [4, 0] },
    { role: "sec_doc", next: [-1] },
  ] },
  "P-05": { starter: ["sec_tech", "gc_pm", "sup_eng", "design", "owner_eng"], steps: [
    { role: "starter", next: [1] },
    { role: "design", next: [2, 0] },
    { role: "owner_plan", next: [3, 4] },
    { role: "owner_eng", next: [5, 0] },
    { role: "gm_office", next: [5, 0] },
    { role: "design", next: [6] },
    { role: "starterSec", next: [7] },
    { role: "sup_eng", next: [8, 6] },
    { role: "owner_plan", next: [-1] },
  ] },
  "P-23": { starter: ["sec_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "system", auto: true, next: [2], bounce: 0 },
    { role: "sup_eng", next: [3, 0] },
    { role: "sup_dep", next: [4, 0] },
    { role: "owner_plan", next: [6, 5, 0] },
    { role: "owner_leader", next: [6, 0] },
    { role: "owner_plan", next: [-1] },
  ] },
  "P-15": { starter: ["sup_eng", "owner_qs", "gc_q"], steps: [
    { role: "starter", next: [1] },
    { role: "starter", next: [2] },
    { role: "sec_pm", next: [3] },
    { role: "starter", next: [4, 2] },
    { role: "starter", next: [-1] },
  ] },
  "P-14": { starter: ["sec_tech"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_eng", next: [2, 0] },
    { role: "owner_eng", next: [-1, 0] },
  ] },
  "P-21": { starter: ["sec_doc"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_arch", next: [-1, 0] },
  ] },
};

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function actorRole(c, index) {
  const step = FLOW[c.p] && FLOW[c.p].steps[index];
  if (!step) return "";
  if (step.role === "starter") return String(c.creator || "");
  if (step.role === "starterSec") return String(c.creator || "").startsWith("sec_") ? String(c.creator) : "sec_tech";
  return step.role;
}

function reachable(flow, from, target) {
  const step = flow.steps[from];
  if (!step) return false;
  for (const n of step.next) {
    if (n === target) return true;
    const auto = flow.steps[n];
    if (auto && auto.auto && (auto.next.includes(target) || auto.bounce === target)) return true;
  }
  return false;
}

function isSystemEntry(entry) {
  return !!entry && entry.sys === 1 && entry.role === "system" && typeof entry.act === "string" && entry.act.length <= 80;
}

function isTickEntry(entry) {
  return isSystemEntry(entry) && (entry.act === "超时提醒" || /^超期 \d+ 天自动升级$/.test(entry.act));
}

function isHumanEntry(entry, roleId, step) {
  return !!entry && !entry.sys && entry.role === roleId && entry.s === step
    && typeof entry.act === "string" && entry.act.length <= 80
    && String(entry.cm || "").length <= 2000
    && String(entry.person || "").length <= 40;
}

function logPrefixOk(oldLog, newLog) {
  if (!Array.isArray(oldLog) || !Array.isArray(newLog) || newLog.length < oldLog.length) return false;
  for (let i = 0; i < oldLog.length; i++) {
    if (stable(oldLog[i]) !== stable(newLog[i])) return false;
  }
  return true;
}

function sameCore(a, b) {
  return a.cur === b.cur && a.p === b.p && a.creator === b.creator
    && stable(a.f) === stable(b.f) && stable(a.files) === stable(b.files)
    && stable(a.title) === stable(b.title) && stable(a.closedAt) === stable(b.closedAt)
    && stable(a.dispatchAt) === stable(b.dispatchAt) && stable(a.stepStart) === stable(b.stepStart)
    && stable(a.created) === stable(b.created);
}

function classify(prev, next) {
  if (!sameCore(prev, next) || !logPrefixOk(prev.log || [], next.log || [])) return "business";
  const added = (next.log || []).slice((prev.log || []).length);
  if (!added.length) return "same";
  return added.every(isTickEntry) ? "tick" : "business";
}

const DATA_MIME = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "application/pdf"]);

function safeDataUrl(url) {
  let u = String(url || "").trim();
  if (!u.startsWith("data:") || u.length > 2 * 1024 * 1024 || /[\u0000<>"']/.test(u)) return "";
  u = u.replace(/;\s+/g, ";");
  const mime = (u.slice(5).split(/[;,]/)[0] || "").trim().toLowerCase();
  if (!DATA_MIME.has(mime) || !/;base64,/i.test(u.slice(0, 120))) return "";
  return u;
}

function sanitizeFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files)) return {};
  const out = {};
  for (const [k, arr] of Object.entries(files)) {
    if (!/^\d+$/.test(k) || !Array.isArray(arr)) continue;
    out[k] = arr.slice(0, 8).map((f) => {
      const file = {
        n: String(f?.n || "附件").slice(0, 120),
        s: num(f?.s),
        mime: String(f?.mime || "").slice(0, 80),
        url: safeDataUrl(f?.url),
        text: String(f?.text || "").slice(0, 500),
        ver: String(f?.ver || "").slice(0, 40),
        k: String(f?.k || "").slice(0, 40),
      };
      const by = String(f?.by || "");
      if (/^acc-[A-Za-z0-9_-]{1,48}$/.test(by)) file.by = by;
      return file;
    }).filter((f) => f.url || f.text);
  }
  return out;
}

function legalStep(prev, next, roleId) {
  const flow = FLOW[prev.p];
  if (!flow || next.p !== prev.p || next.id !== prev.id || next.creator !== prev.creator) return false;
  if (typeof prev.cur !== "number" || prev.cur < 0) return false;
  if (actorRole(prev, prev.cur) !== roleId) return false;
  if (!reachable(flow, prev.cur, next.cur)) return false;
  const oldLog = prev.log || [];
  const added = (next.log || []).slice(oldLog.length);
  if (!logPrefixOk(oldLog, next.log || []) || !added.length) return false;
  if (!isHumanEntry(added[0], roleId, prev.cur)) return false;
  return added.slice(1).every(isSystemEntry);
}

function legalNew(c, roleId) {
  const flow = FLOW[c.p];
  if (!flow || !flow.starter.includes(roleId) || c.creator !== roleId) return false;
  if (!reachable(flow, 0, c.cur)) return false;
  const log = c.log || [];
  if (!log.length || !isHumanEntry(log[0], roleId, 0)) return false;
  return log.slice(1).every(isSystemEntry);
}

function applySystemTouch(prev, next) {
  const copy = structuredClone(prev);
  copy.log = next.log;
  if (next.notified && typeof next.notified === "object" && !Array.isArray(next.notified)) copy.notified = next.notified;
  if (next.esc && typeof next.esc === "object" && !Array.isArray(next.esc)) copy.esc = next.esc;
  return copy;
}

const PAY_LIMIT = 2000;
const WBS_RE = /^\d{2}-\d{2}-\d{2}-\d{2}-\d{3}-\d{3}$/;
const MAX_CASES = 80;
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_MINE_CASES = 15;
const MAX_MINE_BYTES = 18 * 1024 * 1024;
const STEP_WRITE = {
  "P-09": [
    { fields: ["sec", "part", "wbs", "content", "cover", "data"], files: ["f_self"] },
    { fields: [], files: [] },
    { fields: [], files: ["f_photo"] },
    { fields: [], files: [] },
    { fields: ["vol", "batch"], files: [] },
  ],
  "P-05": [
    { fields: ["sec", "part", "cause", "why", "wbs"], files: ["f_doc"] },
    { fields: [], files: [] },
    { fields: ["money", "days", "scale", "std", "equip"], files: [] },
    { fields: [], files: [] },
    { fields: ["meetDate", "attend", "decision"], files: ["f_meet"] },
    { fields: ["oldNo"], files: ["f_dwg"] },
    { fields: ["qty"], files: [] },
    { fields: [], files: [] },
    { fields: ["settle"], files: [] },
  ],
  "P-23": [
    { fields: ["sec", "month", "scope", "amount", "done"], files: ["f_list"] },
    { fields: [], files: [] },
    { fields: ["decl", "meas"], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-15": [
    { fields: ["sec", "part", "desc", "sev"], files: ["f_find"] },
    { fields: ["owner"], files: [] },
    { fields: [], files: ["f_fix"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-14": [
    { fields: ["sec", "month", "items"], files: ["f_acc", "f_img", "f_qty"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-21": [
    { fields: ["sec", "name", "n"], files: ["f_arc"] },
    { fields: ["c1", "c2", "c3", "c4"], files: [] },
  ],
};
const SEC_NAME = { A: "A 标 · 土建", B: "B 标 · 锅炉安装", C: "C 标 · 汽机安装", D: "D 标 · 电气热控" };

function fmtDay(s) {
  const t = String(s || "").trim();
  let m = t.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (!m) m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const y = +m[1];
  const mo = +m[2];
  const d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "";
  return `${y}年${mo}月${d}日`;
}

function cleanField(key, value) {
  if (["money", "days", "amount", "done", "decl", "meas", "items", "data", "n"].includes(key)) {
    if (value === "" || value == null) return "";
    const n = Number(value);
    if (!Number.isFinite(n)) return "";
    return Math.round(n * 1000) / 1000;
  }
  if (key === "scale" || key === "std" || key === "equip") return value === "是" ? "是" : "否";
  if (key === "cause") return ["d", "c", "o", "e"].includes(value) ? value : "";
  if (key === "month") return value === "11月" || value === "12月" ? value : "";
  if (key === "sev") return ["一般", "较大", "重大"].includes(value) ? value : "";
  if (key === "vol") return value === "C-03" ? value : "";
  if (key === "c1" || key === "c2" || key === "c3" || key === "c4") return value === "1" ? "1" : "";
  const max = key === "why" || key === "decision" ? 2000 : 200;
  return String(value ?? "").slice(0, max);
}

function caseTitle(c) {
  const f = c.f || {};
  if (c.p === "P-09") return `${f.part || ""} 隐蔽验收`;
  if (c.p === "P-05") return `${f.part || ""} 设计变更`;
  if (c.p === "P-23") return `${SEC_NAME[f.sec] || ""} ${f.month || ""} 计量支付`.trim();
  if (c.p === "P-15") return `${f.part || ""}${f.desc || ""}`.slice(0, 40);
  if (c.p === "P-14") return `${SEC_NAME[f.sec] || ""} ${f.month || ""} 形象进度`.trim();
  if (c.p === "P-21") return f.name || "过程文件归档";
  return c.id || "";
}

function devPct(v) {
  const a = +v.decl;
  const b = +v.meas;
  if (!(a > 0) || v.meas === "" || v.meas == null || v.decl === "") return null;
  return Math.abs(b - a) / a * 100;
}

function isMajor(f) {
  const money = +f.money;
  return (f.money !== "" && f.money != null && Number.isFinite(money) && Math.abs(money) > PAY_LIMIT)
    || f.scale === "是" || f.std === "是" || f.equip === "是";
}

function isReturn(from, to) {
  return typeof to === "number" && to >= 0 && to < from;
}

const FIELD_KEYS = new Set(["dev", "attendIds"]);
for (const steps of Object.values(STEP_WRITE)) {
  for (const step of steps) for (const key of step.fields) FIELD_KEYS.add(key);
}

function keepKnownFields(fields) {
  const out = {};
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return out;
  for (const [key, value] of Object.entries(fields)) {
    if (FIELD_KEYS.has(key)) out[key] = value;
  }
  return out;
}

function takeFiles(prevFiles, nextFiles, stepIndex, keys, actorId) {
  const out = sanitizeFiles(prevFiles);
  if (!keys.length) return out;
  const key = String(stepIndex);
  const prevBucket = out[key] || [];
  const seen = new Set(prevBucket.map((f) => `${f.k}\0${f.n}\0${f.url}`));
  const incoming = (sanitizeFiles(nextFiles)[key] || [])
    .filter((f) => keys.includes(f.k) && !seen.has(`${f.k}\0${f.n}\0${f.url}`))
    .map((f) => ({ ...f, by: actorId || "" }));
  if (incoming.length) out[key] = prevBucket.concat(incoming).slice(0, 8);
  return out;
}

function systemLogOk(entry, prev, next, f, human) {
  if (!isSystemEntry(entry)) return false;
  if (entry.act === "重大问题须停工") return prev.p === "P-15" && prev.cur === 1 && f.sev === "重大";
  if (entry.act === "复查不合格，升级通知总包项目经理") return prev.p === "P-15" && !!(human && /不合格/.test(human.act));
  if (entry.act === "四项齐全，自动转监理") return prev.p === "P-23" && prev.cur === 0 && next.cur === 2;
  return false;
}

function applyStep(prev, next, clock, people, actorId) {
  const from = prev.cur;
  const spec = (STEP_WRITE[prev.p] || [])[from] || { fields: [], files: [] };
  const added = (next.log || []).slice((prev.log || []).length);
  const human = added.find((e) => e && !e.sys);
  const backing = isReturn(from, next.cur);
  const f = structuredClone(prev.f || {});
  if (!backing) {
    for (const key of spec.fields) {
      if (next.f && Object.prototype.hasOwnProperty.call(next.f, key)) f[key] = cleanField(key, next.f[key]);
    }
    if (spec.fields.includes("sec")) f.sec = "B";
    if (spec.fields.includes("meetDate")) f.meetDate = fmtDay(f.meetDate) || "";
    if (spec.fields.includes("attend")) {
      const ids = String(next.f?.attendIds || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20);
      f.attendIds = ids.join(",");
      const names = ids.map((id) => people.get(id)).filter(Boolean);
      if (names.length) f.attend = names.join("、");
    }
    if (spec.fields.includes("decl") || spec.fields.includes("meas")) {
      const d = devPct(f);
      if (d != null) f.dev = Math.round(d * 10) / 10;
    }
  }
  if (!((STEP_WRITE[prev.p] || [])[from] || {}).fields?.includes("attend")) delete f.attendIds;
  const keptLogs = added.filter((e) => e && !isTickEntry(e) && (!e.sys ? true : systemLogOk(e, prev, next, f, human))).map((e) => (
    e.sys ? { ...e, cm: String(e.cm || "").slice(0, 500) } : e
  ));
  if (prev.p === "P-15" && from === 1 && f.sev === "重大" && !keptLogs.some((e) => e.act === "重大问题须停工")) {
    keptLogs.push({ s: from, role: "system", act: "重大问题须停工", cm: "已通知总监理工程师。不按 3 日计期限", t: clock, sys: 1 });
  }
  if (prev.p === "P-15" && human && /不合格/.test(human.act) && !keptLogs.some((e) => e.act === "复查不合格，升级通知总包项目经理")) {
    keptLogs.push({ s: from, role: "system", act: "复查不合格，升级通知总包项目经理", cm: "已退回整改，并通知总包项目经理（表4-4）", t: clock, sys: 1 });
  }
  if (prev.p === "P-23" && from === 0 && next.cur === 2 && !keptLogs.some((e) => e.act === "四项齐全，自动转监理")) {
    keptLogs.push({ s: 1, role: "system", act: "四项齐全，自动转监理", cm: "", t: clock, sys: 1 });
  }
  const copy = {
    id: prev.id,
    p: prev.p,
    creator: prev.creator,
    accountId: prev.accountId || "",
    accountName: prev.accountName || "",
    f,
    cur: next.cur,
    log: (prev.log || []).concat(keptLogs),
    files: takeFiles(prev.files, next.files, from, backing ? [] : spec.files, actorId),
    created: prev.created,
    stepStart: clock,
    esc: structuredClone(prev.esc || {}),
    notified: structuredClone(prev.notified || {}),
    title: "",
  };
  if (prev.dispatchAt) copy.dispatchAt = prev.dispatchAt;
  if (prev.p === "P-15" && from === 1 && !backing) copy.dispatchAt = clock;
  if (next.cur === -1) copy.closedAt = clock;
  copy.title = caseTitle(copy);
  return copy;
}

function freshCase(next, roleId, clock, me, people) {
  const blank = {
    id: next.id, p: next.p, creator: roleId, accountId: me.id, accountName: me.display_name || "",
    f: {}, cur: 0, log: [], files: {}, created: clock - STEP_MS, stepStart: clock, esc: {}, notified: {},
  };
  const copy = applyStep(blank, next, clock, people, me.id);
  copy.creator = roleId;
  copy.accountId = me.id;
  copy.accountName = me.display_name || "";
  copy.created = Number.isFinite(+next.created) && Math.abs(+next.created - clock) < DAY_MS ? +next.created : clock - STEP_MS;
  return copy;
}

function pre4Missing(c, cases) {
  const sec = c.f?.sec || "B";
  const month = c.f?.month || "";
  const scope = c.f?.scope || "";
  const cs = cases.filter((x) => x.id !== c.id && x.f?.sec === sec);
  const bad = [];
  if (!cs.some((x) => x.p === "P-14" && x.cur === -1 && x.f?.month === month)) bad.push("进度已确认");
  const scopeOk = WBS_RE.test(scope);
  if (!scopeOk || cs.some((x) => x.p === "P-09" && x.cur >= 0 && x.cur <= 3 && x.f?.wbs === scope)) bad.push("验收已合格");
  if (cs.some((x) => x.p === "P-15" && x.cur >= 0)) bad.push("无未整改问题");
  if (!scopeOk || cs.some((x) => ((x.p === "P-21" && x.cur >= 0) || (x.p === "P-09" && x.cur === 4)) && x.f?.wbs === scope)) bad.push("资料已归档");
  return bad;
}

function ruleBreak(before, after, me, cases, people) {
  const from = before ? before.cur : 0;
  const p = after.p;
  const backing = isReturn(from, after.cur);
  if (p === "P-05" && from === 2) {
    if (backing) return "这一步不能退回，要先分一般还是重大。";
    const f = after.f || {};
    if (f.money === "" || f.money == null || f.days === "" || f.days == null || !f.scale || !f.std || !f.equip) {
      return "请先填增减投资、里程碑天数，并选择是否涉及规模、标准、主要设备。";
    }
    if (isMajor(f) && after.cur !== 4) return "已达到重大变更标准，只能报总经理办公会。";
    if (!isMajor(f) && after.cur !== 3) return "未达到重大变更标准，不能报总经理办公会。";
  }
  if (p === "P-05" && from === 4 && !backing) {
    if (!fmtDay(after.f?.meetDate)) return "会议日期请写成 2026年12月6日。";
    const ids = [...new Set(String(after.f?.attendIds || "").split(",").map((s) => s.trim()).filter(Boolean))];
    if (ids.some((id) => !people.has(id))) return "参会人要从已有账号里勾。";
    if (ids.length < 2) return "参会人至少两个。";
    if (!ids.some((id) => id !== me.id)) return "不能只有录入人自己，请再勾至少一位。";
    if (!String(after.f?.decision || "").trim()) return "请填写会议结论。";
    if (!((after.files || {})["4"] || []).length) return "请上传会议纪要或决策文件。";
  }
  if (p === "P-23" && from === 0 && !backing) {
    if (after.cur !== 2) return "计量申报要等系统复核四个前提。";
    const month = after.f?.month;
    if (month !== "11月" && month !== "12月") return "请先选择计量月份，再提交。";
    if (!(+after.f?.done > 0)) return "请填写本期已完产值。";
    if (+after.f.amount > +after.f.done * 1.1) return "申报金额超过已完产值 10%，请改小后再交。";
    const bad = pre4Missing(after, cases);
    if (bad.includes("进度已确认")) return `${month}还没有业主确认的形象进度，不能申报计量。`;
    if (bad.length) return `先补齐下面缺的几项再申报：${bad.join("、")}。`;
  }
  if (p === "P-23" && from === 2 && !backing) {
    const d = devPct(after.f || {});
    if (d == null) return "请填写申报工程量和实测工程量。";
    if (d > 3) return "偏差超过 3%，只能退回。";
  }
  if (p === "P-23" && from === 4 && !backing) {
    const over = +before.f?.amount > PAY_LIMIT;
    if (over && after.cur !== 5) return `金额超过演示限额 ${PAY_LIMIT} 万元，须报分管领导。`;
    if (!over && after.cur !== 6) return `未超过演示限额 ${PAY_LIMIT} 万元，无需上报。`;
  }
  if (!backing) {
    const spec = (STEP_WRITE[p] || [])[from] || { fields: [], files: [] };
    for (const key of spec.fields) {
      if (key === "sec" || key === "attend") continue;
      if (after.f?.[key] === "" || after.f?.[key] == null) return "这一步要填的内容还没写全。";
    }
  }
  return "";
}

function caseBytes(c) {
  let n = 0;
  for (const arr of Object.values(c.files || {})) {
    if (!Array.isArray(arr)) continue;
    for (const f of arr) n += String(f?.url || "").length + String(f?.text || "").length;
  }
  return n;
}

function bytesChargedTo(c, accountId, ownerId) {
  let n = 0;
  for (const arr of Object.values(c.files || {})) {
    if (!Array.isArray(arr)) continue;
    for (const f of arr) {
      if ((f?.by || ownerId) === accountId) n += String(f?.url || "").length + String(f?.text || "").length;
    }
  }
  return n;
}

function quotaMessage(cases, me, reset, owned) {
  if ((cases || []).length > MAX_CASES) return "单据已经很多了，不能再新建。请先办完手头的单。";
  const total = (cases || []).reduce((n, c) => n + caseBytes(c), 0);
  if (total > MAX_BYTES) return "这些附件加起来太大，存不下。请少传一些。";
  if (reset) return "";
  let mineCount = 0;
  let mineBytes = 0;
  for (const c of cases || []) {
    const owner = owned.has(c.id) ? owned.get(c.id) : c.accountId;
    if (owner === me.id) mineCount += 1;
    mineBytes += bytesChargedTo(c, me.id, owner);
  }
  if (mineCount > MAX_MINE_CASES) return "你新建的单据已经很多了，不能再加。请先办完手头的单。";
  if (mineBytes > MAX_MINE_BYTES) return "你上传的附件加起来太大，存不下。请少传一些。";
  return "";
}

function canSee(c, roleId) {
  if (!c || !roleId || !ROLE_IDS.has(roleId)) return false;
  if (roleId.startsWith("sec_")) return !!(c.f && c.f.sec === "B");
  if (SEE_ALL.has(roleId)) return true;
  const flow = FLOW[c.p];
  if (!flow) return false;
  if (flow.starter.includes(roleId)) return true;
  return flow.steps.some((_, i) => actorRole(c, i) === roleId);
}

function acceptState(prevState, cases, clock, seq, me, people) {
  const deny = (message) => ({ ok: false, message: message || "只能办理轮到你的那一步，不能改别人的单" });
  const prevCases = prevState.cases || [];
  const prevById = new Map(prevCases.map((c) => [c.id, c]));
  const roleId = me.role_id;
  if (cases.some((c) => prevById.has(c.id) && !canSee(prevById.get(c.id), roleId))) return deny();
  if (cases.filter((c) => !prevById.has(c.id)).length > 1) return deny();
  const visibleIds = prevCases.filter((c) => canSee(c, roleId)).map((c) => c.id);
  if (visibleIds.some((id) => !cases.some((c) => c.id === id))) return deny();
  const business = [];
  const created = [];
  for (const next of cases) {
    const prev = prevById.get(next.id);
    if (!prev) {
      if (!legalNew(next, roleId)) return deny();
      created.push(next);
      continue;
    }
    const kind = classify(prev, next);
    if (kind === "business") {
      if (!legalStep(prev, next, roleId)) return deny();
      business.push(next.id);
    }
  }
  if (business.length + created.length > 1) return deny();
  const delta = clock - num(prevState.clock);
  const seqDelta = seq - num(prevState.seq);
  const stepping = business.length + created.length === 1;
  const forwarding = !stepping && [DAY_MS, 3 * DAY_MS, 7 * DAY_MS].includes(delta);
  const quiet = !stepping && delta === 0;
  if (forwarding && !asBool(me.is_admin)) return deny("只有管账号的人能快进演示时钟");
  if (!stepping && !forwarding && !quiet) return deny();
  if (stepping && delta !== STEP_MS) return deny();
  if (stepping && seqDelta !== created.length) return deny();
  if (!stepping && seqDelta !== 0) return deny();
  const mapped = [];
  for (const next of cases) {
    const prev = prevById.get(next.id);
    if (!prev) {
      const copy = freshCase(next, roleId, clock, me, people);
      const why = ruleBreak(null, copy, me, prevCases.concat(copy), people);
      if (why) return deny(why);
      mapped.push(copy);
      continue;
    }
    if (!business.includes(next.id)) {
      mapped.push(prev);
      continue;
    }
    const copy = applyStep(prev, next, clock, people, me.id);
    const why = ruleBreak(prev, copy, me, prevCases, people);
    if (why) return deny(why);
    mapped.push(copy);
  }
  const mappedById = new Map(mapped.map((c) => [c.id, c]));
  const merged = mapped.filter((c) => !prevById.has(c.id));
  for (const prev of prevCases) merged.push(mappedById.get(prev.id) || prev);
  return { ok: true, cases: merged };
}

const ROLE_NAME = {
  owner_eng: "业主 · 工程管理部（负责人）", owner_leader: "业主 · 分管领导", gm_office: "综合办公室 · 经办人",
  owner_qs: "业主 · 安全质量部", owner_plan: "业主 · 计划合同部", owner_mat: "业主 · 物资部", owner_arch: "业主 · 综合档案室",
  sup_eng: "监理 · 专业监理工程师", sup_dep: "监理 · 总监理工程师代表", sup_chief: "监理 · 总监理工程师",
  gc_q: "总包 · 质量负责人", gc_pm: "总包 · 项目经理", sec_q: "施工标段 · 质检员", sec_tech: "施工标段 · 技术负责人",
  sec_pm: "施工标段 · 项目经理", sec_doc: "施工标段 · 资料员", design: "设计院 · 专业工代", comm: "调试单位", vendor: "设备厂家",
};
const STEP_META = {
  "P-09": [{ name: "自检合格，发起报验", limitH: 0 }, { name: "总包复核", limitH: 4 }, { name: "监理到现场查验", limitH: 24 }, { name: "签认或退回", limitH: 0 }, { name: "归档", limitH: 48 }],
  "P-05": [{ name: "提出变更申请", limitH: 0 }, { name: "设计院技术评审", limitH: 120 }, { name: "费用与工期评估", limitH: 72 }, { name: "批准（一般变更）", limitH: 120 }, { name: "录入办公会纪要", limitH: 120 }, { name: "出图与发放", limitH: 168 }, { name: "按变更实施", limitH: 0 }, { name: "监理确认实施", limitH: 0 }, { name: "归档与结算挂接", limitH: 120 }],
  "P-23": [{ name: "申报计量", limitH: 0 }, { name: "系统复核四个前提", limitH: 0 }, { name: "核实工程量", limitH: 72 }, { name: "监理审核", limitH: 48 }, { name: "业主批准", limitH: 120 }, { name: "分管领导批准（超限额）", limitH: 120 }, { name: "付款结果回写", limitH: 0 }],
  "P-15": [{ name: "发现并登记", limitH: 0 }, { name: "派单", limitH: 24 }, { name: "整改并回复", limitH: 0 }, { name: "复查", limitH: 48 }, { name: "关闭", limitH: 0 }],
  "P-14": [{ name: "填报形象进度", limitH: 0 }, { name: "监理审核", limitH: 72 }, { name: "业主确认", limitH: 48 }],
  "P-21": [{ name: "上传文件", limitH: 0 }, { name: "档案室审核", limitH: 72 }],
};

function overText(ms) {
  if (ms < 36e5) return "不到 1 小时";
  const h = Math.floor(ms / 36e5);
  const d = Math.floor(h / 24);
  const rh = h % 24;
  if (d && rh) return `${d} 天 ${rh} 小时`;
  if (d) return `${d} 天`;
  return `${h} 小时`;
}

function deadline(c) {
  if (c.p !== "P-15" || !c.dispatchAt || c.f?.sev === "重大") return null;
  const days = { 一般: 3, 较大: 7 }[c.f?.sev];
  return days ? num(c.dispatchAt) + days * DAY_MS : null;
}

function stepLimit(c) {
  if (!(c.cur >= 0)) return null;
  if (c.p === "P-15" && c.cur >= 2) return deadline(c);
  const meta = (STEP_META[c.p] || [])[c.cur];
  return meta?.limitH ? num(c.stepStart) + meta.limitH * 36e5 : null;
}

function pushNotice(list, to, text, c, t, meta) {
  if (!to || !ROLE_IDS.has(to) || !c || !CASE_ID.test(c.id) || !canSee(c, to)) return;
  list.unshift({
    to,
    text: String(text || "").slice(0, 500),
    cid: c.id,
    t: num(t),
    read: false,
    lvl: String(meta?.lvl || "").slice(0, 8),
    kind: String(meta?.kind || "").slice(0, 20),
  });
}

function noteTransition(list, prev, next, actor) {
  const added = (next.log || []).slice(prev ? (prev.log || []).length : 0);
  const human = added.find((e) => e && !e.sys);
  const t = human ? human.t : next.stepStart;
  const title = next.title || next.id;
  if (added.some((e) => e && e.sys && e.act === "重大问题须停工")) {
    pushNotice(list, "sup_chief", `须停工：${next.f?.part || ""}${next.f?.desc || ""}`, next, t, { kind: "stop", lvl: "红" });
  }
  if (human && /不合格/.test(human.act)) {
    pushNotice(list, "gc_pm", `已升级给你：${(next.f?.part || "") + (next.f?.desc || "")}，复查不合格`, next, t, { kind: "up", lvl: "黄" });
  }
  if (next.cur === -1) {
    pushNotice(list, next.creator, `已办结：${title}`, next, t, { kind: "done" });
    return;
  }
  const bounce = added.find((e) => e && e.sys && e.act === "四个前提没齐，自动退回");
  const nextRole = actorRole(next, next.cur);
  if (bounce) {
    pushNotice(list, nextRole, `被退回：${bounce.cm || ""} · ${title}`, next, t, { kind: "back" });
    return;
  }
  if (human && /退回|不同意/.test(human.act)) {
    pushNotice(list, nextRole, `被退回：${String(human.cm || "").slice(0, 40)} · ${title}`, next, t, { kind: "back" });
    return;
  }
  if (nextRole && nextRole !== actor) pushNotice(list, nextRole, `轮到你：${title}`, next, t, { kind: "next" });
}

function applyServerTick(cases, clock, list) {
  for (const c of cases) {
    if (!(c.cur >= 0)) continue;
    if (!c.notified || typeof c.notified !== "object" || Array.isArray(c.notified)) c.notified = {};
    if (!c.esc || typeof c.esc !== "object" || Array.isArray(c.esc)) c.esc = {};
    if (!Array.isArray(c.log)) c.log = [];
    const sd = stepLimit(c);
    const key = `to:${c.cur}:${c.stepStart}`;
    if (sd && clock > sd && !c.notified[key]) {
      c.notified[key] = 1;
      const whoId = actorRole(c, c.cur);
      pushNotice(list, whoId, `请尽快办理：${c.title || c.id}，「${(STEP_META[c.p] || [])[c.cur]?.name || ""}」超了 ${overText(clock - sd)}`, c, clock, { kind: "time", lvl: "蓝" });
      c.log.push({ s: c.cur, role: "system", act: "超时提醒", cm: `超了 ${overText(clock - sd)}，已提醒 ${ROLE_NAME[whoId] || whoId}`, t: clock, sys: 1 });
    }
    const due = deadline(c);
    if (c.p === "P-15" && due && c.cur >= 2) {
      const od = (clock - due) / DAY_MS;
      for (const [d, r, nm] of [[3, "gc_pm", "总包项目经理"], [7, "owner_qs", "业主安质部"], [15, "owner_leader", "月度例会（分管领导）"]]) {
        if (od >= d && !c.esc[d]) {
          c.esc[d] = 1;
          pushNotice(list, r, `已升级给你：${(c.f?.part || "") + (c.f?.desc || "")}，超期 ${d} 天`, c, clock, { kind: "up", lvl: d >= 7 ? "红" : "黄" });
          c.log.push({ s: c.cur, role: "system", act: `超期 ${d} 天自动升级`, cm: `通知${nm}（表4-4）。单子仍在整改人手里`, t: clock, sys: 1 });
        }
      }
    }
  }
}

function applyNoticeReads(prev, client, roleId) {
  const list = (Array.isArray(prev) ? prev : []).map((n) => ({ ...n }));
  for (const raw of Array.isArray(client) ? client : []) {
    if (!raw || raw.to !== roleId || raw.read !== true || !CASE_ID.test(String(raw.cid || ""))) continue;
    const hit = list.find((n) => n.to === roleId && n.cid === raw.cid && num(n.t) === num(raw.t) && n.text === String(raw.text || "") && n.read !== true);
    if (hit) hit.read = true;
  }
  return list;
}

function viewFor(state, me) {
  const roleId = me.role_id;
  return {
    clock: state.clock,
    seq: state.seq,
    rev: state.rev,
    notices: (state.notices || []).filter((n) => n && n.to === roleId && CASE_ID.test(String(n.cid || ""))).slice(0, 300),
    cases: (state.cases || []).filter((c) => canSee(c, roleId)).map((c) => {
      const copy = structuredClone(c);
      copy.files = sanitizeFiles(copy.files);
      return copy;
    }),
  };
}

async function pageHtml() {
  return readFile(new URL("./index.html", import.meta.url), "utf8");
}

async function handle(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const path = url.pathname;
  if (req.method === "GET" && path === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET" && (path === "/" || path === "/index.html")) {
    const html = await pageHtml();
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(html);
    return;
  }
  if (!path.startsWith("/api/")) {
    send(res, 404, { message: "没有这一页" });
    return;
  }
  if (req.method !== "GET" && !csrfOk(req)) {
    send(res, 403, { message: "这次请求被拦住了，请从本页再试一次" });
    return;
  }

  if (req.method === "POST" && path === "/api/login") {
    const body = await readBody(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!username || !password) {
      send(res, 400, { message: "请填写账号和密码" });
      return;
    }
    const key = username.toLowerCase();
    if (tooMany(key)) {
      send(res, 429, { message: "试得太多了，请过十分钟再试" });
      return;
    }
    const rows = await sql(
      "select id, username, password_hash, display_name, role_id, is_admin, disabled from accounts where lower(username) = lower($1)",
      [username],
    );
    const row = rows[0];
    const ok = row ? await verifyPassword(password, row.password_hash) : await verifyPassword(password, DUMMY_HASH);
    if (!row || !ok || asBool(row.disabled)) {
      markFail(key);
      send(res, 401, { message: "账号或密码不对" });
      return;
    }
    clearFail(key);
    const token = randomBytes(32).toString("hex");
    await sql("insert into sessions (token, account_id, expires_at) values ($1, $2, now() + interval '7 days')", [token, row.id]);
    send(res, 200, pub(row), { "set-cookie": cookie(token, req) });
    return;
  }

  if (req.method === "POST" && path === "/api/logout") {
    const token = readCookie(req, "hd_session");
    if (token) await sql("delete from sessions where token = $1", [token]);
    send(res, 200, { ok: true }, { "set-cookie": cookie("", req) });
    return;
  }

  const me = await sessionAccount(req);
  if (!me) {
    send(res, 401, { message: "请先登录" });
    return;
  }

  if (req.method === "GET" && path === "/api/me") {
    send(res, 200, pub(me));
    return;
  }

  if (req.method === "GET" && path === "/api/people") {
    const rows = await sql(
      "select id, display_name, role_id from accounts where disabled = false order by display_name",
    );
    send(res, 200, rows.map((r) => ({ id: r.id, displayName: r.display_name, roleId: r.role_id })));
    return;
  }

  if (req.method === "GET" && path === "/api/state") {
    const state = await transaction(async (q) => readState(q));
    send(res, 200, viewFor(state, me));
    return;
  }

  if (req.method === "PUT" && path === "/api/state") {
    const body = await readBody(req, STATE_BODY);
    if (body.init) {
      send(res, 403, { message: "不能整批写入单据" });
      return;
    }
    if (body.reset) {
      if (!asBool(me.is_admin)) {
        send(res, 403, { message: "只有管账号的人能重置演示数据" });
        return;
      }
    }
    const cases = cleanCases(body.cases);
    if (!cases || (body.reset && !cases.length)) {
      send(res, 400, { message: "单据没保存上，请再试一次" });
      return;
    }
    const notices = cleanNotices(body.notices).filter((n) => ROLE_IDS.has(n.to) && CASE_ID.test(n.cid));
    const clock = num(body.clock);
    const seq = Math.max(0, Math.min(1_000_000_000, Math.round(num(body.seq))));
    const result = await transaction(async (q) => {
      const meta = await q("select rev from app_state where id = 1 for update");
      const rev = num(meta[0].rev);
      if (rev !== Math.round(num(body.rev))) return { conflict: true, state: await readState(q) };
      const prevState = await readState(q);
      const peopleRows = await q("select id, display_name from accounts where disabled = false");
      const people = new Map(peopleRows.map((r) => [r.id, r.display_name]));
      const decided = body.reset
        ? { ok: true, cases: cases.map((c) => {
            const copy = structuredClone(c);
            copy.f = keepKnownFields(c.f);
            copy.files = sanitizeFiles(c.files);
            for (const arr of Object.values(copy.files)) for (const f of arr) delete f.by;
            return copy;
          }) }
        : acceptState(prevState, cases, clock, seq, me, people);
      if (!decided.ok) return { conflict: false, forbidden: true, message: decided.message, state: prevState };
      const prevDocs = await q("select id, account_id from documents");
      const owned = new Map(prevDocs.map((r) => [r.id, r.account_id]));
      const limit = quotaMessage(decided.cases, me, body.reset === true, owned);
      if (limit) return { conflict: false, limited: true, message: limit, state: prevState };
      const kept = decided.cases;
      let nextNotices;
      if (body.reset) nextNotices = notices;
      else {
        nextNotices = applyNoticeReads(prevState.notices, body.notices, me.role_id);
        const prevById = new Map((prevState.cases || []).map((c) => [c.id, c]));
        for (const c of kept) {
          const prev = prevById.get(c.id);
          if (!prev || prev.cur !== c.cur || (prev.log || []).length !== (c.log || []).length) noteTransition(nextNotices, prev || null, c, me.role_id);
        }
        if (clock > num(prevState.clock)) applyServerTick(kept, clock, nextNotices);
        nextNotices = nextNotices.slice(0, 300);
      }
      const remap = body.reset === true;
      await writeDocuments(q, kept, async (c) => {
        if (!remap && owned.has(c.id)) {
          const id = owned.get(c.id);
          if (!id) return null;
          const rows = await q("select id, display_name from accounts where id = $1", [id]);
          return rows[0] || null;
        }
        if (!remap) return { id: me.id, display_name: me.display_name };
        return accountForRole(q, c.creator);
      });
      const updated = await q(
        "update app_state set clock_ms = $1, seq = $2, rev = rev + 1, notices = $3::jsonb where id = 1 returning rev",
        [clock, seq, JSON.stringify(nextNotices)],
      );
      const state = await readState(q);
      state.rev = num(updated[0].rev);
      return { conflict: false, state };
    });
    if (result.conflict) {
      send(res, 409, viewFor(result.state, me));
      return;
    }
    if (result.limited) {
      send(res, 400, { message: result.message });
      return;
    }
    if (result.forbidden) {
      send(res, 403, { message: result.message || "只能办理轮到你的那一步，不能改别人的单" });
      return;
    }
    send(res, 200, viewFor(result.state, me));
    return;
  }

  if (!asBool(me.is_admin)) {
    send(res, 403, { message: "只有管账号的人能办这件事" });
    return;
  }

  if (req.method === "GET" && path === "/api/accounts") {
    const rows = await sql(
      "select id, username, display_name, role_id, is_admin, disabled from accounts order by created_at asc, username asc",
    );
    send(res, 200, rows.map(pub));
    return;
  }

  if (req.method === "POST" && path === "/api/accounts") {
    const body = await readBody(req);
    const displayName = String(body.displayName || "").trim();
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const roleId = String(body.roleId || "");
    if (!displayName || !username || !password || !roleId) {
      send(res, 400, { message: "姓名、账号、密码、岗位都要填" });
      return;
    }
    if (displayName.length > 20) {
      send(res, 400, { message: "姓名太长了，请控制在 20 个字以内" });
      return;
    }
    if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]{2,32}$/.test(username)) {
      send(res, 400, { message: "账号用 2 到 32 位汉字、字母或数字" });
      return;
    }
    if (password.length < 6 || password.length > 64) {
      send(res, 400, { message: "密码至少 6 位" });
      return;
    }
    if (!ROLE_IDS.has(roleId)) {
      send(res, 400, { message: "请把人挂到一个岗位" });
      return;
    }
    const taken = await sql("select id from accounts where lower(username) = lower($1)", [username]);
    if (taken.length) {
      send(res, 409, { message: "这个账号已经有人用了" });
      return;
    }
    const id = `acc-${randomBytes(8).toString("hex")}`;
    const hash = await hashPassword(password);
    const rows = await sql(
      `insert into accounts (id, username, password_hash, display_name, role_id, is_admin)
       values ($1, $2, $3, $4, $5, false)
       returning id, username, display_name, role_id, is_admin, disabled`,
      [id, username, hash, displayName, roleId],
    );
    send(res, 201, pub(rows[0]));
    return;
  }

  const accountPath = path.match(/^\/api\/accounts\/([A-Za-z0-9_-]+)\/(disable|enable|role)$/);
  if (req.method === "POST" && accountPath) {
    const id = accountPath[1];
    const action = accountPath[2];
    const found = await sql(
      "select id, username, display_name, role_id, is_admin, disabled from accounts where id = $1",
      [id],
    );
    if (!found[0]) {
      send(res, 404, { message: "找不到这个人" });
      return;
    }
    if (action === "disable") {
      if (id === me.id) {
        send(res, 400, { message: "不能停用自己，不然就没人管账号了" });
        return;
      }
      await sql("update accounts set disabled = true where id = $1", [id]);
      await sql("delete from sessions where account_id = $1", [id]);
      send(res, 200, { ok: true });
      return;
    }
    if (action === "enable") {
      await sql("update accounts set disabled = false where id = $1", [id]);
      send(res, 200, { ok: true });
      return;
    }
    const body = await readBody(req);
    const roleId = String(body.roleId || "");
    if (!ROLE_IDS.has(roleId)) {
      send(res, 400, { message: "请把人挂到一个岗位" });
      return;
    }
    await sql("update accounts set role_id = $1 where id = $2", [roleId, id]);
    send(res, 200, { ok: true, roleId });
    return;
  }

  send(res, 404, { message: "没有这个操作" });
}

const DUMMY_HASH = await hashPassword("no-such-account");
const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");

await ensureAccounts();
createServer((req, res) => {
  handle(req, res).catch((error) => {
    safeLog(error);
    if (res.headersSent) return;
    const status = error?.status || 500;
    send(res, status, { message: status === 413 ? "内容太大了" : status === 400 ? "这次没看懂，请再试一次" : "服务器忙，请再试一次" });
  });
}).listen(port, host, () => {
  console.log(`listening ${host}:${port}`);
});
