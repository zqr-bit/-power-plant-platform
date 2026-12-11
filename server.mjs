import { createServer } from "node:http";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { sql, transaction } from "./src/lib/db.mjs";
import { archCode, archiveGap, outputBoard, stageRelease } from "./src/lib/archive.mjs";
import { applyAct, ensureCatalog, linkLegacy, viewDesk } from "./src/lib/desk.mjs";
import {
  affectedByVoid,
  beijingDayStart,
  citedIds,
  coverError,
  dayStamp,
  devError,
  duplicatePay,
  dueStatus,
  explainMeter as explainMeterRule,
  fmtMonth,
  DIVISION,
  formatCover,
  knownWbs,
  codeProblem,
  codeRow,
  limitDecision,
  meterBundle,
  normalizeAuth,
  parseCover,
  parseMonth,
  repairCase,
  sameMonth,
} from "./src/lib/rules.mjs";

const scryptAsync = promisify(scrypt);
let personRole = new Map();
const ROLE_IDS = new Set([
  "owner_eng", "owner_leader", "gm_office", "owner_qs", "owner_plan", "owner_mat", "owner_arch",
  "owner_inv", "kean", "risk", "owner_fin", "capital", "purchase", "strategy", "market", "hr", "digital", "audit", "branch", "init_body", "startup_body", "handover_body", "board", "gm", "pmo",
  "sup_eng", "sup_dep", "sup_chief",
  "gc_q", "gc_pm", "gc_tech", "gc_build",
  "sec_q", "sec_tech", "sec_pm", "sec_doc", "sec_safe",
  "owner_spec", "mat_clerk", "lab",
  "design", "comm", "vendor", "platform_admin",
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
  return `hd_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/${secure}`;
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

function normalizeIp(value) {
  let ip = String(value || "").trim();
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 1) ip = ip.slice(1, end);
  }
  if (ip.toLowerCase().startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

function trustedPeer(ip) {
  const v = normalizeIp(ip);
  if (v === "127.0.0.1" || v === "::1") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v);
  if (m) {
    const n = m.slice(1).map((part) => Number(part));
    if (n.some((part) => part > 255)) return false;
    const [a, b] = n;
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }
  const low = v.toLowerCase();
  return low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80:");
}

function requestSource(req) {
  const peer = normalizeIp(req.socket?.remoteAddress || "");
  const trust = !!process.env.PORT || trustedPeer(peer);
  if (trust) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      const hops = forwarded.split(",").map((part) => normalizeIp(part)).filter(Boolean);
      if (hops.length) return hops[hops.length - 1];
    }
    const real = req.headers["x-real-ip"];
    if (typeof real === "string") {
      const ip = normalizeIp(real.split(",")[0]);
      if (ip) return ip;
    }
  }
  return peer || "unknown";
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
  const meta = await q("select clock_ms, seq, rev, notices, clock_kind, auth from app_state where id = 1");
  const docs = await q("select account_id, body from documents order by ord asc, id asc");
  const m = meta[0];
  let notices = parseJson(m.notices);
  if (!Array.isArray(notices)) notices = [];
  const cases = docs.map((d) => {
    const body = parseJson(d.body) || {};
    if (d.account_id && !body.accountId) body.accountId = d.account_id;
    return body;
  });
  const clockKind = m.clock_kind === "real" ? "real" : "drill";
  return {
    clock: clockKind === "real" ? Date.now() : num(m.clock_ms),
    seq: num(m.seq),
    rev: num(m.rev),
    notices,
    cases,
    clockKind,
    auth: normalizeAuth(parseJson(m.auth)),
  };
}

const DRILL_START = Date.parse("2026-12-07T09:00:00+08:00");
const PLAUSIBLE_CLOCK = Date.parse("2024-01-01T00:00:00+08:00");

async function ensureClock() {
  await transaction(async (q) => {
    const rows = await q("select clock_ms, clock_kind from app_state where id = 1 for update");
    if (!rows[0]) return;
    const stored = num(rows[0].clock_ms);
    const plausible = stored >= PLAUSIBLE_CLOCK;
    if (process.env.CLOCK_MODE === "drill") {
      if (rows[0].clock_kind === "drill" && plausible) return;
      await q("update app_state set clock_ms = $1, clock_kind = 'drill' where id = 1", [plausible ? stored : DRILL_START]);
      return;
    }
    await q("update app_state set clock_ms = $1, clock_kind = 'real' where id = 1", [Date.now()]);
  });
}

function repairAll(cases, clockKind) {
  let changed = false;
  for (const c of cases || []) if (repairCase(c, clockKind)) changed = true;
  return changed;
}

async function workingState(q) {
  const state = await readState(q);
  if (repairAll(state.cases, state.clockKind)) {
    for (const c of state.cases) await q("update documents set body = $2::jsonb where id = $1", [c.id, JSON.stringify(c)]);
  }
  return state;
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

const CASE_ID = /^(HB|DC|JL|QI|JD|GD|YP|CL|JZ|TG|FA|JH|YH|SZ|KG|HS|LX|FB|DW|KX|SY|DB|ZX|JS|RY|DJ|FF|HT|DH|JG|EP|QT|SC|WG|QZ|TJ|CJ|BL|JC|QX|BJ|SJ|XT|PF|CS|YJ|ST|ZQ|GJ)(-[AB])?-\d{1,9}$/;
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
      ["acc-yezhu", "yezhu", await hashPassword(password), "工程部", "owner_eng"],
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
    { role: "sup_eng", next: [-1, 0] },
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
  "P-10": { starter: ["sec_q"], steps: [
    { role: "starter", next: [1] },
    { role: "gc_q", next: [2, 0] },
    { role: "sup_eng", next: [3] },
    { role: "sup_eng", next: [4, 0] },
    { role: "sec_doc", next: [-1] },
  ] },
  "P-07": { starter: ["sec_q"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_eng", next: [-1, 0] },
  ] },
  "P-08": { starter: ["sec_q"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_eng", next: [-1, 0] },
  ] },
  "P-03": { starter: ["sec_tech"], steps: [
    { role: "starter", next: [1] },
    { role: "gc_q", next: [2, 0] },
    { role: "sup_dep", next: [-1, 0] },
  ] },
  "P-13": { starter: ["gc_build", "gc_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_eng", next: [-1, 0] },
  ] },
  "P-17": { starter: ["sup_eng"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_chief", next: [2, 0] },
    { role: "starter", next: [3] },
    { role: "sup_chief", next: [-1, 2] },
  ] },
  "P-16": { starter: ["sec_safe", "owner_qs", "sup_eng"], steps: [
    { role: "starter", next: [-1, 1] },
    { role: "sec_pm", next: [2] },
    { role: "starter", next: [-1, 1] },
  ] },
  "P-01": { starter: ["gc_tech", "gc_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_chief", next: [-1, 0] },
  ] },
  "P-02": { starter: ["sec_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_chief", next: [-1, 0] },
  ] },
  "P-04": { starter: ["owner_spec", "owner_eng"], steps: [
    { role: "starter", next: [1] },
    { role: "design", next: [2, 0] },
    { role: "owner_eng", next: [-1, 1] },
  ] },
  "P-06": { starter: ["sec_tech", "sup_eng"], steps: [
    { role: "starter", next: [1] },
    { role: "design", next: [2, 0] },
    { role: "owner_eng", next: [-1, 1] },
  ] },
  "P-11": { starter: ["gc_q"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_dep", next: [-1, 0] },
  ] },
  "P-12": { starter: ["gc_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "sup_chief", next: [2, 0] },
    { role: "owner_leader", next: [-1, 0] },
  ] },
  "P-18": { starter: ["mat_clerk", "owner_mat"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_mat", next: [-1, 0] },
  ] },
  "P-19": { starter: ["gc_build", "gc_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "comm", next: [2, 0] },
    { role: "sup_dep", next: [-1, 0] },
  ] },
  "P-20": { starter: ["owner_qs"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_leader", next: [-1, 0] },
  ] },
  "P-22": { starter: ["owner_arch"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_leader", next: [-1, 0] },
  ] },
  "P-24": { starter: ["sec_pm"], steps: [
    { role: "starter", next: [1] },
    { role: "owner_plan", next: [-1, 2, 0] },
    { role: "owner_leader", next: [-1, 0] },
  ] },
  "P-25": { starter: ["owner_plan"], steps: [{ role: "starter", next: [-1] }] },
  "P-26": { starter: ["design"], steps: [{ role: "starter", next: [-1] }] },
  "P-27": { starter: ["owner_eng"], steps: [
    { role: "starter", next: [1] },
    { role: "picked", next: [-1] },
  ] },
  "P-28": { starter: ["owner_plan"], steps: [{ role: "starter", next: [-1] }] },
  "P-29": { starter: ["mat_clerk"], steps: [{ role: "starter", next: [1] }, { role: "owner_mat", next: [-1, 0] }] },
  "P-30": { starter: ["gc_tech"], steps: [{ role: "starter", next: [-1] }] },
  "P-31": { starter: ["sec_safe"], steps: [{ role: "starter", next: [1] }, { role: "owner_qs", next: [-1, 0] }] },
  "P-32": { starter: ["gc_build", "gc_pm"], steps: [{ role: "starter", next: [1] }, { role: "comm", next: [2, 0] }, { role: "owner_leader", next: [-1, 0] }] },
  "P-33": { starter: ["owner_eng"], steps: [{ role: "starter", next: [-1] }] },
  "P-34": { starter: ["gc_pm"], steps: [{ role: "starter", next: [-1] }] },
  "P-35": { starter: ["sec_pm"], steps: [{ role: "starter", next: [1] }, { role: "sup_eng", next: [-1, 0] }] },
  "P-36": { starter: ["owner_plan"], steps: [{ role: "starter", next: [-1] }] },
  "P-37": { starter: ["vendor"], steps: [{ role: "starter", next: [-1] }] },
  "P-38": { starter: ["mat_clerk"], steps: [{ role: "starter", next: [-1] }] },
  "P-39": { starter: ["lab"], steps: [{ role: "starter", next: [-1] }] },
  "P-40": { starter: ["vendor"], steps: [{ role: "starter", next: [-1] }] },
  "P-41": { starter: ["mat_clerk", "owner_mat"], steps: [{ role: "starter", next: [1] }, { role: "branch", next: [-1, 0] }] },
  "P-42": { starter: ["comm"], steps: [{ role: "starter", next: [-1] }] },
  "P-43": { starter: ["comm"], steps: [{ role: "starter", next: [-1] }] },
  "P-44": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "starter", next: [-1, 0] }] },
  "P-45": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "starter", next: [-1, 0] }] },
  "P-46": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "owner_leader", next: [-1, 0] }] },
  "P-47": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "branch", next: [-1, 0] }] },
  "P-48": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "branch", next: [-1, 0] }] },
  "P-49": { starter: ["owner_eng"], steps: [{ role: "starter", next: [1] }, { role: "branch", next: [-1, 0] }] },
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
  if (step.role === "picked") return String(c.f?.receiverRole || "");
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
  return isSystemEntry(entry) && (entry.act === "超时提醒" || entry.act === "刚好到截止" || /^超期 \d+ 天自动升级$/.test(entry.act));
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
        ord: Math.max(0, Math.min(99, Math.round(num(f?.ord)))),
        received: f?.received === 1 || f?.received === "1" ? 1 : 0,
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
    { fields: ["sec", "month", "part", "wbs", "content", "cover", "data"], files: ["f_self"] },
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
    { fields: ["payNo", "payDay", "payAmt"], files: ["f_pay"] },
  ],
  "P-15": [
    { fields: ["sec", "part", "desc", "sev"], files: ["f_find"] },
    { fields: ["owner"], files: [] },
    { fields: [], files: ["f_fix"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
    "P-14": [
    { fields: ["sec", "month", "wbs", "items", "acceptNo"], files: ["f_acc", "f_img", "f_qty"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-21": [
    { fields: ["sec", "month", "name", "n", "wbs", "acceptNo"], files: ["f_arc"] },
    { fields: ["c1", "c2", "c3", "c4"], files: [] },
  ],
  "P-10": [
    { fields: ["sec", "month", "part", "wbs", "doneDay", "main", "gen"], files: ["f_rec"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
    { fields: ["vol", "batch"], files: [] },
  ],
  "P-07": [
    { fields: ["sec", "month", "name", "wbs"], files: ["f_cert"] },
    { fields: [], files: [] },
  ],
  "P-08": [
    { fields: ["sec", "month", "part", "wbs", "seal"], files: ["f_plan"] },
    { fields: ["reportNo", "source", "org", "recorder", "confirmer"], files: ["f_rep"] },
  ],
  "P-03": [
    { fields: ["sec", "name", "danger"], files: ["f_scheme", "f_expert"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-13": [
    { fields: ["sec", "month", "kind", "wbs", "weight"], files: ["f_plan"] },
    { fields: [], files: [] },
  ],
  "P-17": [
    { fields: ["sec", "part", "reason", "rectify", "restart", "safeNo"], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-16": [
    { fields: ["sec", "month", "part", "desc", "hit", "wbs", "sev"], files: ["f_find"] },
    { fields: [], files: ["f_fix"] },
    { fields: [], files: [] },
  ],
  "P-01": [
    { fields: ["sec", "name", "plane", "schedule", "resource", "safety"], files: ["f_doc"] },
    { fields: [], files: [] },
  ],
  "P-02": [
    { fields: ["sec", "part", "drawing", "scheme", "crew", "machine", "material", "site"], files: ["f_doc"] },
    { fields: [], files: [] },
  ],
  "P-04": [
    { fields: ["sec", "part", "issue"], files: ["f_doc"] },
    { fields: ["reply"], files: [] },
    { fields: [], files: [] },
  ],
  "P-06": [
    { fields: ["sec", "part", "content", "principle"], files: ["f_doc"] },
    { fields: ["reply"], files: [] },
    { fields: [], files: [] },
  ],
  "P-11": [
    { fields: ["sec", "level", "part", "wbs", "strong"], files: ["f_doc"] },
    { fields: [], files: [] },
  ],
  "P-12": [
    { fields: ["sec", "part", "wbs", "look", "paper", "body"], files: ["f_doc"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-18": [
    { fields: ["sec", "name", "party", "result"], files: ["f_doc"] },
    { fields: ["fix", "dutyParty", "fixResult", "confirmNote"], files: [] },
  ],
  "P-19": [
    { fields: ["sec", "part", "machine", "electric", "boiler", "control", "civil", "fault"], files: ["f_doc"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-20": [
    { fields: ["sec", "part", "self"], files: ["f_doc"] },
    { fields: [], files: [] },
  ],
  "P-22": [
    { fields: ["sec", "k1", "k2", "k3", "k4", "k5", "gap"], files: ["f_doc"] },
    { fields: [], files: [] },
  ],
  "P-24": [
    { fields: ["sec", "part", "amount"], files: ["f_doc"] },
    { fields: [], files: [] },
    { fields: [], files: [] },
  ],
  "P-25": [{ fields: ["sec", "who", "cert", "unit", "scope"], files: [] }],
  "P-26": [{ fields: ["sec", "part", "planDay", "state"], files: [] }],
  "P-27": [{ fields: ["sec", "drawingNo", "ver", "receiverId"], files: [] }, { fields: [], files: [] }],
  "P-28": [{ fields: ["sec", "contract", "section", "amount"], files: [] }],
  "P-29": [{ fields: ["sec", "equip", "qty", "day"], files: [] }, { fields: [], files: [] }],
  "P-30": [{ fields: ["sec", "part", "draw", "sup", "owner", "from"], files: [] }],
  "P-31": [{ fields: ["sec", "place", "item", "result"], files: [] }, { fields: [], files: [] }],
  "P-32": [{ fields: ["sec", "part", "hour"], files: [] }, { fields: ["sign"], files: [] }, { fields: [], files: [] }],
  "P-33": [{ fields: ["sec", "part", "sign", "tail"], files: [] }],
  "P-34": [{ fields: ["sec", "item", "who", "state"], files: [] }],
  "P-35": [{ fields: ["sec", "part", "content", "contract"], files: [] }, { fields: [], files: [] }],
  "P-36": [{ fields: ["sec", "month", "meter", "note"], files: [] }],
  "P-37": [{ fields: ["sec", "equip", "docName", "from"], files: [] }],
  "P-38": [{ fields: ["sec", "equip", "qty", "user"], files: [] }],
  "P-39": [{ fields: ["sec", "caseNo", "reportNo", "org"], files: [] }],
  "P-40": [{ fields: ["sec", "caseNo", "reply", "duty"], files: [] }],
  "P-41": [{ fields: ["sec", "name", "qty"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-42": [{ fields: ["sec", "equip", "result"], files: [] }],
  "P-43": [{ fields: ["sec", "part", "result"], files: [] }],
  "P-44": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-45": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-46": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-47": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-48": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
  "P-49": [{ fields: ["sec", "name"], files: ["f_doc"] }, { fields: [], files: [] }],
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
  if (["money", "days", "amount", "done", "decl", "meas", "items", "data", "n", "weight", "gap"].includes(key)) {
    if (value === "" || value == null) return "";
    const n = Number(value);
    if (!Number.isFinite(n)) return "";
    return Math.round(n * 1000) / 1000;
  }
  if (key === "scale" || key === "std" || key === "equip") return value === "是" ? "是" : "否";
  if (key === "cause") return ["d", "c", "o", "e"].includes(value) ? value : "";
  if (key === "month") return fmtMonth(value);
  if (key === "doneDay") return fmtDay(value);
  if (key === "kind") return value === "周" ? "周" : value === "月" ? "月" : "";
  if (key === "danger") return value === "是" ? "是" : "否";
  if (key === "sev") return ["一般", "较大", "重大"].includes(value) ? value : "";
  if (key === "hit") return value === "无隐患" || value === "有隐患" ? value : "";
  if (key === "payDay") return fmtDay(value);
  if (key === "vol") {
    const text = String(value || "").trim();
    if (text === "C-03" || /^[A-H]-\d{2}-\d{4}$/.test(text)) return text;
    return "";
  }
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
  if (c.p === "P-10") return `${f.part || ""} 检验批`;
  if (c.p === "P-07") return `${f.name || ""} 材料报验`;
  if (c.p === "P-08") return `${f.part || ""} 见证取样`;
  if (c.p === "P-03") return `${f.name || ""} 施工方案`;
  if (c.p === "P-13") return `${SEC_NAME[f.sec] || ""} ${f.month || ""} ${f.kind || ""}计划`.trim();
  if (c.p === "P-17") return `${f.part || ""} 停工复工`;
  if (c.p === "P-01") return `${f.name || ""} 施工组织总设计`;
  if (c.p === "P-02") return `${f.part || ""} 开工报告`;
  if (c.p === "P-04") return `${f.part || ""} 图纸会审`;
  if (c.p === "P-06") return `${f.part || ""} 工程联系单`;
  if (c.p === "P-11") return `${f.part || ""} 分项分部验收`;
  if (c.p === "P-12") return `${f.part || ""} 单位工程验收`;
  if (c.p === "P-18") return `${f.name || ""} 开箱检验`;
  if (c.p === "P-19") return `${f.part || ""} 分部试运`;
  if (c.p === "P-20") return `${f.part || ""} 达标投产`;
  if (c.p === "P-22") return "档案专项验收";
  if (c.p === "P-24") return `${SEC_NAME[f.sec] || ""} 竣工结算`.trim();

  if (c.p === "P-25") return `${f.who || ""} 人员入场`;
  if (c.p === "P-26") return `${f.part || ""} 图纸交付`;
  if (c.p === "P-27") return `${f.drawingNo || ""} 图纸发放`;
  if (c.p === "P-28") return `${f.contract || ""} 合同`;
  if (c.p === "P-29") return `${f.equip || ""} 到货`;
  if (c.p === "P-30") return `${f.part || ""} 竣工图`;
  if (c.p === "P-31") return `${f.place || ""} 环保检查`;
  if (c.p === "P-32") return `${f.part || ""} 整套启动`;
  if (c.p === "P-33") return `${f.part || ""} 生产接收`;
  if (c.p === "P-34") return `${f.item || ""} 尾工`;
  if (c.p === "P-35") return `${f.part || ""} 现场签证`;
  if (c.p === "P-36") return `${f.month || ""} 投资统计`;
  if (c.p === "P-37") return `${f.equip || ""} 厂家资料`;
  if (c.p === "P-38") return `${f.equip || ""} 领用`;
  if (c.p === "P-39") return `${f.reportNo || ""} 检测报告`;
  if (c.p === "P-40") return `${f.caseNo || ""} 缺陷回复`;
  if (c.p === "P-41") return `${f.name || ""} 备品备件移交清单`;
  if (c.p === "P-44") return `${f.name || ""} 批复文件`;
  if (c.p === "P-45") return `${f.name || ""} 初设审查纪要`;
  if (c.p === "P-46") return `${f.name || ""} 一级网络计划`;
  if (c.p === "P-47") return `${f.name || ""} 实体移交清单`;
  if (c.p === "P-48") return `${f.name || ""} 资料移交清单`;
  if (c.p === "P-49") return `${f.name || ""} 专用工具移交清单`;
  if (c.p === "P-42") return `${f.equip || ""} 单机试转`;
  if (c.p === "P-43") return `${f.part || ""} 分系统调试`;
  return c.id || "";
}

function devPct(v) {
  const a = +v.decl;
  const b = +v.meas;
  if (!(a > 0) || v.meas === "" || v.meas == null || v.decl === "") return null;
  return Math.abs(b - a) / a * 100;
}

function isMajor(f, limit = PAY_LIMIT) {
  const money = +f.money;
  return (f.money !== "" && f.money != null && Number.isFinite(money) && Math.abs(money) > limit)
    || f.scale === "是" || f.std === "是" || f.equip === "是";
}

function isReturn(from, to) {
  return typeof to === "number" && to >= 0 && to < from;
}

const FIELD_KEYS = new Set(["dev", "attendIds", "acceptNo", "archiveNo", "progressNo", "pay", "payPhase", "changeNo", "qiNo", "voided"]);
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

function applyStep(prev, next, clock, people, actorId, roleId) {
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
    if (spec.fields.includes("month")) {
      const parsed = parseMonth(next.f?.month);
      if (!parsed || parsed.pending) {
        f.month = "";
        f.period = "";
        f.monthCheck = parsed && parsed.pending ? "待核对" : "";
        f.monthRaw = String(next.f?.month || "").slice(0, 40);
      } else {
        f.month = parsed.text;
        f.period = parsed.period;
        f.monthCheck = "ok";
        f.monthSource = "提交时填写";
      }
    }
    if (spec.fields.includes("cover")) {
      const ms = parseCover(f.cover);
      if (ms != null) {
        f.cover = formatCover(ms);
        f.coverAt = ms;
        f.coverCheck = "ok";
      }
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
  if (copy.p === "P-05" && !copy.f.changeNo) copy.f.changeNo = copy.id;
  if (copy.p === "P-23" && copy.cur === 6 && !backing) {
    copy.f.payPhase = "已批准";
    delete copy.f.pay;
  }
  if (copy.p === "P-23" && copy.cur === -1 && from === 6 && !backing) {
    copy.f.payPhase = "已批准";
    copy.f.pay = "已支付";
    copy.f.payBy = people.get(actorId) || "";
    copy.f.payAt = clock;
  }
  if (copy.p === "P-17" && prev.f?.qiNo) copy.f.qiNo = prev.f.qiNo;
  const stepRole = copy.cur >= 0 ? actorRole(copy, copy.cur) : "";
  if (!stepRole) {
    copy.holderId = "";
    copy.holderName = "";
  } else if (stepRole === roleId && actorId) {
    copy.holderId = actorId;
    copy.holderName = people.get(actorId) || "";
  } else if (stepRole !== actorRole(prev, prev.cur)) {
    copy.holderId = "";
    copy.holderName = "";
  } else {
    copy.holderId = prev.holderId || "";
    copy.holderName = prev.holderName || "";
  }
  if (prev.origin) {
    copy.origin = {
      name: String(prev.origin.name || ""),
      unit: String(prev.origin.unit || ""),
      post: String(prev.origin.post || ""),
      at: num(prev.origin.at),
    };
  }
  if (["P-41", "P-47", "P-48", "P-49"].includes(copy.p) && from === 0 && next.cur === 1) {
    const receivers = [...personRole.entries()].filter(([, role]) => role === "branch").map(([id]) => id);
    const picked = receivers.length === 1 ? receivers[0] : "";
    if (!picked || picked === actorId) {
      f.receiverId = "";
      copy.holderId = "";
      copy.holderName = "";
    } else {
      f.receiverId = picked;
      f.receiverRole = "branch";
      f.receiver = people.get(picked) || "";
      copy.holderId = picked;
      copy.holderName = people.get(picked) || "";
    }
  }
  if (copy.p === "P-27" && copy.cur === 1 && f.receiverId) {
    copy.holderId = String(f.receiverId);
    copy.holderName = people.get(copy.holderId) || "";
  }
  if (!backing && human && next.cur !== from) {
    const stamp = (copy.p === "P-09" && from === 3 && next.cur === -1)
      || (copy.p === "P-21" && from === 1 && next.cur === -1)
      || (copy.p === "P-10" && from === 3)
      || (copy.p === "P-27" && from === 0 && next.cur === 1);
    if (stamp) markReceived(copy, human);
    if (copy.p === "P-09" && from === 3 && next.cur === -1 && !String(human.cm || "").includes("计划覆盖时间")) {
      const photo = Object.values(copy.files || {}).flat().filter((file) => file?.k === "f_photo");
      const nth = photo.length ? (photo[photo.length - 1].ord || photo.length) : 1;
      human.cm = `${human.cm || ""}${human.cm ? "。" : ""}计划覆盖时间满足 24 小时。现场照片是第 ${nth} 次提交`.slice(0, 2000);
    }
  }
  if (!backing && copy.p === "P-27" && from === 0) {
    const picked = String(f.receiverId || "");
    f.receiverRole = personRole.get(picked) || "";
    f.receiver = people.get(picked) || "";
  }
  if (!backing && ((copy.p === "P-10" && next.cur === -1) || (copy.p === "P-21" && from === 0 && next.cur === 1))) {
    const code = archCode(f.wbs);
    if (code) f.vol = code;
  }
  copy.title = caseTitle(copy);
  return copy;
}

function rolePlace(roleId) {
  const text = ROLE_NAME[roleId] || "";
  const cut = text.indexOf(" · ");
  if (cut < 0) return { unit: text, post: text };
  return { unit: text.slice(0, cut), post: text.slice(cut + 3) };
}

function freshCase(next, roleId, clock, me, people) {
  const blank = {
    id: next.id, p: next.p, creator: roleId, accountId: me.id, accountName: me.display_name || "",
    f: {}, cur: 0, log: [], files: {}, created: clock - STEP_MS, stepStart: clock, esc: {}, notified: {},
  };
  const copy = applyStep(blank, next, clock, people, me.id, roleId);
  copy.creator = roleId;
  copy.accountId = me.id;
  copy.accountName = me.display_name || "";
  copy.created = Number.isFinite(+next.created) && Math.abs(+next.created - clock) < DAY_MS ? +next.created : clock - STEP_MS;
  const place = rolePlace(roleId);
  copy.origin = {
    name: String(me.display_name || "").trim(),
    unit: place.unit,
    post: place.post,
    at: copy.created,
  };
  return copy;
}

function finishedSame(cases, selfId, proc, sec, month) {
  if (!month) return [];
  return (cases || [])
    .filter((x) => x && x.id !== selfId && x.p === proc && x.cur === -1 && (x.f?.sec || "") === sec && sameMonth(x.f?.month, month))
    .sort((a, b) => String(a.id).localeCompare(String(b.id), "zh"));
}

function archiveTied(doc, scope, inspections) {
  const wbs = String(doc?.f?.wbs || "").trim();
  const ids = String(doc?.f?.acceptNo || "").split("、").map((s) => s.trim()).filter(Boolean);
  if (!wbs && !ids.length) return false;
  if (wbs && wbs === scope) return true;
  return (inspections || []).some((item) => ids.includes(item.id));
}

function closedVoucher(c) {
  return !!(c && c.cur === -1 && c.f?.voided !== "1");
}

function rememberMeteringDocs(before, copy, cases) {
  const from = before ? before.cur : 0;
  if (!copy || copy.p !== "P-23" || from !== 0 || isReturn(from, copy.cur)) return;
  const bundle = meterBundle(copy, cases);
  copy.f.acceptNo = citedIds(bundle.accept);
  copy.f.archiveNo = citedIds(bundle.archive);
  copy.f.progressNo = citedIds(bundle.progress);
  copy.f.safetyNo = citedIds(bundle.safety);
}

function explainMeter(c, cases) {
  return explainMeterRule(c, cases);
}

function takeNum(prefix, seq, cases) {
  let n = seq;
  let id = "";
  do {
    n += 1;
    id = `${prefix}-B-${n}`;
  } while ((cases || []).some((c) => c.id === id));
  return { id, seq: n };
}

function copiedFiles(source) {
  const list = Object.values(source?.files || {}).flat().filter((file) => file && file.n);
  if (!list.length) return {};
  return { 0: list.map((file, index) => ({ ...file, ord: file.ord || index + 1, received: 0 })) };
}

function latestFile(c) {
  const list = Object.values(c?.files || {}).flat().filter((file) => file && file.n);
  if (!list.length) return null;
  return list.reduce((best, file) => ((file.ord || 0) >= (best.ord || 0) ? file : best));
}

function markReceived(c, entry) {
  const file = latestFile(c);
  if (!file) return;
  file.received = 1;
  const ord = file.ord || 1;
  entry.receivedName = String(file.n).slice(0, 120);
  entry.receivedOrd = ord;
  const line = `收到的是：${entry.receivedName}，第 ${ord} 次提交`;
  if (!String(entry.cm || "").includes("收到的是")) entry.cm = `${entry.cm || ""}${entry.cm ? "。" : ""}${line}`.slice(0, 2000);
}

function taskCase(id, proc, creator, holder, clock, fields, cur, log, files) {
  const c = {
    id,
    p: proc,
    creator,
    accountId: holder?.id || "",
    accountName: holder?.display_name || "",
    holderId: holder?.id || "",
    holderName: holder?.display_name || "",
    f: fields,
    cur,
    log,
    files: files || {},
    created: clock,
    stepStart: clock,
    esc: {},
    notified: {},
    title: "",
  };
  c.title = caseTitle(c);
  return c;
}

async function attachLinks(q, prevCases, kept, clock, seq, me) {
  const prevById = new Map((prevCases || []).map((c) => [c.id, c]));
  const all = kept.slice();
  let nextSeq = seq;
  for (const next of kept) {
    const prev = prevById.get(next.id);
    if (!prev) continue;
    if (next.p === "P-09" && prev.cur === 3 && next.cur === -1 && next.f?.voided !== "1") {
      if (all.some((x) => x.p === "P-21" && x.f?.acceptNo === next.id)) continue;
      const who = await accountForRole(q, "sec_doc");
      const issued = takeNum("GD", nextSeq, all);
      nextSeq = issued.seq;
      const code = archCode(next.f?.wbs);
      all.unshift(taskCase(issued.id, "P-21", "sec_doc", who, clock, {
        sec: next.f?.sec || "B",
        month: next.f?.month || "",
        name: "隐蔽工程验收记录",
        n: 1,
        wbs: next.f?.wbs || "",
        part: next.f?.part || "",
        acceptNo: next.id,
        vol: code,
        output: "隐蔽工程验收记录",
      }, 0, [{
        s: 0, role: "system", act: "签认后生成归档任务", cm: `来源 ${next.id}。文件用验收单上已经提交的记录。案卷 ${code || "还没有档案码"}。`, t: clock, sys: 1,
      }], copiedFiles(next)));
    }
    if (next.p === "P-15" && prev.cur === 1 && next.cur >= 2 && next.f?.sev === "重大") {
      if (all.some((x) => x.p === "P-17" && x.f?.qiNo === next.id && x.f?.voided !== "1")) continue;
      const who = await accountForRole(q, "sup_chief");
      const issued = takeNum("TG", nextSeq, all);
      nextSeq = issued.seq;
      all.unshift(taskCase(issued.id, "P-17", "sup_eng", who, clock, {
        sec: next.f?.sec || "B",
        part: next.f?.part || "",
        reason: next.f?.desc || "重大质量问题",
        rectify: "停工整改",
        restart: "复查合格后复工",
        qiNo: next.id,
      }, 1, [{
        s: 0, role: "system", act: "重大问题须停工", cm: `质量问题 ${next.id} 已派单，请总监理工程师批准停工。`, t: clock, sys: 1,
      }]));
    }
  }
  return { cases: all, seq: nextSeq };
}

function pre4Missing(c, cases) {
  return explainMeter(c, cases) ? ["未齐"] : [];
}

function matchScope(level, wbs) {
  const text = String(wbs || "").trim();
  if (level === "分项") return knownWbs(text) ? text : "";
  if (level === "分部" && /^\d{2}-\d{2}-\d{2}-\d{2}$/.test(text) && DIVISION.some((row) => row.wbs.startsWith(`${text}-`))) return text;
  if (level === "单位" && /^\d{2}-\d{2}-\d{2}$/.test(text) && DIVISION.some((row) => row.wbs.startsWith(`${text}-`))) return text;
  return "";
}

function inScope(wbs, prefix) {
  const text = String(wbs || "");
  return WBS_RE.test(prefix) ? text === prefix : text.startsWith(`${prefix}-`);
}

function openDoc(cases, proc, pred) {
  return (cases || []).some((item) => item && item.p === proc && item.cur !== -1 && item.f?.voided !== "1" && pred(item));
}

function closedDoc(cases, proc, pred) {
  return (cases || []).some((item) => item && item.p === proc && closedVoucher(item) && pred(item));
}

function allSet(fields, key, expect) {
  return key.every((name) => fields?.[name]) && key.some((name) => fields[name] !== expect);
}

function hasNamedFile(doc, step, key) {
  const bucket = (doc?.files || {})[String(step)] || [];
  return bucket.some((file) => file && file.k === key && (file.url || file.text));
}

function ruleBreak(before, after, me, cases, people, auth) {
  const limit = normalizeAuth(auth).limitWan;
  const from = before ? before.cur : 0;
  const p = after.p;
  const backing = isReturn(from, after.cur);

  if (from === 0 && !backing && p === "P-01") after.f.submitPost = me.role_id === "gc_tech" ? "总包技术负责人编制并提交" : "总包项目经理代提交";
  if (from === 0 && !backing && p === "P-13") after.f.submitPost = me.role_id === "gc_build" ? "总包施工经理编制并提交" : "总包项目经理代提交";
  if (from === 0 && !backing && (p === "P-19" || p === "P-32")) after.f.submitPost = me.role_id === "gc_build" ? "总包施工经理提交" : "总包项目经理代提交";
  if (p === "P-04" && from === 2 && !backing && before && before.accountId && before.accountId === me.id) return "图纸会审的提交和确认不能是同一个人。请由工程管理部负责人确认。";
  if (p === "P-18" && from === 1 && !backing && before && before.accountId && before.accountId === me.id) return "开箱的提交和确认不能是同一个人。请由物资部负责人确认。";
  if (p === "P-29" && from === 1 && !backing && before && before.accountId && before.accountId === me.id) return "到货的登记和确认不能是同一个人。";
  if (p === "P-08" && from === 1 && !backing) {
    if (after.f?.source !== "在线协办" && after.f?.source !== "平台外代录") return "检测报告要写明来源：在线协办或平台外代录。";
    if (!String(after.f?.org || "").trim() || !String(after.f?.recorder || "").trim() || !String(after.f?.confirmer || "").trim()) return "请写检测机构、代录岗位和确认人。";
  }
  if (p === "P-18" && from === 1 && !backing && (before.f?.result === "限期处理" || before.f?.result === "退货")) {
    if (!String(after.f?.dutyParty || "").trim() || !String(after.f?.fixResult || "").trim() || !String(after.f?.confirmNote || "").trim()) return "有缺陷时要写责任方、处理结果和确认记录。";
  }
  if (p === "P-16" && from === 2 && !backing && after.f?.sev === "重大") {
    const stop = (cases || []).find((x) => x.p === "P-17" && x.f?.safeNo === after.id && closedVoucher(x));
    if (!stop) return "重大隐患要先办结停工复工，并在停工单上写这张隐患的单号。";
  }
  if (from === 0 && !backing && after.f?.wbs && WBS_RE.test(String(after.f.wbs))) {
    if (codeProblem(after.f.wbs)) return codeProblem(after.f.wbs);
    const row = codeRow(after.f.wbs);
    if (row && row.sec && after.f.sec && row.sec !== after.f.sec) return `部位 ${after.f.wbs} 属于 ${row.sec} 标，和这张单的标段对不上。`;
  }
  if (p === "P-05" && from === 2) {
    if (backing) return "这一步不能退回，要先分一般还是重大。";
    const f = after.f || {};
    if (f.money === "" || f.money == null || f.days === "" || f.days == null || !f.scale || !f.std || !f.equip) {
      return "请先填增减投资、里程碑天数，并选择是否涉及规模、标准、主要设备。";
    }
    if (isMajor(f, limit) && after.cur !== 4) return "已达到重大变更标准，只能报总经理办公会。";
    if (!isMajor(f, limit) && after.cur !== 3) return "未达到重大变更标准，不能报总经理办公会。";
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
    if (!month) {
      if (after.f?.monthCheck === "待核对") return `计量月份「${after.f.monthRaw || ""}」缺年份，待核对。请写成 2026-12。缺年份的记录不能当作计量凭证。`;
      return "计量月份请写成 2026-12。必须带年份。";
    }
    if (!(+after.f?.done > 0)) return "请填写本期已完产值。";
    if (+after.f.amount > +after.f.done * 1.1) return "申报金额超过已完产值 10%，请改小后再交。";
    if (!WBS_RE.test(String(after.f?.scope || ""))) return "计量部位要写成六段数字，例如 01-03-02-04-005-002。";
    const why = explainMeter(after, cases);
    if (why) return why;
  }
  if (p === "P-23" && from >= 2 && !backing) {
    const why = explainMeter(after, cases);
    if (why) return why;
  }
  if (p === "P-14" && from === 0 && !backing) {
    if (!WBS_RE.test(String(after.f?.wbs || ""))) return "形象进度的部位要写成六段数字，例如 01-03-02-04-005-002。";
    if (codeProblem(after.f?.wbs)) return codeProblem(after.f?.wbs);
    const scopeRow = codeRow(after.f?.wbs);
    if (scopeRow && scopeRow.sec && after.f?.sec && scopeRow.sec !== after.f.sec) return `部位 ${after.f.wbs} 属于 ${scopeRow.sec} 标，和这张单的标段对不上。`;
    if (!knownWbs(after.f?.wbs)) return `部位 ${after.f?.wbs || ""} 不在验评划分里。请改成划分表中的编码。`;
    const cited = String(after.f?.acceptNo || "").trim();
    const hit = (cases || []).find((x) => x.id === cited && (x.p === "P-09" || x.p === "P-10") && closedVoucher(x) && (x.f?.sec || "") === (after.f?.sec || ""));
    if (!hit) return "形象进度要挂一张已办结、未作废的隐蔽验收或检验批。请先去办结，再把单号填在这里。";
    if (!sameMonth(hit.f?.month, after.f?.month)) return `验收单 ${hit.id} 的月份和这份形象进度对不上。请填同一月份的单号。`;
    if (String(hit.f?.wbs || "") !== String(after.f?.wbs || "")) return `验收单 ${hit.id} 的部位和这份形象进度对不上。请填同一部位的单号。`;
  }
  if (p === "P-10" && from === 1 && !backing) {
    const wbs = after.f?.wbs || "";
    const mat = (cases || []).some((x) => x.p === "P-07" && closedVoucher(x) && x.f?.wbs === wbs);
    const sam = (cases || []).some((x) => x.p === "P-08" && closedVoucher(x) && x.f?.wbs === wbs);
    if (!mat || !sam) {
      const miss = [];
      if (!mat) miss.push("材料报验");
      if (!sam) miss.push("见证取样");
      return `检验批复核前要有同一部位已办结的${miss.join("和")}。请先去办完。`;
    }
  }
  if (p === "P-10" && from === 4 && !backing) {
    const code = archCode(after.f?.wbs);
    if (!code) return "还没有档案码";
    after.f.vol = code;
    const row = codeRow(after.f?.wbs);
    const batch = String(after.f?.batch || "").replace(/^检验批\s*/, "");
    if (row && row.batchNo && batch && batch !== row.batchNo) return `${row.short || row.part} 的检验批号要写成 ${row.batchNo}${row.eval ? `，对应验评码 ${row.eval}` : ""}。`;
  }
  if (p === "P-21" && from === 0 && !backing && after.f?.acceptNo && !archCode(after.f?.wbs)) return "还没有档案码";
  if (p === "P-21" && from === 1 && !backing) {
    const words = [["c1", "完整"], ["c2", "准确"], ["c3", "系统"], ["c4", "规范"]];
    const miss = words.filter(([key]) => after.f?.[key] !== "1").map(([, name]) => name);
    if (miss.length) return `未勾：${miss.join("、")}`;
  }
  if (p === "P-27" && from === 0 && !backing) {
    const receiverId = String(after.f?.receiverId || "");
    const receiverRole = String(personRole.get(receiverId) || "");
    if (!receiverId || !receiverRole) return "接收人要选已有账号";
    after.f.receiverRole = receiverRole;
    after.f.receiver = people.get(receiverId) || "";
    after.holderId = receiverId;
    after.holderName = people.get(receiverId) || "";
  }
  if (p === "P-10" && from === 3 && !backing) {
    const day = fmtDay(after.f?.doneDay);
    if (!day) return "完工日期请写成 2026年12月8日。";
    const m = day.match(/(\d+)年(\d+)月(\d+)日/);
    const done = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const now = new Date(num(after.stepStart) + 8 * 3600000);
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (done > today) return "签认要晚于完工日期。请改完工日期，或等完工之后再签。";
  }
  if (p === "P-03" && from === 0 && !backing && after.f?.danger === "是") {
    const files = ((after.files || {})["0"] || []);
    if (!files.some((f) => f.k === "f_expert")) return "危大方案要附专家论证文件。";
  }
  if (p === "P-13" && from === 0 && !backing && Number(after.f?.weight) !== 100) return "权重合计要等于 100。";
  if (p === "P-15" && from === 4 && !backing && after.f?.sev === "重大") {
    const stop = (cases || []).find((x) => x.p === "P-17" && x.f?.qiNo === after.id && closedVoucher(x));
    if (!stop) return "重大问题要等停工复工办结后才能关闭。请到停工与复工办完。";
  }
  if (p === "P-09" && !backing && (from === 0 || from === 1)) {
    if (codeProblem(after.f?.wbs)) return codeProblem(after.f?.wbs);
    if (!knownWbs(after.f?.wbs)) return `部位 ${after.f?.wbs || ""} 不在验评划分里。请改成划分表中的编码。对不上划分表时不能复核通过。`;
    if (from === 0) {
      const why = coverError(after.f?.cover, after.stepStart);
      if (why) return why;
    }
  }
  if (p === "P-16" && from === 0 && !backing) {
    if (after.f?.hit === "无隐患" && after.cur !== -1) return "无隐患只能直接办结。";
    if (after.f?.hit === "有隐患" && after.cur !== 1) return "有隐患要交给施工标段项目经理整改。";
    if (after.f?.wbs && codeProblem(after.f.wbs)) return codeProblem(after.f.wbs);
    if (after.f?.wbs && !knownWbs(after.f.wbs)) return `部位 ${after.f.wbs} 不在验评划分里。请改成划分表中的编码，或把部位留空表示整个标段。`;
  }
  if (p === "P-23" && from === 2 && !backing) {
    const why = devError(after.f?.decl, after.f?.meas);
    if (why) return why;
  }
  if (p === "P-23" && from === 4 && !backing) {
    const decision = limitDecision(before.f?.amount, auth);
    if (decision.over && after.cur !== 5) return `${decision.text}，须报分管领导。`;
    if (!decision.over && after.cur !== 6) return `${decision.text}，无需上报。`;
  }
  if (p === "P-01" && from === 0 && !backing && allSet(after.f, ["plane", "schedule", "resource", "safety"], "已列入")) {
    return "总平面、总进度、资源配置、安全文明措施都要列入。";
  }
  if (p === "P-02" && from === 0 && !backing && allSet(after.f, ["drawing", "scheme", "crew", "machine", "material", "site"], "已具备")) {
    return "图纸、方案、人员、机械、材料、场地都要具备。";
  }
  if (p === "P-04" && from === 1 && !backing && !String(after.f?.reply || "").trim()) return "请逐条填写答复。";
  if (p === "P-06" && from === 0 && !backing && after.f?.principle === "是") return "涉及设计原则的，不能作为工程联系单办结。";
  if (p === "P-06" && from === 1 && !backing && !String(after.f?.reply || "").trim()) return "请填写答复。";
  if (p === "P-11" && from === 0 && !backing) {
    const level = after.f?.level;
    if (level && level !== "分项" && level !== "分部") return "请选择分项或分部。";
    if (level === "分项" || level === "分部") {
      const prefix = matchScope(level, after.f?.wbs);
      if (!prefix) return level === "分项" ? "分项部位不在验评划分里。" : "分部编码不在验评划分里。";
      const hit = (item) => inScope(item.f?.wbs, prefix);
      if (openDoc(cases, "P-10", hit)) return "这一范围内还有未办结的检验批。";
      if (!closedDoc(cases, "P-10", hit)) return "这一范围内还没有已办结的检验批。";
      if (after.f?.strong && after.f.strong !== "已完成") return "强条检查还没完成。";
    }
  }
  if (p === "P-12" && from === 0 && !backing) {
    const prefix = matchScope("单位", after.f?.wbs);
    if (after.f?.wbs && !prefix) return "单位工程编码不在验评划分里。";
    if (prefix) {
      const hit = (item) => inScope(item.f?.wbs, prefix);
      if (openDoc(cases, "P-11", hit)) return "这一单位工程还有未办结的分项或分部验收。";
      if (!closedDoc(cases, "P-11", hit)) return "这一单位工程还没有已办结的分项或分部验收。";
    }
    if (allSet(after.f, ["look", "paper", "body"], "合格")) return "观感、资料、实体抽检都要合格。";
  }
  if (p === "P-18" && from === 0 && !backing && after.f?.result && !["合格", "限期处理", "退货"].includes(after.f.result)) {
    return "结论只能是合格、限期处理或退货。";
  }
  if (p === "P-18" && from === 1 && !backing && before.f?.result === "限期处理" && !String(after.f?.fix || "").trim()) {
    return "限期处理的缺陷还没关闭。";
  }
  if (p === "P-19" && from === 0 && !backing) {
    if (allSet(after.f, ["machine", "electric", "boiler", "control", "civil"], "已确认")) return "机、电、炉、热控、土建都要确认。";
    if (after.f?.fault === "有") return "还有未处理的异常，不能进入签认。";
  }
  if (p === "P-20" && from === 0 && !backing && openDoc(cases, "P-15", () => true)) return "还有未关闭的质量问题，不能申报。";
  if (p === "P-22" && from === 0 && !backing) {
    const gap = archiveGap(cases);
    after.f.gap = gap.n;
    if (gap.n !== 0) {
      const names = gap.items.filter((item) => item.result === "未核对").map((item) => item.name).join("、");
      return `${gap.line}未核对：${names}。缺项数是 ${gap.n}。`;
    }
  }
  const namedDoc = { "P-41": "备品备件移交清单", "P-44": "批复文件", "P-45": "初设审查纪要", "P-46": "一级网络计划", "P-47": "实体移交清单", "P-48": "资料移交清单", "P-49": "专用工具移交清单" };
  if (namedDoc[p] && from === 0 && !backing) {
    if (!String(after.f?.name || "").trim()) return "请填写名称。";
    const attached = Object.values(after.files || {}).flat();
    if (!attached.some((file) => file && file.k === "f_doc" && file.url)) return `请附上${namedDoc[p]}。`;
  }
  if (["P-41", "P-47", "P-48", "P-49"].includes(p) && from === 0 && !backing && after.cur === 1) {
    if (!after.f?.receiverId) return "接收人待分派，不能提交。";
    if (after.f.receiverId === me.id) return "接收签收不能由提交人办理。";
  }
  if (["P-41", "P-47", "P-48", "P-49"].includes(p) && from === 1 && !backing) {
    if (me.role_id !== "branch") return "这一步由分公司的指定人员签收。";
    if (before?.accountId && before.accountId === me.id) return "接收签收不能由提交人办理。";
    if (!before?.holderId || before.holderId !== me.id) return "接收人待分派，不能签收。";
  }
  if (p === "P-24" && from === 0 && !backing) {
    if (after.f?.amount !== "" && after.f?.amount != null && !(+after.f.amount > 0)) return "请填写结算金额。";
    const sec = after.f?.sec || "";
    const same = (item) => (item.f?.sec || "") === sec;
    if (sec && openDoc(cases, "P-05", same)) return "这一标段还有未办结的设计变更。";
    if (sec && openDoc(cases, "P-21", same)) return "这一标段还有未办结的过程归档。";
    if (sec && !closedDoc(cases, "P-21", same)) return "这一标段还没有已办结的过程归档。";
  }
  if (p === "P-24" && from === 1 && !backing) {
    const decision = limitDecision(before.f?.amount, auth);
    if (decision.over && after.cur !== 2) return `${decision.text}，须报分管领导。`;
    if (!decision.over && after.cur !== -1) return `${decision.text}，由计划合同部办结。`;
  }
  if (p === "P-23" && from === 6 && !backing) {
    if (!fmtDay(after.f?.payDay)) return "支付日期请写成 2026年12月8日。";
    const payDay = dayStamp(after.f.payDay);
    const today = beijingDayStart(after.stepStart);
    if (payDay != null && today != null && payDay > today) return "支付日期不能晚于业务时间的当天。请改支付日期。";
    if (!(+after.f?.payAmt > 0)) return "请填写实付金额。";
    if (+after.f.payAmt > +before.f?.amount) return `实付 ${after.f.payAmt} 万元超过批准金额 ${before.f.amount} 万元。请改小后再登记。`;
    const dup = duplicatePay(cases, after.id, after.f?.payNo);
    if (dup) return `凭证号 ${after.f.payNo} 已经记在 ${dup.id} 上，不会重复记账。`;
    if (!(((after.files || {})[String(from)] || []).length)) return "请上传支付凭证。pdf 或图片都可以。";
  }
  if (!backing) {
    const spec = (STEP_WRITE[p] || [])[from] || { fields: [], files: [] };
    if (spec.fields.includes("month") && !after.f?.month) {
      if (after.f?.monthCheck === "待核对") return `月份「${after.f.monthRaw || ""}」缺年份，待核对。请写成 2026-12。只写月份的记录不能提交。`;
      return "月份请写成 2026-12。必须带年份。";
    }
    const optional = p === "P-21" ? new Set(["wbs", "acceptNo", "c1", "c2", "c3", "c4"]) : p === "P-16" ? new Set(["wbs"]) : new Set();
    if (p === "P-22") ["k1", "k2", "k3", "k4", "k5", "gap"].forEach((key) => optional.add(key));
    if (p === "P-18") ["fix", "dutyParty", "fixResult", "confirmNote"].forEach((k) => optional.add(k));
    if (p === "P-16") optional.add("sev");
    if (p === "P-17") optional.add("safeNo");
    if (p === "P-33") optional.add("tail");
    for (const key of spec.fields) {
      if (key === "sec" || key === "attend" || optional.has(key)) continue;
      if (after.f?.[key] === "" || after.f?.[key] == null) return "这一步要填的内容还没写全。";
    }
    if (from === 0 && ["P-01", "P-02", "P-04", "P-06", "P-11", "P-12", "P-18", "P-19", "P-20", "P-24"].includes(p) && !hasNamedFile(after, 0, "f_doc")) {
      return "请上传文件。";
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

function handlesCase(c, me) {
  if (!c || !me) return false;
  if (c.holderId) return c.holderId === me.id;
  if (c.accountId && c.accountId === me.id) return true;
  return c.cur >= 0 && actorRole(c, c.cur) === me.role_id;
}

function flowParty(flow) {
  const roles = new Set(flow.starter);
  for (const step of flow.steps) {
    if (!step || step.role === "system" || step.role === "starter") continue;
    if (step.role === "starterSec") {
      let added = false;
      for (const id of flow.starter) {
        if (String(id).startsWith("sec_")) {
          roles.add(id);
          added = true;
        }
      }
      if (!added) roles.add("sec_tech");
      continue;
    }
    roles.add(step.role);
  }
  return roles;
}

function stepIsThisPost(step, flow, roleId) {
  if (!step || !roleId) return false;
  if (step.role === "starter") return flow.starter.includes(roleId);
  if (step.role === "starterSec") {
    if (String(roleId).startsWith("sec_") && flow.starter.some((id) => String(id).startsWith("sec_"))) return flow.starter.includes(roleId);
    return roleId === "sec_tech";
  }
  return step.role === roleId;
}

function rolesForWork(roleId) {
  const roles = new Set();
  if (!roleId) return roles;
  for (const [proc, steps] of Object.entries(STEP_WRITE)) {
    const flow = FLOW[proc];
    if (!flow) continue;
    steps.forEach((spec, index) => {
      if (!spec.fields?.includes("attend")) return;
      if (!stepIsThisPost(flow.steps[index], flow, roleId)) return;
      for (const id of flowParty(flow)) roles.add(id);
    });
  }
  return roles;
}

function peopleFor(me, rows) {
  const extra = rolesForWork(me.role_id);
  return rows.filter((row) => row.id === me.id || row.role_id === me.role_id || extra.has(row.role_id));
}

function acceptState(prevState, cases, clock, seq, me, people) {
  const real = prevState.clockKind === "real";
  const useClock = real ? Date.now() : clock;
  const auth = prevState.auth;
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
    if (prev.p === "P-23" && prev.cur === -1 && prev.f?.pay === "已支付" && kind === "business") {
      return deny("这张计量已经登记过支付，不会重复记账。");
    }
    if (kind === "business") {
      if (!legalStep(prev, next, roleId)) return deny();
      business.push(next.id);
    }
  }
  if (business.length + created.length > 1) return deny();
  const delta = clock - num(prevState.clock);
  const seqDelta = seq - num(prevState.seq);
  const stepping = business.length + created.length === 1;
  const forwardDelta = !stepping && delta > 0;
  const quiet = !stepping && delta === 0;
  if (!real && forwardDelta && !asBool(me.is_admin)) return deny("只有管账号的人能快进演练时间");
  if (!real && forwardDelta && (delta % STEP_MS !== 0 || delta > 400 * DAY_MS)) return deny("演练时间只能按分钟往前拨。");
  if (!real && !stepping && !forwardDelta && !quiet) return deny();
  if (!real && stepping && delta !== STEP_MS) return deny();
  if (stepping && seqDelta !== created.length) return deny();
  if (!stepping && seqDelta !== 0) return deny();
  const mapped = [];
  for (const next of cases) {
    const prev = prevById.get(next.id);
    if (!prev) {
      const copy = freshCase(next, roleId, useClock, me, people);
      if (!copy.timeSource) copy.timeSource = real ? "北京时间" : "演练时钟";
      rememberMeteringDocs(null, copy, prevCases);
      const why = ruleBreak(null, copy, me, prevCases.concat(copy), people, auth);
      if (why) return deny(why);
      mapped.push(copy);
      continue;
    }
    if (!business.includes(next.id)) {
      mapped.push(prev);
      continue;
    }
    if (prev.holderId && prev.holderId !== me.id) return deny("这张单已交给同岗位的另一位，请让对方办理");
    const copy = applyStep(prev, next, useClock, people, me.id, roleId);
    if (!copy.timeSource) copy.timeSource = prev.timeSource || (real ? "北京时间" : "演练时钟");
    rememberMeteringDocs(prev, copy, prevCases);
    const why = ruleBreak(prev, copy, me, prevCases, people, auth);
    if (why) return deny(why);
    mapped.push(copy);
  }
  const mappedById = new Map(mapped.map((c) => [c.id, c]));
  const merged = mapped.filter((c) => !prevById.has(c.id));
  for (const prev of prevCases) merged.push(mappedById.get(prev.id) || prev);
  return { ok: true, cases: merged, clock: useClock };
}

const ROLE_NAME = {
  owner_eng: "工程部", owner_leader: "分管领导", gm_office: "综合办",
  owner_inv: "投发部门", kean: "科安部", risk: "风险部", owner_fin: "财务部", capital: "资本部", purchase: "采购部",
  strategy: "战略部", market: "营销部", hr: "人力部", digital: "数科部", audit: "审计部", branch: "分公司",
  init_body: "立项决策机构", startup_body: "工程启动决策机构", handover_body: "移交生产决策机构", board: "总办会", gm: "总经理", pmo: "项目部",
  owner_qs: "业主 · 安全质量部", owner_plan: "业主 · 计划合同部", owner_mat: "业主 · 物资部（负责人）", owner_arch: "业主 · 综合档案室",
  sup_eng: "监理 · 专业监理工程师", sup_dep: "监理 · 总监理工程师代表", sup_chief: "监理 · 总监理工程师",
  gc_q: "总包 · 质量负责人", gc_pm: "总包 · 项目经理", gc_tech: "总包 · 技术负责人", gc_build: "总包 · 施工经理", sec_q: "施工标段 · 质检员", sec_tech: "施工标段 · 技术负责人",
  sec_pm: "施工标段 · 项目经理", sec_doc: "施工标段 · 资料员", sec_safe: "施工标段 · 安全员", owner_spec: "业主 · 工程部专业工程师", mat_clerk: "业主 · 物资经办",   lab: "检测机构",   design: "设计院 · 专业工代", comm: "调试单位", vendor: "设备厂家", platform_admin: "管理员",
};
const PLAN_SECS = new Set(["A", "B", "C", "D"]);

function canSeePlan(me, sec) {
  if (String(me.role_id || "").startsWith("sec_")) return sec === "B";
  return true;
}

function canWritePlan(me) {
  return asBool(me.is_admin) || ["owner_eng", "owner_plan", "owner_leader"].includes(me.role_id);
}

function canApprovePlan(me) {
  return asBool(me.is_admin) || me.role_id === "owner_leader";
}

function planStamp(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function cleanPlanNodes(raw) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 40) return null;
  const nodes = [];
  for (const item of raw) {
    const stage = String(item?.stage || "").trim().slice(0, 40);
    const node = String(item?.node || "").trim().slice(0, 80);
    const approved = String(item?.approved || "").trim();
    const forecast = String(item?.forecast || "").trim();
    const actual = String(item?.actual || "").trim();
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!stage || !node) return null;
    if ((approved && !day.test(approved)) || (forecast && !day.test(forecast)) || (actual && !day.test(actual))) return null;
    nodes.push({ stage, node, approved, forecast, actual });
  }
  return nodes;
}

function planView(row) {
  return {
    id: row.id,
    project: row.project,
    unit: row.unit,
    sec: row.sec,
    version: row.version,
    status: row.status,
    nodes: parseJson(row.nodes) || [],
    submittedName: row.submitted_name || "",
    submittedAt: planStamp(row.submitted_at),
    approvedName: row.approved_name || "",
    approvedAt: planStamp(row.approved_at),
  };
}

async function plansFor(me) {
  const rows = await sql("select * from milestone_plans order by created_at asc");
  const groups = new Map();
  for (const row of rows) {
    if (!canSeePlan(me, row.sec)) continue;
    const key = `${row.unit}\t${row.sec}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(planView(row));
  }
  return [...groups.values()].map((versions) => {
    const approved = versions.filter((item) => item.status === "已批准").sort((a, b) => String(b.approvedAt).localeCompare(String(a.approvedAt)));
    const pending = versions.filter((item) => item.status === "待批准").sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
    const first = versions[0];
    return {
      key: `${first.unit}|${first.sec}`,
      project: first.project,
      unit: first.unit,
      sec: first.sec,
      effective: approved[0] || null,
      pending: pending[0] || null,
      versions,
    };
  });
}

const STEP_META = {
  "P-09": [{ name: "自检合格，发起报验", limitH: 0 }, { name: "总包复核", limitH: 4 }, { name: "监理到现场查验", limitH: 24 }, { name: "签认或退回", limitH: 0 }, { name: "归档", limitH: 48 }],
  "P-05": [{ name: "提出变更申请", limitH: 0 }, { name: "设计院技术评审", limitH: 120 }, { name: "费用与工期评估", limitH: 72 }, { name: "批准（一般变更）", limitH: 120 }, { name: "录入办公会纪要", limitH: 120 }, { name: "出图与发放", limitH: 168 }, { name: "按变更实施", limitH: 0 }, { name: "监理确认实施", limitH: 0 }, { name: "归档与结算挂接", limitH: 120 }],
  "P-23": [{ name: "申报计量", limitH: 0 }, { name: "系统复核四个前提", limitH: 0 }, { name: "核实工程量", limitH: 72 }, { name: "监理审核", limitH: 48 }, { name: "业主批准", limitH: 120 }, { name: "分管领导批准（超限额）", limitH: 120 }, { name: "登记支付结果", limitH: 0 }],
  "P-16": [{ name: "登记排查", limitH: 0 }, { name: "整改并回复", limitH: 72 }, { name: "复查关闭", limitH: 48 }],
  "P-15": [{ name: "发现并登记", limitH: 0 }, { name: "派单", limitH: 24 }, { name: "整改并回复", limitH: 0 }, { name: "复查", limitH: 48 }, { name: "关闭", limitH: 0 }],
  "P-14": [{ name: "填报形象进度", limitH: 0 }, { name: "监理审核", limitH: 72 }, { name: "业主确认", limitH: 48 }],
  "P-21": [{ name: "上传文件", limitH: 0 }, { name: "档案室审核", limitH: 72 }],
  "P-01": [{ name: "上报施工组织总设计", limitH: 0 }, { name: "总监理工程师批准", limitH: 168 }],
  "P-02": [{ name: "上报开工报告", limitH: 0 }, { name: "总监理工程师批准", limitH: 120 }],
  "P-04": [{ name: "登记会审问题", limitH: 0 }, { name: "设计院逐条答复", limitH: 240 }, { name: "确认会审纪要", limitH: 0 }],
  "P-06": [{ name: "提出联系单", limitH: 0 }, { name: "设计院答复", limitH: 120 }, { name: "工程部确认", limitH: 0 }],
  "P-11": [{ name: "报验", limitH: 0 }, { name: "总监代表验收", limitH: 120 }],
  "P-12": [{ name: "申请验收", limitH: 0 }, { name: "总监理工程师签署", limitH: 240 }, { name: "分管领导批准", limitH: 0 }],
  "P-18": [{ name: "登记开箱检验", limitH: 0 }, { name: "确认结论", limitH: 72 }],
  "P-19": [{ name: "确认试运条件", limitH: 0 }, { name: "调试单位签认", limitH: 0 }, { name: "总监代表批准", limitH: 0 }],
  "P-20": [{ name: "提交自查", limitH: 0 }, { name: "批准申报", limitH: 0 }],
  "P-22": [{ name: "提交核对表", limitH: 0 }, { name: "分管领导批准", limitH: 0 }],
  "P-24": [{ name: "申报结算", limitH: 0 }, { name: "计划合同部审核", limitH: 0 }, { name: "分管领导批准", limitH: 0 }],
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
  if (next.p === "P-27" && next.cur === 1) {
    const who = actorRole(next, next.cur);
    pushNotice(list, who, `发放：${next.f?.drawingNo || ""}，版本 ${next.f?.ver || ""}，状态发放。${title}`, next, t, { kind: "next" });
    return;
  }
  if (next.cur === -1) {
    const got = (next.log || []).slice(prev ? (prev.log || []).length : 0).find((entry) => entry && String(entry.cm || "").includes("收到的是"));
    const tail = got ? String(got.cm).split("。").find((bit) => bit.includes("收到的是")) : "";
    pushNotice(list, next.creator, `已办结：${title}${tail ? "。" + tail : ""}`, next, t, { kind: "done" });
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
    const whoId = actorRole(c, c.cur);
    const stepName = (STEP_META[c.p] || [])[c.cur]?.name || "";
    if (sd && dueStatus(clock, sd) === "刚好截止" && !c.notified[`at:${c.cur}:${sd}`]) {
      c.notified[`at:${c.cur}:${sd}`] = 1;
      pushNotice(list, whoId, `刚好到截止：${c.title || c.id}，「${stepName}」仍在期限内`, c, clock, { kind: "time", lvl: "蓝" });
      c.log.push({ s: c.cur, role: "system", act: "刚好到截止", cm: `「${stepName}」刚好到截止，仍在期限内`, t: clock, sys: 1 });
    }
    if (sd && dueStatus(clock, sd) === "已超期" && !c.notified[key]) {
      c.notified[key] = 1;
      pushNotice(list, whoId, `已超期：${c.title || c.id}，「${stepName}」超了 ${overText(clock - sd)}`, c, clock, { kind: "time", lvl: "蓝" });
      c.log.push({ s: c.cur, role: "system", act: "超时提醒", cm: `已超期，超了 ${overText(clock - sd)}，已提醒 ${ROLE_NAME[whoId] || whoId}`, t: clock, sys: 1 });
    }
    const due = deadline(c);
    if (c.p === "P-15" && due && due >= PLAUSIBLE_CLOCK && c.cur >= 2) {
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
    clockKind: state.clockKind === "real" ? "real" : "drill",
    auth: {
      limitWan: state.auth?.limitWan || 2000,
      kind: state.auth?.kind === "批准" ? "批准" : "演示",
      basis: state.auth?.basis || "",
    },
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
  if (req.method === "GET" && path === "/assets/login-loop.mp4") {
    const buf = await readFile(new URL("./assets/login-loop.mp4", import.meta.url));
    const total = buf.length;
    const range = String(req.headers.range || "");
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      let start;
      let end;
      if (match[1] === "") {
        const suffix = Number(match[2]);
        if (!Number.isFinite(suffix) || suffix <= 0) {
          res.writeHead(416, { "content-range": `bytes */${total}` });
          res.end();
          return;
        }
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] === "" ? total - 1 : Number(match[2]);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= total || end < start) {
        res.writeHead(416, { "content-range": `bytes */${total}` });
        res.end();
        return;
      }
      end = Math.min(end, total - 1);
      res.writeHead(206, {
        "content-type": "video/mp4",
        "content-range": `bytes ${start}-${end}/${total}`,
        "accept-ranges": "bytes",
        "content-length": end - start + 1,
        "cache-control": "public, max-age=86400",
      });
      res.end(buf.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, {
      "content-type": "video/mp4",
      "content-length": total,
      "accept-ranges": "bytes",
      "cache-control": "public, max-age=86400",
    });
    res.end(buf);
    return;
  }
  if (req.method === "GET" && path === "/assets/desk.js") {
    const buf = await readFile(new URL("./assets/desk.js", import.meta.url));
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(buf);
    return;
  }
  if (req.method === "GET" && path === "/assets/workbench.png") {
    const buf = await readFile(new URL("./assets/workbench.png", import.meta.url));
    res.writeHead(200, {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400",
    });
    res.end(buf);
    return;
  }
  if (req.method === "GET" && path === "/assets/plant-twin.png") {
    const buf = await readFile(new URL("./assets/plant-twin.png", import.meta.url));
    res.writeHead(200, {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400",
    });
    res.end(buf);
    return;
  }
  if (req.method === "GET" && (path === "/" || path === "/index.html")) {
    const html = await pageHtml();
    const headers = {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    };
    const token = readCookie(req, "hd_session");
    if (token) {
      try {
        await sql("delete from sessions where token = $1", [token]);
      } catch (error) {
        safeLog(error);
      }
      headers["set-cookie"] = cookie("", req);
    }
    res.writeHead(200, headers);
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
    const userKey = `name:${username.toLowerCase()}`;
    const srcKey = `src:${requestSource(req)}`;
    if (tooMany(userKey) || tooMany(srcKey)) {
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
      markFail(userKey);
      markFail(srcKey);
      send(res, 401, { message: "账号或密码不对" });
      return;
    }
    clearFail(userKey);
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
    send(res, 200, peopleFor(me, rows).map((r) => ({ id: r.id, displayName: r.display_name, roleId: r.role_id })));
    return;
  }

  if (req.method === "GET" && path === "/api/plans") {
    send(res, 200, await plansFor(me));
    return;
  }

  if (req.method === "GET" && path === "/api/archive") {
    const state = await transaction(async (q) => readState(q));
    const visible = (state.cases || []).filter((c) => canSee(c, me.role_id));
    send(res, 200, { files: outputBoard(visible), gap: archiveGap(visible), release: stageRelease(visible) });
    return;
  }

  if (req.method === "POST" && path === "/api/plans") {
    if (!canWritePlan(me)) {
      send(res, 403, { message: "这个岗位不能提交里程碑计划" });
      return;
    }
    const body = await readBody(req);
    const unit = String(body.unit || "").trim();
    const sec = String(body.sec || "").trim();
    const version = String(body.version || "").trim();
    const nodes = cleanPlanNodes(body.nodes);
    if (!unit || unit.length > 40 || !PLAN_SECS.has(sec) || !version || version.length > 20 || !nodes) {
      send(res, 400, { message: "请写清机组、标段、版本和节点。日期写成 2026-04-02。" });
      return;
    }
    const id = `mp-${randomBytes(6).toString("hex")}`;
    await sql(
      `insert into milestone_plans (id, project, unit, sec, version, status, nodes, submitted_name, submitted_at)
       values ($1, $2, $3, $4, $5, '待批准', $6::jsonb, $7, now())`,
      [id, "2×660MW 新建工程", unit, sec, version, JSON.stringify(nodes), me.display_name || ""],
    );
    send(res, 201, { id });
    return;
  }

  const planApprove = path.match(/^\/api\/plans\/(mp-[a-f0-9]+)\/approve$/);
  if (req.method === "POST" && planApprove) {
    if (!canApprovePlan(me)) {
      send(res, 403, { message: "里程碑计划由分管领导批准" });
      return;
    }
    const id = planApprove[1];
    const rows = await sql("select * from milestone_plans where id = $1", [id]);
    const row = rows[0];
    if (!row || !canSeePlan(me, row.sec)) {
      send(res, 404, { message: "找不到这份计划" });
      return;
    }
    if (row.status !== "待批准") {
      send(res, 400, { message: "这份计划已经批准过了" });
      return;
    }
    await sql(
      "update milestone_plans set status = '已批准', approved_name = $2, approved_at = now() where id = $1 and status = '待批准'",
      [id, me.display_name || ""],
    );
    send(res, 200, { ok: true, id });
    return;
  }

  if (req.method === "GET" && path === "/api/state") {
    const state = await transaction(async (q) => workingState(q));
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
      if (rev !== Math.round(num(body.rev))) return { conflict: true, state: await workingState(q) };
      const prevState = await workingState(q);
      const peopleRows = await q("select id, display_name, role_id from accounts where disabled = false");
      const people = new Map(peopleRows.map((r) => [r.id, r.display_name]));
      personRole = new Map(peopleRows.map((r) => [r.id, r.role_id]));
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
      const storedClock = Number.isFinite(decided.clock) ? decided.clock : clock;
      let kept = decided.cases;
      let nextSeq = seq;
      if (body.reset !== true) {
        const linked = await attachLinks(q, prevState.cases, kept, storedClock, seq, me);
        kept = linked.cases;
        nextSeq = linked.seq;
      }
      repairAll(kept, prevState.clockKind);
      const prevDocs = await q("select id, account_id from documents");
      const owned = new Map(prevDocs.map((r) => [r.id, r.account_id]));
      const limit = quotaMessage(kept, me, body.reset === true, owned);
      if (limit) return { conflict: false, limited: true, message: limit, state: prevState };
      let nextNotices;
      if (body.reset) nextNotices = notices;
      else {
        nextNotices = applyNoticeReads(prevState.notices, body.notices, me.role_id);
        const prevById = new Map((prevState.cases || []).map((c) => [c.id, c]));
        for (const c of kept) {
          const prev = prevById.get(c.id);
          if (!prev || prev.cur !== c.cur || (prev.log || []).length !== (c.log || []).length) noteTransition(nextNotices, prev || null, c, me.role_id);
        }
        if (storedClock > num(prevState.clock)) applyServerTick(kept, storedClock, nextNotices);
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
        [storedClock, nextSeq, JSON.stringify(nextNotices)],
      );
      const state = await readState(q);
      state.rev = num(updated[0].rev);
      state.clock = storedClock;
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

  const voidPath = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/void$/);
  if (req.method === "POST" && voidPath) {
    const id = voidPath[1];
    if (!CASE_ID.test(id)) {
      send(res, 404, { message: "找不到这张单" });
      return;
    }
    const body = await readBody(req);
    const result = await transaction(async (q) => {
      const state = await workingState(q);
      const c = state.cases.find((x) => x.id === id);
      if (!c) return { status: 404, message: "找不到这张单" };
      if (!handlesCase(c, me) && !asBool(me.is_admin)) return { status: 403, message: "这张单不归你作废" };
      if (c.cur !== -1) return { status: 400, message: "还没办结的单不能作废。退回的凭证本来就不能用来计量。" };
      if (!["P-09", "P-10", "P-14", "P-21", "P-07", "P-08"].includes(c.p)) return { status: 400, message: "这张单不能作废" };
      const affected = affectedByVoid(c, state.cases).map((item) => ({
        id: item.id,
        p: item.p,
        title: item.title || item.id,
        pay: item.f?.pay || "",
        cur: item.cur,
      }));
      if (body.preview === true) return { status: 200, ok: true, affected };
      if (c.f?.voided === "1") return { status: 200, ok: true, affected };
      const paid = affected.filter((item) => item.p === "P-23" && item.pay === "已支付");
      if (paid.length) {
        return { status: 400, message: `已被已支付的计量 ${paid.map((item) => item.id).join("、")} 引用。已付款后的纠正要按财务口径另行办理，这里不能作废。` };
      }
      const reason = String(body.reason || "").trim();
      if (reason.length < 2 || reason.length > 500) return { status: 400, message: "请填写作废理由。" };
      c.f = c.f || {};
      c.f.voided = "1";
      c.f.voidReason = reason;
      c.f.voidBy = me.display_name || "";
      c.f.voidAt = state.clock;
      c.f.voidAffect = affected.map((item) => item.id).join("、");
      if (!Array.isArray(c.log)) c.log = [];
      const affectText = affected.length ? `受影响的下游单据：${affected.map((item) => item.id).join("、")}。` : "没有下游单据引用它。";
      c.log.push({ s: c.cur, role: "system", act: "作废", cm: `${me.display_name || ""}作废。理由：${reason}。${affectText}`, t: state.clock, sys: 1 });
      await q("update documents set body = $2::jsonb where id = $1", [id, JSON.stringify(c)]);
      await q("update app_state set rev = rev + 1 where id = 1");
      return { status: 200, ok: true, affected };
    });
    send(res, result.status, result.status === 200 ? { ok: true, affected: result.affected || [] } : { message: result.message });
    return;
  }

  const transferPath = path.match(/^\/api\/cases\/([A-Za-z0-9_-]+)\/transfer$/);
  if (req.method === "POST" && transferPath) {
    const id = transferPath[1];
    const body = await readBody(req);
    if (!CASE_ID.test(id)) {
      send(res, 404, { message: "找不到这张单" });
      return;
    }
    const result = await transaction(async (q) => {
      const state = await workingState(q);
      const c = state.cases.find((x) => x.id === id);
      if (!c) return { status: 404, message: "找不到这张单" };
      if (!(c.cur >= 0)) return { status: 400, message: "已办结的单不用转派。" };
      const role = actorRole(c, c.cur);
      const can = asBool(me.is_admin) || me.id === c.holderId || (!c.holderId && me.role_id === role);
      if (!can) return { status: 403, message: "这张单不归你转派" };
      const peers = await q(
        "select id, display_name, role_id from accounts where role_id = $1 and disabled = false and id <> $2 order by created_at asc",
        [role, c.holderId || ""],
      );
      const to = peers.find((row) => row.id === String(body.toId || ""));
      if (!to) {
        return { status: 400, message: peers.length ? "请选择这个岗位上的另一个人。" : "这个岗位没有另一个人。请先在账号管理里建一个同岗位账号，再转派。" };
      }
      if (to.id === me.id && c.holderId === me.id) return { status: 400, message: "这张单已经在你手里。" };
      const fromName = c.holderName || "未指定";
      c.holderId = to.id;
      c.holderName = to.display_name;
      if (!Array.isArray(c.log)) c.log = [];
      c.log.push({ s: c.cur, role: "system", act: "转派", cm: `未办结事项从${fromName}交给${to.display_name}。之前的签认仍算原办理人。`, t: state.clock, sys: 1 });
      await q("update documents set body = $2::jsonb where id = $1", [id, JSON.stringify(c)]);
      await q("update app_state set rev = rev + 1 where id = 1");
      return { status: 200, ok: true, to: to.display_name };
    });
    send(res, result.status, result.status === 200 ? { ok: true, to: result.to } : { message: result.message });
    return;
  }

  if (req.method === "GET" && path === "/api/desk") {
    const accounts = await sql("select id, display_name, role_id, disabled from accounts where disabled = false");
    const state = await transaction(async (q) => {
      const rows = await q("select rev, body from desk_state where id = 1 for update");
      const ensured = ensureCatalog(parseJson(rows[0]?.body), accounts);
      let next = ensured.state;
      const beforeLinks = JSON.stringify(next.tasks.map((row) => row.sourceCaseId));
      const docs = await q("select body from documents");
      next = linkLegacy(next, docs.map((row) => parseJson(row.body)).filter(Boolean));
      const afterLinks = JSON.stringify(next.tasks.map((row) => row.sourceCaseId));
      if (ensured.changed || beforeLinks !== afterLinks || JSON.stringify(next.inbox) !== JSON.stringify(ensured.state.inbox)) {
        const saved = await q("update desk_state set rev = rev + 1, body = $1::jsonb where id = 1 returning rev", [JSON.stringify(next)]);
        next.rev = saved[0]?.rev || 0;
      } else {
        next.rev = rows[0]?.rev || 0;
      }
      return next;
    });
    send(res, 200, viewDesk(state, me, await plansFor(me), url.searchParams.get("scope") || "project", accounts));
    return;
  }

  if (req.method === "POST" && path === "/api/desk/act") {
    const body = await readBody(req, STATE_BODY);
    const accounts = await sql("select id, display_name, role_id, disabled, is_admin from accounts where disabled = false");
    const result = await transaction(async (q) => {
      const rows = await q("select rev, body from desk_state where id = 1 for update");
      if (Number(body.rev) !== Number(rows[0]?.rev || 0)) return { status: 409, message: "别人刚保存过，请再打开一次" };
      const state = ensureCatalog(parseJson(rows[0]?.body), accounts).state;
      const acted = applyAct(state, me, body, accounts);
      if (!acted.ok) return { status: 400, message: acted.message };
      const saved = await q("update desk_state set rev = rev + 1, body = $1::jsonb where id = 1 returning rev", [JSON.stringify(acted.state)]);
      return { status: 200, result: acted.result, replay: !!acted.replay, rev: saved[0]?.rev || 0 };
    });
    send(res, result.status, result.status === 200 ? result : { message: result.message });
    return;
  }

  if (!asBool(me.is_admin)) {
    send(res, 403, { message: "只有管账号的人能办这件事" });
    return;
  }

  if (req.method === "GET" && path === "/api/auth-limit") {
    const rows = await sql("select auth from app_state where id = 1");
    send(res, 200, normalizeAuth(parseJson(rows[0]?.auth)));
    return;
  }

  if (req.method === "POST" && path === "/api/auth-limit") {
    if (!canApprovePlan(me)) {
      send(res, 403, { message: "只有管理员或分管领导能改授权限额" });
      return;
    }
    const body = await readBody(req);
    const limitWan = Number(body.limitWan);
    const kind = body.kind === "批准" ? "批准" : body.kind === "演示" ? "演示" : "";
    const basis = String(body.basis || "").trim();
    if (!Number.isFinite(limitWan) || limitWan <= 0 || limitWan > 1_000_000) {
      send(res, 400, { message: "授权限额要写成大于 0 的万元数。" });
      return;
    }
    if (!kind) {
      send(res, 400, { message: "请标明这是演示口径还是批准口径。" });
      return;
    }
    if (kind === "批准" && basis.length < 4) {
      send(res, 400, { message: "改成批准口径时，要写上批准依据。" });
      return;
    }
    const result = await transaction(async (q) => {
      const rows = await q("select auth from app_state where id = 1 for update");
      const prev = normalizeAuth(parseJson(rows[0]?.auth));
      const next = normalizeAuth({
        limitWan,
        kind,
        basis: basis || prev.basis,
        log: prev.log.concat([{
          at: Date.now(),
          by: me.display_name || me.username,
          fromLimit: prev.limitWan,
          toLimit: limitWan,
          fromKind: prev.kind,
          toKind: kind,
          basis: (basis || prev.basis).slice(0, 500),
        }]),
      });
      await q("update app_state set auth = $1::jsonb, rev = rev + 1 where id = 1", [JSON.stringify(next)]);
      return next;
    });
    send(res, 200, result);
    return;
  }

  if (req.method === "GET" && path === "/api/accounts") {
    if (!asBool(me.is_admin)) {
      send(res, 403, { message: "只有管账号的人能看账号名单" });
      return;
    }
    const rows = await sql(
      "select id, username, display_name, role_id, is_admin, disabled from accounts order by created_at asc, username asc",
    );
    send(res, 200, rows.map(pub));
    return;
  }

  if (req.method === "POST" && path === "/api/accounts") {
    if (!asBool(me.is_admin)) {
      send(res, 403, { message: "只有管账号的人能办这件事" });
      return;
    }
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

  const accountPath = path.match(/^\/api\/accounts\/([A-Za-z0-9_-]+)\/(disable|enable|role|password)$/);
  if (req.method === "POST" && accountPath) {
    if (!asBool(me.is_admin)) {
      send(res, 403, { message: "只有管账号的人能办这件事" });
      return;
    }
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
    const person = found[0];
    if (action === "password") {
      const body = await readBody(req);
      const password = String(body.password || "");
      if (password.length < 6 || password.length > 64) {
        send(res, 400, { message: "密码至少 6 位" });
        return;
      }
      const hash = await hashPassword(password);
      await sql("update accounts set password_hash = $1 where id = $2", [hash, id]);
      await sql("delete from sessions where account_id = $1", [id]);
      send(res, 200, { ok: true, id, username: person.username });
      return;
    }
    if (action === "enable") {
      await sql("update accounts set disabled = false where id = $1", [id]);
      send(res, 200, { ok: true });
      return;
    }
    const body = await readBody(req);
    if (action === "disable" || action === "role") {
      if (action === "disable" && id === me.id) {
        send(res, 400, { message: "不能停用自己，不然就没人管账号了" });
        return;
      }
      const roleId = action === "role" ? String(body.roleId || "") : person.role_id;
      if (action === "role" && !ROLE_IDS.has(roleId)) {
        send(res, 400, { message: "请把人挂到一个岗位" });
        return;
      }
      const moving = action === "disable" || roleId !== person.role_id;
      const result = await transaction(async (q) => {
        let handed = { n: 0, to: "" };
        if (moving && !asBool(person.disabled)) {
          const peers = await q(
            "select id, display_name from accounts where role_id = $1 and disabled = false and id <> $2 order by created_at asc, id asc",
            [person.role_id, id],
          );
          const state = await readState(q);
          const held = state.cases.filter((c) => c && c.cur >= 0 && (c.holderId === id || (!c.holderId && actorRole(c, c.cur) === person.role_id && peers.length === 0)));
          if (held.length) {
            const to = peers.find((p) => p.id === String(body.toId || "")) || (peers.length === 1 ? peers[0] : null);
            if (!to) {
              return {
                status: 400,
                message: peers.length
                  ? "这个岗位还有别人。请选择把未办结的单交给谁。"
                  : "请先让另一个人挂到这个岗位，再办离岗或换岗。未办结的单还在这个人手里。",
              };
            }
            for (const c of held) {
              c.holderId = to.id;
              c.holderName = to.display_name;
              if (!Array.isArray(c.log)) c.log = [];
              c.log.push({ s: c.cur, role: "system", act: "移交", cm: `${person.display_name}离岗或换岗，未办结的单交给${to.display_name}`, t: state.clock, sys: 1 });
              await q("update documents set body = $2::jsonb where id = $1", [c.id, JSON.stringify(c)]);
            }
            await q("update app_state set rev = rev + 1 where id = 1");
            handed = { n: held.length, to: to.display_name };
          }
        }
        if (action === "disable") {
          await q("update accounts set disabled = true where id = $1", [id]);
          await q("delete from sessions where account_id = $1", [id]);
        } else if (roleId !== person.role_id) {
          await q("update accounts set role_id = $1 where id = $2", [roleId, id]);
        }
        return { status: 200, handed };
      });
      if (result.status !== 200) {
        send(res, result.status, { message: result.message });
        return;
      }
      send(res, 200, { ok: true, roleId, transferred: result.handed.n, to: result.handed.to });
      return;
    }
  }

  send(res, 404, { message: "没有这个操作" });
}

const DUMMY_HASH = await hashPassword("no-such-account");
const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");

await ensureAccounts();
await ensureClock();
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
