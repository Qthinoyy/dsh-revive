window.__ModuleLoader__.load({
  id: '@ouyangqiusheng/dsh-revive',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'recycleBin'

    // ------------------------------------------------------------------
    // 文案
    // ------------------------------------------------------------------

    const zh = {
      'action.open': '会话复活',
      'action.openTooltip': '会话复活：把已归档的会话找回来或彻底删除',
      'panel.title': '会话复活',
      'panel.subtitle': '已归档的会话留在这里。恢复会把它放回原来的位置；彻底删除会移除会话日志，无法撤销。',
      'panel.empty': '回收站是空的',
      'panel.emptyHint': '在会话行的「更多」菜单里选择「归档」，会话就会进入这里。',
      'panel.loading': '正在读取回收站…',
      'panel.refresh': '刷新',
      'panel.close': '关闭',
      'panel.selectAll': '全选',
      'panel.selectNone': '取消全选',
      'panel.selected': '已选 {n} 项',
      'panel.events': '{n} 条事件',
      'panel.count': '{n} 个会话',
      'panel.total': '合计 {size}',
      'panel.restore': '恢复',
      'panel.restoreSelected': '恢复所选',
      'panel.delete': '彻底删除',
      'panel.deleteSelected': '彻底删除所选',
      'panel.emptyBin': '清空回收站',
      'panel.missing': '日志已丢失',
      'panel.unknownWorkspace': '未分组',
      'panel.confirmDeleteOne': '彻底删除「{title}」？该会话的日志会被移除，无法恢复。',
      'panel.confirmDeleteMany': '彻底删除选中的 {n} 个会话？日志会被移除，无法恢复。',
      'panel.confirmEmpty': '清空回收站？其中 {n} 个会话将被彻底删除，无法恢复。',
      'panel.confirm': '确认删除',
      'panel.cancel': '取消',
      'panel.restored': '已恢复 {n} 个会话',
      'panel.deleted': '已彻底删除 {n} 个会话，正在刷新界面…',
      'panel.deletedPartial': '已删除 {n} 个，{failed} 个失败：{reasons}',
      'panel.failed': '{n} 个操作失败',
      'panel.loadError': '读取回收站失败：{message}',
      'panel.retry': '重试',
      'menu.open': '在回收站中查看…',
    }

    const en = {
      'action.open': 'Session Revive',
      'action.openTooltip': 'Session Revive: bring archived conversations back or delete them for good',
      'panel.title': 'Session Revive',
      'panel.subtitle': 'Archived conversations stay here. Restoring puts one back where it was; deleting removes its log for good.',
      'panel.empty': 'The recycle bin is empty',
      'panel.emptyHint': 'Choose Archive in a conversation’s More menu and it will show up here.',
      'panel.loading': 'Reading the recycle bin…',
      'panel.refresh': 'Refresh',
      'panel.close': 'Close',
      'panel.selectAll': 'Select all',
      'panel.selectNone': 'Select none',
      'panel.selected': '{n} selected',
      'panel.events': '{n} events',
      'panel.count': '{n} conversations',
      'panel.total': '{size} total',
      'panel.restore': 'Restore',
      'panel.restoreSelected': 'Restore selected',
      'panel.delete': 'Delete',
      'panel.deleteSelected': 'Delete selected',
      'panel.emptyBin': 'Empty recycle bin',
      'panel.missing': 'Log missing',
      'panel.unknownWorkspace': 'Ungrouped',
      'panel.confirmDeleteOne': 'Delete “{title}” for good? Its log will be removed and cannot be recovered.',
      'panel.confirmDeleteMany': 'Delete the {n} selected conversations for good? Their logs will be removed.',
      'panel.confirmEmpty': 'Empty the recycle bin? All {n} conversations will be deleted for good.',
      'panel.confirm': 'Delete for good',
      'panel.cancel': 'Cancel',
      'panel.restored': 'Restored {n} conversation(s)',
      'panel.deleted': 'Deleted {n} conversation(s); refreshing…',
      'panel.deletedPartial': 'Deleted {n}, {failed} failed: {reasons}',
      'panel.failed': '{n} operation(s) failed',
      'panel.loadError': 'Could not read the recycle bin: {message}',
      'panel.retry': 'Retry',
      'menu.open': 'Open in recycle bin…',
    }

    function fallbackTranslate(key, params) {
      const template = zh[key] ?? key
      if (!params) return template
      return template.replace(/\{(\w+)\}/g, (match, name) =>
        params[name] === undefined ? match : String(params[name]))
    }

    function translator(props) {
      return typeof props.t === 'function' ? props.t : fallbackTranslate
    }

    // ------------------------------------------------------------------
    // 面板开关：页脚按钮、侧边栏菜单项、浮层共用
    // ------------------------------------------------------------------

    // 状态挂在 globalThis 上：client bundle 由 HMR 反复热替换，模块级单例会在
    // 新旧两代组件之间错位（旧按钮写旧 store，新面板订阅新 store，于是点了没反应）。
    // 用全局键保证每一代 bundle 操作同一个面板状态。
    const STORE_KEY = '__dshRecycleBinState__'
    const panelState = globalThis[STORE_KEY] ?? (globalThis[STORE_KEY] = {
      open: false,
      focusId: null,
      listeners: new Set(),
    })

    function setPanel(patch) {
      Object.assign(panelState, patch)
      for (const listener of [...panelState.listeners]) listener()
    }

    function openPanel(focusId) {
      setPanel({ open: true, focusId: focusId ?? null })
    }

    function closePanel() {
      setPanel({ open: false })
    }

    function usePanelState() {
      const [, force] = React.useState(0)
      React.useEffect(() => {
        const listener = () => force(value => value + 1)
        panelState.listeners.add(listener)
        return () => { panelState.listeners.delete(listener) }
      }, [])
      return panelState
    }

    // ------------------------------------------------------------------
    // 数据访问
    // ------------------------------------------------------------------

    // 走 Connection 的 /api 通道：Web 用同源 cookie，桌面 Electron 用自带的
    // fetch 载体，两条路径都携带 Harness 的身份认证。
    function transportFetch() {
      const transport = typeof window !== 'undefined' ? window.__DSH_TRANSPORT__ : undefined
      if (transport && typeof transport.fetch === 'function') {
        return (route, init) => transport.fetch(route, init)
      }
      return (route, init) => window.fetch(route, init)
    }

    async function request(route, body) {
      const headers = { accept: 'application/json' }
      const init = { method: 'GET', headers, credentials: 'same-origin' }
      if (body !== undefined) {
        headers['content-type'] = 'application/json'
        init.method = 'POST'
        init.body = JSON.stringify(body)
      }
      let response
      try {
        response = await transportFetch()(`api/recycle-bin.${route}`, init)
      } catch (error) {
        throw new Error(String(error?.message ?? error))
      }
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || !data || data.ok === false) {
        const detail = data && (data.message || data.error)
        throw new Error(detail ? String(detail) : `HTTP ${response.status}`)
      }
      return data
    }

    // ------------------------------------------------------------------
    // 小工具
    // ------------------------------------------------------------------

    function formatBytes(bytes) {
      const value = Number(bytes) || 0
      if (value <= 0) return '0 B'
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let index = 0
      let number = value
      while (number >= 1024 && index < units.length - 1) {
        number /= 1024
        index += 1
      }
      const text = index === 0 || number >= 10 ? String(Math.round(number)) : number.toFixed(1)
      return `${text} ${units[index]}`
    }

    function formatTime(timestamp) {
      const value = Number(timestamp) || 0
      if (value <= 0) return ''
      try {
        return new Date(value).toLocaleString()
      } catch {
        return ''
      }
    }

    function TrashGlyph({ size = 16, color = 'currentColor' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: color, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      },
        h('path', { d: 'M4 7h16' }),
        h('path', { d: 'M9 7V5.6c0-.9.7-1.6 1.6-1.6h2.8c.9 0 1.6.7 1.6 1.6V7' }),
        h('path', { d: 'M6.5 7l.8 12.1c.05.75.68 1.34 1.43 1.34h6.54c.75 0 1.38-.59 1.43-1.34L17.5 7' }),
        h('path', { d: 'M10 11v5M14 11v5' }),
      )
    }

    function RestoreGlyph({ size = 15, color = 'currentColor' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: color, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      },
        h('path', { d: 'M9 14L4 9l5-5' }),
        h('path', { d: 'M4 9h9a7 7 0 0 1 0 14h-3' }),
      )
    }

    function CloseGlyph({ size = 16, color = 'currentColor' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: color, strokeWidth: 1.8, strokeLinecap: 'round',
        'aria-hidden': true, focusable: false,
      },
        h('path', { d: 'M6 6l12 12M18 6L6 18' }),
      )
    }

    function RefreshGlyph({ size = 15, color = 'currentColor' }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: color, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: false,
      },
        h('path', { d: 'M20 11a8 8 0 1 0-2.3 6.3' }),
        h('path', { d: 'M20 4v7h-7' }),
      )
    }

    // ------------------------------------------------------------------
    // 样式
    // ------------------------------------------------------------------

    const styles = {
      footerButton: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        height: 32, padding: '0 10px', borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit', fontSize: 13, cursor: 'pointer', lineHeight: 1,
      },
      footerButtonIconOnly: {
        width: 32, padding: 0, justifyContent: 'center',
      },
      backdrop: {
        position: 'fixed', inset: 0, zIndex: 60,
        background: 'color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 24, pointerEvents: 'auto',
      },
      dialog: {
        display: 'flex', flexDirection: 'column',
        width: 'min(780px, calc(100vw - 48px))',
        maxHeight: 'min(76vh, 680px)',
        background: 'var(--dsw-alias-bg-overlay)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 14,
        boxShadow: '0 24px 64px rgba(0,0,0,.28)',
        color: 'var(--dsw-alias-label-primary)',
        overflow: 'hidden',
      },
      header: {
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '14px 18px 10px',
      },
      headerTitle: { fontSize: 15, fontWeight: 600, margin: 0 },
      headerMeta: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      headerSpacer: { flex: 1 },
      iconButton: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        width: 28, height: 28, borderRadius: 7, border: 'none',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer',
      },
      subtitle: {
        margin: 0, padding: '0 18px 12px',
        fontSize: 12.5, lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)',
      },
      notice: {
        margin: '0 18px 10px', padding: '8px 11px', borderRadius: 8,
        fontSize: 12.5, lineHeight: 1.5,
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      list: {
        flex: 1, overflowY: 'auto', padding: '2px 10px 8px',
        display: 'flex', flexDirection: 'column', gap: 4,
      },
      row: {
        display: 'grid', gridTemplateColumns: '26px minmax(0, 1fr) auto',
        alignItems: 'center', gap: 10,
        padding: '9px 10px', borderRadius: 9,
        border: '1px solid transparent',
      },
      rowFocused: {
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
      },
      checkbox: { width: 15, height: 15, margin: 0, cursor: 'pointer', accentColor: 'var(--dsw-alias-brand-primary)' },
      title: {
        fontSize: 13.5, fontWeight: 500, lineHeight: 1.35,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      meta: {
        marginTop: 3, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap',
        fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)',
      },
      chip: {
        padding: '1px 7px', borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        fontSize: 11, lineHeight: '16px',
        maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      actions: { display: 'flex', alignItems: 'center', gap: 6 },
      smallButton: {
        display: 'inline-flex', alignItems: 'center', gap: 5,
        height: 26, padding: '0 9px', borderRadius: 7,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
      },
      dangerButton: {
        display: 'inline-flex', alignItems: 'center', gap: 5,
        height: 26, padding: '0 9px', borderRadius: 7,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary)',
        font: 'inherit', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
      },
      confirmBar: {
        margin: '0 18px 10px', padding: '10px 12px', borderRadius: 9,
        border: '1px solid var(--dsw-alias-state-error-primary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        fontSize: 12.5, lineHeight: 1.5,
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
      },
      confirmText: { flex: 1, minWidth: 240 },
      footer: {
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        padding: '10px 18px 14px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      footerSpacer: { flex: 1 },
      primaryButton: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        height: 30, padding: '0 12px', borderRadius: 8, border: 'none',
        background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)',
        font: 'inherit', fontSize: 12.5, fontWeight: 500, cursor: 'pointer',
      },
      dangerSolid: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        height: 30, padding: '0 12px', borderRadius: 8, border: 'none',
        background: 'var(--dsw-alias-state-error-primary)', color: '#fff',
        font: 'inherit', fontSize: 12.5, fontWeight: 500, cursor: 'pointer',
      },
      disabled: { opacity: 0.45, cursor: 'not-allowed' },
      textButton: {
        display: 'inline-flex', alignItems: 'center', gap: 6,
        height: 30, padding: '0 10px', borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit', fontSize: 12.5, cursor: 'pointer',
      },
      empty: {
        padding: '48px 24px', textAlign: 'center',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
      },
      emptyTitle: { fontSize: 14, fontWeight: 600 },
      emptyHint: { fontSize: 12.5, color: 'var(--dsw-alias-label-secondary)', maxWidth: 380, lineHeight: 1.6 },
      errorBox: {
        margin: '0 18px 12px', padding: '10px 12px', borderRadius: 9,
        border: '1px solid var(--dsw-alias-state-error-primary)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-state-error-primary)',
        fontSize: 12.5, lineHeight: 1.5,
      },
      menuItem: {
        display: 'flex', alignItems: 'center', gap: 8,
        width: '100%', padding: '7px 10px', border: 'none', borderRadius: 6,
        background: 'transparent', color: 'var(--dsw-alias-state-error-primary)',
        font: 'inherit', fontSize: 13, textAlign: 'left', cursor: 'pointer',
      },
    }

    // ------------------------------------------------------------------
    // 侧边栏页脚按钮
    // ------------------------------------------------------------------

    function RecycleBinFooterAction(props) {
      const t = translator(props)
      const wide = Boolean(props.wide)
      const style = wide
        ? styles.footerButton
        : { ...styles.footerButton, ...styles.footerButtonIconOnly }

      return h('button', {
        type: 'button',
        style,
        title: t('action.openTooltip'),
        'aria-label': t('action.open'),
        onClick: () => openPanel(null),
      },
        h(TrashGlyph, { size: 16 }),
        wide ? h('span', null, t('action.open')) : null,
      )
    }

    // ------------------------------------------------------------------
    // 回收站浮层
    // ------------------------------------------------------------------

    function RecycleBinPanel(props) {
      const t = translator(props)
      const panel = usePanelState()
      const [state, setState] = React.useState({ status: 'idle', items: [], totalBytes: 0, error: null })
      const [selected, setSelected] = React.useState(() => new Set())
      const [busy, setBusy] = React.useState(false)
      const [confirm, setConfirm] = React.useState(null)
      const [notice, setNotice] = React.useState(null)

      const archivedKey = typeof props.useWorkspaces === 'function'
        ? props.useWorkspaces(snapshot => (snapshot.archivedSessionIds || []).join('|'))
        : ''

      const refreshSeq = React.useRef(0)
      const refresh = React.useCallback(async () => {
        const seq = ++refreshSeq.current
        setState(current => ({ ...current, status: 'loading', error: null }))
        try {
          const data = await request('list')
          // 并发刷新或删除进行中时，慢回的旧列表不能覆盖新状态。
          if (seq !== refreshSeq.current) return
          const items = Array.isArray(data.items) ? data.items : []
          setState({ status: 'ready', items, totalBytes: data.totalBytes || 0, error: null })
          setSelected(previous => {
            const ids = new Set(items.map(item => item.id))
            return new Set([...previous].filter(id => ids.has(id)))
          })
        } catch (error) {
          if (seq !== refreshSeq.current) return
          setState({ status: 'error', items: [], totalBytes: 0, error: String(error?.message ?? error) })
        }
      }, [])

      React.useEffect(() => {
        if (panel.open) refresh()
      }, [panel.open, archivedKey, refresh])

      React.useEffect(() => {
        if (!panel.open) return undefined
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            if (confirm) setConfirm(null)
            else closePanel()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [panel.open, confirm])

      if (!panel.open) return null

      const items = state.items
      const selectedIds = [...selected]
      const allSelected = items.length > 0 && selected.size === items.length

      const toggle = id => {
        setSelected(previous => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      const toggleAll = () => {
        setSelected(allSelected ? new Set() : new Set(items.map(item => item.id)))
      }

      const finish = (message, tone) => {
        setNotice({ message, tone })
      }

      const handleRestore = async ids => {
        if (ids.length === 0 || busy) return
        setBusy(true)
        setNotice(null)
        try {
          const data = await request('restore', { ids })
          const results = Array.isArray(data.results) ? data.results : []
          const restored = new Set(results.filter(result => result.ok).map(result => result.id))
          const failed = results.filter(result => !result.ok)
          setState(current => ({ ...current, items: current.items.filter(item => !restored.has(item.id)) }))
          setSelected(previous => new Set([...previous].filter(id => !restored.has(id))))
          setConfirm(null)
          if (failed.length > 0) {
            finish(t('panel.failed', { n: failed.length }), 'warning')
          } else {
            finish(t('panel.restored', { n: restored.size }), 'success')
          }
        } catch (error) {
          finish(String(error?.message ?? error), 'error')
          setConfirm(null)
        } finally {
          setBusy(false)
        }
      }

      const handlePurge = async ids => {
        if (ids.length === 0 || busy) return
        setBusy(true)
        setNotice(null)
        try {
          const data = await request('purge', { ids })
          const results = Array.isArray(data.results) ? data.results : []
          const purged = Number(data.purged) || 0
          const purgedIds = new Set(results.filter(result => result.ok).map(result => result.id))
          const failed = results.filter(result => !result.ok)
          setConfirm(null)
          setState(current => ({
            ...current,
            items: current.items.filter(item => !purgedIds.has(item.id)),
          }))
          setSelected(previous => new Set([...previous].filter(id => !purgedIds.has(id))))
          if (failed.length > 0) {
            const reasons = [...new Set(failed.map(result => String(result.error || 'unknown')))].slice(0, 2)
            finish(t('panel.deletedPartial', {
              n: purged,
              failed: failed.length,
              reasons: reasons.join('；') || 'unknown',
            }), 'warning')
          } else {
            finish(t('panel.deleted', { n: purged }), 'success')
          }
          if (purgedIds.size > 0 && data.reload) {
            // 会话目录已经删除：刷新页面让侧边栏、会话目录与搜索索引重新对齐。
            window.setTimeout(() => { window.location.reload() }, 900)
            return
          }
          setBusy(false)
        } catch (error) {
          finish(String(error?.message ?? error), 'error')
          setConfirm(null)
          setBusy(false)
        }
      }

      const requestDelete = ids => {
        if (ids.length === 1) {
          const item = items.find(entry => entry.id === ids[0])
          setConfirm({
            kind: 'delete',
            ids,
            message: t('panel.confirmDeleteOne', { title: item?.title || ids[0] }),
          })
        } else {
          setConfirm({ kind: 'delete', ids, message: t('panel.confirmDeleteMany', { n: ids.length }) })
        }
      }

      const requestEmpty = () => {
        setConfirm({ kind: 'empty', ids: items.map(item => item.id), message: t('panel.confirmEmpty', { n: items.length }) })
      }

      const toneStyle = tone => {
        if (tone === 'error') return { borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-state-error-primary)' }
        if (tone === 'warning') return { borderColor: 'var(--dsw-alias-state-warn-primary)', color: 'var(--dsw-alias-state-warn-primary)' }
        return { borderColor: 'var(--dsw-alias-state-success-primary)', color: 'var(--dsw-alias-state-success-primary)' }
      }

      const header = h('div', { style: styles.header },
        h(TrashGlyph, { size: 17 }),
        h('h2', { style: styles.headerTitle }, t('panel.title')),
        h('span', { style: styles.headerMeta },
          busy ? t('panel.loading') : `${t('panel.count', { n: items.length })} · ${t('panel.total', { size: formatBytes(state.totalBytes) })}`),
        h('div', { style: styles.headerSpacer }),
        h('button', {
          type: 'button', style: styles.iconButton, title: t('panel.refresh'), 'aria-label': t('panel.refresh'),
          onClick: () => refresh(), disabled: busy,
        }, h(RefreshGlyph, { size: 15 })),
        h('button', {
          type: 'button', style: styles.iconButton, title: t('panel.close'), 'aria-label': t('panel.close'),
          onClick: () => closePanel(),
        }, h(CloseGlyph, { size: 16 })),
      )

      const noticeNode = notice
        ? h('div', { style: { ...styles.notice, ...toneStyle(notice.tone) }, role: 'status' }, notice.message)
        : null

      const confirmNode = confirm
        ? h('div', { style: styles.confirmBar, role: 'alertdialog' },
            h('span', { style: styles.confirmText }, confirm.message),
            h('button', {
              type: 'button',
              style: busy ? { ...styles.dangerSolid, ...styles.disabled } : styles.dangerSolid,
              disabled: busy,
              onClick: () => (confirm.kind === 'empty' ? handlePurge(confirm.ids) : handlePurge(confirm.ids)),
            }, busy ? t('panel.loading') : t('panel.confirm')),
            h('button', {
              type: 'button', style: styles.textButton, disabled: busy,
              onClick: () => setConfirm(null),
            }, t('panel.cancel')),
          )
        : null

      let body
      if (state.status === 'error') {
        body = h('div', { style: styles.errorBox, role: 'alert' },
          t('panel.loadError', { message: state.error }),
          h('div', { style: { marginTop: 8 } },
            h('button', { type: 'button', style: styles.smallButton, onClick: () => refresh() }, t('panel.retry'))))
      } else if (state.status === 'loading' && items.length === 0) {
        body = h('div', { style: styles.empty },
          h('div', { style: styles.emptyHint }, t('panel.loading')))
      } else if (items.length === 0) {
        body = h('div', { style: styles.empty },
          h(TrashGlyph, { size: 26, color: 'var(--dsw-alias-state-idle-primary)' }),
          h('div', { style: styles.emptyTitle }, t('panel.empty')),
          h('div', { style: styles.emptyHint }, t('panel.emptyHint')))
      } else {
        body = h('div', { style: styles.list, role: 'list' },
          items.map(item => {
            const focused = panel.focusId === item.id
            const title = item.title || item.id
            const meta = []
            meta.push(h('span', { key: 'ws', style: styles.chip }, item.workspaceTitle || t('panel.unknownWorkspace')))
            if (item.missing) meta.push(h('span', { key: 'missing' }, t('panel.missing')))
            else {
              if (item.sizeBytes) meta.push(h('span', { key: 'size' }, formatBytes(item.sizeBytes)))
              if (item.eventCount) meta.push(h('span', { key: 'events' }, t('panel.events', { n: item.eventCount })))
              const time = formatTime(item.createdAt)
              if (time) meta.push(h('span', { key: 'time' }, time))
            }
            return h('div', {
              key: item.id,
              style: focused ? { ...styles.row, ...styles.rowFocused } : styles.row,
              role: 'listitem',
            },
              h('input', {
                type: 'checkbox', style: styles.checkbox,
                checked: selected.has(item.id),
                'aria-label': title,
                onChange: () => toggle(item.id),
              }),
              h('div', { style: { minWidth: 0 } },
                h('div', { style: styles.title, title }, title),
                h('div', { style: styles.meta }, meta),
              ),
              h('div', { style: styles.actions },
                h('button', {
                  type: 'button', style: styles.smallButton, disabled: busy,
                  title: t('panel.restore'), onClick: () => handleRestore([item.id]),
                }, h(RestoreGlyph, { size: 13 }), t('panel.restore')),
                h('button', {
                  type: 'button', style: styles.dangerButton, disabled: busy,
                  title: t('panel.delete'), onClick: () => requestDelete([item.id]),
                }, h(TrashGlyph, { size: 13 }), t('panel.delete')),
              ),
            )
          }),
        )
      }

      const footer = h('div', { style: styles.footer },
        h('button', {
          type: 'button', style: styles.smallButton, disabled: busy || items.length === 0,
          onClick: toggleAll,
        }, allSelected ? t('panel.selectNone') : t('panel.selectAll')),
        h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } },
          t('panel.selected', { n: selectedIds.length })),
        h('div', { style: styles.footerSpacer }),
        h('button', {
          type: 'button',
          style: selectedIds.length === 0 || busy ? { ...styles.primaryButton, ...styles.disabled } : styles.primaryButton,
          disabled: busy || selectedIds.length === 0,
          onClick: () => handleRestore(selectedIds),
        }, h(RestoreGlyph, { size: 13 }), t('panel.restoreSelected')),
        h('button', {
          type: 'button',
          style: selectedIds.length === 0 || busy ? { ...styles.dangerSolid, ...styles.disabled } : styles.dangerSolid,
          disabled: busy || selectedIds.length === 0,
          onClick: () => requestDelete(selectedIds),
        }, h(TrashGlyph, { size: 13 }), t('panel.deleteSelected')),
        items.length > 0 ? h('button', {
          type: 'button', style: styles.dangerButton,
          disabled: busy, onClick: requestEmpty,
        }, t('panel.emptyBin')) : null,
      )

      return h('div', {
        style: styles.backdrop,
        role: 'presentation',
        onMouseDown: event => { if (event.target === event.currentTarget) closePanel() },
      },
        h('div', {
          style: styles.dialog,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('panel.title'),
          onMouseDown: event => event.stopPropagation(),
        },
          header,
          h('p', { style: styles.subtitle }, t('panel.subtitle')),
          noticeNode,
          confirmNode,
          body,
          footer,
        ),
      )
    }

    // ------------------------------------------------------------------
    // 会话行菜单项：已归档的会话多一个「彻底删除」
    // ------------------------------------------------------------------

    function PurgeMenuRow(props) {
      const t = translator(props)
      const { sessionId, displayTitle } = props
      const internals = props.useMenuOpenState ? props.useMenuOpenState() : [false, () => {}]
      const setMenuOpen = typeof internals[1] === 'function' ? internals[1] : () => {}
      const archived = typeof props.useWorkspaces === 'function'
        ? props.useWorkspaces(snapshot => (snapshot.archivedSessionIds || []).includes(sessionId))
        : false

      if (!archived) return null

      return h('button', {
        type: 'button',
        role: 'menuitem',
        style: styles.menuItem,
        title: displayTitle ? displayTitle : t('menu.open'),
        onClick: () => {
          setMenuOpen(false)
          openPanel(sessionId)
        },
      }, h(TrashGlyph, { size: 14 }), t('menu.open'))
    }

    // ------------------------------------------------------------------
    // 注册
    // ------------------------------------------------------------------

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { zh, en }),
          'recycle-bin: dictionaries',
        )

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'recycle-bin.open',
          order: 20,
          locale: NS,
        }, RecycleBinFooterAction))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'recycle-bin.panel',
          order: 30,
          locale: NS,
        }, RecycleBinPanel))

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'recycle-bin.purge-session',
          order: 700,
          locale: NS,
        }, PurgeMenuRow))
      },
    }
  },
})