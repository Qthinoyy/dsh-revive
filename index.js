/**
 * @ouyangqiusheng/dsh-revive — Host half.
 *
 * 回收站：管理「已归档」的会话。
 *
 *   相对路由（浏览器）                      说明
 *   api/recycle-bin.list      GET   列出归档会话（标题 / 工作区 / 大小 / 时间）
 *   api/recycle-bin.sessions  GET   列出尚未归档的会话（批量归档的候选）
 *   api/recycle-bin.health    GET   自检（版本、归档数量、样例快照）
 *   api/recycle-bin.restore   POST  取消归档（恢复）
 *   api/recycle-bin.archive   POST  批量归档（可要求先停止运行中的工作）
 *   api/recycle-bin.purge     POST  彻底删除（取消归档 → 解除工作区归属 → 删除会话日志目录）
 *   api/recycle-bin.empty     POST  清空回收站
 *
 * 这些路由注册在 Connection 的 exact Fetch 通道（/api）上，因此沿用 Harness
 * 自身的浏览器/桌面身份认证与 Host/Origin 校验，只有 owner Peer 能访问；
 * 同时 Web 与桌面 Electron 两种载体都能找到它们。
 *
 * 仅有「已归档」的会话可以被删除：接口每次都以 workspaceRegistry 的归档集合为准，
 * 未归档的 id 一律拒绝，避免误删正在使用的会话。
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const VERSION = '1.2.2'
const TITLE_LIMIT = 80
const ROUTES = {
  list: '/api/recycle-bin.list',
  sessions: '/api/recycle-bin.sessions',
  health: '/api/recycle-bin.health',
  restore: '/api/recycle-bin.restore',
  archive: '/api/recycle-bin.archive',
  purge: '/api/recycle-bin.purge',
  empty: '/api/recycle-bin.empty',
}

export const inject = ['connection', 'workspaceRegistry', 'sessionPersistence']

/** Cordis 插件入口。 */
export function apply(ctx) {
  const titleCache = new Map()

  // 启动/重载后对账：清理陈旧墓碑，并把旧版本遗留在内存里的“已删幽灵”重新归档隐藏。
  // 等 sessions 服务就绪再跑（最多重试 ~6 秒）。
  ctx.effect(() => {
    let cancelled = false
    let tries = 0
    const tick = () => {
      if (cancelled) return
      const liveSessions = ctx.get('sessions')
      if (!liveSessions?.list) {
        if (++tries < 12) {
          setTimeout(tick, 500)
        } else {
          ctx.logger?.warn?.('recycle-bin: sessions service not ready after retries; archive reconcile skipped')
        }
        return
      }
      reconcileArchives(ctx, liveSessions).catch(error => {
        ctx.logger?.warn?.('recycle-bin: reconcile archives failed: %s', String(error?.message ?? error))
      })
    }
    const timer = setTimeout(tick, 1200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, 'dsh-recycle-bin: reconcile archives')

  // 墓碑保护：已被彻底删除、但仍活在本次运行内存里的会话（日志已不存在），
  // 禁止被原生「取消归档」重新放回列表——否则它会再次落进「未分组」。
  // 真正有日志的归档会话不受影响；插件自己的 restore 会先校验日志，不会走到这。
  ctx.on('workspace/session-unarchiving', async ({ sessionId }) => {
    if (!archivedIds(ctx).includes(sessionId)) return
    const liveSessions = ctx.get('sessions')
    const live = Boolean(liveSessions?.get?.(sessionId) || ctx.get('agents')?.get?.(sessionId))
    if (!live) return
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(sessionId)
    } catch {
      // 无法判断时放行，避免误拦正常的取消归档。
      return
    }
    if (snapshot) return
    throw new Error(
      '已彻底删除的会话无法取消归档：日志文件不存在；重启 DSH 后它会自动从列表消失。 '
      + '/ This conversation was deleted for good: its log is gone (restart DSH to clear it).',
    )
  })

  const route = (path, methods, handler) => () => ctx.connection.fetch.register({
    path,
    methods,
    requestBody: 'buffered',
    fetch: handler,
  })

  ctx.effect(route(ROUTES.list, ['GET'], async () => {
    try {
      return jsonResponse(200, { ok: true, ...(await listArchived(ctx, titleCache)) })
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: list route')

  ctx.effect(route(ROUTES.health, ['GET'], async () => {
    try {
      return jsonResponse(200, await health(ctx))
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: health route')

  ctx.effect(route(ROUTES.restore, ['POST'], async request => {
    try {
      const body = await readJson(request)
      const ids = normalizeIds(body?.ids)
      if (ids.length === 0) return jsonResponse(400, { ok: false, error: 'ids' })
      return jsonResponse(200, await restore(ctx, ids))
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: restore route')

  ctx.effect(route(ROUTES.sessions, ['GET'], async () => {
    try {
      return jsonResponse(200, { ok: true, ...(await listOpenSessions(ctx, titleCache)) })
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: sessions route')

  ctx.effect(route(ROUTES.archive, ['POST'], async request => {
    try {
      const body = await readJson(request)
      const ids = normalizeIds(body?.ids)
      if (ids.length === 0) return jsonResponse(400, { ok: false, error: 'ids' })
      return jsonResponse(200, await archive(ctx, ids, titleCache, body?.stopActivity === true))
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: archive route')

  ctx.effect(route(ROUTES.purge, ['POST'], async request => {
    try {
      const body = await readJson(request)
      const ids = normalizeIds(body?.ids)
      if (ids.length === 0) return jsonResponse(400, { ok: false, error: 'ids' })
      return jsonResponse(200, await purge(ctx, ids, titleCache))
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: purge route')

  ctx.effect(route(ROUTES.empty, ['POST'], async () => {
    try {
      return jsonResponse(200, await purge(ctx, archivedIds(ctx), titleCache))
    } catch (error) {
      return errorResponse(error)
    }
  }), 'dsh-recycle-bin: empty route')
}

// =====================================================================
// HTTP 形状
// =====================================================================

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function errorResponse(error) {
  return jsonResponse(500, { ok: false, error: 'internal', message: String(error?.message ?? error) })
}

async function readJson(request) {
  const text = await request.text()
  if (text.trim().length === 0) return {}
  return JSON.parse(text)
}

// =====================================================================
// 数据
// =====================================================================

function archivedIds(ctx) {
  try {
    return [...ctx.workspaceRegistry.archivedSessionIds]
  } catch {
    return []
  }
}

function normalizeIds(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** 归档集合 + 每个会话的快照、标题、所属工作区。 */
async function listArchived(ctx, titleCache) {
  const ids = archivedIds(ctx)
  const workspaces = safeWorkspaces(ctx)
  const owners = new Map()
  for (const workspace of workspaces) {
    for (const sessionId of workspace.sessionIds ?? []) {
      if (!owners.has(sessionId)) owners.set(sessionId, workspace)
    }
  }

  const items = []
  for (const id of ids) {
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      // stat 抛错（IO/格式问题）不等于日志不存在：不把它当墓碑，仅跳过本次展示。
      ctx.logger?.warn?.('recycle-bin: stat failed for archived %s: %s', id, String(error?.message ?? error))
      continue
    }

    // 墓碑：日志已删（stat 明确返回 undefined）、但被本次运行的 DSH 留在内存里的
    // 已归档会话。它仍然保留归档标记以从侧边栏隐藏；回收站列表不再展示
    // （重启对账时自动移除标记）。未物化但有快照的会话照常展示。
    if (!snapshot) continue

    const item = { id }
    item.missing = false
    item.createdAt = snapshot.header?.createdAt ?? null
    item.cwd = snapshot.header?.cwd ?? null
    item.formatStatus = snapshot.formatStatus ?? null
    item.sizeBytes = snapshot.sizeBytes ?? 0
    item.eventCount = snapshot.eventCount ?? 0

    const owner = owners.get(id) ?? ownerByCwd(workspaces, snapshot.header?.cwd)
    item.workspaceTitle = owner?.title ?? null
    item.workspaceId = owner?.id ?? null
    item.title = await resolveTitle(ctx, snapshot, titleCache)

    items.push(item)
  }

  // 归档顺序是追加顺序，最近归档的放最前。
  items.reverse()
  const totalBytes = items.reduce((sum, item) => sum + (item.sizeBytes || 0), 0)
  return { items, count: items.length, totalBytes }
}

/** 尚未归档的会话：批量归档面板的候选列表。 */
async function listOpenSessions(ctx, titleCache) {
  const archived = new Set(archivedIds(ctx))
  const workspaces = safeWorkspaces(ctx)
  const owners = new Map()
  for (const workspace of workspaces) {
    for (const sessionId of workspace.sessionIds ?? []) {
      if (!owners.has(sessionId)) owners.set(sessionId, workspace)
    }
  }

  let snapshots = []
  try {
    snapshots = await ctx.sessionPersistence.list()
  } catch {
    snapshots = []
  }

  const items = []
  for (const snapshot of snapshots) {
    const id = snapshot?.header?.id
    if (!id || archived.has(id)) continue
    // 子代理会话不在侧边栏出现，也不参与批量归档。
    if (snapshot.header?.origin === 'subagent') continue
    // 空白会话没有可归档的内容。list() 快照不一定带 eventCount，
    // 只有明确拿到 0 时才跳过（未物化的空白会话通常根本不在 list() 里）。
    if (typeof snapshot.eventCount === 'number' && snapshot.eventCount === 0) continue

    const owner = owners.get(id) ?? ownerByCwd(workspaces, snapshot.header?.cwd)
    items.push({
      id,
      title: await resolveTitle(ctx, snapshot, titleCache),
      workspaceId: owner?.id ?? null,
      workspaceTitle: owner?.title ?? null,
      cwd: snapshot.header?.cwd ?? null,
      createdAt: snapshot.header?.createdAt ?? null,
      eventCount: snapshot.eventCount ?? 0,
    })
  }

  items.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  return { items, count: items.length }
}

function safeWorkspaces(ctx) {
  try {
    return [...ctx.workspaceRegistry.list()]
  } catch {
    return []
  }
}

function ownerByCwd(workspaces, cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  const normalized = cwd.replace(/[\\/]+$/, '').toLowerCase()
  return workspaces.find(workspace => {
    const workspacePath = String(workspace.path ?? '').replace(/[\\/]+$/, '').toLowerCase()
    return workspacePath.length > 0 && workspacePath === normalized
  })
}

/**
 * 标题来源优先级：
 *   1. 投影缓存（零 I/O）
 *   2. 会话日志里的 session/title 事件
 *   3. 第一条用户消息
 */
async function resolveTitle(ctx, snapshot, titleCache) {
  const id = snapshot.header?.id
  const revision = `${snapshot.revision ?? ''}:${snapshot.eventCount ?? ''}`
  const cached = id ? titleCache.get(id) : undefined
  if (cached && cached.revision === revision) return cached.title

  let title = null

  const projectionCache = ctx.get('sessionProjectionCache')
  if (projectionCache && snapshot.header) {
    try {
      const values = projectionCache.cachedSnapshot(snapshot.header)?.values
      const value = values?.title
      if (typeof value === 'string' && value.trim().length > 0) title = value.trim()
    } catch {
      // 缓存不可用就退回日志
    }
  }

  if (!title) title = await titleFromLog(ctx, id)

  titleCache.set(id, { revision, title })
  return title
}

async function titleFromLog(ctx, id) {
  if (!id) return null
  let handle
  try {
    handle = await ctx.sessionPersistence.open(id, 'read')
    // 只读开头一段：标题与首条用户消息都在会话前部，避免首次打开面板时解压整份日志。
    const { events } = await handle.read(0, 60)
    let title = null
    for (const event of events) {
      if (event.type === 'session/title' && typeof event.data?.title === 'string') {
        title = event.data.title
      }
    }
    if (title && title.trim().length > 0) return title.trim()

    for (const event of events) {
      if (event.type !== 'user/message') continue
      const text = messageText(event.data?.message ?? event.data)
      if (text) return truncate(text, TITLE_LIMIT)
    }
    return null
  } catch {
    return null
  } finally {
    if (handle) {
      try {
        await handle.close()
      } catch {
        // 只读句柄关闭失败不影响结果
      }
    }
  }
}

function messageText(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function truncate(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

// =====================================================================
// 恢复 / 彻底删除
// =====================================================================

async function restore(ctx, ids) {
  const archived = new Set(archivedIds(ctx))
  const results = []
  for (const id of ids) {
    if (!archived.has(id)) {
      results.push({ id, ok: false, error: 'not-archived' })
      continue
    }
    // 墓碑/日志已丢失的条目没有可恢复的内容：不能把幽灵会话放回侧边栏。
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      results.push({ id, ok: false, error: `stat: ${String(error?.message ?? error)}` })
      continue
    }
    if (!snapshot) {
      results.push({ id, ok: false, error: 'log-missing' })
      continue
    }
    try {
      await ctx.workspaceRegistry.unarchiveSession(id)
      results.push({ id, ok: true })
    } catch (error) {
      results.push({ id, ok: false, error: String(error?.message ?? error) })
    }
  }
  return { ok: true, results, restored: results.filter(result => result.ok).length }
}

/**
 * 批量归档。默认先按「不允许运行中的工作」尝试；被拒的会话会以
 * error:'active' 连同 activity 一起返回，由客户端询问用户是否停止后
 * 带 stopActivity:true 重试。
 */
async function archive(ctx, ids, titleCache, stopActivity) {
  const archived = new Set(archivedIds(ctx))
  const results = []

  for (const id of ids) {
    if (archived.has(id)) {
      results.push({ id, ok: false, error: 'already-archived' })
      continue
    }
    try {
      await ctx.workspaceRegistry.archiveSession(id, stopActivity ? { stopActivity: true } : {})
      titleCache.delete(id)
      results.push({ id, ok: true })
    } catch (error) {
      const active = error?.name === 'WorkspaceActiveSessionError'
      results.push({
        id,
        ok: false,
        error: active ? 'active' : String(error?.message ?? error),
        activity: active
          ? (Array.isArray(error.activity) ? error.activity : [])
            .map(entry => entry?.kind)
            .filter(kind => typeof kind === 'string')
          : undefined,
      })
    }
  }

  const activeIds = results.filter(result => !result.ok && result.error === 'active').map(result => result.id)
  return {
    ok: true,
    results,
    archived: results.filter(result => result.ok).length,
    activeIds,
  }
}

async function purge(ctx, ids, titleCache) {
  const archived = new Set(archivedIds(ctx))
  const workspaces = safeWorkspaces(ctx)
  const liveSessions = ctx.get('sessions')
  const liveAgents = ctx.get('agents')
  const results = []

  for (const id of ids) {
    if (!archived.has(id)) {
      results.push({ id, ok: false, error: 'not-archived' })
      continue
    }
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      // stat 抛错无法证明日志不存在，也不该冒险删/取消归档：报错让用户重试。
      results.push({ id, ok: false, error: `stat: ${String(error?.message ?? error)}` })
      continue
    }

    // 未物化（尚无磁盘日志）的会话没有可删的文件；也不能假装删成功。
    if (snapshot && !snapshot.location?.path) {
      results.push({ id, ok: false, error: 'not-materialized' })
      continue
    }

    const warnings = []

    // 顺序：先删日志 → 再解除归属 → 最后处理归档标记。
    // 前提日志删除失败时，归属与归档都没动，局面可安全重试。
    if (snapshot?.location?.path) {
      try {
        await removeSessionStorage(id, snapshot.location.path)
      } catch (firstError) {
        // Windows 上刚归档的会话可能还攥着文件句柄，稍等再试一次。
        await new Promise(resolve => setTimeout(resolve, 250))
        try {
          await removeSessionStorage(id, snapshot.location.path)
        } catch (error) {
          results.push({ id, ok: false, error: `files: ${String(error?.message ?? firstError)}` })
          continue
        }
      }
    }

    // 逐工作区调用 detachSession（契约保证幂等）。不能走 workspace.sessionIds
    // 过滤后的视图：日志已删后该视图会把 id 隐藏掉，持久记录里的归属就清不掉了。
    for (const workspace of workspaces) {
      try {
        await workspace.detachSession(id)
      } catch (error) {
        warnings.push(`detach: ${String(error?.message ?? error)}`)
      }
    }

    // 关键：会话还活在内存里时保留归档标记（“墓碑”），不要取消归档。
    // DSH 的会话列表 = 磁盘会话 ∪ 内存会话；若此时取消归档，列表仍会返回它，
    // 而工作区归属已解除 → 它会跑到“未分组”。保留归档标记后默认视图把它隐藏；
    // 重启后内存会话消失，启动对账（reconcileArchives）会自动移除墓碑 id。
    // 会话是否仍活在本次运行的 DSH 内存里：打开过/恢复过的会话会一直留在
    // Session store 与 Agent 表里，归档只停工作并不驱逐它们。DSH 没有给插件
    // 驱逐内存会话的公开 API，所以删除后必须区别对待（见上方墓碑说明）。
    // 决定前再查一次（TOCTOU）：删除过程中会话可能被并发恢复/打开；
    // sessions 服务不可用时保守保留归档标记，避免把幽灵放进「未分组」。
    const isLive = liveSessions === undefined
      || Boolean(liveSessions.get?.(id) || liveAgents?.get?.(id))
    let tombstone = false
    if (isLive) {
      tombstone = true
    } else {
      try {
        await ctx.workspaceRegistry.unarchiveSession(id)
      } catch (error) {
        warnings.push(`unarchive: ${String(error?.message ?? error)}`)
      }
    }

    titleCache.delete(id)
    results.push({
      id,
      ok: true,
      filesDeleted: Boolean(snapshot?.location?.path),
      ...(tombstone ? { tombstone: true } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    })
  }

  const purged = results.filter(result => result.ok).length
  return {
    ok: true,
    results,
    purged,
    tombstones: results.filter(result => result.ok && result.tombstone).length,
    reload: purged > 0,
  }
}

/**
 * 启动/重载时的归档对账。
 *  1. 清理墓碑：归档集合里既没有持久化日志、也不在内存里的 id → 取消归档。
 *  2. 自愈旧版本遗留：仍活在内存、磁盘日志已没、不在任何工作区、仍未归档且
 *     有事件的会话 → 重新归档（保留墓碑），避免它们落在“未分组”。
 */
async function reconcileArchives(ctx, liveSessions) {
  const registry = ctx.workspaceRegistry
  const liveAgents = ctx.get('agents')
  const isLive = id => Boolean(liveSessions?.get?.(id) || liveAgents?.get?.(id))

  for (const id of archivedIds(ctx)) {
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      ctx.logger?.warn?.('recycle-bin: reconcile stat failed for %s: %s', id, String(error?.message ?? error))
      continue
    }
    if (snapshot || isLive(id)) continue
    try {
      await registry.unarchiveSession(id)
    } catch {
      // 对账失败不影响插件其余功能，下次启动再试
    }
  }

  const archived = new Set(archivedIds(ctx))
  const account = new Set()
  for (const workspace of safeWorkspaces(ctx)) {
    for (const sessionId of workspace.sessionIds ?? []) account.add(sessionId)
  }
  for (const session of liveSessions.list()) {
    const id = session?.id
    if (!id || archived.has(id) || account.has(id)) continue
    // 只跳过子代理/侧会话（本身不出现在侧边栏，且可能仍在工作）；其它来源
    // （例如 rewind）按普通可列出会话来处理。
    const origin = session.header?.origin
    if (origin === 'subagent' || origin === 'side') continue
    if ((Number(session.seq) || 0) === 0) continue
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      // 判断不了就不动它，避免把 stat 瞬时失败的正常会话误打成墓碑。
      ctx.logger?.warn?.('recycle-bin: reconcile could not stat %s: %s', id, String(error?.message ?? error))
      continue
    }
    if (snapshot) continue
    try {
      await registry.archiveSession(id, { stopActivity: true })
    } catch (error) {
      ctx.logger?.warn?.('recycle-bin: could not tombstone orphan session %s: %s', id, String(error?.message ?? error))
    }
  }
}

/**
 * 只删除「目录名等于会话 id」的目录，且该目录必须来自 sessionPersistence
 * 给出的位置。任何不符合的路径都拒绝，避免误删其他目录。
 */
/** DSH 会话 id 的路径分段编码（取自 dsh-session-persistence-jsonl 的 rules）。 */
function encodeSegment(raw) {
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) out += ch
    else out += '~' + code.toString(16).toUpperCase().padStart(4, '0')
  }
  return out
}

async function removeSessionStorage(id, filePath) {
  const absolute = path.resolve(filePath)
  let stat
  try {
    stat = await fs.stat(absolute)
  } catch {
    stat = undefined
  }
  const dir = stat && stat.isDirectory() ? absolute : path.dirname(absolute)
  const base = path.basename(dir)
  if (base !== id && base !== encodeSegment(id)) {
    throw new Error(`拒绝删除：目录名与会话 id 不一致（${dir}）`)
  }
  await fs.rm(dir, { recursive: true, force: true })

  // 顺手清理空的 <项目目录>；非空时静默忽略。
  try {
    await fs.rmdir(path.dirname(dir))
  } catch {
    // 目录仍被其他会话使用
  }
}

// =====================================================================
// 自检
// =====================================================================

async function health(ctx) {
  const ids = archivedIds(ctx)
  let sample
  let tombstones = 0
  for (const id of ids) {
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch {
      continue
    }
    if (!snapshot) {
      tombstones += 1
      continue
    }
    if (sample === undefined) sample = snapshot
  }
  return {
    ok: true,
    version: VERSION,
    pid: process.pid,
    archivedCount: ids.length,
    tombstones,
    routes: Object.values(ROUTES),
    sample: sample
      ? {
          id: sample.header?.id ?? null,
          formatStatus: sample.formatStatus ?? null,
          sizeBytes: sample.sizeBytes ?? null,
          eventCount: sample.eventCount ?? null,
          location: sample.location ?? null,
          headerKeys: Object.keys(sample.header ?? {}),
        }
      : null,
  }
}
