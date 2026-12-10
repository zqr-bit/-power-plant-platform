import { randomBytes, scrypt } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { sql } from "../src/lib/db.mjs";

const scryptAsync = promisify(scrypt);
if (String(process.env.DATABASE_URL || "").trim()) {
  console.error("DATABASE_URL 已设置。这个脚本只动隔离库，已停止。不会清空任何表。");
  process.exit(1);
}

const rollback = process.argv.includes("--rollback");
const tables = await sql(`select tablename from pg_tables where schemaname = 'public' order by tablename`);
console.log("现有表:", tables.map((row) => row.tablename).join(", ") || "还没有");
console.log("不会执行 delete/truncate documents、accounts、milestone_plans、app_state。");
if (rollback) {
  await sql("update desk_state set rev = rev + 1, body = '{}'::jsonb where id = 1");
  console.log("已把 desk_state 放回空目录。单据和账号还在。");
  process.exit(0);
}

let password = "";
try {
  password = (await readFile(".data/desk-password.txt", "utf8")).trim();
} catch {
  password = randomBytes(18).toString("base64url");
  await writeFile(".data/desk-password.txt", password + "\n", { mode: 0o600 });
  await chmod(".data/desk-password.txt", 0o600);
}

async function hashPassword(value) {
  const salt = randomBytes(16).toString("hex");
  const buf = await scryptAsync(value, salt, 32);
  return `scrypt$${salt}$${buf.toString("hex")}`;
}

const people = [
  ["acc-tf", "tf", "投发部门", "owner_inv", false],
  ["acc-ka", "ka", "科安部", "kean", false],
  ["acc-eng", "eng", "工程部", "owner_eng", true],
  ["acc-br", "br", "分公司", "branch", false],
  ["acc-lx", "lx", "立项决策机构", "init_body", false],
  ["acc-qd", "qd", "工程启动决策机构", "startup_body", false],
  ["acc-yj", "yj", "移交生产决策机构", "handover_body", false],
  ["acc-board", "board", "总办会", "board", false],
  ["acc-gm", "gm", "总经理", "gm", false],
  ["acc-fx", "fx", "风险部", "risk", false],
  ["acc-cw", "cw", "财务部", "owner_fin", false],
  ["acc-ca", "ca", "资本部", "capital", false],
  ["acc-cg", "cg", "采购部", "purchase", false],
  ["acc-rs", "rs", "人力部", "hr", false],
  ["acc-zh", "zh", "综合办", "gm_office", false],
  ["acc-ld", "ld", "分管领导", "owner_leader", false],
  ["acc-sj", "sj", "审计部", "audit", false],
  ["acc-zhan", "zhan", "战略部", "strategy", false],
  ["acc-yx", "yx", "营销部", "market", false],
  ["acc-sk", "sk", "数科部", "digital", false],
  ["acc-xm", "xm", "项目部", "pmo", false],
  ["acc-da", "da", "档案室", "owner_arch", false],
  ["acc-sjy", "sjy", "设计院", "design", false],
  ["acc-bd", "bd", "标段项目经理", "sec_pm", false],
  ["acc-sg", "sg", "施工", "sec_q", false],
  ["acc-zbq", "zbq", "总包", "gc_q", false],
  ["acc-zpm", "zpm", "总包项目经理", "gc_pm", false],
  ["acc-jl", "jl", "监理", "sup_eng", false],
  ["acc-guanli", "guanli", "管理员", "platform_admin", true],
  ["acc-ts", "ts", "调试单位", "comm", false],
];

for (const [id, username, displayName, roleId, isAdmin] of people) {
  const existing = await sql("select id from accounts where id = $1 or lower(username) = lower($2)", [id, username]);
  if (existing.length) continue;
  await sql(
    `insert into accounts (id, username, password_hash, display_name, role_id, is_admin)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, username, await hashPassword(password), displayName, roleId, isAdmin],
  );
  console.log("新建", username, displayName);
}
console.log("密码写在 .data/desk-password.txt，不在这里打印。");
console.log("复跑: DATABASE_URL= node scripts/desk-seed.mjs");
console.log("回退目录: DATABASE_URL= node scripts/desk-seed.mjs --rollback");
console.log("核对两条链: node scripts/desk-check.mjs");
