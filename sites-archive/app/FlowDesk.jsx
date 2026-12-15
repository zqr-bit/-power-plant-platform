import {downloadIndex} from "./register-tools.mjs";
import {useState} from "react";
import {FileText, FileSpreadsheet, FileCheck2, Layers, ChevronRight, ChevronDown, Check, ArrowUp, ArrowDown, X, Plus, Search, ArrowUpRight, ListFilter, Network} from "lucide-react";
import {ROLE_OPTIONS} from "../lib/roles";
const roles=ROLE_OPTIONS.filter(([id])=>id!=="platform_admin");
const names=Object.fromEntries(roles);
const ownerOf=t=>t.caps.resolve?"项目管理员":t.caps.confirm?t.confirmPost:t.final?(t.uploader||t.assignee):t.status==="待审核"?t.handlerName||t.pendingPosts?.join("、")||"待分派":t.status==="待签收"?t.receiver:t.fileState==="待归档"?"金开档案组":t.handlerName|| (t.assignee==="待分派"?names[t.submitRole]||t.post:t.assignee);
const stateOf=t=>t.caps.resolve?"待确认":t.caps.confirm?"待确认节点":t.fileState||t.status;
const tone=s=>/已办结|已入卷|已签收/.test(s)?"ok":/退回|作废/.test(s)?"bad":/未开放|不适用|未发生|待分派/.test(s)?"idle":"live";
function IconFor({t}){
 const Icon=/计划|预算|清单|表|概算/.test(t.file)?FileSpreadsheet:/图纸|竣工图|测绘/.test(t.file)?Layers:/纪要|意见|协议|签认|批复|证书/.test(t.file)?FileCheck2:FileText;
 return <Icon size={19} strokeWidth={1.65}/>;
}
export function Register({tasks,onSelect,empty="当前没有资料",tools=false,archive=false,stageControl=null}){
 const [requested,set]=useState(""),[sort,order]=useState(false),[open,toggle]=useState("");
 if(!tasks.length)return <>{stageControl}<div className="empty-state"><FileCheck2 size={24}/><strong>{empty}</strong></div></>;
 const filter=tasks.some(t=>stateOf(t)===requested)?requested:"";
 const rows=tasks.filter(t=>!filter||stateOf(t)===filter);
 if(sort)rows.sort((a,b)=>a.file.localeCompare(b.file,"zh"));
 return <div className="register">
 {tools&&<div className="reg-tools"><ListFilter size={16}/>{stageControl}<select aria-label="办理状态" value={filter} onChange={e=>set(e.target.value)}><option value="">全部状态</option>{[...new Set(tasks.map(stateOf))].map(x=><option key={x}>{x}</option>)}</select><button onClick={()=>order(!sort)}>{sort?"按名称":"按流程"} <ArrowDown size={13}/></button>{filter&&<span>{rows.length} 项</span>}{archive&&rows.every(t=>t.caps.export)&&<button className="index-download" disabled={!rows.length} onClick={()=>downloadIndex(rows)}>导出目录（{rows.length}）</button>}</div>}
 <div className="reg-line reg-head"><span>资料名称</span><span>责任岗位 / 人员</span><span>所属节点</span><span>状态</span><span/></div>
 {rows.map((t,i)=>{
 const state=stateOf(t),active=open===t.id;
 const extra=[archive&&t.version&&"V"+t.version.n,t.unit!=="火电工程"&&t.unit,t.filed?.archiveNo,t.filed?.meta?.item&&"件号 "+String(t.filed.meta.item).padStart(4,"0"),t.version?.name,t.version?.fields?.number,...(t.version?.fields?.keywords||[])].filter(Boolean).join(" · ");
 return <div key={t.id} className={"reg-entry "+(active?"expanded":"")} style={{"--i":Math.min(i,7)}}>
 <div className="reg-line"><button className="reg-open" onClick={()=>onSelect(t.id)}><IconFor t={t}/><span><b>{t.file}</b>{extra&&<small>{extra}</small>}<small className="tiny-owner">{ownerOf(t)}</small></span></button>
 <button className="reg-owner" onClick={()=>onSelect(t.id)}>{ownerOf(t)}</button><button className="reg-node" title={t.node} onClick={()=>onSelect(t.id)}>{t.node}</button>
 <button className={"reg-state "+tone(state)} onClick={()=>onSelect(t.id)}>{state}</button><button className="reg-peek" aria-label={t.file+"审批进度"} aria-expanded={active} onClick={()=>toggle(active?"":t.id)}><ChevronDown size={16}/></button></div>
 {active&&<div className="peek"><RouteMap t={t}/><button className="text-link" onClick={()=>onSelect(t.id)}>资料详情 <ArrowUpRight size={15}/></button></div>}</div>})}
 {!rows.length&&<button className="text-link" onClick={()=>set("")}>无匹配资料，清除筛选</button>}
 </div>
}
export function RouteMap({t}){
 const steps=!!t.approvalSteps?.length;
 const mins=t.nodeId==="st-minutes";
 const group=t.reviewers.filter(r=>!mins||r.roleId!=="project_lead");
 const lead=t.reviewers.find(r=>r.roleId==="project_lead");
 const passed=r=>r.status==="通过";
 const nodes=steps?t.approvalSteps.map(s=>[s.title,s.post+" · "+s.name,s.status==="完成"]):[
 [t.status==="退回待改"?"重新提交":"提交",t.uploader||t.assignee!=="待分派"&&t.assignee||names[t.submitRole]||t.post,!!t.version&&t.status!=="退回待改"],
 ...(t.exempt?[["免审","按清单执行",!!t.version]]:t.reviewMode==="parallel"?[["部门会签",group.filter(passed).length+" / "+group.length,group.length>0&&group.every(passed)]]:group.map(r=>[r.name&&r.name!=="待分派"?r.name:r.post,r.name&&r.name!=="待分派"?r.post:"待分派",passed(r)])),
 ...(mins?[["负责人复核",lead?.name,!!lead&&passed(lead)]]:[]),
 ...(t.receiverRole?[["签收",t.receiver,!!t.signed]]:[]),
 ...(t.filing?[[ "入卷","金开档案组",!!t.filed]]:[])];
 const idx=nodes.findIndex(x=>!x[2]);
 return <div className="path-wrap"><div className="path-list">{nodes.map(([title,name,done],i)=><div key={i} className={done?"done":idx===i&&t.opened?"here":""}><i>{done?<Check size={12}/>:i+1}</i><div><b>{title}</b><small>{name}</small></div></div>)}</div>
 {t.reviewMode==="parallel"&&<div className="seat-grid">{group.map(r=><span key={r.order} className={passed(r)?"signed":""}>{r.post} · {r.name||"待分派"} · {r.status||"待会签"}</span>)}</div>}
 {t.reviewers.some(r=>r.note)&&t.reviewers.filter(r=>r.note).map(r=><p className="basis" key={r.order}>{r.name} · {r.note} {r.at}</p>)}
 </div>
}
function Seat({value,change,view,fixed=false}){
 const members=view.people.filter(a=>a.roleId===value.role);
 return <div className="seat"><select aria-label="办理岗位" disabled={fixed} value={value.role} onChange={e=>change({role:e.target.value,pin:""})}>{roles.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select><select aria-label="选人方式" value={value.pin} onChange={e=>change({...value,pin:e.target.value})}><option value="">按岗位匹配</option><option value="head">部门负责人 · {members.find(a=>a.id===view.heads[value.role])?.name||"未设置"}</option>{members.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
}
function Editor({t,view,act,busy}){
 const [submit,setSubmit]=useState({role:t.submitRole,pin:t.route?.submitId||""});
 const [receive,setReceive]=useState(t.receiverRole?{role:t.receiverRole,pin:t.route?.receiveId||""}:null);
 const [mode,setMode]=useState(t.reviewMode);
 const [seats,setSeats]=useState(t.reviewers.map(r=>({role:r.roleId,pin:r.pin||""})));
 const [basis,setBasis]=useState(""),[notice,notify]=useState("");
 const mins=t.nodeId==="st-minutes";
 const update=(i,v)=>{setSeats(seats.map((r,j)=>j===i?v:r));if(mins&&v.role==="project_lead")setReceive(v)};
 const move=(i,j)=>{const a=[...seats];[a[i],a[j]]=[a[j],a[i]];setSeats(a)};
 const save=async()=>{try{await act({type:"route",taskId:t.id,mode,submit,receive,seats,basis});setBasis("");notify("审批路线已保存")}catch(e){notify(e.message)}};
 const fixed=t.version||t.approvalSteps.length||!t.submitRole||["不适用","待确认"].includes(t.must);
 return <div className="route-edit"><h2>{t.file}</h2><p>{t.stage} · {t.unit}</p>
 {fixed?<><RouteMap t={t}/><p className="basis">{t.version?"已报送，保留办理记录":t.approvalSteps.length?"按竣工专项流程办理":"请先在资料详情确认适用范围"}</p></>:<>
 <h3>提交</h3><Seat view={view} fixed={mins} value={submit} change={setSubmit}/>
 <div className="edit-head"><h3>审核</h3><select aria-label="会签方式" disabled={mins} value={mode} onChange={e=>setMode(e.target.value)}><option value="serial">依次审核</option><option value="parallel">并行会签</option></select></div>
 {seats.map((r,i)=><div key={i} className="seat-row">{mins&&r.role==="project_lead"&&<b>会签后复核并签收</b>}<Seat view={view} value={r} fixed={mins&&r.role==="project_lead"} change={v=>update(i,v)}/>
 <div>{mode==="serial"&&<><button aria-label="上移" disabled={!i} onClick={()=>move(i,i-1)}><ArrowUp size={15}/></button><button aria-label="下移" disabled={i===seats.length-1} onClick={()=>move(i,i+1)}><ArrowDown size={15}/></button></>}
 {!(mins&&r.role==="project_lead")&&<button aria-label="删除审核人" onClick={()=>setSeats(seats.filter((_,j)=>i!==j))}><X size={15}/></button>}</div></div>)}
 <button className="text-link" onClick={()=>{const a=[...seats];a.splice(mins?a.length-1:a.length,0,{role:"owner_eng",pin:""});setSeats(a)}}><Plus size={16}/> 添加审核人</button>
 {!mins&&<><h3>接收</h3>{receive?<Seat view={view} value={receive} change={setReceive}/>:<button className="text-link" onClick={()=>setReceive({role:"owner_eng",pin:""})}>指定接收岗位</button>}{receive&&!t.receiverRole&&<button className="text-link" onClick={()=>setReceive(null)}>取消签收</button>}</>}
 <h3>变更说明</h3><input value={basis} onChange={e=>setBasis(e.target.value)} placeholder="填写调整原因" maxLength={200}/>
 <div className="edit-head"><button className="primary-button" disabled={busy||!basis.trim()} onClick={save}>保存路线</button><span role="status">{notice}</span></div></>}
 <div className="gate-note"><Network size={17}/>{t.confirmPost?"节点确认 · "+t.confirmPost:"按资料办理结果完成"}</div></div>
}
export function FlowDesk({view,act,busy}){
 const [q,search]=useState(""),[id,pick]=useState("");
 const rows=view.tasks.filter(t=>[t.file,t.unit,t.node,t.stage].join(" ").includes(q.trim()));
 const t=rows.find(t=>t.id===id)||rows[0];
 return <section className="route-desk card"><div><div className="search-wrap"><Search size={16}/><input placeholder="查找资料或节点" value={q} onChange={e=>search(e.target.value)}/></div><div className="route-menu">{rows.map(r=><button key={r.id} aria-pressed={t?.id===r.id} onClick={()=>pick(r.id)}><span>{r.file}<small>{r.unit==="火电工程"?r.stage:r.unit}</small></span><ChevronRight size={15}/></button>)}</div></div>{t?<Editor key={t.id} t={t} view={view} act={act} busy={busy}/>:<p>没有匹配的资料</p>}</section>
}
