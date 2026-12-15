// Each dependency is evaluated in project / corresponding unit scope.
export const chain={
 "st-minutes":["st-pack"],"st-hand":["st-minutes"],
 "cm-parts":["st-hand","bd-plan","sup-plan"],"cm-ready":["cm-parts"],"cm-grid":["cm-ready"],
 "cm-run":["cm-grid"],"cm-prod":["cm-run"],"cm-check":["cm-prod","cm-arch"],"cm-sign":["cm-check"],
 "cl-accept":["cm-sign"],"cl-final":["cl-accept","cl-settle"],"cl-volume":["cl-accept","cl-draw","cl-final"]
}
export function hasMandate(t,id){
 const a=t?.mandate
 return !!a&&a.id===id&&a.by!==id&&a.until>=Date.now()&&a.from<=Date.now()
}
export function validReceipt(s,t){
 const f=t.filed
 return !!f&&s.batches.some(b=>b.receipt&&b.receipt.by===b.receiverId&&b.createdBy!==b.receiverId&&
 ["已签收","部分退回"].includes(b.status)&&!b.returns.some(r=>r.taskId===t.id)&&
 b.items.some(i=>i.taskId===t.id&&i.version===f.version&&i.sha256===f.sha256&&i.archiveNo===f.archiveNo&&i.volume===f.vol&&i.itemNo===f.meta?.item&&i.manifest===manifest(t)))
}
export function manifest(t){
 return t.versions.filter(v=>!v.replaced&&!v.voided).map(v=>v.n+"@"+v.sha256).join("|")
}
export function cleanVolume(data){
 const meta={}
 for(const k of ["fonds","category","year","title","retention","level","medium","location","item","pages","seal"]){
 const v=String(data?.[k]??"").trim()
 if(!v||v.length>100)return null
 meta[k]=v
 }
 if(!/^\d{4}$/.test(meta.year)||!/^\d{1,6}$/.test(meta.item)||!Number(meta.item)||!/^\d{1,7}$/.test(meta.pages)||!Number(meta.pages)||data.checked!==true)return null
 return {...meta,item:Number(meta.item),pages:Number(meta.pages),checked:true}
}
export function quality(url){
 let bytes
 try{bytes=atob(url.slice(url.indexOf(",")+1))}catch{return false}
 if(!bytes.length||!bytes.replace(/[\s\0]/g,""))return false
 if(url.startsWith("data:application/pdf;")){
 const tail=bytes.slice(-4096).match(/startxref\s+(\d+)\s+%%EOF\s*$/)
 return !!(tail&&bytes.startsWith("%PDF-")&&/^(xref|\d+\s+\d+\s+obj)/.test(bytes.slice(+tail[1],+tail[1]+50))&&/\/Type\s*\/(Page\b|ObjStm)/.test(bytes)&&/\/Contents\b|\/ObjStm/.test(bytes))
 }
 if(url.startsWith("data:image/png"))return bytes.startsWith("\x89PNG\r\n\x1a\n")&&bytes.includes("IDAT")&&bytes.includes("IEND")
 if(url.startsWith("data:image/jpeg"))return bytes.startsWith("\xff\xd8")&&bytes.endsWith("\xff\xd9")
 if(url.startsWith("data:application/vnd.openxmlformats"))return bytes.startsWith("PK")&&bytes.includes("[Content_Types].xml")&&bytes.includes("PK\x05\x06")
 return true
}

export function projectCode(category,project){
 const c=String(category||"").trim().toUpperCase(),p=String(project||"").trim().toUpperCase()
 if(!/^[A-Z0-9]{2}$/.test(c)||!/^[A-Z0-9][A-Z0-9_/-]{0,63}$/.test(p))return null
 return {category:c,project:p}
}
export function volumeCode(config,retention,volume){
 const c=projectCode(config?.category,config?.project)
 const v=String(volume||"").trim()
 if(!c||!["Y","D30","D10"].includes(retention)||!/^\d{1,4}$/.test(v)||Number(v)<1)return ""
 return "JKXN-XM·"+c.category+"·"+c.project+"-"+retention+"-"+v.padStart(4,"0")
}
function instant(value){
 const m=/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::(\d\d))?(?:\+08:00)?$/.exec(value)
 if(!m)return NaN
 const local=m[1]+"T"+m[2]+":"+(m[3]||"00")
 const time=Date.parse(local+"+08:00")
 return Number.isFinite(time)&&new Date(time+28800000).toISOString().slice(0,19)===local?time:NaN
}
export function trialRecord(data,standard){
 const {plan,start,end,witness,result}=data||{}
 const hours=standard?.hours
 if(!Number.isSafeInteger(hours)||hours<1||plan!==standard.plan||result!=="通过"||!witness?.trim?.()||witness.length>200)return null
 const a=instant(start),b=instant(end)
 if(!(b<=Date.now()&&b-a>=hours*3600000))return null
 return {plan,start,end,witness,result,hours,approvedBy:standard.by}
}
