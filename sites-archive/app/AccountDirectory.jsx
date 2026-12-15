import { useState } from "react";
import { Search } from "lucide-react";

export default function AccountDirectory({accounts, roles, busy, save, assignments, scopes, place, heads}) {
  const [query, filter] = useState("");
  const [status, select] = useState("all");
  const [edit, setEdit] = useState(null);
  const [notice, notify] = useState("");
  const names = Object.fromEntries(roles);
  const rows = accounts.filter(a => (status==="all" || a.disabled===(status==="off")) && [a.displayName,a.username,names[a.roleId]].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  async function update(a, fields) {
    notify("");
    if (await save(a.id,fields)) { setEdit(null); notify(a.displayName+" · 已更新"); }
  }
  return <section className="card directory">
    <div className="section-heading"><h2>岗位账号</h2><b className="count-pill">{rows.length} 人</b></div>
    <div className="directory-tools"><div className="search-wrap"><Search size={17}/><input aria-label="搜索账号" placeholder="姓名、账号或岗位" value={query} onChange={e=>filter(e.target.value)}/></div>
    <select aria-label="账号状态" value={status} onChange={e=>select(e.target.value)}><option value="all">全部状态</option><option value="on">已启用</option><option value="off">已停用</option></select></div>
    {notice && <p role="status">{notice}</p>}
    <div className="account-list">{rows.map(a=><div key={a.id}><span className="account-avatar">{a.displayName[0]}</span><div><b>{a.displayName}</b><small>{a.username} · {a.isAdmin?"平台管理员":names[a.roleId]}{heads[a.roleId]===a.id?" · 负责人":""}</small></div>
    <span className={'state-tag '+(a.disabled?'back':'done')}>{a.disabled?'已停用':'已启用'}</span>
    {!a.isAdmin&&!a.disabled&&heads[a.roleId]!==a.id&&a.roleId!=="platform_admin"&&<button className="head-pick" disabled={busy} onClick={async()=>{if(!window.confirm("设为"+names[a.roleId]+"负责人？未报送的负责人任务将按新设置分派。"))return;try{await place({type:"setHead",roleId:a.roleId,accountId:a.id});notify("已更新负责人")}catch(e){notify(e.message)}}}>设为负责人</button>}
    {a.username!=="site-owner" && <button className="outline-button" disabled={busy} onClick={()=>{notify("");setEdit({...a,password:""})}}>管理</button>}
    {edit?.id===a.id && <form className="account-edit" onSubmit={e=>{e.preventDefault();update(a,{...(edit.roleId!==a.roleId?{roleId:edit.roleId}:{}),...(edit.password?{password:edit.password}:{})})}}>
    {a.roleId.startsWith("sec_") && <div className="button-row"><label>负责标段<select value={edit.sec??assignments.find(r=>r.accountId===a.id)?.sec??"B"} onChange={e=>setEdit({...edit,sec:e.target.value})}>{scopes.filter(s=>s.id.startsWith("sec:")).map(s=><option value={s.id.slice(4)} key={s.id}>{s.label}</option>)}</select></label><button type="button" disabled={busy||!edit.sec} className="outline-button" onClick={async()=>{try{await place({type:"place",accountId:a.id,sec:edit.sec});setEdit(null);notify("标段已更新")}catch(e){notify(e.message)}}}>更新标段</button></div>}
    {!a.isAdmin&&!a.disabled&&<div className="button-row"><select aria-label="同岗接替人" value={edit.to||""} onChange={e=>setEdit({...edit,to:e.target.value})}><option value="">选择同岗接替人</option>{accounts.filter(x=>!x.disabled&&!x.isAdmin&&x.id!==a.id&&x.roleId===a.roleId).map(x=><option key={x.id} value={x.id}>{x.displayName}</option>)}</select><button className="outline-button" type="button" disabled={busy||!edit.to} onClick={async()=>{if(!confirm("确认移交未办事项及待签批次？"))return;try{await place({type:"handoff",fromId:a.id,accountId:edit.to});notify("交接完成");setEdit(null)}catch(e){notify(e.message)}}}>移交待办</button></div>}
    <label>岗位<select disabled={a.isAdmin} value={edit.roleId} onChange={e=>setEdit({...edit,roleId:e.target.value})}>{roles.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>重置密码<input type="password" autoComplete="new-password" minLength={10} maxLength={64} placeholder="留空保留原密码" value={edit.password} onChange={e=>setEdit({...edit,password:e.target.value})}/></label>
    <div className="button-row"><button disabled={busy||(!edit.password&&edit.roleId===a.roleId)} className="primary-button">保存</button><button type="button" className="outline-button" onClick={()=>setEdit(null)}>取消</button>
    {!a.isAdmin&&<button type="button" disabled={busy} className={a.disabled?"outline-button":"danger-button"} onClick={()=>{if(a.disabled||window.confirm("停用后该账号将立即退出，确认停用？"))update(a,{disabled:!a.disabled})}}>{a.disabled?"恢复账号":"停用账号"}</button>}</div></form>}</div>)}</div>
    {!rows.length && <p className="muted">没有匹配的账号</p>}
  </section>
}
