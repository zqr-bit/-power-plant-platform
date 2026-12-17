import pg from 'pg';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
pg.types.setTypeParser(20,value=>{
 const n=Number(value);
 if(!Number.isSafeInteger(n))throw Error("unsafe int8");
 return n;
});
export function openPool(options=process.env.PGOPTIONS||" "){
 const password=process.env.PG_PASSWORD_FILE?readFileSync(process.env.PG_PASSWORD_FILE,"utf8").trimEnd():process.env.PGPASSWORD;
 return new pg.Pool({options,password,max:8,connectionTimeoutMillis:8000,statement_timeout:60000});
}
export async function transaction(pool,fn,mode=""){
 const client=await pool.connect();
 try{
  await client.query("BEGIN "+mode);
  const result=await fn(client);
  await client.query("COMMIT");
  return result;
 }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e}
 finally{client.release()}
}
export async function migrate(pool){
 for(const [id,name] of [[1,"001-postgres.sql"],[2,"002-controls.sql"],[3,"003-project-volume.sql"]]){
 const sql=readFileSync(new URL(name,import.meta.url),"utf8");
 const checksum=createHash("sha256").update(sql).digest("hex");
 await transaction(pool,async client=>{
  await client.query("SELECT pg_advisory_xact_lock(460025)");
  await client.query("CREATE TABLE IF NOT EXISTS archive_migration(id integer primary key, checksum text not null, applied_at timestamptz default now())");
  const prior=(await client.query("SELECT checksum FROM archive_migration WHERE id=$1",[id])).rows[0];
  if(prior){if(prior.checksum!==checksum)throw Error("Applied migration differs");return}
  await client.query(sql);
  await client.query("INSERT INTO archive_migration(id,checksum) VALUES($1,$2)",[id,checksum]);
 });
 }
}

// All SQL templates come from the shared repository. Only bound values come from requests.
function nativeSql(sql){
 let n=0;
 return sql.replaceAll('select value from json_each(?)','select value from jsonb_array_elements_text(?::jsonb)')
  .replaceAll("json_extract(details,'$.batchId')","(details::jsonb->>'batchId')")
  .replaceAll("json_extract(details,'$.volume')","(details::jsonb->>'volume')")
  .replace(/\?/g,()=>"$"+(++n));
}
export function database(conn,inside=false){
 function statement(sql,params=[]){
  const text=nativeSql(sql);
  const query=async target=>{
   const result=await target.query(text,params);
   return {results:result.rows,meta:{changes:result.rowCount}};
  };
  return {query,read:/^select/i.test(sql),bind:(...values)=>statement(sql,values),
    first:async()=>(await query(conn)).results[0]??null,all:()=>query(conn),run:()=>query(conn)};
 }
 return {
  prepare:statement,
  insertRows(name,columns,rows,tail){
    const data=rows.map(row=>Object.fromEntries(columns.map((c,i)=>[c,row[i]])));
    return statement("insert into "+name+" ("+columns+") select "+columns+" from jsonb_populate_recordset(null::"+name+",?::jsonb) where true"+tail,[JSON.stringify(data)]);
  },
  async batch(stmts){
   const work=async client=>{
    const results=[];
    for(const item of stmts)results.push(await item.query(client));
    return results;
   };
   if(inside)return work(conn);
   return transaction(conn,work,stmts.every(s=>s.read)?"ISOLATION LEVEL REPEATABLE READ READ ONLY":"");
  }
 };
}
