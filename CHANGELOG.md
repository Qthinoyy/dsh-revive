# 变更记录

## 1.2.2 — 2026-12-18

1.2.1 修复后的独立审计加固 + 文档纠偏。

- **墓碑禁止原生取消归档**：新增 `workspace/session-unarchiving` 监听器；若条目是墓碑
  （已归档 + 仍活在内存 + `stat` 明确无日志），`unarchiveSession` 被拒绝，不会再掉回「未分组」。
  有日志的归档会话不受影响；原生界面只保持归档、不弹提示（仅控制台 warn），文档已如实说明。
- **`stat()` 异常不再当“无日志”**：仅 `stat` 明确返回 `undefined` 才按缺失处理。`stat` 抛错
  （IO/格式问题）时：回收站列表/健康检查跳过该条，purge/restore 返回 `stat: …` 让用户重试且不改
  任何状态，`reconcileArchives` 不清理、不重归档。
- **未物化会话**（`stat` 有快照但无 `location.path`）：purge 返回 `not-materialized`，不再假装
  删除成功或把墓碑写进回收站仍可见的状态；恢复/隐藏逻辑不受影响。
- **reconcile 更保守**：自愈旧版幽灵只处理普通会话（`header.origin === undefined`），跳过
  subagent/side；`stat` 异常跳过；仍要求 live + 无日志 + 不在任何工作区 + `seq > 0`。
- **health**：新增 `tombstones` 计数；`sample` 取第一条有日志的归档快照（不再被墓碑占位成 null）。
- **client**：新增 `panel.deletedPartialTombstone`，同时有失败与墓碑时合并提示，不再漏墓碑说明。
- **文档**：README / DETAIL.zh / DETAIL.md / INSTALL.md / locale 描述同步——删除流程改为
  「删日志 → 逐工作区解绑 → 按内存态取消归档或留墓碑」；修掉「日志丢失行」「先取消归档」
  「五条路由」「会被提示」等过期说法；INSTALL.md 按当前包名/批量归档/墓碑/DSH 版本重写；
  补 `stat: …`、`not-materialized`、`tombstones` 字段说明。
- **P2 顺手加固**：`reconcileArchives` 只跳过 `origin === 'subagent' | 'side'`（`rewind` 等普通可见来源
  也会自愈），`stat` 失败记 warn；`purge` 决定归档标记前重查一次 live（TOCTOU），sessions 服务不可用时
  保守留墓碑；`reconcile` 等 sessions 服务超时放弃时记 warn；`restore` 失败提示带具体原因
  （`panel.restorePartial`）；删除后刷新延时 900ms→2000ms，刷新回调先复位 busy；移除未使用的
  `panel.failed` 文案。
- **文档口径补齐**：墓碑在「全部会话（显示已归档）/仅看已归档」中归在「未分组」分组下；`stat`
  不可读条目同样不展示、不被对账处理、保持归档；`health.archivedCount` 含墓碑与不可读项、
  `tombstones` 只计 `stat` 明确 undefined；卸载不删数据但重新启用时对账会清墓碑；INSTALL 实测版本
  口径收紧为 0.3.0-rc.2 / 0.3.0-rc.4。
- 冒烟测试增至 11 项：VERSION 与 package.json 一致、墓碑/对账/归档监听/合并提示接线、无调试残留
  （`TEMP-VERIFY`/`SMOKE|`/`document.title=`）、说明文档与 locale 描述一致性。

## 1.2.1 — 2026-12-18

修复「彻底删除后会话跑到未分组」。

- 根因：DSH 的会话列表 = 磁盘会话 ∪ 内存会话。打开过/恢复过的归档会话归档后仍留在 Host 内存
  （`ctx.sessions` / `ctx.agents`）；旧删除逻辑删完日志后解除工作区归属并取消归档，内存里的会话
  于是以「未分组」重新出现在侧边栏（DSH 没有给插件驱逐内存会话的公开 API）。
- 修复：删除时若会话仍活在内存中，保留归档标记作为「墓碑」——日志已删、归属已清，默认视图隐藏，
  重启后由对账自动移除；`detachSession` 改为逐工作区幂等调用（日志删除后 `workspace.sessionIds`
  过滤视图会隐藏该 id，旧写法会漏清持久记录里的归属）。
- 新增启动/重载对账 `reconcileArchives`：把旧版本遗留的“已删但仍活在内存”的会话重新打成墓碑；
  重启后内存会话消失，自动移除墓碑归档标记；`restore` 对无日志的墓碑返回 `log-missing`。
- 回收站列表不再展示墓碑；`purge` 结果新增 `tombstones` 与逐项 `tombstone` 标记，面板提示
  「N 个在本次运行中仍被 DSH 留在内存里，已隐藏，重启 DSH 后彻底消失」。
- 冒烟测试增加墓碑/对账接线检查。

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