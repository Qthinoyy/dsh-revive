# 会话复活 · dsh-revive

`@ouyangqiusheng/dsh-revive` — DeepSeek Harness 插件：**已归档会话的回收站**，集中查看、恢复（取消归档）与彻底删除。

```
侧边栏页脚「复活」按钮 ──► 会话复活面板 ──► 恢复 / 彻底删除 / 清空
侧边栏页脚「批量归档」按钮 ──► 批量归档面板 ──► 勾选会话 → 归档（运行中的先停止）
会话行「更多」菜单 ──► 在会话复活中查看… / 批量归档…
```

> 安装：`plugin_manager` → `install_bundle`，`target` 填包名 `@ouyangqiusheng/dsh-revive`，或指向本地 `.tgz` / 解压后的目录。

## 为什么需要它

DSH 自带的归档只是把会话从侧边栏列表里隐藏（`workspace.json` 的 `archivedSessionIds`），
日志仍然留在 `~/.dsh/sessions/<项目>/<会话id>/session.v4.jsonl.zstd`，而 `sessionPersistence`
这套 seam 只提供读写与 `stat`，**没有删除会话文件的接口**（其 README 原文："Nothing deletes
session files … the seam has no deletion API"）。归档会话一多，既占磁盘又难管理。这个插件补上
「回收站」这一环。

## 功能

- 侧边栏页脚出现一个垃圾桶按钮（宽侧边栏显示文字，窄侧边栏只显示图标），点击打开面板；
  列出全部已归档会话（标题 / 工作区 / 日志大小 / 事件数 / 创建时间）
- 多选批量**恢复**或**彻底删除**；单行也有恢复、删除按钮；可**清空回收站**
- 彻底删除时若会话仍被**本次运行的 DSH 留在内存里**（打开过/恢复过），日志删除并解除归属后
  会保留归档标记隐藏它（“墓碑”）；默认视图看不到它，重启 DSH 后自动清除。DSH 没有给插件
  驱逐内存会话的公开 API，这是不污染「未分组」的唯一安全做法
- 对墓碑（日志已删）的原生「取消归档」会被拒绝（原生界面只保持归档、不弹提示），不会把已删会话重新放回列表；
  回收站列表也不展示墓碑
- 已归档会话的会话行「更多」菜单多一项「在回收站中查看…」，点击打开面板并高亮对应行
- **批量归档**：页脚第二个按钮打开批量归档面板，按工作区分组列出全部未归档会话，
  支持搜索、全选/选本组；勾选后一次归档。正在运行的会话会被 Host 拒绝，面板随即询问
  「停止并归档」——确认后带 `stopActivity` 重试
- 会话行「更多」菜单多一项「批量归档…」，从当前会话直接进入批量归档面板并预选它
- 中英文界面；跟随宿主主题变量（`--dsw-alias-*`），支持浅色/深色
- 面板订阅归档集合变化自动刷新；彻底删除成功后自动刷新页面，以收敛侧边栏、会话目录与搜索索引

## 实现

| 层 | 位置 | 职责 |
| --- | --- | --- |
| Host | `index.js` | 通过 `ctx.connection.fetch.register` 在 Connection 的 `/api` exact Fetch 通道注册 7 条路由；读 `workspaceRegistry.archivedSessionIds`、`sessionPersistence.list()` 与 `stat()`；恢复走 `workspaceRegistry.unarchiveSession()`；归档走 `workspaceRegistry.archiveSession()`（可选 `stopActivity`）；删除 = 删除会话日志目录 → 逐工作区 `workspace.detachSession()` → 非内存会话取消归档 / 仍活在内存的会话保留归档标记（墓碑）；启动/重载时 `reconcileArchives` 清理死墓碑并隐藏旧版遗留的内存幽灵；`workspace/session-unarchiving` 监听器拒绝取消归档墓碑 |
| Client | `client.js` | `sidebar.footer.action` 两个入口（会话复活、批量归档）、`shell.overlay` 回收站面板与批量归档面板、`sidebar.workspaces.session.menu.item` 两个菜单项；经 `useWorkspaces` 订阅 `archivedSessionIds` 自动刷新；删除遇墓碑时提示「重启后彻底消失」；请求相对路径 `api/recycle-bin.*`，优先 `window.__DSH_TRANSPORT__.fetch`（桌面 Electron 载体），否则同源 `fetch`（Web 载体） |
| 元数据 | `package.json` 的 `dsh.bundle.patch` + `dsh.client`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs/DETAIL*.md` | Plugin Manager 的标题、描述、详情页与图标 |

### HTTP 接口

路由注册在 Harness Connection 的 `/api` exact Fetch 通道上，因此对外路径是 `/api/recycle-bin.*`。
客户端（浏览器）里用相对路径 `api/recycle-bin.*` 请求，两种载体都能命中。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/recycle-bin.list` | 归档会话列表：`{ ok, items, count, totalBytes }`，`items` 里含标题、工作区、大小、事件数、创建时间 |
| GET | `/api/recycle-bin.sessions` | 未归档会话列表（批量归档候选）：`{ ok, items, count }` |
| GET | `/api/recycle-bin.health` | 自检：`{ ok, version, pid, archivedCount, tombstones, routes, sample }`（`sample` 取第一条有日志的归档会话） |
| POST | `/api/recycle-bin.archive` | `{ ids: [...], stopActivity?: boolean }` 批量归档，返回 `{ ok, results, archived, activeIds }` |
| POST | `/api/recycle-bin.restore` | `{ ids: [...] }` 取消归档，返回 `{ ok, results, restored }`；无日志的墓碑条目返回 `log-missing` |
| POST | `/api/recycle-bin.purge` | `{ ids: [...] }` 彻底删除，返回 `{ ok, results, purged, tombstones, reload }`；逐项可带 `tombstone: true`（仍活在内存、保留归档标记）与 `warnings` |
| POST | `/api/recycle-bin.empty` | 空 body，清空回收站（等于对全部归档 id 执行 purge），返回同 `purge` |

`ids` 为空或全部非法时返回 HTTP 400 `{ ok: false, error: 'ids' }`；内部异常返回 HTTP 500
`{ ok: false, error: 'internal', message }`。每个 `results` 条目形如 `{ id, ok, error }`；
`error` 可能是 `not-archived`、`files: …` / `not-materialized` / `stat: …`（purge）、
`log-missing` / `stat: …`（restore）、`already-archived` / `active`（archive）；
`detach:` / `unarchive:` 细节放在 `warnings` 里，不阻断。`stat()` 抛错不会被当作「日志已删」：
列表/健康检查跳过它，purge/restore 直接报错让用户重试，启动对账不会动它。

### 安全

- 路由注册在 Connection 的 `/api` exact Fetch 通道上，**沿用 Harness 自身的身份认证与
  Host / Origin 校验**，只有本 Harness 的 owner Peer 能访问；Web 与桌面 Electron 两种载体
  都能找到它们。浏览器请求带同源 cookie，桌面载体由自带的 fetch 载体带身份，插件不额外维护凭证。
- 业务层仍有独立校验：只处理当前归档集合里的 id（未归档一律拒绝）；删除前校验目录来自
  `sessionPersistence` 报告的会话位置且目录名等于会话 id（含 DSH 的 `~XXXX` 编码形态）。
- 内存里的会话/Agent 不再作为“拒绝删除”的门槛（那会让打开过的归档会话永远删不掉）；
  它们只决定删除后保留还是清掉归档标记（见下一节）。归档准入已经保证归档会话没有运行中的工作。

### 删除为什么能生效

DSH 的会话持久化把每个会话放在独立目录里，目录名就是会话 id；目录大小与位置由
`sessionPersistence.stat(id)` 返回的 `sizeBytes`、`location.path` 给出。删除流程：

1. 校验 id 在 Host 的归档集合中（未归档一律拒绝）；
2. `stat(id)` 拿到 `location.path`，校验目录名 == 会话 id（或 DSH 的编码形态）后删除日志目录；
3. 对**每个**工作区调用 `detachSession(id)`（幂等；不走日志删除后会被过滤掉的 `sessionIds` 视图）；
4. 决定归档集合：
   - 会话**不再**活在内存里（`ctx.sessions` / `ctx.agents` 都没有它）→ 取消归档，清理干净；
   - 会话仍活在内存里 → 保留归档标记（“墓碑”）。DSH 的会话列表 = 磁盘会话 ∪ 内存会话；
     若此时取消归档，列表仍会返回它而工作区归属已解除 → 显示为「未分组」。保留归档标记后
     默认视图隐藏它；重启后内存会话消失，启动对账自动清掉墓碑 id；对它的原生「取消归档」
     会被拒绝，避免重新落进「未分组」。

日志删除失败会先重试一次，仍失败则不动归属与归档，可以安全重试。若在「日志已删、归档处理前」
崩溃：重启后对账发现它既无日志也不在内存，自动移除归档标记；若它当时仍活在内存，则已是墓碑
并被隐藏。恢复路径完全走 DSH 公开 API，不碰内部存储。

## 目录结构

```
dsh-recycle-bin/
├─ package.json          # bundle + dsh.client 清单（files 覆盖所有运行所需文件）
├─ cordis.patch.yml      # 插入 Host 插件行
├─ index.js              # Host：路由、列表、恢复、彻底删除
├─ client.js             # Client：页脚按钮 / 面板 / 菜单项
├─ locale/{zh,en}.json   # Plugin Manager 元数据（标题/描述/详情页）
├─ docs/DETAIL.md        # 插件详情页（英文）
├─ docs/DETAIL.zh.md     # 插件详情页（中文）
├─ CHANGELOG.md
├─ icon.svg
└─ README.md
```

## 开发 / 调试

- Host 侧依赖 `ctx.connection`、`ctx.workspaceRegistry`、`ctx.sessionPersistence`，
  可选 `ctx.sessions`、`ctx.agents`、`ctx.sessionProjectionCache`。
- 接口自检：这些路由和 DSH 其他 `/api` 路由共用鉴权，`curl` 不带 Harness 身份会被拒绝。
  最省事的是在 Harness 页面里执行
  `await fetch('api/recycle-bin.health', { credentials: 'same-origin' }).then(r => r.json())`；
  桌面 Electron 载体则改用 `window.__DSH_TRANSPORT__.fetch('api/recycle-bin.health')`。
- 客户端改动后需要刷新页面（或重启 Harness）加载新的 client bundle；Host 侧改动由 Loader 重载。
- 安装：Plugin Manager → 添加插件 → 选择本目录；或 `plugin_manager` 的 `install_bundle`。
- 版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 已知边界

见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)：不清理孤立附件与投影缓存旧行；恢复不恢复置顶；
从会话行菜单打开面板不会自动滚动到该行；多进程下删除需重启才一致。
被删会话若仍活在本次运行的内存里，切到「全部会话（显示已归档）」或「仅看已归档」时还能看到
灰色归档行（已隐藏、不可打开，归在「未分组」分组下），原生「取消归档」会被拒绝（界面不会弹
提示，行保持归档）；重启 DSH 后彻底消失。
回收站不再展示「日志已丢失」的归档行：这类条目要么是待重启清理的墓碑，要么已在启动对账时移除。
`stat()` 读不了的归档条目（IO/格式错误）同样不在回收站展示、不被启动对账处理，保持归档；
purge/restore 会返回 `stat: …` 让用户重试。`health` 的 `archivedCount` 含墓碑与不可读项，
`tombstones` 只统计 `stat` 明确返回「无日志」的条目。

## License

MIT