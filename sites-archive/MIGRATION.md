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
