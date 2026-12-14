// Node 24. Generate from migrations, with no access to service bindings.
import {DatabaseSync} from "node:sqlite";
import {readFileSync,writeFileSync,readdirSync} from "node:fs";
const db=new DatabaseSync(":memory:");
const dir=new URL("../drizzle/",import.meta.url);
for(const f of readdirSync(dir).filter(f=>f.endsWith(".sql")).sort())db.exec(readFileSync(new URL(f,dir),"utf8"));
const labels={
 accounts:"账号、主岗位及停用状态",sessions:"会话，仅供鉴权",login_attempts:"登录保护",
 desk_state:"迁移前快照，只读",document_index:"每版原始识别建议和经确认的著录字段",
 archive_project:"单项目事务修订号、迁移基线与配置",archive_stage:"工程阶段",archive_node:"阶段下的节点、条件与资料模板",
 archive_task:"每项资料及其最后变更修订号",file_version:"每次提交的原件及版本状态",
 review_seat:"当前审核人员及专项步骤，顺序从零开始",task_log:"管理员可查的事项操作记录",task_return:"退回原因和版本",
 archive_volume:"案卷编号",archive_filing:"当前有效入卷关联，作废操作保留在事件和日志中",
 transfer_batch:"移交批次及接收人",transfer_item:"移交时锁定的版本",node_confirmation:"节点放行记录及当时的版本集合",
 project_record:"按类别逐条保存机组、标段、授权、分工和例外记录",archive_event:"切换后每笔业务事务的增量记录，非完整数据副本"
};
const lines=["# 毕节火电档案平台数据字典","","由 node scripts/schema-dictionary.mjs 根据迁移生成。时间戳按 UTC 毫秒保存，文件日期保持原始日期语义。详情列保留该实体的可选业务属性。标有 ? 的字段允许空值。","","账号密码散列、会话令牌、登录尝试不提供给数据湖。账号包含虚拟的站点管理身份，历史经办人 ID 不随账号改名而变更。",""];
for(const {name} of db.prepare("select name from sqlite_schema where type='table' and name not like 'sqlite_%' order by name").all()){
 if(!labels[name])throw Error("Missing table definition: "+name);
 const cols=db.prepare("pragma table_info("+name+")").all();
 const fk=db.prepare("pragma foreign_key_list("+name+")").all();
 lines.push("## "+name+" · "+labels[name],"","| 字段 | 类型 | 主键顺序 | 引用 |","|---|---|---|---|");
 for(const c of cols)lines.push("| "+c.name+" | "+c.type+(c.notnull?"":" ?")+" | "+(c.pk||"")+" | "+fk.filter(r=>r.from===c.name).map(r=>r.table+"."+r.to).join(", ")+" |");
 lines.push("");
 for(const i of db.prepare("pragma index_list("+name+")").all().filter(i=>i.origin!=="pk"))lines.push("- "+(i.unique?"唯一索引":"索引")+" "+db.prepare("pragma index_info("+i.name+")").all().map(r=>r.name).join(", "));
 lines.push("");
}
db.close();
writeFileSync(new URL("../DATA-DICTIONARY.md",import.meta.url),lines.join("\n"));
