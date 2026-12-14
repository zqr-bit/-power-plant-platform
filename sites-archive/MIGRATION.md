# 迁往 Linux 的数据交接

当前站点的业务规则保存在 `src/lib/desk.mjs` 和 `src/lib/handbook.mjs`。服务端使用 Cloudflare D1 存账号、会话和档案状态，R2 存文件；网页由 Vinext 构建。代码中没有调用旧 Cursor/Grok 站点。

管理员在“账号管理 → 迁移导出”下载完整迁移包。归档包是标准 TAR，包含：

- `manifest.json`：项目、阶段、资料、版本、审批、退回、会签、操作日志、移交批次，以及账号目录。
- `files/<资料编号>/v<版本号>.bin`：每个历史版本的原始字节。文件名和 MIME 类型记录在 `manifest.json` 的 `files` 数组中。

Linux 接收端应先将 `manifest.json` 导入 PostgreSQL，保留资料编号、版本号及其引用关系，再按 `files` 数组将文件写入对象存储或磁盘，并把状态中的 `r2:` 引用映射为新存储键。账号密码哈希不包含在导出包中，迁入后给账号重新设置密码。导出包包含完整业务档案，下载后应按档案资料保管。

本机校验方法：

```text
tar -tf huodian-archive-YYYY-MM-DD.tar
tar -xOf huodian-archive-YYYY-MM-DD.tar manifest.json
```

正式迁移前应在新 Linux 服务器上导入一份副本，抽查文件 SHA-256、版本链、审批日志、入卷结果和角色权限，再切换访问入口。

## 第 25 版关系存储

见 [数据字典](DATA-DICTIONARY.md)。运行 Node 24 的 `node scripts/schema-dictionary.mjs` 可从空库生成字典。旧版 desk_state 只用于第一次初始化，之后只读，不能把它当作实时备份。归档文件仍在对象存储，存储键沿用 r2: 前缀。

- 发布前先导出迁移包，用 `python scripts/verify-package.py archive.tar --snapshot check.db` 检查字节、版本和哈希。快照不含登录秘密。设置 ARCHIVE_REHEARSAL 为该文件路径可运行 `node scripts/architecture-check.mjs` 的附加迁移比对。该测试使用独立内存库。
- 迁移 0002 只增加新表。首个工作台请求先核对历史索引，再以事务导入旧快照。任何一条违反约束均回滚。迁移期间避免旧版本继续写入，核对 GET /api/integrity 中 legacy_drift、missing_index、orphan_index、invalid_filing、volume_review。缺索引时检查是否有历史内嵌字段。移交批次和卷号相同的旧记录必须核对实物，不批量改号。
- 未发生新写入时可回到迁移前版本。发生写入后须先停写，导出最新数据并核验，使用兼容新表的服务修复，切勿直接回退到仅识别旧表的代码。事件不是可完整重放的备份。
- 项目内资料编号稳定。任务 rev 记录最近变动，单项提交遇到其他任务更新时重读并重新验证权限。多项移交、授权与放行仍校验全局版本。写入事务保护项目修订号、版本、著录、日志与事件。对象存储不属于数据库事务，失败后先查是否有引用再清理。
- 普通账号无权访问 /api/integrity 和 /api/changes。管理员导出全量数据后，可从 state.rev 开始请求 GET /api/changes?after=修订号。按 next 分页，处理成功后再持久化游标。仅返回变更提示，跨任务操作需重新读取受影响集合。账号与会话不在增量范围，未配置外部数据湖连接。
- 仍为单工程。当前审批席位和历史事件分开，模板、可选扩展属性、部分授权及分工保留 JSON。工作台仍组装项目范围的业务对象，后续大规模数据需分区和分页。数据库约束不能替代服务端岗位、会签与放行校验。
