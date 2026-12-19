import { Sequelize } from 'sequelize'
import cfg from '../../../lib/config/config.js'
import path from 'node:path'
import { getMiaoAccounts, getMiaoRolesForUser, buildGachaSourceUrl } from '../components/MiaoCookie.js'
import { GachaService, sleep } from '../components/GachaService.js'

const storage = cfg?.db?.storage || path.join(process.cwd(), 'data/db/data.db')
const seq = new Sequelize({ dialect: 'sqlite', storage, logging: false })
const [users] = await seq.query("select id, ltuids, games from Users where ltuids is not null and ltuids != ''")
const candidates = []
for (const u of users) {
  let games = {}
  try { games = JSON.parse(u.games || '{}') } catch {}
  const gsUids = games?.gs?.data ? Object.keys(games.gs.data) : []
  if (games?.gs?.uid) gsUids.unshift(games.gs.uid)
  const uid = [...new Set(gsUids)].find(Boolean)
  if (!uid) continue
  for (const ltuid of String(u.ltuids).split(',').map(s => s.trim()).filter(Boolean)) {
    const [rows] = await seq.query('select ltuid, updatedAt from MysUsers where ltuid = ?', { replacements: [ltuid] })
    if (rows[0]) candidates.push({ qq: String(u.id), ltuid, uid: String(uid), updatedAt: rows[0].updatedAt })
  }
}
await seq.close()
candidates.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
console.log('candidates', candidates.map(c => ({ qq: c.qq, uid: c.uid, updatedAt: c.updatedAt })))

// 1) unknown user -> empty
const empty = await getMiaoRolesForUser('not-a-real-user-000')
if (empty.roles.length !== 0) throw new Error('unknown user should have no roles')

// 2) find a valid miao cookie via our module
let chosen = null
for (const cand of candidates) {
  const accounts = await getMiaoAccounts(cand.qq)
  if (!accounts.length) continue
  const res = await getMiaoRolesForUser(cand.qq)
  console.log('miao roles for', cand.qq, 'count', res.roles.length, 'expired', res.expired, 'roles', res.roles.map(r => r.uid + ':' + r.region + ':' + r.nickname))
  if (res.roles.length) { chosen = { qq: cand.qq, role: res.roles[0], accounts: accounts.length }; break }
}
if (!chosen) { console.log('no valid miao cookie found'); process.exit(2) }
console.log('chosen', { qq: chosen.qq, uid: chosen.role.uid, region: chosen.role.region, nickname: chosen.role.nickname, accounts: chosen.accounts })

// 3) build source url
const url = await buildGachaSourceUrl(chosen.role)
const parsed = new URL(url)
console.log('source url ok', { host: parsed.host, path: parsed.pathname, params: ['authkey','region','game_biz','gacha_type','auth_appid'].map(k => k + '=' + (k === 'authkey' ? 'len:' + parsed.searchParams.get(k).length : parsed.searchParams.get(k))).join(' ') })

// 4) record service link import full flow
const api = new GachaService()
const task0 = await api.startLinkImport(url)
console.log('task created', { id: task0.import_id, status: task0.status, stage: task0.stage })
const started = Date.now()
let task = task0
let transient = 0
while (!['succeeded', 'partial', 'failed'].includes(String(task.status || '')) && task.stage !== 'stopped') {
  if (Date.now() - started > 180000) { console.log('poll timeout'); process.exit(4) }
  await sleep(2500)
  try {
    const next = await api.getImport(task.import_id)
    if (next) task = next
    transient = 0
  } catch (err) {
    if (transient++ < 3) continue
    console.log('poll error', err?.code, err?.status, err?.message)
    process.exit(5)
  }
}
console.log('final task', { status: task.status, stage: task.stage, elapsed: Math.round((Date.now() - started) / 1000), error: task.error?.message || null })
if (task.status === 'failed' || task.stage === 'stopped') process.exit(6)
const report = await api.getReport(task.import_id)
console.log('report ok', { uid: report?.account?.uid, total: report?.summary?.total_count, five: report?.summary?.five_star_count, luck: report?.luck?.score, pools: report?.pity?.pools?.filter(p => p.total_count > 0).map(p => p.key + ':' + p.total_count) })
process.exit(0)
