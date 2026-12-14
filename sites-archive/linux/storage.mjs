import {createReadStream} from 'node:fs';
import {stat,mkdir,unlink,writeFile} from 'node:fs/promises';
import {resolve,dirname,isAbsolute} from 'node:path';
import {Readable} from 'node:stream';
export function bucket(root=process.env.ARCHIVE_DIR){
 if(!root||!isAbsolute(root))throw Error("ARCHIVE_DIR must be absolute");
 const path=key=>{
  if(!/^tasks\/[a-zA-Z0-9_%.-]+\/v[1-9][0-9]*-[0-9a-f-]{36}$/.test(key)||key.split('/').includes(".."))throw Error("invalid object key");
  return resolve(root,key);
 };
 return {
  async get(key){
   const file=path(key);
   let meta;
   try{meta=await stat(file)}catch(e){if(e.code==='ENOENT')return null;throw e}
   return {size:meta.size,body:Readable.toWeb(createReadStream(file))};
  },
  async put(key,buf){
   const file=path(key);
   await mkdir(dirname(file),{recursive:true,mode:0o700});
   await writeFile(file,buf,{flag:'wx',mode:0o600,flush:true});
  },
  async delete(key){await unlink(path(key))}
 };
}
