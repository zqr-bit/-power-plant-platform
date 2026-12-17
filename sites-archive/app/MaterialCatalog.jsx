import {useState} from "react"
import {materials} from "../src/lib/materials.mjs"
import {ROLE_OPTIONS} from "../lib/roles"
const names=Object.fromEntries(ROLE_OPTIONS)
const groups=[...new Set(materials.map(m=>m.group))]
export default function MaterialCatalog({view,busy,act,select}){
 const [group,filter]=useState(""),[query,search]=useState(""),[selected,pick]=useState("")
 const [scope,choose]=useState(""),[detail,describe]=useState(""),[notice,setNotice]=useState("")
 const rows=materials.filter(m=>(!group||group===m.group)&&[m.title,m.related,...m.files].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
 const match=rows.find(m=>m.files.includes(selected))
 const node=match&&view.home.stages.flatMap(s=>s.nodes).find(n=>n.id===match.nodeId)
 const scopes=node?view.scopes.filter(s=>node.scope==="project"?s.id==="project":s.id.startsWith(node.scope==="unit"?"unit:":"sec:")):[]
 const related=match?view.tasks.filter(t=>t.file===match.related||t.material===selected):[]
 function reset(){choose("");describe("");setNotice("")}
 async function create(){
  if(!confirm("确认将「"+selected+" · "+detail.trim()+"」列为必交归档件？"))return
  try{await act({type:"collectMaterial",file:selected,scope:scopes.length===1?scopes[0].id:scope,detail});describe("");setNotice("已加入收集清单")}
  catch(e){setNotice(e.message)}
 }
 return <details className="material-box">
  <summary>火电专项资料</summary>
  <div className="material-grid">
   <select aria-label="资料类别" value={group} onChange={e=>{filter(e.target.value);pick("");reset()}}><option value="">全部类别</option>{groups.map(x=><option key={x}>{x}</option>)}</select>
   <input aria-label="查找专项资料" placeholder="搜索资料名称" value={query} onChange={e=>{search(e.target.value);pick("");reset()}}/>
   <select aria-label="专项资料名称" value={selected} onChange={e=>{pick(e.target.value);reset()}}><option value="">{rows.length?"选择资料":"没有匹配项"}</option>
    {rows.map(m=><optgroup key={m.title} label={m.title}>{m.files.map(f=><option key={f}>{f}</option>)}</optgroup>)}
   </select>
  </div>
  {match&&node&&<>
   <p>所属节点　{node.name}</p><p>收集流程　{[match.submitRole,...match.reviewRoles,"owner_arch"].map(r=>names[r]).join(" → ")}</p>
   {related.map(t=><button type="button" key={t.id} className="text-link" onClick={()=>select(t.id)}>{t.unit} · {t.file}　{t.status} ›</button>)}
   {view.me.admin&&view.scope==="project"&&<div className="material-grid">
    {scopes.length===1?<span>{scopes[0].label}</span>:<select aria-label="适用范围" value={scope} onChange={e=>choose(e.target.value)}><option value="">选择机组或标段</option>{scopes.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select>}
    <input aria-label="专业、卷册或批次" value={detail} placeholder="专业、卷册或批次" maxLength={60} onChange={e=>describe(e.target.value)}/>
    <button type="button" disabled={busy||!detail.trim()||(!scope&&scopes.length!==1)} className="primary-button" onClick={create}>加入收集清单</button>
   </div>}
   {view.me.admin&&view.scope!=="project"&&<p>切换到整个项目后可安排收集</p>}
   {notice&&<p role="status">{notice}</p>}
  </>}
 </details>
}
