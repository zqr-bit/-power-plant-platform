"use client";
import {volumeCode,projectCode} from "../src/lib/controls.mjs";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, CheckCircle2, ClipboardList, FileClock, Files, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, Users, X } from "lucide-react";

import { ROLE_OPTIONS } from "../lib/roles";
import {Eye,EyeOff,Network,UserRound,LockKeyhole} from "lucide-react";
import {Register as TaskRows,RouteMap,FlowDesk} from "./FlowDesk";
import Station,{PhasePhoto} from "./Station";
import MaterialCatalog from "./MaterialCatalog";
import AccountDirectory from "./AccountDirectory";
import {accept,mimeOf,inline,fieldLabels,methodLabels} from "../src/lib/formats.mjs";
import { suggest, extract, dateOptions } from "./document-index";
const ROLE_NAME = Object.fromEntries(ROLE_OPTIONS);
const NODE_GATE = "必交资料办结，需归档件入卷后由节点责任岗确认";
const NAV = [
  ["home", "项目总览", LayoutDashboard], ["stages", "阶段资料", ClipboardList], ["tasks", "我的任务", FileClock],
  ["archive", "最终档案库", Archive], ["search", "资料查询", Search],
  ["logs", "操作日志", ShieldCheck], ["accounts", "账号管理", Users], ["routes","审批配置",Network],
];

import {matchesTask} from "./register-tools.mjs";

async function call(path, options = {}) {
  const response = await fetch(`/api/${path}`, { credentials: "same-origin", cache: "no-store", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || "请求失败，请稍后重试"),{status:response.status});
  return data;
}

function navHash() {
  if(typeof location!=="undefined" && location.hash==="#handover")return "tasks";
  return (typeof location !== "undefined" ? location.hash.slice(1).split("/")[0] : "") || "home";
}

function StateTag({ value }) {
  const done = /已入卷|已办结|已审核|已签收|通过|已确认/.test(value || "");
  const back = /退回|缺|未开放|待分派/.test(value || "");
  return <span className={`state-tag ${done ? "done" : back ? "back" : "pending"}`}>{value || "待办理"}</span>;
}

function Brand({ compact = false }) {
  return <div className={`brand-lockup ${compact ? "compact" : ""}`}><img src="/assets/nyocor-logo.png" alt="NYOCOR 金开新能" /></div>;
}

function Login({ onLogin, error, busy }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible,reveal]=useState(false);
  return <main className="entry">
    <header className="entry-head"><Brand/></header>
    <div className="access">
      <form onSubmit={e=>{e.preventDefault();onLogin(username,password)}}>
        <h1>毕节火电工程档案管理平台</h1>
        <label htmlFor="user">账号</label>
        <div className="secret"><UserRound size={18}/><input id="user" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} placeholder="请输入账号" required/></div>
        <label htmlFor="pass">密码</label>
        <div className="secret"><LockKeyhole size={18}/><input id="pass" type={visible?"text":"password"} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="请输入密码" required/>
          <button type="button" aria-label={visible?"隐藏密码":"显示密码"} onClick={()=>reveal(!visible)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button>
        </div>
        {error && <div className="error-box" role="alert">{error}</div>}
        <button className="primary-button" disabled={busy}>{busy ? "正在登录…" : "登录"}</button>
        {import.meta.env.VITE_ARCHIVE_TARGET!=="linux"&&<a className="owner-signin" onClick={()=>sessionStorage.setItem("explicit-owner",String(Date.now()))} href="/signin-with-chatgpt?return_to=%2F%3Fowner_return%3D1" target="_top">备用登录</a>}
      </form>
    </div>
    <Station/>
  </main>;
}

function actionTitle(t) {
  const c=t.caps;
  if(c.resolve)return "确认范围";
  if(c.approve)return t.reviewMode==="parallel"&&t.reviewers.length>1&&!(t.nodeId==="st-minutes"&&t.reviewers.filter(r=>r.roleId!=="project_lead").every(r=>r.status==="通过"))?"会签":"审核";
  if(c.sign)return "签收";
  if(c.filein)return "入卷";
  if(c.confirm)return "确认节点";
  if(c.start)return "发起";
  if(c.occur)return "登记";
  if(c.upload&&["待提交","退回待改"].includes(t.status))return t.status==="退回待改"?"重新提交":"提交";
  if(c.assign&&!t.route&&t.opened&&!t.approvalSteps?.length&&/待分派/.test(t.status))return "分派";
  return "查看";
}

function ShortList({rows,onSelect}){
  return <div className="short-list">{rows.map(t=>{
    const action=actionTitle(t);
    const who=t.handlerName||(t.caps.sign?t.receiver:t.caps.filein?"金开档案组":t.caps.confirm?t.confirmPost:t.pendingPosts?.join("、"))||(t.assignee!=="待分派"&&t.assignee)||ROLE_NAME[t.submitRole]||t.post;
    return <button type="button" key={t.id} onClick={()=>onSelect(t.id)}>
      <span>{t.file}{t.version&&<small>V{t.version.n}</small>}{t.unit&&t.unit!=="火电工程"&&<small>{t.unit}</small>}</span>
      <span>{who}</span><span>{t.fileState||t.status}</span>
      <b className={action==="查看"?"quiet":""}>{action} ›</b>
    </button>;
  })}</div>;
}

function StageNodes({stage,tasks,onSelect,initial}){
  const items=stage.nodes.map(n=>({...n,rows:tasks.filter(t=>t.nodeId===n.id)}));
  const first=items.find(n=>!/完成|已确认|不适用/.test(n.state)&&n.rows.some(t=>actionTitle(t)!=="查看"))||items.find(n=>n.rows.length&&!/完成|已确认|不适用/.test(n.state))||items[0];
  const [focus,choose]=useState(initial||first?.id);
  return <div className="node-book">
    {items.map(n=><section key={n.id}>
      <button className="node-trigger" aria-expanded={focus===n.id} onClick={()=>choose(focus===n.id?null:n.id)}>
        <span className="caret">›</span><strong>{n.name}</strong><small>{n.rows.length} 份</small><span>{n.state}</span>
      </button>
      {focus===n.id&&<div className="node-body">
        {n.release&&n.release!==NODE_GATE&&<p>{n.release}</p>}
        {n.rows.length?<ShortList rows={n.rows} onSelect={onSelect}/>:<p>当前范围暂无资料</p>}
      </div>}
    </section>)}
  </div>;
}

const groups=[
  ["启动与交割",["st-pack","st-minutes","st-hand","st-bt","ex-deliver"]],
  ["施工与验收",["bd-plan","bd-draw","bd-box","bd-start","bd-accept","bd-change","bd-fix","bd-stage"]],
  ["工程监理",["sup-plan","sup-report","sup-record"]],
  ["启动试运",["cm-parts","cm-ready","cm-grid","cm-run"]],
  ["生产移交",["cm-prod","cm-arch","cm-check","cm-sign"]],
  ["竣工与归档",["cl-settle","cl-accept","cl-draw","cl-final","cl-volume","cl-line"]]
];
const shortNames=["立项","公司设立","可研与测绘","支持意见","土地储备","现场踏勘","项目部组建","初设招采","初设审查","土地租赁","资金计划","核准与批复","评审","投资决策"];
function progress(nodes){
  const active=nodes.filter(n=>n.state!=="不适用");
  return active.length?active.filter(n=>n.state==="已完成").length+" / "+active.length+" 节点":"暂无适用节点";
}
function Timeline({ stages, current, tasks, onSelect, full=false }) {
  const [inspect,setInspect]=useState(full?stages[Math.min(current,stages.length-1)]?.id:null);
  const currentView=stages.find(s=>s.id===inspect)||stages[current]||stages.at(-1);
  const [pick,select]=useState(null);
  const build=currentView?.nodes.some(n=>n.id==="st-pack");
  const entries=build?groups.map(([name,ids])=>({name,nodes:currentView.nodes.filter(n=>ids.includes(n.id))})):currentView?.nodes.map(n=>({name:shortNames[stages.flatMap(s=>s.nodes).findIndex(x=>x.id===n.id)]||n.name,nodes:[n]}))||[];
  const chosen=entries.find(e=>e.nodes.some(n=>n.id===pick))||entries.find(e=>e.nodes.some(n=>!["已完成","不适用"].includes(n.state)))||entries[0];
  const stage=inspect===currentView?.id?currentView:null;
  function changeStage(id){setInspect(id);select(null)}
  const rail=useRef(null);
  useEffect(()=>{
    const el=rail.current;
    if(el && el.scrollWidth>el.clientWidth)el.scrollLeft=Math.max(0,(el.querySelector('button[aria-expanded="true"]')?.parentElement||el.querySelector(".active")||el.lastElementChild)?.offsetLeft-(el.offsetParent===el?0:el.offsetLeft)-20);
  },[current,inspect]);
  return <><div className="timeline" ref={rail} role="list" aria-label="项目阶段进度">{stages.map((stage, index) => <div role="listitem" className={`timeline-item ${index < current ? "past" : index === current ? "active" : "future"}`} key={stage.id}>
    <button type="button" aria-expanded={inspect===stage.id} onClick={()=>changeStage(!full&&inspect===stage.id?null:stage.id)}><span className="timeline-point">{index < current ? <CheckCircle2 size={18} /> : String(index + 1).padStart(2, "0")}</span><div><b>{stage.name}</b><small>{index < current ? "已完成" : index === current ? "当前阶段" : "待进入"} · {progress(stage.nodes)}</small></div></button>
  </div>)}</div>
  {currentView&&<div className="milestones" aria-label={currentView.name+"节点"}>{entries.map(e=><button key={e.name} aria-expanded={!!stage&&chosen===e} onClick={()=>{select(e.nodes[0]?.id);setInspect(!full&&stage&&chosen===e?null:currentView.id)}}>
    <strong>{e.name}</strong><small>{build?progress(e.nodes):e.nodes[0].state} ›</small>
  </button>)}</div>}
  {stage && <section key={stage.id} className="phase-work">
    <div className="phase-title"><h2>{stage.name}</h2>
      <div>{stages.indexOf(stage)===current&&stages[current+1]&&<button className="text-link" onClick={()=>changeStage(stages[current+1].id)}>查看下一阶段 ›</button>}
      {stages.indexOf(stage)!==current&&stages[current]&&<button className="text-link" onClick={()=>changeStage(stages[current].id)}>返回当前阶段</button>}
      {!full&&<button className="icon-button" onClick={()=>changeStage(null)} aria-label="收起节点"><X size={18}/></button>}</div>
    </div>
    <StageNodes key={chosen?.name} initial={build?undefined:chosen?.nodes[0].id} stage={build?{...stage,nodes:chosen.nodes}:stage} tasks={tasks} onSelect={onSelect}/>
  </section>}</>;
}

function ProjectNumber({view,busy,onAct}){
 const [category,setCategory]=useState(""),[project,setProject]=useState(""),[error,setError]=useState("")
 const code=projectCode(category,project)
 if(view.me.roleId!=="owner_arch"||view.me.admin)return null
 if(view.archiveCode)return <p className="muted">项目档号　JKXN-XM·{view.archiveCode.category}·{view.archiveCode.project}</p>
 return <details className="number-setup"><summary>设置项目档号</summary>
 <div className="index-editor"><label>二级类别代码<input maxLength={2} value={category} onChange={e=>setCategory(e.target.value.toUpperCase())}/></label>
 <label>项目代号<input maxLength={64} value={project} onChange={e=>setProject(e.target.value.toUpperCase())}/></label></div>
 <button className="outline-button" disabled={busy||!code} onClick={async()=>{
 if(!confirm("确认启用 JKXN-XM·"+code.category+"·"+code.project+"？启用后锁定项目代码。"))return
 try{await onAct({type:"projectCode",...code})}catch(e){setError(e.message)}
 }}>确认启用</button>{error&&<p role="alert">{error}</p>}</details>
}
function TaskDetail({ task, view, onClose, onAct, busy, archiveOnly }) {
  const [localError, setLocalError] = useState("");
  const [remark,setRemark]=useState("");
  const [file, setFile] = useState(null);
  const [note, setNote] = useState("");
  const [returnReason, setReturnReason] = useState("");

  const [volume, setVolume] = useState("");
  const [personId, setPersonId] = useState("");
  const [signers,setSigners]=useState([]);
  const [voucherNo, setVoucherNo] = useState("");
  const [basis,setBasis]=useState(""), [submitId,setSubmit]=useState(""), [reviewId,setReview]=useState("");
  const [evidence,setEvidence]=useState(""),[period,setPeriod]=useState("");
  const [change,setChange]=useState({}),[checkedChanges,markChanges]=useState([])
  const [trial,setTrial]=useState({})
  const [dates,setDates]=useState([])
  const [meta,setMeta]=useState({})
  const archiveNo=volumeCode(view.archiveCode,meta.retention,volume)
  function chooseVolume(v,retention){
    setVolume(v)
    const key=volumeCode(view.archiveCode,retention,v)
    const existing=key&&view.tasks.find(t=>t.filed?.archiveNo===key)?.filed?.meta
    setMeta({...existing,retention,checked:false})
  }
  const [auth,setAuth]=useState({})
  const [voidReason, setVoidReason] = useState("");
  const shownVersions = archiveOnly ? (task.versions || []).filter((version) => !version.replaced && !version.voided) : (task.versions || []);
  const act = async (body) => {
    setLocalError("");
    try { await onAct({ ...body, taskId: task.id }); return true; }
    catch (error) { setLocalError(error.message || "操作失败"); }
  };
  const seq = useRef(0);
  const [fields, setFields] = useState({});
  const [suggested,setSuggested]=useState({});
  const [method,setMethod]=useState("manual");
  const [sample,setSample]=useState("");
  const pendingFile=useRef(null);
  function applyResult(f,{text="",method:source="manual",detail=""}){
    const hasText=!!text.trim();
    const mode=hasText?source:"manual";
    const initial=suggest(f.name,text);
    const picks=dateOptions(f.name,text);setDates(picks);setSuggested(initial);setFields(picks.length>1?{...initial,date:""}:initial);setMethod(mode);setSample(text.trim().slice(0,1200));
    setHint(hasText?[methodLabels[mode],detail].filter(Boolean).join(" · "):"仅从文件名提取，请补录必要信息");
    setFile(f);setReading(false);
  }
  const [reading, setReading] = useState(false);
  const [hint, setHint] = useState("");
  async function chooseFile(f) {
    const id = ++seq.current;
    setFile(null); setFields({}); setHint(""); setLocalError(""); setReading(false);
    if (!f) return;
    if (!f.size || f.size > 24*1024*1024) return setLocalError("请选择非空文件，最大 24 MB");
    const mime=mimeOf(f.name);
    if(!mime)return setLocalError("暂不支持该格式，请查看支持的文件类型");
    const current=new File([f],f.name,{type:mime});
    pendingFile.current=current;
    setReading(true);
    const result=await extract(current).catch(()=>({text:""}));
    if(id===seq.current)applyResult(current,result);
  }
  async function readCompanion(source){
    if(!source||!file)return;
    if(!source.size||source.size>24*1024*1024||!/[.](pdf|dxf|png|jpe?g|bmp|webp)$/i.test(source.name))
      return setLocalError("请选择 24 MB 以内的 PDF、文本 DXF 或图签图片");
    const id=++seq.current;
    setLocalError("");setReading(true);
    const result=await extract(source).catch(()=>null);
    if(id!==seq.current)return;
    setReading(false);
    if(!result?.text?.trim())return setLocalError("未读取到图签文字，请换用清晰截图或直接补录");
    const next=suggest(file.name,result.text);
    const merged={...fields};
    for(const key of Object.keys(next)){
      if(fields[key]===suggested[key])merged[key]=next[key]||fields[key];
    }
    setMethod("aux");setSample(result.text.slice(0,1200));
    setHint("辅助图签 · "+source.name+" · 仅提交原件");
    setSuggested(next);setFields(merged);
  }
  const [progress,setProgress]=useState("")
  const [sending,setSending]=useState(false);
  const sendFile = async () => {
    if(sending||busy)return;
    setSending(true);
    try {
      if(dates.length>1&&!fields.date)throw Error("请核对文件日期");if (!file) throw new Error("请先选择文件");
      if (file.size > 24 * 1024 * 1024) throw new Error("单份文件不能超过 24 MB");
      let transfer
      const asData=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob)})
      if(file.size>2*1024*1024&&location.protocol!=="file:"){
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),n=>n.toString(16).padStart(2,"0")).join("")
        const chunk=data=>call("chunks",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({task:task.id,digest,...data})})
        const {parts:received}=await chunk({})
        const size=393216,parts=Math.ceil(file.size/size)
        for(let part=0;part<parts;part++){
          setProgress((part+1)+" / "+parts)
          if(received.includes(part))continue
          const payload=(await asData(file.slice(part*size,(part+1)*size))).split(",")[1]
          await chunk({part,payload})
        }
        transfer={digest,parts}
      }else transfer={url:await asData(file)}
      if (await act({ type: "upload", name: file.name, mime: file.type, ...transfer, voucherNo, remark, fields, method, suggested,change,trial:{...trial,plan:task.trialPlan?.plan},dates, coSigners:signers })) {setFile(null);setSigners([]);setRemark("");}
    } catch (error) { setLocalError(error.message || "文件读取失败"); } finally {setSending(false);setProgress("")}
  };
  const people = view.people || [];
  const joint=task.reviewers.length>1 && (task.reviewMode==="parallel"||task.reviewers.filter(r=>r.roleId===view.me.roleId).length>1) && !(task.nodeId==="st-minutes" && view.me.roleId==="project_lead");
  return <div className="detail-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><aside className="detail-panel" role="dialog" aria-modal="true" aria-label="资料详情">
    <div className="detail-top"><span className="eyebrow">{task.filed?.archiveNo||"资料详情"}</span><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button></div>
    <h2>{task.file}</h2><div className="detail-meta"><StateTag value={task.caps.resolve?"待确认":task.caps.confirm?"待确认节点":task.fileState || task.status} /><span>{task.unit}</span><span>{task.stage}</span></div>
    {localError&&<div className="desk-warning" role="alert">{localError}</div>}
    <div className="detail-scroll">
      {!archiveOnly&&task.status==="退回待改"&&<div className="desk-warning"><b>退回原因</b>　{task.returnReason||task.returns?.at(-1)?.reason||"请联系退回人确认"}</div>}
      <section className="detail-section route-summary"><h3>资料审批</h3>
        <RouteMap t={task}/>

      </section>
      <details className="detail-section"><summary>节点放行条件</summary><div className="gate-note"><Network size={17}/><div><b>{task.node}</b><small>{task.nodeDone?"已确认":task.caps.confirm?"可确认":task.confirmPost?"确认岗位 · "+task.confirmPost:"按资料办理结果完成"}</small></div></div>
      <p className="basis">{task.filing||"无需单独入卷"}</p></details>
      {!archiveOnly&&task.repeatable&&<section className="detail-section action-block"><h3>新增报送</h3><input value={period} placeholder="月份、会议编号或单号" maxLength={40} onChange={e=>setPeriod(e.target.value)}/><button className="outline-button" disabled={!period.trim()||busy} onClick={async()=>{if(await act({type:"repeat",period}))onClose()}}>创建独立报送任务</button></section>}
      <section className="detail-section"><h3>{archiveOnly ? "最终版文件" : "文件版本"}</h3>{shownVersions.length ? <div className="version-list">{shownVersions.map((v) => <div key={v.n}><div><b>{v.stepTitle?v.stepTitle+" · ":""}V{v.revisionNo||v.n} · {v.name}</b>{v.quality===false&&<p className="return-note">文件格式异常，请退回补正</p>}<small>{v.byName} · {v.at}{v.replaced ? " · 已替换" : ""}{v.voided ? " · 已作废" : ""}</small>{v.change&&<p>{Object.values(v.change).join(" · ")}</p>}{v.trial&&<p>{v.trial.plan} · {v.trial.start} 至 {v.trial.end} · {v.trial.witness} · {v.trial.result}</p>}{v.remark&&<p className="version-remark">提交备注　{v.remark}</p>}{v.fields && <small className="index-line">{[v.fields.number,v.fields.drawing,v.fields.date,v.fields.organization,v.fields.discipline,v.fields.revision&&"版次 "+v.fields.revision,...(v.fields.keywords||[])].filter(Boolean).join(" · ")}</small>}
        {v.fields?.suggested&&<details className="index-audit"><summary>著录对照 · {methodLabels[v.fields.method]}</summary>
          {Object.entries(fieldLabels).map(([key,label])=>{
            const pretty=x=>Array.isArray(x)?x.join("、"):x||"";
            const before=pretty(v.fields.suggested[key]),after=pretty(v.fields[key]);
            return before||after?<p key={key}>{label}　{before!==after&&<del>{before||"空"}</del>} {after||"已清空"}</p>:null;
          })}</details>}</div>{v.url && inline(v.mime) && task.caps.preview && <a className="text-link" href={v.url} target="_blank" rel="noreferrer">查看</a>}{v.url && task.caps.download && <a className="text-link" href={`${v.url}?download=1`} target="_blank" rel="noreferrer">下载</a>}</div>)}</div> : <p className="muted">尚未上传文件</p>}{task.filed && <div className="filed-note"><CheckCircle2 size={18} />{task.filed.valid?"已入卷":"待复核"} · 档号 {task.filed.archiveNo}</div>}</section>
      {(task.returns || []).length > 0 && <section className="detail-section"><h3>退回记录</h3>{task.returns.map((r, i) => <p className="return-note" key={i}><b>V{r.version} · {r.name}</b><small>{r.at}</small><span>{r.reason}</span></p>)}</section>}
      {task.legacyReview&&!task.filed&&<p className="pending-line">历史入卷待复核</p>}
      {task.file==="试运记录"&&<section className="detail-section">
       {task.trialPlan&&<p>批准方案　{task.trialPlan.plan} · 考核 {task.trialPlan.hours} 小时</p>}
       {!task.trialPlan&&<p>待项目负责人登记试运方案</p>}
       {view.me.roleId==="project_lead"&&!view.me.admin&&!task.filed&&(!task.version||task.status==="退回待改")&&<>
       <div className="index-editor"><label>批准方案编号<input value={trial.plan||""} onChange={e=>setTrial({...trial,plan:e.target.value})}/></label>
       <label>考核时长（小时）<input type="number" min="1" value={trial.hours||""} onChange={e=>setTrial({...trial,hours:e.target.value})}/></label></div>
       <button className="outline-button" disabled={busy||!trial.plan||!trial.hours} onClick={()=>act({type:"trialPlan",...trial})}>登记方案</button></>}
      </section>}
      {!!task.missing?.length&&<details className="pending-line pending-docs"><summary>前置资料待办结 · {task.missing.length} 项</summary><ul>{task.missing.map((v,i)=><li key={i}>{v}</li>)}</ul></details>}
      {task.filed?.meta&&<p className="pending-line">{task.filed.meta.title} · 卷内件号 {String(task.filed.meta.item).padStart(4,"0")} · {task.filed.meta.pages} 页　{task.received?"已签收":"待移交"}</p>}
      {task.mandate&&<p className="pending-line">授权文号　{task.mandate.no}　有效至 {new Date(task.mandate.until).toLocaleDateString()}</p>}
      {view.me.admin&&!archiveOnly&&["cl-final","cl-accept"].includes(task.nodeId)&&!task.filed&&<section className="detail-section"><h3>确认人授权</h3><div className="index-editor">
        <label>项目负责人<select value={auth.accountId||""} onChange={e=>setAuth({...auth,accountId:e.target.value})}><option value="">请选择</option>{view.people.filter(p=>p.roleId==="project_lead").map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>授权文号<input value={auth.no||""} onChange={e=>setAuth({...auth,no:e.target.value})}/></label>
        <label>有效期至<input type="date" value={auth.until||""} onChange={e=>setAuth({...auth,until:e.target.value})}/></label></div>
        <button className="outline-button" disabled={busy} onClick={()=>act({type:"mandate",...auth})}>保存授权</button></section>}
      {view.me.admin&&<details className="detail-section"><summary>操作日志</summary><div className="log-list">{(task.logs || []).length ? task.logs.slice().reverse().map((r, i) => <div key={i}><span className="log-dot" /><div><b>{r.act}</b><small>{r.name} · {r.at}</small><p>{r.note}</p></div></div>) : <p className="muted">暂无操作记录</p>}</div></details>}
      {task.caps.resolve && <section className="detail-section action-block"><h3>确认适用范围</h3>
          <label>确认说明<textarea maxLength={300} value={basis} placeholder="填写调整原因" onChange={e=>setBasis(e.target.value)}/></label>
          {[["提交人",submitId,setSubmit,task.submitRole],["审核人",reviewId,setReview,task.reviewers.length]].map(([label,value,set,fixed])=>fixed?null:<label key={label}>{label}<select value={value} onChange={e=>set(e.target.value)}><option value="">列为必交时选择</option>{view.people.filter(a=>!a.roleId.startsWith("sec_")&&a.roleId!=="platform_admin").map(a=><option key={a.id} value={a.id}>{a.name} · {a.post}</option>)}</select></label>)}
          <div className="button-row">{[true,false].map(required=><button key={String(required)} disabled={busy||!basis.trim()||(!required&&!!task.version)} className={required?"primary-button":"outline-button"} onClick={()=>{if(window.confirm("确认将本项登记为"+(required?"必交":"不适用")+"？"))act({type:"resolve",required,basis,submitId,reviewId})}}>{required?"列为必交":"本项不适用"}</button>)}</div></section>}
        {!archiveOnly && (task.caps.upload || task.caps.approve || task.caps.return || task.caps.sign || task.caps.filein || task.caps.start || task.caps.occur || task.caps.assign || (task.filed&&view.me.roleId==="owner_arch") || task.caps.confirm) && <section className="detail-section action-section"><h3>办理操作</h3>
        {task.caps.upload&&["bd-change","bd-fix"].includes(task.nodeId)&&<div className="index-editor">{Object.entries({ref:"变更或整改单号",drawing:"关联图号或系统",approval:"批准记录",execution:"实施记录",acceptance:"验收或复查记录",revision:"竣工图版次或未涉及原因"}).map(([k,label])=><label key={k}>{label}<input value={change[k]||""} onChange={e=>setChange({...change,[k]:e.target.value})}/></label>)}</div>}
        {task.changes?.length>0&&task.stepKind==="confirm"&&task.caps.approve&&<div className="action-block"><b>核对变更及整改</b>{task.changes.map(r=><label key={r.id} className="check-line"><input type="checkbox" checked={checkedChanges.includes(r.id)} onChange={e=>markChanges(e.target.checked?[...checkedChanges,r.id]:checkedChanges.filter(id=>id!==r.id))}/>{r.ref} · {r.drawing} · {r.revision} · {r.acceptance}</label>)}</div>}
        {task.caps.upload&&task.file==="试运记录"&&<div className="index-editor">{Object.entries({start:"试运开始",end:"试运结束",witness:"见证人"}).map(([k,label])=><label key={k}>{label}<input type={["start","end"].includes(k)?"datetime-local":"text"} value={trial[k]||""} onChange={e=>setTrial({...trial,[k]:e.target.value})}/></label>)}<label>考核结论<select value={trial.result||""} onChange={e=>setTrial({...trial,result:e.target.value})}><option value="">请选择</option><option>通过</option><option>未通过</option></select></label>{trial.result==="未通过"&&<p>须重新试运</p>}</div>}
        {task.caps.start && <button disabled={busy} className="primary-button" onClick={() => act({ type: "start" })}>发起当前事项</button>}
        {task.caps.occur && <button disabled={busy} className="primary-button" onClick={() => act({ type: "occur" })}>登记已发生</button>}
        {!!task.coSigners?.length && <details className="extra-seat"><summary>追加会签人{signers.length?" · 已选 "+signers.length+" 人":""}</summary>
        {task.coSigners.map(person=>task.caps.approve?<button className="outline-button" disabled={busy} key={person.id} onClick={()=>act({type:"addReviewer",accountId:person.id,roleId:person.roleId})}>邀请 {person.name} 会签</button>:<label key={person.id}><input type="checkbox" checked={signers.includes(person.id)} onChange={e=>setSigners(e.target.checked?[...signers,person.id]:signers.filter(id=>id!==person.id))}/>{person.name} · {person.post}</label>)}
        </details>}
        {task.caps.upload && <div className="action-block"><label>提交文件<input type="file" accept={accept} disabled={busy||sending||reading} onChange={e=>{chooseFile(e.target.files?.[0]);e.target.value=""}} /></label>
          <details className="file-formats"><summary>支持的格式 · 单份最大 24 MB</summary>
          <p>正文与表格　PDF、DOCX、PPTX、ODT、Excel、ODS、CSV、TSV、TXT、文本 DXF</p>
          <p>本地文字识别　扫描 PDF 首页、PNG、JPG、BMP、WebP</p>
          <p>原件保存，人工著录　DWG、DGN、RVT、OFD、旧版 Word、音视频、压缩包等</p>
          <small>{accept.replaceAll(".","").replaceAll(","," · ").toUpperCase()}</small></details>
          {reading&&<div className="reader-progress"><small role="status">正在本机识别…</small><button type="button" className="text-link" onClick={()=>{++seq.current;if(file)setReading(false);else applyResult(pendingFile.current,{})}}>跳过识别</button></div>}
          {file&&<><strong className="chosen-name">{file.name}</strong>
            <details className="index-fields"><summary>自动识别信息 · 可修改</summary><small>{hint}</small>
            {/\.(?:dwg|dxf|dgn|dwf|dwfx|rvt|dwt|nwd|skp|ifc|stp|step|slddrw|plt|ofd|tiff?)$/i.test(file.name)&&
              <details className="file-formats"><summary>从 PDF、DXF 或截图读取图签</summary>
                <small>仅在本机读取，保留已人工修改的字段。</small>
                <label>选择辅助图签<input type="file" accept=".pdf,.dxf,.png,.jpg,.jpeg,.bmp,.webp" disabled={sending||reading} onChange={e=>{readCompanion(e.target.files?.[0]);e.target.value=""}}/></label>
              </details>}
            {sample&&<details><summary>对照提取文字</summary><pre>{sample}</pre></details>}
            {dates.length>1&&<div className="button-row"><b>核对文件日期</b>{dates.map(d=><button key={d.value} type="button" className="outline-button" onClick={()=>setFields({...fields,date:d.value})}>{d.label} · {d.value}</button>)}</div>}
            <div className="index-editor">{Object.entries(fieldLabels).map(([key,label])=><label key={key}>{label}
              <input value={fields[key]||""} aria-label={label} disabled={sending||reading} placeholder="可补录" maxLength={key==="keywords"?150:64} onChange={e=>setFields({...fields,[key]:e.target.value})}/>
              {fields[key]!==suggested[key]&&<button type="button" className="text-link" disabled={sending||reading} onClick={()=>setFields({...fields,[key]:suggested[key]})}>恢复原值　{suggested[key]||"空"}</button>}
            </label>)}</div>
            </details></>}
          <label>提交备注（选填）<textarea rows={2} maxLength={500} value={remark} disabled={busy||sending} onChange={e=>setRemark(e.target.value)} placeholder="补充说明或本次修改内容"/></label>{task.kind === "voucher" && <input value={voucherNo} onChange={(e) => setVoucherNo(e.target.value)} placeholder="凭证号" />}<button disabled={busy || !file || reading || sending || (task.file==="试运记录"&&(!task.trialPlan||trial.result!=="通过"))} className="primary-button" onClick={sendFile}>{sending?"正在提交 "+progress:task.status === "退回待改" ? `提交 V${(task.versions?.at(-1)?.n || 0) + 1} 修订版` : signers.length?"提交并发起会签":"上传并提交"}</button><small>重传会生成新版本，旧版与审核记录保留。</small></div>}
        {task.caps.approve && <div className="action-block"><label>通过意见<textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="填写意见" /></label><button disabled={busy} className="primary-button" onClick={() => act({ type: "review", pass: true, checkedChanges,note })}>{task.stepKind==="confirm"?"确认通过":joint?"会签通过":"审核通过"}</button></div>}
        {task.caps.return && !task.filed && <div className="action-block"><label>退回原因（必填）<textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="说明需要补充或修改的内容" /></label><button disabled={busy} className="danger-button" onClick={() => act({ type: task.status === "待签收" ? "handback" : "review", pass: false, note: returnReason })}>退回修改</button></div>}
        {task.caps.sign && <div className="action-block"><div className="two-inputs">{task.approvalSteps?.length > 0 && <input value={volume} onChange={(e) => setVolume(e.target.value)} placeholder="移交批次（必填）" />}</div><button disabled={busy} className="primary-button" onClick={() => act({ type: "sign", batch: volume, opinion: "签收" })}>签收文件</button></div>}
        {task.caps.filein && <div className="action-block"><ProjectNumber view={view} busy={busy} onAct={act}/>
        {view.archiveCode&&<><div className="index-editor"><label>保管期限<select value={meta.retention||""} onChange={e=>chooseVolume(volume,e.target.value)}><option value="">请选择</option><option value="Y">永久</option><option value="D30">30 年</option><option value="D10">10 年</option></select></label><label>案卷号<input inputMode="numeric" maxLength={4} value={volume} onChange={e=>chooseVolume(e.target.value,meta.retention)}/></label></div>
        {archiveNo&&<p className="pending-line">档号　{archiveNo}</p>}
        <div className="index-editor">{Object.entries({year:"年度",title:"卷题名",level:"密级",medium:"载体",location:"库位",item:"卷内件号",pages:"页数",seal:"签章核验结果"}).map(([k,label])=><label key={k}>{label}<input value={meta[k]||""} onChange={e=>setMeta({...meta,[k]:e.target.value})}/></label>)}</div>
        <label className="check-line"><input type="checkbox" checked={!!meta.checked} onChange={e=>setMeta({...meta,checked:e.target.checked})}/>已核对原件、完整性、可读性、签章和安全检测结果</label><button disabled={busy||!archiveNo||!meta.checked} className="primary-button" onClick={() => act({ type: "filein", meta, archiveNo, vol: volume })}>确认最终版并入卷</button></>}</div>}
        {task.caps.confirm&&task.nodeId==="st-minutes"&&<label>决议编号及印发文件号<input value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={200} placeholder="决议编号及印发文件号"/></label>}
        {task.caps.confirm && <button disabled={busy||(task.nodeId==="st-minutes"&&!evidence.trim())} className="outline-button" onClick={() => act({ type: "confirm", evidence, nodeId: task.nodeId, unitId: task.unitId, sec: task.sec })}>确认节点完成</button>}
        {task.caps.assign && !task.filed && !task.approvalSteps?.length && !task.route && people.length > 0 && <div className="action-block"><label>分派办理人<select value={personId} onChange={(e) => setPersonId(e.target.value)}><option value="">选择账号</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.post}</option>)}</select></label><div className="button-row"><button disabled={busy || !personId} className="outline-button" onClick={() => act({ type: "assign", accountId: personId, slot: "submit" })}>分派提交</button><button disabled={busy || !personId} className="outline-button" onClick={() => act({ type: "assign", accountId: personId, slot: "review" })}>分派审核</button><button disabled={busy || !personId} className="outline-button" onClick={() => act({ type: "assign", accountId: personId, slot: "receive" })}>分派接收</button></div></div>}
        {(task.filed||task.legacyReview)&&(task.caps.assign||view.me.roleId==="owner_arch"||(view.me.roleId==="owner_leader"&&task.correction))&&<div className="action-block">
          {task.correction&&<p>待复核 · {task.correction.reason}</p>}
          {task.correction?.by===view.me.id?<button className="outline-button" onClick={()=>act({type:"cancelCorrection"})}>撤回补正申请</button>:(!task.correction||["owner_arch","owner_leader"].includes(view.me.roleId))&&<>
          <label>{task.correction?"复核意见":"补正原因"}<textarea value={voidReason} onChange={e=>setVoidReason(e.target.value)}/></label>
          <button className="danger-button" disabled={busy||!voidReason.trim()} onClick={()=>act({type:task.correction?"void":"requestCorrection",version:task.correction?.version||task.filed?.version||task.version?.n,reason:voidReason})}>{task.correction?"批准补正并退回重办":"申请补正"}</button></>}</div>}
      </section>}
    </div>
  </aside></div>;
}

function HandoverPanel({ view, me, onAct, onSelect, busy }) {
  const [chosen, setChosen] = useState([]);
  const [receiverId, setReceiverId] = useState("");
  const [archiveNo, setArchiveNo] = useState("");
  const [volume, setVolume] = useState("");
  const [supplementOf, setSupplementOf] = useState("");
  const [rejected, setRejected] = useState({});
  const [reason, setReason] = useState("");
  const [opinion, setOpinion] = useState("");
  const [localError, setLocalError] = useState("");
  const candidates = view.tasks.filter(t=>((t.filed?.meta&&t.final&&!t.received)||(t.nodeId==="cm-sign"&&t.status==="待签收"))&&!view.batches.some(b=>b.status==="待签收"&&b.items.some(i=>i.taskId===t.id&&i.version===t.version.n&&(i.operational||i.itemNo!=null||!t.renewed))));
  const canBatch = me.isAdmin || ["owner_eng", "owner_leader", "kean"].includes(me.roleId);
  const selected = candidates.filter((task) => chosen.includes(task.id));
  const sameScope = selected.every((task) => task.unitId === selected[0]?.unitId && task.sec === selected[0]?.sec);
  const perform = async (body) => { setLocalError(""); try { await onAct(body); return true; } catch (error) { setLocalError(error.message || "操作失败"); return false; } };
  const createBatch = async () => {
    if (!selected.length) return setLocalError("请先勾选资料");
    if (!sameScope) return setLocalError("一个批次只能选择同一机组和标段的资料");
    if(selected.some(t=>t.nodeId==="cm-sign")&&(!archiveNo.trim()||!volume.trim()))return setLocalError("请填写交接编号和批次编号")
    if (!receiverId) return setLocalError("请选择接收人");
    const done = await perform({ type: supplementOf ? "reissue" : "batch", taskIds: chosen, receiverId, archiveNo, volume, unitId: selected[0].unitId, sec: selected[0].sec, supplementOf });
    if (done) { setChosen([]); setSupplementOf(""); }
  };
  const signBatch = async (batch) => {
    const reject = batch.items.filter((item) => rejected[`${batch.id}:${item.taskId}`]).map((item) => ({ taskId: item.taskId }));
    if (reject.length && !reason.trim()) return setLocalError("退回资料时必须填写原因");
    const done = await perform({ type: "batchSign", batchId: batch.id, reject, reason, opinion });
    if (done) { setReason(""); setOpinion(""); setRejected({}); }
  };
  const pending=view.batches.filter(b=>b.receiverId===me.id&&b.status==="待签收").length;
  if(!view.batches.length&&!(canBatch&&candidates.length))return null;
  return <details className="batch-drawer" open={pending>0||location.hash==="#handover"}>
    <summary>{pending?"待签收移交批次 · "+pending:"批量移交与记录"}</summary>
    <div className="handover-grid">
    {localError && <p className="global-error" role="alert">{localError}</p>}
    {canBatch && candidates.length>0 && <section className="card"><div className="section-heading"><div><h2>建立移交批次</h2><p className="muted">选择已审核且需要移交的资料。每批限定同一机组与标段。</p></div><b className="count-pill">{chosen.length}</b></div>
      <div className="batch-candidates">{candidates.length ? candidates.map((task) => <label key={task.id} className="batch-candidate"><input type="checkbox" checked={chosen.includes(task.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, task.id] : chosen.filter((id) => id !== task.id))} /><span><b>{task.file} · V{task.version.n}</b><small>{task.unit} · {task.fileState}</small></span><button type="button" className="text-link" onClick={() => onSelect(task.id)}>查看</button></label>) : <div className="empty-state">暂无可移交的资料</div>}</div>
      {candidates.length > 0 && <div className="batch-form"><label>指定接收人<select value={receiverId} onChange={(event) => setReceiverId(event.target.value)}><option value="">请选择接收账号</option>{view.people.filter((person) => person.id !== me.id&&["owner_arch","gm_office","branch"].includes(person.roleId)).map((person) => <option key={person.id} value={person.id}>{person.name} · {person.post}</option>)}</select></label>{selected.some(t=>t.nodeId==="cm-sign")&&<><label>交接编号<input value={archiveNo} onChange={e=>setArchiveNo(e.target.value)}/></label><label>交接批次<input value={volume} onChange={e=>setVolume(e.target.value)}/></label></>}<label>补发原批次<select value={supplementOf} onChange={(event) => setSupplementOf(event.target.value)}><option value="">首次移交</option>{view.batches.filter((batch) => batch.status === "部分退回" || batch.status === "已退回").map((batch) => <option key={batch.id} value={batch.id}>{batch.id} · {batch.status}</option>)}</select></label><button className="primary-button" disabled={busy} onClick={createBatch}>{supplementOf ? "建立补发批次" : "建立移交批次"}</button></div>}
    </section>}
    <section className="card"><div className="section-heading"><div><h2>移交批次与逐件签收</h2><p className="muted">接收人核对锁定版本；不合格的资料逐件退回，未退回件保留签收记录。</p></div><b className="count-pill">{view.batches.length}</b></div>{view.batches.length ? view.batches.slice().reverse().map((batch) => <div className="batch-record" key={batch.id}><div className="batch-header"><div><b>{batch.id}</b><small>{batch.supplementOf ? `补发自 ${batch.supplementOf} · ` : ""}{batch.items.length} 份资料</small></div><StateTag value={batch.status} /></div><div className="batch-items">{batch.items.map((item) => <label key={item.taskId}><input type="checkbox" aria-label={`退回 ${item.file}`} disabled={batch.receiverId !== me.id || batch.status !== "待签收"} checked={!!rejected[`${batch.id}:${item.taskId}`]} onChange={(event) => setRejected({ ...rejected, [`${batch.id}:${item.taskId}`]: event.target.checked })} /><span>{item.file} · V{item.version}</span><small>{item.archiveNo} · {item.itemNo?"卷内件号 "+String(item.itemNo).padStart(4,"0"):item.volume}</small></label>)}</div>{batch.returns?.length > 0 && <p className="return-note">已退回 {batch.returns.map((item) => item.taskId).join("、")}，请补正后另建补发批次。</p>}{batch.receiverId === me.id && batch.status === "待签收" && <div className="batch-form"><label>签收意见<input value={opinion} onChange={(event) => setOpinion(event.target.value)} placeholder="核对意见" /></label><label>退回原因（勾选退回件时必填）<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="说明缺项或不一致之处" /></label><button className="primary-button" disabled={busy} onClick={() => signBatch(batch)}>确认逐件签收结果</button></div>}</div>) : <div className="empty-state">暂无移交批次</div>}</section>
  </div></details>;
}

export default function Home() {
  const [me, setMe] = useState(null);
  const [view, setView] = useState(null);
  const [requestedTab, setTab] = useState("home");
  const restricted=["accounts","routes","logs"];
  const tab=restricted.includes(requestedTab)&&!me?.isAdmin?"home":requestedTab;
  const [scope, setScope] = useState("project");
  const [selectedId, setSelectedId] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [shownCount, setShownCount] = useState(100);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [archiveStage,setArchiveStage]=useState("");
  const [filedOnly,setFiledOnly]=useState(true);
  const [adding, setAdding] = useState(false);
  const [newAccount, setNewAccount] = useState({ username: "", displayName: "", roleId: "", password: "" });

  const refresh = useCallback(async (chosen = scope) => {
    const mine = await call("me");
    const desk = await call(`desk?scope=${encodeURIComponent(chosen)}`);
    setMe(mine); setView(desk);
    if (mine.isAdmin) setAccounts(await call("accounts"));
    return desk;
  }, [scope]);

  useEffect(() => {
    const initialHash = setTimeout(() => {setTab(navHash());setMissingOnly(location.hash==="#search/missing");}, 0);
    const change = () => { setFiledOnly(true); setArchiveStage(""); setTab(navHash()); setMissingOnly(location.hash==="#search/missing"); setQuery(""); setShownCount(100); setSelectedId(""); setNavOpen(false); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", change);
    // Never reopen the workspace from a saved browser cookie alone.
    const url=new URL(location.href);
    if(url.searchParams.get("owner_return")==="1"){
      const clicked=Number(sessionStorage.getItem("explicit-owner"));
      sessionStorage.removeItem("explicit-owner");
      history.replaceState(null,"",url.pathname);
      if(clicked && Date.now()-clicked<300000){
        setLoading(true);
        call("me").then(user=>{
          if(!user.federated)throw new Error("请使用账号密码登录");
          return refresh();
        }).catch(()=>setError("请使用账号密码登录")).finally(()=>setLoading(false));
      }
    }
    const restored=event=>{if(event.persisted)location.reload()};
    window.addEventListener("pageshow",restored);
    return () => { clearTimeout(initialHash); window.removeEventListener("pageshow",restored); window.removeEventListener("hashchange", change); };
    // Initialization runs once; scope changes use the explicit range selector above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedId && !navOpen) return;
    const closeOnEscape = (event) => { if (event.key === "Escape") { setSelectedId(""); setNavOpen(false); } };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedId, navOpen]);

  const login = async (username, password) => {
    setBusy(true); setError("");
    try { await call("login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) }); await refresh(); location.hash = "#home"; }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const logout = async () => {
    if (me?.federated) { window.location.href = "/signout-with-chatgpt?return_to=/"; return; }
    try { await call("logout", { method: "POST" }); } catch {}
    setAdding(false); setMe(null); setView(null); setAccounts([]); setNewAccount({username:"",displayName:"",password:"",roleId:""}); setScope("project"); setSelectedId(""); location.hash = "#login";
  };
  const act = async (body) => {
    setBusy(true); setError("");
    try { await call("act", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, rev: view.rev }) }); await refresh(); }
    catch (e) {
      if(e.status===409){
        try { await refresh(); e.message="资料已更新，请核对最新状态后再次提交。"; }
        catch { e.message="同步失败，请保留草稿并检查网络。"; }
      }
      setError(e.message); throw e;
    } finally { setBusy(false); }
  };
  const saveAccount = async () => {
    setBusy(true); setError("");
    try { await call("accounts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(newAccount) }); setAdding(false); setNewAccount({ username: "", displayName: "", roleId: "", password: "" }); await refresh(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const setAccount = async (id, change) => {
    setBusy(true); setError("");
    try { await call(`accounts/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }); await refresh(); return true; }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  useEffect(()=>{
    if(!me?.id||busy||selectedId||adding||tab==="accounts"||tab==="routes")return;
    let active=true,checking=false;
    const sync=async()=>{
      if(document.hidden||checking)return;
      checking=true;
      try{
        const next=await call("desk?scope="+encodeURIComponent(scope));
        if(active)setView(prev=>prev&&prev.rev<next.rev?next:prev);
      }catch{}finally{checking=false}
    };
    const timer=setInterval(sync,45000);
    window.addEventListener("focus",sync);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener("focus",sync)};
  },[me?.id,busy,selectedId,adding,tab,scope]);
  useEffect(()=>{
    if(tab!=="logs"||!me?.isAdmin)return
    let live=true
    call("desk?audit=1&scope="+encodeURIComponent(scope)).then(data=>{if(live)setView(data)}).catch(e=>setError(e.message))
    return ()=>{live=false}
  },[tab,scope,me?.id])
  const selected = useMemo(() => view?.tasks.find((t) => t.id === selectedId), [view, selectedId]);
  const stages = view?.home.stages || [];
  const firstOpenStage = stages.findIndex(stage => !stage.complete);
  const currentStage = firstOpenStage < 0 ? stages.length : firstOpenStage;
  const taskIds = view?.home.mine || {};
  const mineIds = new Set([...(taskIds.plans||[]),...(taskIds.mandates||[]),...(taskIds.corrections||[]),...(taskIds.resolve || []), ...(taskIds.submit || []), ...(taskIds.returned || []), ...(taskIds.review || []), ...(taskIds.confirm || []), ...(taskIds.sign || []), ...(taskIds.filing || [])]);
  const mineTasks = view?.tasks.filter((t) => mineIds.has(t.id)) || [];
  const finalTasks = view?.tasks.filter((t) => t.final && t.version) || [];
  const matches=t=>matchesTask(t,query);
  const missingIds = new Set(view?.queues.missing.map(t=>t.id));
  const filtered = view?.tasks.filter(t=>(!missingOnly || missingIds.has(t.id)) && matches(t)) || [];
  const archiveRows = finalTasks.filter(t=>(!archiveStage||t.stage===archiveStage)&&(filedOnly?!!t.filed:!t.filed) && matches(t));
  const inbox=view?.batches.filter(b=>b.receiverId===me?.id&&b.status==="待签收").length||0;
  const todo=mineTasks.length+inbox+(view?.inbox?.length||0);
  const title = NAV.find(([key]) => key === tab)?.[1] || "项目总览";

  if (loading) return <div className="boot-screen" role="status" aria-label="正在加载"><Brand /><i /></div>;
  if (!me || !view) return <Login onLogin={login} error={error} busy={busy} />;

  return <div className="app-shell">
    {navOpen && <button className="sidebar-scrim" aria-label="关闭菜单" onClick={() => setNavOpen(false)} />}
    <aside className={`sidebar ${navOpen ? "open" : ""}`}><div className="sidebar-brand"><Brand compact /><span className="sidebar-brand-sub">毕节火电工程档案</span></div><div className="rail-stage"><small>项目阶段 <span>{Math.min(currentStage+1,stages.length)} / {stages.length}</span></small><b>{stages[currentStage]?.name||"全部阶段已完成"}</b><div>{stages.map((stage,i)=><i key={stage.id} className={stage.complete?"done":i===currentStage?"now":""}/>)}</div></div><nav aria-label="主导航">{NAV.filter(([key]) => !restricted.includes(key) || me.isAdmin).map(([key, label, Icon]) => <a key={key} onClick={()=>setNavOpen(false)} href={`#${key}`} className={tab === key ? "active" : ""} aria-current={tab === key ? "page" : undefined}><Icon size={18} /><span>{label}</span>{key==="tasks"&&todo>0&&<small className="nav-count" aria-label={todo+" 项待办"}>{todo>99?"99+":todo}</small>}</a>)}</nav><div className="sidebar-foot"><span className="online-dot" />档案工作台</div></aside>
    <div className="workspace"><header className="topbar"><button className="icon-button mobile-menu" onClick={() => setNavOpen(!navOpen)} aria-expanded={navOpen} aria-label="打开菜单"><Menu size={22} />{todo>0&&<i className="menu-pip"/>}</button><div className="breadcrumb">毕节火电 <span>/</span> {title}</div><div className="top-actions">{!me.isAdmin&&ROLE_NAME[me.roleId]!==me.name && <span className="role-pill">{ROLE_NAME[me.roleId] || me.roleId}</span>}<span className="avatar">{me.name?.[0] || "金"}</span><span className="top-name">{me.name}</span><button className="icon-button" onClick={logout} title="退出登录" aria-label="退出登录"><LogOut size={18} /></button></div></header>
      {error && <div className="global-error" role="alert">{error}<button onClick={() => setError("")} aria-label="关闭错误"><X size={16} /></button></div>}
      <main className="content" key={tab}>
        <div className="page-heading"><div><h1>{title}</h1></div>{tab==="accounts" ? <button className={adding?"outline-button":"primary-button"} disabled={busy} aria-expanded={adding} onClick={()=>{setAdding(!adding);setNewAccount({username:"",displayName:"",password:"",roleId:""})}}>{adding?"取消":"新增账号"}</button> : <select aria-label="范围" value={scope} onChange={async (e) => { const next = e.target.value; setScope(next); setShownCount(100); setSelectedId(""); try { await refresh(next); } catch (err) { setError(err.message); } }}><option value="project">整个项目</option>{view.scopes.filter((s) => s.id !== "project").map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}</div>
        {tab === "home" && <><section className="hero-panel"><div><span className="eyebrow light">当前阶段</span><h2>{stages[currentStage]?.name || "全部阶段已完成"}</h2><p>{view.project.name}</p><a href={todo?"#tasks":"#stages"} className="hero-action">{todo?"办理任务":"查看阶段资料"} ›</a></div><a className="phase-cover" href="#stages" aria-label="查看阶段资料"><PhasePhoto index={currentStage}/></a></section>{view.delivery?.expected>0&&<div className="delivery-track"><strong>档案移交</strong><span>应交 {view.delivery.expected}</span><span>入卷 {view.delivery.filed}</span><span>签收 {view.delivery.received}</span><progress value={view.delivery.received} max={view.delivery.expected}/><a href="#handover">未签收 {view.delivery.outstanding} ›</a></div>}<div className="metrics"><a href="#archive"><Archive size={20} /><span>正式入卷</span><b>{finalTasks.filter(t=>t.filed).length}</b></a><a href="#tasks"><FileClock size={20} /><span>我的待办{todo>0&&<i className="todo-pip"/>}</span><b>{todo}</b></a><a href="#search/missing"><Files size={20} /><span>应交缺件</span><b>{view.home.archive.missing}</b></a><a href="#stages"><ShieldCheck size={20} /><span>节点确认</span><b>{view.home.confirm.num}/{view.home.confirm.den}</b></a></div><section className="card stage-card"><div className="section-heading"><div><h2>工程进度</h2></div><a className="text-link" href="#stages">查看阶段资料</a></div><Timeline stages={stages} current={currentStage} tasks={view.tasks} onSelect={setSelectedId} /></section>{mineTasks.length>0&&<section className="card"><div className="section-heading"><h2>待我办理</h2><a href="#tasks" className="text-link">全部任务 ›</a></div><ShortList rows={mineTasks.slice(0,5)} onSelect={setSelectedId}/></section>}</>}
        {tab==="stages"&&<section className="card stage-card">
          {currentStage===stages.length&&<a href="#archive" className="text-link">全部阶段已完成 · 查看最终档案库 ›</a>}
          <MaterialCatalog view={view} act={act} select={setSelectedId} busy={busy}/>
          <Timeline full key={scope+currentStage} stages={stages} current={currentStage} tasks={view.tasks} onSelect={setSelectedId}/>
        </section>}
        {tab==="tasks"&&<>
          {view.inbox.map(i=><div className="pending-line" key={i.batchId+i.taskId}>补正通知 · {i.batchId} · {i.taskId} V{i.version}　{i.reason}<button className="outline-button" onClick={()=>act({type:"ackCorrection",taskId:i.taskId,batchId:i.batchId})}>确认收到</button></div>)}
          {view.tasks.some(t=>t.toDeliver&&!t.received)&&<details className="batch-drawer" open={location.hash==="#handover"}><summary>待移交清单 · {view.tasks.filter(t=>t.toDeliver&&!t.received).length}</summary><TaskRows tasks={view.tasks.filter(t=>t.toDeliver&&!t.received)} onSelect={setSelectedId}/></details>}
          <HandoverPanel key={scope} view={view} me={me} onAct={act} onSelect={setSelectedId} busy={busy}/>
          <section className="card"><div className="section-heading"><h2>待我办理</h2><b className="count-pill">{mineTasks.length}</b></div>
          {mineTasks.length?<ShortList rows={mineTasks} onSelect={setSelectedId}/>:<p className="muted">暂无待办资料</p>}</section>
        </>}
        {tab === "archive" && <section className="card"><ProjectNumber view={view} busy={busy} onAct={act}/><div className="section-heading"><div className="archive-tabs">{["正式入卷","业务定稿"].map((label,i)=><button key={label} aria-pressed={filedOnly===(i===0)} onClick={()=>setFiledOnly(i===0)}>{label}</button>)}</div><b className="count-pill">{archiveRows.length}</b></div><div className="search-wrap"><Search size={18} /><input value={query} onChange={(e) => { setQuery(e.target.value); setShownCount(100); }} aria-label="检索最终档案" placeholder="档号、编号、人员或关键词，用空格组合查询" /></div><TaskRows tools archive stageControl={<select className="stage-choice" aria-label="按阶段筛选" value={archiveStage} onChange={e=>setArchiveStage(e.target.value)}><option value="">全部阶段</option>{[...new Set(finalTasks.map(t=>t.stage))].map(stage=><option key={stage}>{stage}</option>)}</select>} tasks={archiveRows} onSelect={setSelectedId} empty="暂无符合条件的档案" /></section>}
        {tab === "search" && <section className="card"><div className="section-heading"><div><div className="filter-links"><a aria-current={!missingOnly} href="#search">全部资料</a><a aria-current={missingOnly} href="#search/missing">应交缺件</a></div></div><b className="count-pill">{filtered.length}</b></div><div className="search-wrap"><Search size={18} /><input value={query} onChange={(e) => { setQuery(e.target.value); setShownCount(100); }} placeholder="文件名、关键词、编号、阶段或责任人" aria-label="搜索资料" /></div><TaskRows tools tasks={filtered.slice(0, shownCount)} onSelect={setSelectedId} empty="没有匹配的资料" />{filtered.length > shownCount && <button className="outline-button load-more" onClick={() => setShownCount((count) => count + 100)}>继续显示（已显示 {shownCount} / {filtered.length}）</button>}</section>}

        {me.isAdmin && tab === "logs" && <section className="card"><div className="section-heading"><div><h2>操作日志</h2></div></div><details><summary>文件访问与管理记录</summary>{view.access?.map(e=><p className="pending-line" key={e.request_id}>{new Date(e.at_ms).toLocaleString("zh-CN")}　{e.name} · {e.action} · {e.target} · {e.status<400?"成功":"未完成"}</p>)}</details><div className="audit-list">{view.logs?.length ? view.logs.map((r, i) => <button key={`${r.taskId}-${i}`} onClick={() => setSelectedId(r.taskId)}><span className="log-dot" /><div><b>{r.file} · {r.act}</b><small>{r.name} · {r.at}</small><p>{r.note}</p></div></button>) : <div className="empty-state">暂无操作记录</div>}</div></section>}
        {tab==="routes"&&me.isAdmin&&<FlowDesk view={view} act={act} busy={busy}/>}
        {tab === "accounts" && me.isAdmin && <>{adding && <section className="card"><h2>新增岗位账号</h2><div className="account-form"><label>登录账号<input value={newAccount.username} onChange={(e) => setNewAccount({ ...newAccount, username: e.target.value })} placeholder="英文或数字" /></label><label>姓名 / 部门<input value={newAccount.displayName} onChange={(e) => setNewAccount({ ...newAccount, displayName: e.target.value })} placeholder="显示名称" /></label><label>岗位<select value={newAccount.roleId} onChange={(e) => setNewAccount({ ...newAccount, roleId: e.target.value })}><option value="">请选择岗位</option>{ROLE_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>初始密码<input type="password" value={newAccount.password} onChange={(e) => setNewAccount({ ...newAccount, password: e.target.value })} autoComplete="new-password" placeholder="10–64 位" /></label><button className="primary-button" disabled={busy} onClick={saveAccount}>创建账号</button></div></section>}<AccountDirectory heads={view.heads} assignments={view.assignments} scopes={view.scopes} place={act} accounts={accounts} roles={ROLE_OPTIONS} save={setAccount} busy={busy}/><section className="card"><h2>迁移导出</h2><p className="muted">包含账号目录、文件版本和审批记录，不含密码。</p><div className="button-row"><a className="outline-button inline-button" href="/api/export" download="huodian-archive-export.json">导出状态 JSON</a><a className="primary-button inline-button" href="/api/export-package" download>下载完整迁移包</a></div></section></>}
      </main>
    </div>
    {selected && <TaskDetail key={selected.id} task={selected} view={view} onClose={() => setSelectedId("")} onAct={act} busy={busy} archiveOnly={tab === "archive"} />}
  </div>;
}
