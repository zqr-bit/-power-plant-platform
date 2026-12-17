import {loadDesk,saveDesk,freshEnough,integrity,changes} from "./relational-store.mjs";
import {inline,mimeOf,extension,cleanFields,methodLabels} from "../src/lib/formats.mjs";
import { ROLE_OPTIONS } from "./roles.js";
const validRoles = new Set(ROLE_OPTIONS.map(([id])=>id));

import {quality} from "../src/lib/controls.mjs";
import { sha256, applyAct, fileAccess, ensureCatalog, viewDesk } from "../src/lib/desk.mjs";

export function createArchiveApi(env){
const OWNER_ID = "site-owner";
const OWNER_LOGIN = "nyocor.admin";
const SESSION_MS = 7 * 86400000;
const MAX_FILE_DATA = 32 * 1024 * 1024;

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function error(message, status = 400) {
  return json({ message }, status);
}

function owner(req) {
  const email = req.headers.get("oai-authenticated-user-email")?.toLowerCase();
  const expected = String(env.OWNER_EMAIL || (env.DEV_OWNER ? "seedy@sites.test" : "")).trim().toLowerCase();
  if (!email || !expected || email !== expected) return null;
  return { id: OWNER_ID, username: "site-owner", display_name: "金开工程管理部", role_id: "owner_eng", is_admin: true, disabled: false };
}

function cookieToken(req) {
  const cookie = req.headers.get("cookie") || "";
  const part = cookie.split(";").map((s) => s.trim()).find((s) => s.startsWith("hd_session="));
  return part ? decodeURIComponent(part.slice(11)) : "";
}

async function currentUser(req) {
  const token = cookieToken(req);
  if (!token) {
    const siteOwner=owner(req);
    return siteOwner ? {...siteOwner,federated:true} : null;
  }
  const row = await env.DB.prepare(
    "select a.id, a.username, a.display_name, a.role_id, a.is_admin, a.disabled from sessions s join accounts a on a.id=s.account_id where s.token=? and s.expires_at>?",
  ).bind(token, Date.now()).first();
  if (!row || row.disabled) return null;
  return { ...row, is_admin: row.is_admin === 1, disabled: false };
}

async function accountRows() {
  const found = await env.DB.prepare("select id, username, display_name, role_id, is_admin, disabled, created_at from accounts order by created_at").all();
  return [
    ...((found.results||[]).some(a=>a.id===OWNER_ID)?[]:[{id:OWNER_ID,username:"site-owner",display_name:"金开工程管理部",role_id:"owner_eng",is_admin:true,disabled:false,created_at:0}]),
    ...(found.results || []).map((r) => ({ ...r, is_admin: r.is_admin === 1, disabled: r.disabled === 1 })),
  ];
}

const loadState=accounts=>loadDesk(env.DB,accounts);

// Read metadata only for the exact task/version/hash that owns it.
async function withIndex(state,me) {
  const tasks = new Map(state.tasks.map(t=>[t.id,t]));
  const ids=state.tasks.filter(t=>{
    if(!t.versions.length)return false;
    if(!me)return true;
    const caps=fileAccess(state,me,t);
    return caps.preview||caps.download;
  }).map(t=>t.id);
  if(!ids.length)return state;
  const {results}=await env.DB.prepare("select d.* from document_index d join file_version f on f.task_id=d.task_id and f.version=d.version and f.sha256=d.sha256 where d.task_id in (select value from json_each(?))").bind(JSON.stringify(ids)).all();
  for(const r of results){
    const v=tasks.get(r.task_id)?.versions?.find(v=>v.n===r.version && v.sha256===r.sha256);
    if(!v)continue;
    v.fields={drawing:v.drawing||"",number:r.document_no,date:r.document_date,keywords:JSON.parse(r.keywords),
      organization:r.organization,discipline:r.discipline,revision:r.revision,
      method:r.method,suggested:JSON.parse(r.suggested)};
  }
  return state;
}

function decorateFiles(view, state) {
  const raw = new Map(state.tasks.map((task) => [task.id, task]));
  for (const task of view.tasks) {
    if (!task.caps.preview && !task.caps.download) continue;
    const source = raw.get(task.id);
    for (const version of task.versions) {
      const stored = source?.versions?.find((row) => row.n === version.n);
      if (stored?.url?.startsWith("r2:")) version.url = `/api/file/${encodeURIComponent(task.id)}/${version.n}`;
    }
    if (task.version) {
      const stored = source?.versions?.find((row) => row.n === task.version.n);
      if (stored?.url?.startsWith("r2:")) task.version.url = `/api/file/${encodeURIComponent(task.id)}/${task.version.n}`;
    }
  }
  return view;
}

function displayTerms(value, field = "") {
  if (typeof value === "string" && ["post","hostPost","sourceNote","submitPost","reviewPost"].includes(field))
    return value.replaceAll("业主", "甲方");
  if (Array.isArray(value)) return value.map(item => displayTerms(item, field));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, displayTerms(item, key)]));
  return value;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result;
}

// Workers caps the iteration count per WebCrypto invocation. Chain three
// sequential derivations, feeding the full result into the next round.
async function derivePassword(password,salt,iterations,rounds){
  let bytes=new TextEncoder().encode(password);
  for(let i=0;i<rounds;i++){
    const key=await crypto.subtle.importKey("raw",bytes,"PBKDF2",false,["deriveBits"]);
    bytes=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations},key,256));
  }
  return bytes;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash=await derivePassword(password,salt,90000,3);
  return ["pbkdf2x3",90000,bytesToBase64(salt),bytesToBase64(hash)].join("$");
}

async function verifyPassword(password, stored) {
  const [type, count, saltText, hashText] = String(stored || "").split("$");
  if (!["pbkdf2","pbkdf2x3"].includes(type) || !/^\d+$/.test(count) || !saltText || !hashText) return false;
  const salt = base64ToBytes(saltText);
  const expected = base64ToBytes(hashText);
  const actual=await derivePassword(password,salt,Number(count),type==="pbkdf2x3"?3:1);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

function sameOrigin(req) {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin;
}

async function login(req) {
  let body;
  try { body = await req.json(); } catch { return error("请填写账号和密码"); }
  const username = String(body.username || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!/^[a-z0-9_.-]{2,40}$/.test(username) || password.length > 128) return error("账号或密码不对", 401);
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const key = `${ip}:${username}`.slice(0, 180);
  const attempt = await env.DB.prepare("select count, window_start from login_attempts where key=?").bind(key).first();
  if (attempt && Date.now() - attempt.window_start < 600000 && attempt.count >= 8) return error("尝试次数过多，请稍后再试", 429);
  const row = await env.DB.prepare("select id, password_hash, disabled from accounts where lower(username)=?").bind(username).first();
  const valid = row && !row.disabled && await verifyPassword(password, row.password_hash);
  if (!valid) {
    const start = attempt && Date.now() - attempt.window_start < 600000 ? attempt.window_start : Date.now();
    const count = start === attempt?.window_start ? attempt.count + 1 : 1;
    await env.DB.prepare("insert into login_attempts (key,count,window_start) values (?,?,?) on conflict(key) do update set count=excluded.count, window_start=excluded.window_start")
      .bind(key, count, start).run();
    return error("账号或密码不对", 401);
  }
  await env.DB.prepare("delete from login_attempts where key=?").bind(key).run();
  const token = crypto.randomUUID() + crypto.randomUUID();
  await env.DB.prepare("insert into sessions (token,account_id,expires_at) values (?,?,?)").bind(token, row.id, Date.now() + SESSION_MS).run();
  return json({ ok: true }, 200, { "set-cookie": `hd_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800` });
}

async function fileResponse(req, me, parts) {
  if (parts.length !== 3) return error("没有这个文件", 404);
  const taskId = decodeURIComponent(parts[1]);
  const version = Number(parts[2]);
  const state = await loadState(await accountRows());
  const task = state.tasks.find((row) => row.id === taskId);
  const caps = task && fileAccess(state, me, task);
  if (!caps || (!caps.preview && !caps.download)) return error("无权查看", 403);
  if (new URL(req.url).searchParams.has("download") && !caps.download) return error("无权下载", 403);
  const row = task.versions.find((item) => item.n === version);
  if (!row?.url?.startsWith("r2:")) return error("没有这个文件", 404);
  if(!inline(row.mime)&&!caps.download)return error("无权下载",403);
  const stored = await env.BUCKET.get(row.url.slice(3));
  if (!stored) return error("文件暂时找不到", 404);
  const type = row.mime || "application/octet-stream";
  const disposition = !inline(type) || new URL(req.url).searchParams.has("download") ? "attachment" : "inline";
  const name = encodeURIComponent(row.name || `version-${version}`);
  return new Response(stored.body, { headers: {
    "content-type": type,
    "content-disposition": `${disposition}; filename*=UTF-8''${name}`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  } });
}

async function chunks(req,me){
 const {task,digest,part,payload}=await req.json()
 if(!/^[a-f0-9]{64}$/.test(digest)||typeof task!=="string")return error("文件标识错误")
 const state=await loadState(await accountRows())
 const row=state.tasks.find(t=>t.id===task)
 if(!row||!fileAccess(state,me,row).upload||me.is_admin)return error("无提交权限",403)
 const db=env.DB,now=Date.now()
 if(part===undefined){
  await db.prepare("delete from upload_chunk where expires<?").bind(now).run()
  const list=await db.prepare("select part from upload_chunk where actor=? and task=? and digest=? and expires>?").bind(me.id,task,digest,now).all()
  return json({parts:list.results.map(x=>x.part)})
 }
 if(!Number.isInteger(part)||part<0||part>=64||typeof payload!=="string"||payload.length>524288||!payload.length||!/^[a-zA-Z0-9+/=]+$/.test(payload))return error("分片有误")
 const quota=await db.prepare("select count(*) as cnt from upload_chunk where actor=? and expires>?").bind(me.id,now).first()
 if(Number(quota.cnt)>=256)return error("暂存空间不足，请稍后重试",429)
 await db.prepare("insert into upload_chunk(actor,task,digest,part,expires,payload) values(?,?,?,?,?,?) on conflict(actor,task,digest,part) do update set expires=excluded.expires,payload=excluded.payload").bind(me.id,task,digest,part,now+3600000,payload).run()
 return json({ok:true})
}
async function audit(req,user,parts,run){
 const target=parts.slice(1).join("/").slice(0,150)
 const action=parts[0]==="file"?(new URL(req.url).searchParams.has("download")?"下载":"查看"):parts[0]==="accounts"?(req.method==="POST"?"新增账号":"更新账号"):"导出"
 let status=500
 try{const response=await run();status=response.status;return response}
 finally{
 await env.DB.prepare("insert into access_event(request_id,actor,action,target,status,at_ms) values(?,?,?,?,?,?)").bind(crypto.randomUUID(),user.id,action,target||parts[0],status,Date.now()).run()
 }
}
async function act(req, me) {
  let body;
  try { body = await req.json(); } catch { return error("请求内容有误"); }
  const staged=body.type==="upload"&&body.digest
  const clearParts=()=>env.DB.prepare("delete from upload_chunk where actor=? and task=? and digest=?").bind(me.id,body.taskId,body.digest).run()
  if(staged){
    if(!Number.isInteger(body.parts)||body.parts<1||body.parts>64||!/^[a-f0-9]{64}$/.test(body.digest))return error("分片参数无效")
    const rows=(await env.DB.prepare("select part,payload from upload_chunk where actor=? and task=? and digest=? and expires>? order by part").bind(me.id,body.taskId,body.digest,Date.now()).all()).results
    if(rows.length!==body.parts||rows.some((r,i)=>r.part!==i))return error("文件未收齐，请再次提交续传")
    body.url="data:"+mimeOf(body.name)+";base64,"+rows.map(r=>r.payload).join("")
  }
  for(let attempt=0;attempt<4;attempt++){
    const accounts = await accountRows();
    const state = await loadState(accounts);
    if (!freshEnough(state,body)) return error("别人刚保存过，请刷新后重试", 409);
    if (body.type === "upload") {
      const url = String(body.url || "");
      if (url.length > MAX_FILE_DATA + 128 || url.length - url.indexOf(",") - 1 > MAX_FILE_DATA)
        return error("单份文件不能超过 24 MB", 413);
    }
    if(body.type==="upload" && (!mimeOf(body.name) || !body.url?.startsWith?.("data:"+mimeOf(body.name)+";base64,")))
      return error("文件格式与扩展名不一致");
    const verified=new Set()
    if(body.type==="filein"&&me.role_id==="owner_arch"&&!me.is_admin){
      const row=state.tasks.find(t=>t.id===body.taskId)
      if(row?.legacyFiling&&!row.filed)for(const v of row.versions){
        if(v.voided||v.replaced)continue
        if(!v.url?.startsWith("r2:"))return error("原件缺失，已暂停入卷，请核对存储或申请补正")
        const obj=await env.BUCKET.get(v.url.slice(3))
        if(!obj||!obj.size||obj.size>24*1024*1024)return error("原件缺失或大小异常，已暂停入卷，请核对存储或申请补正")
        const mime=mimeOf(v.name)
        const data="data:"+mime+";base64,"+bytesToBase64(new Uint8Array(await new Response(obj.body).arrayBuffer()))
        if(sha256(data)!==v.sha256)return error("原件摘要不一致，已暂停入卷，请核对原件")
        if(!mime||!quality(data)||v.quality===false)return error("原件格式检查未通过，请在资料详情中申请补正")
        verified.add(v.sha256)
      }
    }
    const acted = applyAct(state, me, body, accounts,verified);
    if (!acted.ok) return error(acted.message || "没有办成");
    let objectKey = "", insertIndex;
    if (body.type === "upload") {
      const url = String(body.url || "");
      const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(url);
      if (!match) return error("文件格式有误");
      let bytes;
      try { bytes = base64ToBytes(match[2]); } catch { return error("文件编码有误"); }
      if (!bytes.length || bytes.length > 24 * 1024 * 1024) return error("文件大小有误", 413);
      const task = acted.state.tasks.find((row) => row.id === body.taskId);
      const version = task?.versions?.at(-1);
      if (!version) return error("文件保存失败", 500);
      if(staged&&version.sha256!==body.digest){await clearParts();return error("分片校验失败，请重新提交")}
      objectKey = `tasks/${encodeURIComponent(task.id)}/v${version.n}-${crypto.randomUUID()}`;
      await env.BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: version.mime } });
      version.url = "r2:"+objectKey;
      const f=version.fields;
      const method=typeof body.method==="string"&&Object.hasOwn(methodLabels,body.method)?body.method:"manual";
      insertIndex=env.DB.prepare(
        "insert into document_index (task_id,version,sha256,format,method,suggested,document_no,document_date,organization,discipline,revision,keywords,submitted_by,submitted_at) "+
        "values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(task.id,version.n,version.sha256,extension(version.name),method,JSON.stringify(cleanFields(body.suggested)),
        f.number,f.date,f.organization,f.discipline,f.revision,JSON.stringify(f.keywords),me.id,version.at);
      version.drawing=f.drawing;delete version.fields;
    }
    try {
      if(await saveDesk(env.DB,state,acted.state,me.id,body,insertIndex)){
        if(staged)await clearParts().catch(()=>{});
        return json({ok:true,result:acted.result||{},rev:state.rev+1});
      }
    }catch(e){
      // A lost acknowledgement is not proof of rollback. Never delete a committed object.
      if(objectKey){
        const found=await env.DB.prepare("select 1 from file_version where object_key=?").bind("r2:"+objectKey).first();
        if(!found)await env.BUCKET.delete(objectKey);
      }
      if(/filing_position/.test(String(e)))return error("卷内件号已使用，请核对后重新填写",409);
      throw e;
    }
    if(objectKey)await env.BUCKET.delete(objectKey);
  }
  return error("资料已更新，请刷新后重试",409);
}


async function createAccount(req) {
  let body;
  try { body = await req.json(); } catch { return error("资料格式有误"); }
  const username = String(body.username || "").trim().toLowerCase();
  const displayName = String(body.displayName || "").trim();
  const roleId = String(body.roleId || "").trim();
  const password = String(body.password || "");
  if (!/^[a-z0-9_.-]{2,40}$/.test(username) || username === "site-owner" || username===OWNER_LOGIN) return error("账号应为 2–40 位字母、数字、点、横线或下划线");
  if (!displayName || displayName.length > 60 || !validRoles.has(roleId)) return error("请填写姓名和岗位");
  if (password.length < 10 || password.length > 64) return error("密码应为 10–64 位");
  const hash = await hashPassword(password);
  const id = `acc-${crypto.randomUUID()}`;
  try {
    await env.DB.prepare("insert into accounts (id,username,display_name,role_id,password_hash,is_admin,disabled,created_at) values (?,?,?,?,?,0,0,?)")
      .bind(id, username, displayName, roleId, hash, Date.now()).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return error("账号已存在");
    throw e;
  }
  return json({ ok: true, id });
}

async function updateAccount(req, id) {

  let body;
  try { body = await req.json(); } catch { return error("资料格式有误"); }
  const current = await env.DB.prepare("select id from accounts where id=?").bind(id).first();
  if (!current) return error("没有这个账号", 404);
  const { roleId, password, disabled } = body;
  if(id===OWNER_ID && (roleId!==undefined || disabled!==undefined || (await currentUser(req))?.id!==OWNER_ID))return error("管理员仅可修改本人密码",403);
  if (roleId !== undefined && !validRoles.has(roleId)) return error("岗位有误");
  if (password !== undefined && (typeof password!=="string" || password.length<10 || password.length>64)) return error("密码应为 10–64 位");
  if (disabled !== undefined && typeof disabled !== "boolean") return error("账号状态有误");
  if (roleId === undefined && password === undefined && disabled === undefined) return error("请选择变更内容");
  if (roleId || disabled===true) {
    const state = await loadState(await accountRows());
    if(Object.values(state.heads||{}).includes(id)||state.batches.some(b=>b.receiverId===id&&b.status==="待签收")||state.inbox.some(i=>i.receiverId===id&&!i.ackAt))return error("请先交接负责人、待签批次或未读补正通知")
    const active = state.tasks.find(t=>!t.filed && !["已审核","已签收","已回写"].includes(t.status) && (t.proxy?.accountId===id || (t.versions?.length && (t.assigneeId===id || t.receiverId===id || t.reviewers?.some(r=>!r.status&&r.accountId===id) || t.steps?.some(r=>!r.status&&r.accountId===id)))));
    if(active) return error("请先交接在办资料 · "+active.file);
  }
  const hash = password ? await hashPassword(password) : null;
  await env.DB.batch([
    env.DB.prepare("update accounts set role_id=coalesce(?,role_id),password_hash=coalesce(?,password_hash),disabled=coalesce(?,disabled) where id=?").bind(roleId??null,hash,disabled===undefined?null:Number(disabled),id),
    env.DB.prepare("delete from sessions where account_id=?").bind(id)
  ]);
  return json({ ok: true });
}

function tarHeader(name, size, mtime) {
  const block = new Uint8Array(512);
  const write = (value, offset, length) => {
    const bytes = new TextEncoder().encode(String(value));
    if (bytes.length > length) throw new Error("导出路径太长");
    block.set(bytes, offset);
  };
  const octal = (value, offset, length) => write(Math.floor(value).toString(8).padStart(length - 1, "0") + "\0", offset, length);
  write(name, 0, 100);
  octal(0o644, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(mtime, 136, 12);
  block.fill(32, 148, 156);
  write("0", 156, 1);
  write("ustar\0", 257, 6);
  write("00", 263, 2);
  const sum = block.reduce((total, value) => total + value, 0);
  octal(sum, 148, 8);
  return block;
}

async function exportPackage() {
  const accounts = await accountRows();
  const state = await withIndex(await loadState(accounts));
  const files = state.tasks.flatMap((task) => (task.versions || [])
    .filter((version) => version.url?.startsWith("r2:"))
    .map((version) => ({ taskId: task.id, version: version.n, name: version.name, mime: version.mime, key: version.url.slice(3), path: `files/${task.id}/v${version.n}.bin` })));
  const manifest = {
    format: "huodian-archive-portable-v1",
    events:(await env.DB.prepare("select * from archive_event where rev<=? order by rev").bind(state.rev).all()).results,
    exportedAt: new Date().toISOString(),
    state,
    accounts: accounts.map(({ id, username, display_name, role_id, is_admin, disabled }) => ({ id, username, displayName: display_name, roleId: role_id, isAdmin: is_admin, disabled })),
    files: files.map(({ taskId, version, name, mime, path }) => ({ taskId, version, name, mime, path })),
  };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  async function* entries() {
    yield tarHeader("manifest.json", manifestBytes.length, Math.floor(Date.now() / 1000));
    yield manifestBytes;
    if (manifestBytes.length % 512) yield new Uint8Array(512 - manifestBytes.length % 512);
    for (const file of files) {
      const object = await env.BUCKET.get(file.key);
      if (!object) throw new Error(`导出时缺少文件 ${file.taskId} V${file.version}`);
      yield tarHeader(file.path, object.size, Math.floor(Date.now() / 1000));
      const reader = object.body.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        yield value;
      }
      if (object.size % 512) yield new Uint8Array(512 - object.size % 512);
    }
    yield new Uint8Array(1024);
  }
  const iterator = entries();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close(); else controller.enqueue(value);
      } catch (error) { controller.error(error); }
    },
    cancel() { return iterator.return?.(); },
  });
  return new Response(stream, { headers: {
    "content-type": "application/x-tar",
    "content-disposition": `attachment; filename="huodian-archive-${new Date().toISOString().slice(0, 10)}.tar"`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  } });
}

async function handleArchiveApi(req) {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean).slice(1);
  if (!sameOrigin(req) && req.method !== "GET") return error("请求来源有误", 403);
  if (req.method === "POST" && parts[0] === "login") return login(req);
  const me = await currentUser(req);
  if (!me) return error("请先登录", 401);
  if (req.method === "POST" && parts[0] === "logout") {
    const token = cookieToken(req);
    if (token) await env.DB.prepare("delete from sessions where token=?").bind(token).run();
    return json({ ok: true }, 200, { "set-cookie": "hd_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
  }
  if (req.method === "GET" && parts[0] === "me") return json({ id: me.id, name: me.is_admin?"平台管理员":me.display_name, roleId: me.role_id, isAdmin: me.is_admin, federated:!!me.federated });
  if (req.method === "GET" && parts[0] === "desk") {
    const accounts = await accountRows();
    const state = await withIndex(await loadState(accounts),me);
    const view = viewDesk(state, me, [], url.searchParams.get("scope") || "project", accounts);
    if(me.is_admin&&url.searchParams.has("audit")){
      view.access=(await env.DB.prepare("select request_id,actor,action,target,status,at_ms from access_event order by at_ms desc limit 100").all()).results.map(e=>({...e,name:accounts.find(a=>a.id===e.actor)?.display_name||e.actor}))
    }
    return json(displayTerms(decorateFiles(view, state)));
  }
  if(req.method==="POST"&&parts[0]==="chunks")return chunks(req,me)
  if (req.method === "POST" && parts[0] === "act") return act(req, me);
  if (req.method === "GET" && parts[0] === "file") return audit(req,me,parts,()=>fileResponse(req, me, parts));
  if (!me.is_admin) return error("只有管理员能办这件事", 403);
  if (req.method==="GET" && parts[0]==="integrity") {
    await loadState(await accountRows());
    return json(await integrity(env.DB));
  }
  if (req.method==="GET" && parts[0]==="changes") {
    const cursor=Number(url.searchParams.get("after")??0);
    if(!Number.isSafeInteger(cursor)||cursor<0)return error("无效的同步位置");
    return json(await changes(env.DB,cursor));
  }
  if (req.method === "GET" && parts[0] === "accounts") return json((await accountRows()).map(({ id, username, display_name, role_id, is_admin, disabled }) => ({ id, username, displayName: display_name, roleId: role_id, isAdmin: is_admin, disabled })));
  if (req.method === "POST" && parts[0] === "accounts") return audit(req,me,parts,()=>createAccount(req));
  if (req.method === "PATCH" && parts[0] === "accounts" && parts[1]) return audit(req,me,parts,()=>updateAccount(req, decodeURIComponent(parts[1])));
  if (req.method === "GET" && parts[0] === "export") {
    const accounts = await accountRows();
    const state = await withIndex(await loadState(accounts));
    return audit(req,me,parts,()=>json({ format: "huodian-archive-v1", exportedAt: new Date().toISOString(), state, accounts: accounts.map(({ id, username, display_name, role_id, is_admin, disabled }) => ({ id, username, displayName: display_name, roleId: role_id, isAdmin: is_admin, disabled })) }));
  }
  if (req.method === "GET" && parts[0] === "export-package") return audit(req,me,parts,()=>exportPackage());
  return error("没有这个操作", 404);
}

return {handleArchiveApi,hashPassword};
}
