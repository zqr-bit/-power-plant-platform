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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 32 * 1024 * 1024) {
        reject(Object.assign(new Error("too big"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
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

async function ensureAccounts() {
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
    if (!row) {
      markFail(key);
      send(res, 401, { message: "没有这个人，请让管账号的人新建" });
      return;
    }
    const ok = await verifyPassword(password, row.password_hash);
    if (!ok) {
      markFail(key);
      send(res, 401, { message: "账号或密码不对" });
      return;
    }
    if (asBool(row.disabled)) {
      send(res, 403, { message: "这个账号已停用，不能登录" });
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
    const body = await readBody(req);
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
      const count = await q("select count(*)::int as n from documents");
      const empty = num(count[0].n) === 0;
      if (body.init && !empty) return { conflict: false, state: await readState(q) };
      if (!body.init && rev !== Math.round(num(body.rev))) return { conflict: true, state: await readState(q) };
      const prev = await q("select id, account_id from documents");
      const owned = new Map(prev.map((r) => [r.id, r.account_id]));
      const remap = body.init || body.reset;
      await writeDocuments(q, cases, async (c) => {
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
