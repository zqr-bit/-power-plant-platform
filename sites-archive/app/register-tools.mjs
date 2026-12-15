export function matchesTask(t,query){
 const v=t.version,f=v?.fields;
 const words=[t.file,t.action,t.stage,t.node,t.unit,t.post,t.assignee,t.uploader,t.receiver,
   t.handlerName,t.period,t.filed?.archiveNo,t.filed?.meta?.item&&String(t.filed.meta.item).padStart(4,"0"),v?.name,f?.number,f?.drawing,t.filed?.meta?.title,t.filed?.meta?.category,f?.date,f?.organization,f?.discipline,f?.revision,...(f?.keywords||[]),
   ...(t.reviewers||[]).flatMap(r=>[r.post,r.name])];
 const normalize=x=>String(x).normalize("NFKC").toLowerCase();
 const haystack=normalize(words.join(" "));
 return normalize(query).trim().split(/\s+/).every(word=>haystack.includes(word));
}
function cell(x){
 const value=String(x??"");
 const safe=/^\s*[=+@-]|^[\t\r\n]|^0\d/.test(value.normalize("NFKC"))?"'"+value:value;
 return '"'+safe.replaceAll('"','""')+'"';
}
export function archiveCSV(rows){
 const header=["阶段","节点","资料名称","标段或单位","文件名","版本","原文编号","图号","文件日期","责任单位","专业","图纸版次","关键词","提交人","提交时间","档号","案卷","入卷时间","SHA-256","卷题名","卷内件号","页数","保管期限","库位","移交状态","导出时间"];
 const items=rows.filter(t=>t.final&&t.version).map(t=>{
   const v=t.version,f=v.fields||{};
   return [t.stage,t.node,t.file,t.unit,v.name,"V"+v.n,f.number,f.drawing,f.date,f.organization,f.discipline,f.revision,f.keywords?.join("、"),
     v.byName||t.uploader,v.at,t.filed?.archiveNo,t.filed?.archiveNo?.slice(-4),t.filed?.at,v.sha256,t.filed?.meta?.title,t.filed?String(t.filed.meta.item).padStart(4,"0"):"",t.filed?.meta?.pages,t.filed?.meta?.retention,t.filed?.meta?.location,t.received?"已签收":t.filed?"待移交":"未入卷",new Date().toISOString()];
 });
 return "\ufeff"+[header,...items].map(row=>row.map(cell).join(",")).join("\r\n");
}
export function downloadIndex(rows){
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([archiveCSV(rows)],{type:"text/csv;charset=utf-8"}));
 a.download="火电工程档案目录-"+rows.length+"项.csv";
 a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
