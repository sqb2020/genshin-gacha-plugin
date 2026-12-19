import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { Store } from '../components/Store.js'
import { makeQrPng } from '../components/QrPng.js'
import { GachaService, GachaError } from '../components/GachaService.js'
import { buildReportView, buildTextReport, detailToReport, mdSafe, normalizeReport } from '../components/ReportView.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.join(__dirname, 'out')
fs.mkdirSync(outDir, { recursive: true })
let passed = 0
function ok(name) {
  passed++
  console.log('ok -', name)
}

// 1. QR PNG
{
  const url = 'https://user.mihoyo.com/login-platform/mobile.html?expire=1797600155&tk=demo-ticket&token_types=1#/login/qr'
  const png = makeQrPng(url)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  assert.equal(width, height)
  assert.ok(width > 300 && width < 800, `unexpected QR width ${width}`)
  assert.equal(png[24], 8)
  assert.equal(png[25], 0)
  const idatLen = png.readUInt32BE(33)
  assert.equal(png.subarray(37, 41).toString('ascii'), 'IDAT')
  const raw = zlib.inflateSync(png.subarray(41, 41 + idatLen))
  assert.equal(raw.length, (width + 1) * height)
  const out = path.join(outDir, 'qr.png')
  fs.writeFileSync(out, png)
  ok(`QR PNG ${width}x${height}, ${png.length} bytes -> ${out}`)
}

// 2. Store
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gacha-store-'))
  const store = new Store(dir)
  const cred = { stoken: 'TOP_SECRET_STOKEN', aid: '123', mid: '456', device_id: 'dev-1' }
  store.setGuest('10001', { cookie: 'fxq_guest_import=abc; fxq_guest_import_csrf=csrf1', csrf: 'csrf1' })
  const key = store.upsertAccount('10001', { uid: '100000001', region: 'cn_gf01', regionName: '国服', nickname: '旅行者' }, cred)
  assert.equal(key, '100000001:cn_gf01')
  assert.deepEqual(store.getCredential('10001', key), cred)
  const rawState = fs.readFileSync(path.join(dir, 'state.json'), 'utf8')
  assert.ok(!rawState.includes('TOP_SECRET_STOKEN'), 'credential must not be stored in plaintext')
  assert.equal(store.getGuest('10001').csrf, 'csrf1')
  const saved = store.saveReport('10001', key, { summary: { total_count: 1 }, pity: { pools: [] } })
  assert.ok(saved > 0)
  const cached = store.readReport('10001', key)
  assert.equal(cached.report.summary.total_count, 1)
  const store2 = new Store(dir)
  assert.deepEqual(store2.getCredential('10001', key), cred, 'credential must decrypt after reload')
  store2.markImportDone('10001', key, { lastImportId: 'imp1' })
  assert.equal(store2.getAccount('10001', key).lastImportId, 'imp1')
  assert.equal(store2.clearCredential('10001'), 1)
  assert.equal(store2.getCredential('10001', key), null)
  ok('Store encrypt/decrypt, guest persistence and report cache')
}

// 3. Report view / text
{
  const report = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-report.json'), 'utf8'))
  const view = buildReportView(report, { savedAt: Date.now() })
  assert.equal(view.uid, 'demo')
  assert.equal(view.nickname, '示例旅行者')
  assert.ok(view.pools.length >= 4 && view.pools.every(p => p.total !== '0'))
  assert.ok(view.pools[0].items.length > 0 && view.pools[0].items.length <= 20)
  assert.equal(view.uidTail, '尾号 demo')
  assert.ok(view.poolTabs.length === view.pools.length)
  assert.ok(view.timeline.length > 0 && view.timeline.length <= 20)
  assert.equal(view.luck.score, '57')
  const text = buildTextReport(view)
  assert.ok(text.includes('示例旅行者'))
  assert.ok(text.includes('角色活动祈愿'))
  assert.ok(text.includes('抽卡总结'))
  assert.equal(mdSafe('*a_b~[c]#@'), '＊a＿b～［c］＃＠')
  const detail = { account: { uid: '1', nick_name: 'n', region: 'cn_gf01' }, overview: { total_count: 10, five_star_count: 1, average_draws: 10, latest_import_time: '2026-01-01 00:00:00' }, pools: report.pity.pools }
  const converted = detailToReport(detail)
  assert.equal(normalizeReport(converted).summary.total_count, 10)
  ok('Report view normalization and text fallback')
}

// 4. Live API (read-only: create guest session + QR + poll once + invalid roles)
if (process.env.GACHA_LIVE_TEST === '1') {
  let updates = 0
  const api = new GachaService()
  api.onUpdate = () => updates++
  const qr = await api.createQr()
  assert.ok(qr.url.startsWith('https://user.mihoyo.com/'))
  assert.ok(qr.ticket && qr.device_id)
  assert.ok(api.csrf && api.cookieHeader.includes('fxq_guest_import='))
  assert.equal(updates, 1)
  const poll = await api.pollQr(qr.ticket, qr.device_id)
  assert.ok(typeof poll.status === 'string')
  let invalid = null
  try {
    await api.getRoles({ stoken: 'invalid', aid: '', mid: '', device_id: '' })
  } catch (err) {
    invalid = err
  }
  assert.ok(invalid instanceof GachaError)
  console.log('live api:', { status: poll.status, invalidCode: invalid.code, invalidStatus: invalid.status })
  ok('Live record service guest session + QR creation')
}

console.log(`\n${passed} checks passed`)
