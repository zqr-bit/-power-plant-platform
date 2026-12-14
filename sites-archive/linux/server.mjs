import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';
import {resolve,extname,sep} from 'node:path';
import {stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {openPool,database} from './postgres.mjs';
import {bucket} from './storage.mjs';
import {createArchiveApi} from '../lib/archive-core.js';

const web=fileURLToPath(new URL('./public/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.png':'image/png','.svg':'image/svg+xml','.wasm':'application/wasm','.mp4':'video/mp4','.webp':'image/webp','.woff2':'font/woff2'};
export function server(pool,origin,store){
 const {handleArchiveApi}=createArchiveApi({DB:database(pool),BUCKET:store});
 return createServer(async (req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','same-origin');
  const fail=code=>{res.statusCode=code;res.end()};
  try{
   const url=new URL(req.url,origin);
   if(url.origin!==origin||req.headers.host!==url.host)return fail(400);
   if(url.pathname==='/healthz'){
    await pool.query('select rev from archive_project limit 1');
    res.end('ok');return;
   }
   if(url.pathname.startsWith('/api/')){
    // Only accept application headers. Identity comes from a local password session.
    const headers=new Headers();
    for(const name of ['cookie','origin','content-type'])if(req.headers[name])headers.set(name,req.headers[name]);
    headers.set('cf-connecting-ip',req.socket.remoteAddress);
    const init={method:req.method,headers};
    if(!['GET','HEAD'].includes(req.method)){
     const limit=34*1024*1024;
     if(Number(req.headers['content-length'])>limit)return fail(413);
     if(url.pathname!=='/api/logout'&&!headers.get('content-type')?.startsWith('application/json'))return fail(415);
     let size=0;const chunks=[];
     for await(const chunk of req){size+=chunk.length;if(size>limit)return fail(413);chunks.push(chunk)}
     init.body=Buffer.concat(chunks);
    }
    const response=await handleArchiveApi(new Request(url,init));
    res.writeHead(response.status,Object.fromEntries(response.headers));
    if(response.body)await pipeline(Readable.fromWeb(response.body),res);
    else res.end();
    return;
   }
   if(!['GET','HEAD'].includes(req.method))return fail(405);
   const file=resolve(web,url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1)));
   if(!file.startsWith(resolve(web)+sep))return fail(404);
   const info=await stat(file);
   if(!info.isFile())return fail(404);
   res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-cache'});
   if(req.method==='HEAD')res.end();else await pipeline(createReadStream(file),res);
  }catch(e){
   if(res.headersSent){res.destroy();return}
   if(e.code==='ENOENT')return fail(404);
   console.error("request failed",e.code||e.name);
   fail(500);
  }
 });
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const origin=new URL(process.env.PUBLIC_ORIGIN);
 if(origin.protocol!=='https:')throw Error('HTTPS origin required');
 const pool=openPool();
 const {rows}=await pool.query('select 1 from accounts where is_admin=1 and disabled=0');
 if(!rows.length)throw Error("Run import or init first");
 const http=server(pool,origin.origin,bucket());
 http.listen(Number(process.env.PORT||4173),process.env.BIND_ADDRESS||'127.0.0.1');
 for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>http.close(()=>pool.end()));
}
