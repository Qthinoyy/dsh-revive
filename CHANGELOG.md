# 变更记录

## 1.2.0 — 2026-12-17

新增**批量归档**。

- 侧边栏页脚新增「批量归档」按钮，打开按工作区分组的未归档会话面板：支持搜索、全选、选本组、
  勾选后一次归档；子代理会话与空白会话不参与。
- Host 新增 `GET /api/recycle-bin.sessions` 与 `POST /api/recycle-bin.archive`：
  归档走 `workspaceRegistry.archiveSession()`，默认拒绝正在运行的会话并以 `{ error: 'active',
  activity }` 返回；带 `stopActivity: true` 重试时先归档、再请求停止运行中的工作。
- 面板遇到运行中的会话会二次确认「停止并归档」；归档成功后从列表移除并刷新。
- 未归档会话的「更多」菜单新增「批量归档…」，打开面板并预选当前会话。
- 同步更新 README / DETAIL / 市场描述；冒烟测试增加批量归档接线检查。

## 1.1.1 — 2026-12-13

兼容 DSH 0.3.0。

- **`engines.dsh` 放宽到 `>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0`**：原范围在 semver 预发布规则下排除 `0.3.0-rc.1`，DSH 升级后会被拒绝加载。
- 无功能改动；`node --test` 6/6、`plugin_audit` 35/35。

## 1.1.0 — 2026-12-12

发布形态与命名整理，功能行为不变。

- 包名迁移：`@local/dsh-recycle-bin` → **`@ouyangqiusheng/dsh-revive`**（`@local` 不是可发布的 npm scope），面板标题改为「会话复活 / Session Revive」。
- 补齐上架元数据：删除 `private`，新增 `engines.dsh`、`repository` / `homepage` / `bugs` / `author`，`files` 增加 `assets/`、`screenshots.json`、`test`。
- 新增市场素材：`assets/icon-180.png`、`assets/screenshot-1.png`、`docs/preview.svg`。
- 新增 6 组冒烟测试（清单字段、patch/client 包名一致、files 路径存在、locale 完整性、位图素材、Host 导出契约）。

## 1.0.1 — 2026-12-07

修复「已归档会话删不掉、面板一直停在 0 个」的问题。

- 去掉过严的存活门禁：归档集合里的会话曾被 `sessions.get(id)` / `agents.get(id)` 误判为
  “仍在运行”（内存表会保留打开过的会话），导致彻底删除全部被拒。归档准入已经保证归档会话
  没有运行中的工作，现在只以归档集合与目录校验为准。
- 删除失败时面板显示失败原因（如 `files: …`），不再只显示“已彻底删除 0 个，正在刷新界面…”。
- 文件删除在 Windows 句柄未释放时自动短暂重试一次。

## 1.0.0 — 2026-12-04

首个版本。

- Host：通过 `ctx.connection.fetch.register` 在 Connection 的 `/api` exact Fetch 通道注册
  `list` / `health` / `restore` / `purge` / `empty` 五条路由，沿用 Harness 自身的身份认证与
  Host / Origin 校验，不再自建 webServer 路由，也不再有页面令牌。
- 列表：读取 `workspaceRegistry.archivedSessionIds`，结合 `sessionPersistence.stat()` 给出标题、
  工作区、日志大小、事件数、创建时间；标题按投影缓存 → 日志 `session/title` → 首条用户消息 依次回退。
- 恢复：走 `workspaceRegistry.unarchiveSession()`，不触碰磁盘日志。
- 彻底删除：删除会话日志目录 → 从所属工作区 detach → 取消归档（任何一步失败都可重试）；删除前校验归档集合、
  会话是否存活、目录名是否等于会话 id；成功后客户端刷新页面以收敛侧边栏与会话目录。
- Client：侧边栏页脚按钮（`sidebar.footer.action`）、回收站浮层（`shell.overlay`）、
  已归档会话的行菜单项（`sidebar.workspaces.session.menu.item`）；中英文字典各 33 个 key；
  跟随宿主主题变量，支持浅色/深色。
- 元数据：`package.json` 中 `dsh.bundle.patch` 与 `dsh.client`，`locale/*.json` 提供
  Plugin Manager 的标题、描述与详情页，`icon.svg` 为 64×64 垃圾桶图标。
- 文档：README、`docs/DETAIL.md`、`docs/DETAIL.zh.md`。