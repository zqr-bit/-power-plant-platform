# 毕节火电档案平台数据字典

由 node scripts/schema-dictionary.mjs 根据迁移生成。时间戳按 UTC 毫秒保存，文件日期保持原始日期语义。详情列保留该实体的可选业务属性。标有 ? 的字段允许空值。

账号密码散列、会话令牌、登录尝试不提供给数据湖。账号包含虚拟的站点管理身份，历史经办人 ID 不随账号改名而变更。

## accounts · 账号、主岗位及停用状态

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| username | TEXT |  |  |
| display_name | TEXT |  |  |
| role_id | TEXT |  |  |
| password_hash | TEXT |  |  |
| is_admin | INTEGER |  |  |
| disabled | INTEGER |  |  |
| created_at | INTEGER |  |  |

- 唯一索引 username

## archive_event · 切换后每笔业务事务的增量记录，非完整数据副本

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| rev | INTEGER | 1 |  |
| action | TEXT |  |  |
| actor_id | TEXT |  |  |
| occurred_ms | INTEGER |  |  |
| task_id | TEXT ? |  | file_version.task_id |
| version | INTEGER ? |  | file_version.version |
| details | TEXT |  |  |

- 索引 task_id, version

## archive_filing · 当前有效入卷关联，作废操作保留在事件和日志中

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 | file_version.task_id |
| version | INTEGER |  | file_version.version |
| sha256 | TEXT |  | file_version.sha256 |
| archive_no | TEXT |  |  |
| volume_no | TEXT |  | archive_volume.volume_no |
| filed_by | TEXT |  |  |
| filed_at | INTEGER |  |  |
| details | TEXT |  |  |

- 唯一索引 archive_no

## archive_node · 阶段下的节点、条件与资料模板

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| stage_id | TEXT |  | archive_stage.id |
| position | INTEGER |  |  |
| title | TEXT |  |  |
| details | TEXT |  |  |


## archive_project · 单项目事务修订号、迁移基线与配置

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| rev | INTEGER |  |  |
| legacy_rev | INTEGER |  |  |
| details | TEXT |  |  |


## archive_stage · 工程阶段

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| project_id | TEXT |  | archive_project.id |
| title | TEXT |  |  |


## archive_task · 每项资料及其最后变更修订号

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| node_id | TEXT |  | archive_node.id |
| position | INTEGER |  |  |
| title | TEXT |  |  |
| status | TEXT |  |  |
| rev | INTEGER |  |  |
| details | TEXT |  |  |

- 索引 node_id, status

## archive_volume · 案卷编号

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| volume_no | TEXT | 1 |  |


## desk_state · 迁移前快照，只读

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | INTEGER | 1 |  |
| rev | INTEGER |  |  |
| body | TEXT |  |  |


## document_index · 每版原始识别建议和经确认的著录字段

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 |  |
| version | INTEGER | 2 |  |
| sha256 | TEXT |  |  |
| format | TEXT |  |  |
| method | TEXT |  |  |
| suggested | TEXT |  |  |
| document_no | TEXT |  |  |
| document_date | TEXT |  |  |
| organization | TEXT |  |  |
| discipline | TEXT |  |  |
| revision | TEXT |  |  |
| keywords | TEXT |  |  |
| submitted_by | TEXT |  |  |
| submitted_at | INTEGER |  |  |

- 索引 sha256
- 索引 document_date
- 索引 document_no

## file_version · 每次提交的原件及版本状态

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 | archive_task.id |
| version | INTEGER | 2 |  |
| sha256 | TEXT |  |  |
| object_key | TEXT |  |  |
| name | TEXT |  |  |
| mime | TEXT |  |  |
| submitted_by | TEXT |  |  |
| submitted_at | INTEGER |  |  |
| remark | TEXT |  |  |
| replaced | INTEGER |  |  |
| voided | INTEGER |  |  |
| details | TEXT |  |  |

- 唯一索引 task_id, version, sha256

## login_attempts · 登录保护

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| key | TEXT | 1 |  |
| count | INTEGER |  |  |
| window_start | INTEGER |  |  |


## node_confirmation · 节点放行记录及当时的版本集合

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| position | INTEGER |  |  |
| node_id | TEXT |  | archive_node.id |
| actor_id | TEXT |  |  |
| at_ms | INTEGER |  |  |
| details | TEXT |  |  |


## project_record · 按类别逐条保存机组、标段、授权、分工和例外记录

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| category | TEXT | 1 |  |
| position | INTEGER | 2 |  |
| details | TEXT |  |  |


## review_seat · 当前审核人员及专项步骤，顺序从零开始

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 | archive_task.id |
| position | INTEGER | 3 |  |
| kind | TEXT | 2 |  |
| role_id | TEXT |  |  |
| account_id | TEXT |  |  |
| status | TEXT |  |  |
| details | TEXT |  |  |

- 索引 account_id, status

## sessions · 会话，仅供鉴权

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| token | TEXT | 1 |  |
| account_id | TEXT |  | accounts.id |
| expires_at | INTEGER |  |  |


## task_log · 管理员可查的事项操作记录

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 | archive_task.id |
| position | INTEGER | 2 |  |
| action | TEXT |  |  |
| actor_id | TEXT |  |  |
| at_ms | INTEGER |  |  |
| details | TEXT |  |  |

- 索引 at_ms

## task_return · 退回原因和版本

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| task_id | TEXT | 1 | file_version.task_id, archive_task.id |
| position | INTEGER | 2 |  |
| version | INTEGER |  | file_version.version |
| reason | TEXT |  |  |
| actor_id | TEXT |  |  |
| at_ms | INTEGER |  |  |
| details | TEXT |  |  |


## transfer_batch · 移交批次及接收人

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| id | TEXT | 1 |  |
| position | INTEGER |  |  |
| receiver_id | TEXT |  |  |
| status | TEXT |  |  |
| details | TEXT |  |  |


## transfer_item · 移交时锁定的版本

| 字段 | 类型 | 主键顺序 | 引用 |
|---|---|---|---|
| batch_id | TEXT | 1 | transfer_batch.id |
| position | INTEGER | 2 |  |
| task_id | TEXT |  | file_version.task_id |
| version | INTEGER |  | file_version.version |
| sha256 | TEXT |  | file_version.sha256 |
| details | TEXT |  |  |

- 唯一索引 task_id, version
