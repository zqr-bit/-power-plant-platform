import { mkdir, readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
let pool;
let local;
let chain = Promise.resolve();

export async function sql(text, params = []) {
  if (databaseUrl !== "") {
    pool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    return (await pool.query(text, params)).rows;
  }
  return enqueue(() => pgliteQuery(text, params));
}

export async function transaction(fn) {
  if (databaseUrl !== "") {
    pool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const q = async (text, params = []) => (await client.query(text, params)).rows;
      const result = await fn(q);
      await client.query("commit");
      return result;
    } catch (error) {
      try {
        await client.query("rollback");
      } catch {
        // The connection is released below either way.
      }
      throw error;
    } finally {
      client.release();
    }
  }
  return enqueue(() => pgliteTransaction(fn));
}

function enqueue(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function localDb() {
  local ??= startLocal().catch((error) => {
    local = undefined;
    throw error;
  });
  return local;
}

async function pgliteQuery(text, params) {
  return (await (await localDb()).query(text, params)).rows;
}

async function pgliteTransaction(fn) {
  const db = await localDb();
  await db.exec("begin");
  try {
    const q = async (text, params = []) => (await db.query(text, params)).rows;
    const result = await fn(q);
    await db.exec("commit");
    return result;
  } catch (error) {
    try {
      await db.exec("rollback");
    } catch {
      // Keep the original error.
    }
    throw error;
  }
}

async function startLocal() {
  await mkdir(".data", { recursive: true });
  const db = new PGlite(".data/pglite");
  await db.exec(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const files = (await readdir("migrations").catch(() => [])).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await db.query("select name from schema_migrations")).rows.map((r) => r.name));
  for (const file of files) {
    if (done.has(file)) continue;
    const text = await readFile(`migrations/${file}`, "utf8");
    await db.exec("begin");
    try {
      await db.exec(text);
      await db.query("insert into schema_migrations (name) values ($1)", [file]);
      await db.exec("commit");
    } catch (error) {
      try {
        await db.exec("rollback");
      } catch {
        // Keep the original error.
      }
      throw error;
    }
  }
  return db;
}
