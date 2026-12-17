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

const VERSION = '1.2.0'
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
    const item = { id }
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch (error) {
      item.error = String(error?.message ?? error)
    }

    if (!snapshot) {
      item.missing = true
      item.title = null
      item.workspaceTitle = null
      item.sizeBytes = 0
      item.eventCount = 0
      item.createdAt = null
      items.push(item)
      continue
    }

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
  const results = []

  for (const id of ids) {
    if (!archived.has(id)) {
      results.push({ id, ok: false, error: 'not-archived' })
      continue
    }
    let snapshot
    try {
      snapshot = await ctx.sessionPersistence.stat(id)
    } catch {
      // stat 失败（损坏/不可读）也继续：清掉归档与归属仍能把这个条目处理掉。
      snapshot = undefined
    }

    const warnings = []

    // 顺序：先删日志 → 再解除归属 → 最后取消归档。
    // 前一步失败时，局面完全不变，可以安全重试；反过来（先取消归档）一旦
    // 删文件失败，会话已经离开归档集合与工作区，插件就再也找不到它了。
    // 若在“删完日志、未取消归档”之间崩溃，下次列表会把它标成“日志已丢失”，
    // 再次执行删除即可自愈（unarchive 对未知 id 幂等）。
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

    for (const workspace of workspaces) {
      try {
        if ((workspace.sessionIds ?? []).includes(id)) await workspace.detachSession(id)
      } catch (error) {
        warnings.push(`detach: ${String(error?.message ?? error)}`)
      }
    }

    try {
      await ctx.workspaceRegistry.unarchiveSession(id)
    } catch (error) {
      warnings.push(`unarchive: ${String(error?.message ?? error)}`)
    }

    titleCache.delete(id)
    results.push({ id, ok: true, filesDeleted: Boolean(snapshot?.location?.path), warnings })
  }

  const purged = results.filter(result => result.ok).length
  return { ok: true, results, purged, reload: purged > 0 }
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
  const sample = ids.length > 0 ? await ctx.sessionPersistence.stat(ids[0]) : undefined
  return {
    ok: true,
    version: VERSION,
    pid: process.pid,
    archivedCount: ids.length,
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
