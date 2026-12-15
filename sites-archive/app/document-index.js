export const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const terms = "锅炉 汽轮机 发电机 主变压器 脱硫 脱硝 除尘 冷却塔 输煤 热控 电气 土建 消防 环保 水处理 并网 试运行 竣工验收 脱硫废水 烟气 汽机 电除尘 升压站 凝汽器 继电保护 锅炉水压试验 工启会 旁站 见证取样 监理月报 隐蔽工程 设计变更 技术交底 施工组织设计 监理 验收 质量 安全 合同 预算 决算 立项 可研 会议纪要 整改 调试 移交 招标 采购".split(" ");
export function suggest(name, text) {
  const source=(text+"\n"+name).normalize("NFKC")
  const dates=dateOptions(name,text)
  const normalized=dates[0]?.value||""
  const compact=source.replace(/(签发日期|形成日期|日期|责任单位|编制单位|施工单位|设计单位|监理单位|报送单位|文件编号|文号|图号|版次|专业)\s*[:：]/g,"\n$1:")
    .replace(/(?<=[\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g,"")
  const tags = terms.filter(t => compact.includes(t));
  const units = source.match(/(?:#\d+|\d+号)机组|\d+\s*MW/gi) || [];
  return {
    keywords: [...new Set([...units, ...tags])].slice(0,12).join("、"),
    organization:compact.match(/(?:责任单位|编制单位|施工单位|设计单位|监理单位|报送单位)[：:\s]*([^\n\r\t,，;；]{2,64})/u)?.[1]?.trim()||"",
    discipline:compact.match(/(?:专业)[：:\s]*([\u4e00-\u9fff]{2,12})/u)?.[1]||["热控","电气","土建","锅炉","汽机","水处理","消防","环保"].find(x=>compact.includes(x))||"",
    revision:compact.match(/(?:图纸版次|版次|版号|REV\.?)[：:\s]*([A-Za-z0-9.\-]{1,12})\b/i)?.[1]||"",
    drawing:compact.match(/图号[:：\s]*([A-Za-z0-9._/-]{2,64})/)?.[1]||"",
    number: compact.match(/(?:文件编号|文号|报告编号|合同编号|编号)[：:\s]*([A-Za-z0-9一-龥〔〕【】()（）/._-]{3,48})/)?.[1] || (!compact.includes("图号")&&compact.match(/\b[A-Z]{2,8}(?:-[A-Z0-9]{1,12})*-\d{2,10}(?:-[A-Z0-9]{1,8})*\b/)?.[0]) || "",
    date: normalized
  };
}

import {extension} from "../src/lib/formats.mjs";
function decode(bytes){
 try{return new TextDecoder("utf-8",{fatal:true}).decode(bytes)}
 catch{return new TextDecoder("gb18030").decode(bytes)}
}
export function drawingText(source){
 if(source.startsWith("AutoCAD Binary"))return "";
 const lines=source.split(/\r?\n/),out=[];
 let type="",size=0;
 for(let i=0;i<lines.length-1 && size<50000;i+=2){
   const code=lines[i].trim(),value=lines[i+1].trim();
   if(code==="0")type=value;
   if(["TEXT","MTEXT","ATTRIB","ATTDEF"].includes(type)&&(code==="1"||code==="3")){
     const text=value.replace(/\\U\+([0-9a-f]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
       .replace(/\\P/g,"\n").replace(/\\[A-Za-z][^;]{0,60};/g,"").replace(/[{}]/g,"");
     out.push(text);size+=text.length+1;
   }
 }
 return out.join("\n").slice(0,50000);
}
function readSheet(bytes){
 return new Promise((resolve,reject)=>{
   const w=new Worker("/sheet-reader.js");
   const finish=()=>{clearTimeout(timeout);w.terminate()};
   const timeout=setTimeout(()=>{finish();reject(new Error("工作表解析超时"))},15000);
   w.onerror=()=>{finish();reject(new Error("工作表解析失败"))};
   w.onmessage=({data})=>{finish();resolve(data)};
   w.postMessage(bytes.buffer,[bytes.buffer]);
 });
}
async function recognize(canvas){
 const {createWorker}=await import("tesseract.js");
 const base=location.origin+"/readers/";
 let worker,expired=false,timer;
 try{
   return await Promise.race([(async()=>{
     worker=await createWorker(["chi_sim","eng"],1,{workerPath:base+"worker.js",workerBlobURL:false,
       corePath:base+"core.js",langPath:base.slice(0,-1),gzip:false,cacheMethod:"none",errorHandler:()=>{}});
     if(expired){await worker.terminate();return ""}
     const {data}=await worker.recognize(canvas);
     return data.text.trim();
   })(),new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(new Error("OCR 超时"))},60000)})]);
 }finally{clearTimeout(timer);await worker?.terminate()}
}
async function imageText(file){
 const bitmap=await createImageBitmap(file);
 try{
   const scale=Math.min(2,2300/Math.max(bitmap.width,bitmap.height));
   const c=document.createElement("canvas");
   c.width=Math.max(1,Math.round(scale*bitmap.width));c.height=Math.max(1,Math.round(scale*bitmap.height));
   const ctx=c.getContext("2d");
   ctx.fillStyle="#fff";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);
   return await recognize(c);
 }finally{bitmap.close()}
}
async function pdfText(bytes){
 const pdf=await import("pdfjs-dist/build/pdf.mjs");
 pdf.GlobalWorkerOptions.workerSrc=(await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
 const job=pdf.getDocument({data:bytes,isEvalSupported:false,useWorkerFetch:false});
 try{
   const doc=await job.promise;
   let text="",ocr=false;
   for(let n=1;n<=Math.min(doc.numPages,12)&&text.length<50000;n++){
     const page=await doc.getPage(n);
     const content=await page.getTextContent();
     const line=content.items.map(i=>(i.str||"")+(i.hasEOL?"\n":"")).join("");
     if(n===1&&line.trim().length<12){
       const c=document.createElement("canvas");
       const size=page.getViewport({scale:1});
       const viewport=page.getViewport({scale:Math.min(3,2200/Math.max(size.width,size.height))});
       c.width=viewport.width;c.height=viewport.height;
       await page.render({canvasContext:c.getContext("2d"),viewport}).promise;
       const scanned=await recognize(c).catch(()=>"");
       if(scanned){ocr=true;text+=scanned+"\n"}
     }
     text+=line+"\n\f";page.cleanup();
   }
   return {text:text.slice(0,50000),method:ocr?"ocr":"text",detail:ocr?"首页 OCR，正文最多 12 页":"正文最多 12 页"};
 } finally {await job.destroy()}
}
export async function extract(file){
 const ext=extension(file.name);
 if(["jpg","jpeg","png","webp","bmp"].includes(ext))return {text:await imageText(file),method:"ocr"};
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(["txt","tsv","csv"].includes(ext))return {text:decode(bytes.subarray(0,150000)).replace(/[,;\t]/g,"\n"),method:"text"};
 if(["xls","xlsx","xlsm","xlsb","ods"].includes(ext)){
   const {text,count}=await readSheet(bytes);
   return {text,method:"sheet",detail:count+" 张表，每表前 500 行，合计最多 5 万字"};
 }
 if(ext==="dxf")return {text:drawingText(decode(bytes.subarray(0,8000000))),method:"drawing",detail:"文本 DXF 前 8 MB"};
 if(ext==="pdf")return pdfText(bytes);
 if(["docx","pptx","odt"].includes(ext)){
   const {unzipSync,strFromU8}=await import("fflate");
   let size=0;
   const items=unzipSync(bytes,{filter:f=>/^(word\/document\.xml|ppt\/slides\/slide\d+\.xml|content\.xml)$/.test(f.name)
     && (size+=f.originalSize)<=8000000});
   const output=[];
   for(const key of Object.keys(items).sort((a,b)=>a.localeCompare(b,"en",{numeric:true}))){
     const dom=new DOMParser().parseFromString(strFromU8(items[key]),"application/xml");
     output.push(...Array.from(dom.getElementsByTagNameNS("*","p"),p=>p.textContent).slice(0,10000));
   }
   return {text:output.join("\n").slice(0,50000),method:"text"};
 }
 return {text:"",method:"manual"};
}

export function dateOptions(name,text){
 const list=[]
 for(const [src,str] of [["正文",text],["文件名",name]]){
  for(const m of String(str||"").matchAll(/(签发日期|形成日期|日期)?[：:\s]*((?:19|20)\d\d)[年./-](\d{1,2})[月./-](\d{1,2})/g)){
   const [y,mo,d]=m.slice(2).map(Number),dt=new Date(Date.UTC(y,mo-1,d))
   if(dt.getUTCMonth()+1!==mo||dt.getUTCDate()!==d)continue
   const value=dt.toISOString().slice(0,10)
   const label=src+(src==="正文"&&str.includes("\f")?"第"+str.slice(0,m.index).split("\f").length+"页":"")+(m[1]||"")
   if(!list.some(r=>r.value===value))list.push({label,value})
   if(list.length===10)break
  }
 }
 return list.sort((a,b)=>Number(b.label.includes("签发"))-Number(a.label.includes("签发")))
}
