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

function cleanCases(value) {
  if (!Array.isArray(value) || value.length > 400) return null;
  const seen = new Set();
  const cases = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const id = typeof item.id === "string" ? item.id : "";
    if (!/^[\w.-]{1,40}$/.test(id) || seen.has(id)) return null;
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

function safeDataUrl(url) {
  const u = String(url || "");
  if (!u.startsWith("data:") || u.length > 2 * 1024 * 1024 || /[\u0000<>"']/.test(u)) return "";
  const mime = (u.slice(5).split(/[;,]/)[0] || "").toLowerCase();
  if (mime === "image/svg+xml") return /script|onload|onerror/i.test(u) ? "" : u;
  if (["text/html", "application/xhtml+xml", "text/xml", "application/xml", "application/javascript", "text/javascript"].includes(mime)) return "";
  return u;
}

function sanitizeFiles(files) {
  if (!files || typeof files !== "object" || Array.isArray(files)) return {};
  const out = {};
  for (const [k, arr] of Object.entries(files)) {
    if (!/^\d+$/.test(k) || !Array.isArray(arr)) continue;
    out[k] = arr.slice(0, 8).map((f) => ({
      n: String(f?.n || "附件").slice(0, 120),
      s: num(f?.s),
      mime: String(f?.mime || "").slice(0, 80),
      url: safeDataUrl(f?.url),
      text: String(f?.text || "").slice(0, 500),
      ver: String(f?.ver || "").slice(0, 40),
      k: String(f?.k || "").slice(0, 40),
    })).filter((f) => f.url || f.text);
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

function pinCase(prev, next) {
  const copy = structuredClone(next);
  copy.id = prev.id;
  copy.p = prev.p;
  copy.creator = prev.creator;
  copy.created = prev.created;
  copy.files = sanitizeFiles(next.files);
  return copy;
}

function acceptState(prevState, cases, clock, seq, me) {
  const prevCases = prevState.cases || [];
  const prevById = new Map(prevCases.map((c) => [c.id, c]));
  if (cases.some((c) => !prevById.has(c.id)) && cases.filter((c) => !prevById.has(c.id)).length !== 1) return null;
  const seen = new Set(cases.map((c) => c.id));
  if (prevCases.some((c) => !seen.has(c.id))) return null;
  const roleId = me.role_id;
  const business = [];
  const created = [];
  for (const next of cases) {
    const prev = prevById.get(next.id);
    if (!prev) {
      if (!legalNew(next, roleId)) return null;
      created.push(next);
      continue;
    }
    const kind = classify(prev, next);
    if (kind === "business") {
      if (!legalStep(prev, next, roleId)) return null;
      business.push(next.id);
    }
  }
  if (business.length + created.length > 1) return null;
  const delta = clock - num(prevState.clock);
  const seqDelta = seq - num(prevState.seq);
  const stepping = business.length + created.length === 1;
  const forwarding = !stepping && [DAY_MS, 3 * DAY_MS, 7 * DAY_MS].includes(delta);
  const quiet = !stepping && delta === 0;
  if (!stepping && !forwarding && !quiet) return null;
  if (stepping && delta !== STEP_MS) return null;
  if (stepping && seqDelta !== created.length) return null;
  if (!stepping && seqDelta !== 0) return null;
  return cases.map((next) => {
    const prev = prevById.get(next.id);
    if (!prev) {
      const copy = structuredClone(next);
      copy.creator = roleId;
      copy.files = sanitizeFiles(next.files);
      return copy;
    }
    if (business.includes(next.id)) return pinCase(prev, next);
    if (classify(prev, next) === "tick") return applySystemTouch(prev, next);
    return prev;
  });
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
    send(res, 200, state);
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
    if (!cases || (!cases.length && !body.reset)) {
      send(res, 400, { message: "单据没保存上，请再试一次" });
      return;
    }
    const notices = cleanNotices(body.notices);
    const clock = num(body.clock);
    const seq = Math.max(0, Math.min(1_000_000_000, Math.round(num(body.seq))));
    const result = await transaction(async (q) => {
      const meta = await q("select rev from app_state where id = 1 for update");
      const rev = num(meta[0].rev);
      if (rev !== Math.round(num(body.rev))) return { conflict: true, state: await readState(q) };
      const prevState = await readState(q);
      const kept = body.reset ? cases.map((c) => { const copy = structuredClone(c); copy.files = sanitizeFiles(c.files); return copy; }) : acceptState(prevState, cases, clock, seq, me);
      if (!kept) return { conflict: false, forbidden: true, state: prevState };
      const prev = await q("select id, account_id from documents");
      const owned = new Map(prev.map((r) => [r.id, r.account_id]));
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
        [clock, seq, JSON.stringify(notices)],
      );
      const state = await readState(q);
      state.rev = num(updated[0].rev);
      return { conflict: false, state };
    });
    if (result.conflict) {
      send(res, 409, result.state);
      return;
    }
    if (result.forbidden) {
      send(res, 403, { message: "只能办理轮到你的那一步，不能改别人的单" });
      return;
    }
    send(res, 200, result.state);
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
