[V30 业务规则与测试](sites-archive/V30.md)

[V29 业务规则与测试](sites-archive/V29.md)

[V28 业务规则与测试](sites-archive/V28.md)

[V27 业务规则与测试](sites-archive/V27.md)

[Linux 迁移说明](sites-archive/linux/README.md)

当前线上第 30 版源码位于 [sites-archive](sites-archive/)，参见[数据结构与迁移](sites-archive/DATA-MODEL.md)。以下内容对应根目录旧版工程。

# 火电项目建设档案管理平台

按岗位办流程的演示。业主、监理、施工、设计各自登录，只能办自己这一步的事。

线上地址：https://power-plant-platform.apps.grok.bot

## 怎么登录

没有公开注册。管理员账号是 `yezhu`（工程部）。密码是发布时你自己设的那一串。

登录后打开「账号管理」，再给其他岗位建账号。别人不能自己注册。

## 在自己电脑上跑

先安装 Node，然后：

```
npm install
npm start
```

浏览器打开 http://127.0.0.1:4173

本机数据和线上不是同一份。线上用的是单独的数据库。

## 代码在哪

网页在 `index.html`，后台在 `server.mjs`。网页是 HTML，后台是 JavaScript，数据库是 Postgres。
