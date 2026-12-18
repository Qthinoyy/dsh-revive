import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('package.json 具备上架必需字段', () => {
  assert.equal(pkg.name, '@ouyangqiusheng/dsh-revive')
  assert.equal(pkg.private, undefined, 'private 会阻止 npm 发布')
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.ok(pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch, '缺少 dsh.bundle.patch')
  assert.ok(pkg.engines && pkg.engines.dsh, '缺少 engines.dsh')
  assert.ok(pkg.repository && pkg.repository.url.includes('github.com'), '缺少 repository')
  assert.ok(pkg.license)
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('cordis.patch.yml'))
})

test('patch 与 client 的包名和 package.json 一致', () => {
  assert.ok(patch.includes(pkg.name), 'cordis.patch.yml 的 name 与包名不一致')
  assert.ok(client.includes(pkg.name), 'client.js 的模块 id 与包名不一致')
})

test('files 白名单里的路径都真实存在', () => {
  const required = ['index.js', 'client.js', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json',
    'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'assets/icon-180.png',
    'assets/screenshot-1.png', 'screenshots.json', 'icon.svg', 'README.md', 'INSTALL.md',
    'CHANGELOG.md', 'LICENSE', 'test/smoke.test.mjs']
  for (const rel of required) {
    assert.ok(existsSync(new URL(`../${rel}`, import.meta.url)), `缺少 ${rel}`)
  }
})

test('locale 提供英文与中文标题，详情文档存在', () => {
  for (const lang of ['en', 'zh']) {
    const meta = JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).meta
    assert.ok(meta.title && meta.title.trim(), `${lang}.json 缺少 meta.title`)
    assert.ok(meta.description && meta.description.length > 40, `${lang}.json 描述过短`)
    assert.ok(existsSync(new URL(`../${meta.detail}`, import.meta.url)), `${lang}.json 的 detail 文件不存在`)
  }
})

test('市场素材是位图且声明在 screenshots.json', () => {
  const shots = JSON.parse(readFileSync(new URL('../screenshots.json', import.meta.url), 'utf8'))
  assert.ok(Array.isArray(shots) && shots.length >= 1 && shots.length <= 8)
  for (const rel of shots) {
    assert.ok(!rel.startsWith('/') && !rel.includes('..'), '截图路径必须是相对路径')
    const buf = readFileSync(new URL(`../${rel}`, import.meta.url))
    assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG', '截图必须是 PNG 位图')
  }
  const icon = readFileSync(new URL('../assets/icon-180.png', import.meta.url))
  assert.equal(icon.subarray(1, 4).toString('ascii'), 'PNG', '市场 icon 必须是位图')
})

test('批量归档功能已接线', () => {
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(host.includes("'/api/recycle-bin.sessions'"), 'Host 缺少 sessions 路由')
  assert.ok(host.includes("'/api/recycle-bin.archive'"), 'Host 缺少 archive 路由')
  assert.ok(host.includes('archiveSession'), 'Host 未调用 workspaceRegistry.archiveSession')
  assert.ok(client.includes("request('sessions')"), 'Client 未请求 sessions')
  assert.ok(client.includes("request('archive'"), 'Client 未请求 archive')
  for (const key of ['batch.title', 'batch.archive', 'batch.activeConfirm', 'batch.stopAndArchive', 'menu.batch']) {
    assert.ok(client.includes(`'${key}'`), `缺少文案 ${key}`)
  }
})

test('彻底删除的墓碑与对账逻辑已接线', () => {
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  for (const needle of ['tombstone', 'reconcileArchives', 'log-missing', 'await workspace.detachSession(id)']) {
    assert.ok(host.includes(needle), `Host 缺少 ${needle}`)
  }
  assert.ok(!host.includes('workspace.sessionIds ?? []).includes(id)'), 'detach 不应再依赖过滤后的 sessionIds')
  assert.ok(client.includes("'panel.deletedTombstone'"), 'Client 缺少墓碑提示文案')
})

test('Host 侧导出契约', async () => {
  const mod = await import('../index.js')
  assert.equal(typeof mod.apply, 'function')
})
