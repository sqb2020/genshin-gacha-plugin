import { config } from '../components/Config.js'
import { Store, accountKey } from '../components/Store.js'
import { GachaService, GachaError, isTransientError, sleep } from '../components/GachaService.js'
import { makeQrPng } from '../components/QrPng.js'
import { replyReport } from '../components/Render.js'
import {
  buildGachaSourceUrl,
  getMiaoRolesForUser,
} from '../components/MiaoCookie.js'
import {
  POOL_LABELS,
  REGION_LABELS,
  detailToReport,
  mdSafe,
  normalizeReport,
} from '../components/ReportView.js'

const pendingRoles = new Map()
const runningImports = new Map()
const activeQr = new Map()
let storeInstance = null

function getStore() {
  if (!storeInstance) storeInstance = new Store()
  return storeInstance
}

function getUserKey(e) {
  return String(e?.user_id || e?.sender?.user_id || '')
}

function normalizeMentionId(raw, selfId) {
  let id = String(raw || '').trim()
  if (!id) return ''
  if (id.startsWith('qg_')) id = id.slice(3)
  if (id === 'all' || /(^|:)all$/.test(id)) return ''
  if (selfId && id === selfId) return ''
  if (selfId && !id.includes(':') && /^[0-9A-Fa-f]{24,}$/.test(id)) id = `${selfId}:${id}`
  return id
}

async function resolveTarget(e) {
  const senderKey = getUserKey(e)
  const selfId = String(e?.self_id || e?.bot?.self_id || '')
  const spec = extractTargetSpec(e?.msg)
  if (spec) {
    const resolved = await resolveTargetBySpec(e, spec)
    if (resolved.targetKey) {
      return {
        senderKey,
        targetKey: resolved.targetKey,
        isOther: resolved.targetKey !== senderKey,
        candidates: [resolved.targetKey],
        label: resolved.label || spec,
        preferredUid: resolved.preferredUid || '',
      }
    }
    return {
      senderKey,
      targetKey: senderKey,
      isOther: false,
      candidates: [],
      label: spec,
      preferredUid: '',
      specError: resolved.ambiguous
        ? { type: 'ambiguous', keyword: spec, names: resolved.names || [] }
        : { type: 'notFound', keyword: spec },
    }
  }

  const candidates = []
  const seen = new Set()
  const add = raw => {
    const id = normalizeMentionId(raw, selfId)
    if (!id || seen.has(id)) return
    seen.add(id)
    candidates.push(id)
  }

  // 1) QQBot 原始 mentions 最可靠：member_openid 才是群成员 OpenID
  for (const m of Array.isArray(e?.mentions) ? e.mentions : []) {
    if (!m || m.is_you || m.bot || m.scope === 'all') continue
    add(m.member_openid || m.user_openid || m.id)
  }

  // 2) 适配器/Miao 已解析好的 e.at
  if (e?.at) add(e.at)

  // 3) 消息段里的 at（跳过机器人自身的 @）
  for (const seg of Array.isArray(e?.message) ? e.message : []) {
    if (seg?.type !== 'at') continue
    if (seg.is_you || seg.bot) continue
    const id = seg.qq ?? seg.user_id
    if (String(id) === String(e?.self_id)) continue
    add(id)
  }

  // 4) 兜底：部分适配器会把 @ 保留在原始文本里（<@openid> / <@!openid>）
  if (!candidates.length) {
    const raw = String(e?.raw_event?.d?.content || e?.raw_message || '')
    for (const m of raw.matchAll(/<@!?([^>\s]+)>/g)) {
      const id = m[1]
      if (id === 'all' || id === selfId) continue
      add(id)
    }
  }

  const targetKey = candidates[0] || senderKey
  return {
    senderKey,
    targetKey,
    isOther: targetKey !== senderKey,
    candidates,
    label: String(e?._gachaTargetLabel || ''),
    preferredUid: String(e?._gachaPreferredUid || ''),
  }
}

function targetSpecErrorReply(e, target) {
  const err = target.specError
  if (!err) return null
  const kw = mdSafe(err.keyword || '')
  if (err.type === 'ambiguous') {
    const names = (err.names || []).map(mdSafe).join('、')
    return e.reply(`匹配到多个对象「${kw}」${names ? `（${names}）` : ''}，请写完整昵称或使用 &UID 指定。`, true)
  }
  return e.reply(`没有找到昵称或 UID 为「${kw}」的群成员/已绑定账号，请确认昵称写法或改用 &UID。`, true)
}

function mentionName(e, targetKey) {
  if (!targetKey) return '对方'
  const selfId = String(e?.self_id || '')
  for (const m of Array.isArray(e?.mentions) ? e.mentions : []) {
    const id = normalizeMentionId(m?.member_openid || m?.user_openid || m?.id, selfId)
    if (id && id === targetKey) return String(m.member_nickname || m.username || m.nickname || '对方')
  }
  for (const seg of Array.isArray(e?.message) ? e.message : []) {
    if (seg?.type !== 'at') continue
    const id = normalizeMentionId(seg.qq ?? seg.user_id, selfId)
    if (id === targetKey) return String(seg.card || seg.nickname || seg.name || '对方')
  }
  return '对方'
}

function otherQueryBlocked(e, target) {
  return Boolean(target.isOther && config.allowQueryOthers === false && !e?.isMaster)
}

function logWarn(message) {
  try {
    globalThis.logger?.warn?.(`[gacha] ${message}`)
  } catch {}
}

function getApi(userKey) {
  const store = getStore()
  const guest = store.getGuest(userKey)
  const api = new GachaService({ cookie: guest?.cookie || '', csrf: guest?.csrf || '' })
  api.onUpdate = session => {
    try {
      store.setGuest(userKey, session)
    } catch {}
  }
  return api
}

function roleNickname(role) {
  return String(role?.nickname || '旅行者').trim() || '旅行者'
}

function roleRegionName(role) {
  const raw = String(role?.region || '')
  return String(role?.region_name || REGION_LABELS[raw] || raw || '国服')
}

function authFailure(err) {
  return err instanceof GachaError && ['STOKEN_EXPIRED', 'STOKEN_QR_EXPIRED'].includes(err.code)
}

function friendlyError(err) {
  if (err instanceof GachaError) {
    switch (err.code) {
      case 'STOKEN_EXPIRED':
      case 'STOKEN_QR_EXPIRED':
        return '米游社授权或二维码已失效，请重新扫码'
      case 'STOKEN_RATE_LIMITED':
        return '抽卡服务请求过于频繁，请稍后再试'
      case 'STOKEN_PROVIDER_UNAVAILABLE':
        return '米游社服务暂时不可用，请稍后再试'
      case 'GUEST_IMPORT_EXPIRED':
        return '访客会话已失效，请重试'
      case 'MIAO_COOKIE_EXPIRED':
        return 'miao-plugin 的米游社 Cookie 已失效，请重新发送 #米游社登录'
      case 'MIAO_AUTHKEY_FAILED':
        return '生成祈愿查询链接失败，请稍后重试'
      case 'MIAO_ROLE_FETCH_FAILED':
        return '读取米游社角色失败，请稍后重试'
      case 'IMPORT_TIMEOUT':
        return '读取祈愿记录超时'
      default:
        return err.message || '请求失败，请稍后重试'
    }
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return '请求超时，请稍后重试'
  if (err instanceof TypeError) return '网络请求失败，请检查网络后重试'
  return err?.message || '操作失败，请稍后重试'
}

function commandArg(msg, name) {
  const s = String(msg || '')
    .trim()
    .replace(/^[#/]+/, '')
  const idx = s.indexOf(name)
  if (idx < 0) return ''
  return s
    .slice(idx + name.length)
    .replace(/(?:[&＆]|[@＠]).*$/, '')
    .trim()
}

function extractTargetSpec(msg) {
  const m = String(msg || '').match(/(?:[&＆]|[@＠])\s*([^&＆@＠\s]+)/)
  return m ? m[1].trim() : ''
}

function makeGroupUserKey(e, rawId) {
  const id = String(rawId || '').trim()
  if (!id) return ''
  if (id.includes(':')) return id
  const sender = getUserKey(e)
  // QQBot 等使用 botQQ:openid / appid:openid 前缀的协议：沿用发送者的前缀
  if (sender.includes(':')) return sender.slice(0, sender.indexOf(':') + 1) + id
  // 无前缀协议（OneBot 等）：纯 QQ 号 / 数字保持原样；仅长 hex openid 才补 self_id 前缀
  if (/^[0-9A-Fa-f]{24,}$/.test(id) && e?.self_id) return `${e.self_id}:${id}`
  return id
}

async function findGroupMemberByKeyword(e, keyword) {
  const kw = String(keyword || '').trim()
  const lower = kw.toLowerCase()
  if (!kw) return { notFound: true }
  const matches = []
  const seen = new Set()
  const push = (rawKey, rawOpenid, names) => {
    const key = makeGroupUserKey(e, rawKey || rawOpenid)
    if (!key || seen.has(key)) return
    const list = names.filter(Boolean).map(s => String(s).trim()).filter(Boolean)
    let score = 0
    if (list.some(n => n === kw || n.toLowerCase() === lower)) score = 2
    else if (list.some(n => n.toLowerCase().includes(lower))) score = 1
    if (!score) return
    seen.add(key)
    matches.push({ key, label: list[0] || kw, score })
  }
  try {
    const map = e?.group?.getMemberMap?.()
    if (map && typeof map.forEach === 'function') {
      map.forEach((info, mapKey) => {
        if (!info || info.bot) return
        push(mapKey, info.openid || info.user_id, [info.card, info.nickname, info.username, info.name])
      })
    }
  } catch {}
  if (!matches.some(m => m.score === 2) && typeof e?.group?.getGroupMemberList === 'function') {
    try {
      const list = await e.group.getGroupMemberList()
      if (Array.isArray(list)) {
        for (const m of list) {
          if (!m || m.bot) continue
          const openid = m.member_openid || m.openid || m.user_id
          push(m.user_id || openid, openid, [m.member_nickname, m.nickname, m.username, m.card])
        }
      }
    } catch {}
  }
  if (!matches.length) {
    const fromDb = await findGroupMemberFromMessageDb(e, kw)
    if (fromDb) return fromDb
    return { notFound: true }
  }
  const bestScore = Math.max(...matches.map(m => m.score))
  const best = matches.filter(m => m.score === bestScore)
  if (best.length === 1) return { targetKey: best[0].key, label: best[0].label }
  return { ambiguous: true, label: kw, names: best.map(m => m.label).slice(0, 5) }
}

async function findGroupMemberFromMessageDb(e, keyword) {
  try {
    const [{ default: fs }, { default: path }] = await Promise.all([import('node:fs'), import('node:path')])
    const storage = path.join(process.cwd(), 'plugins', 'QQBot-Plugin', 'data', 'db', 'messages.db')
    if (!fs.existsSync(storage)) return null
    const { Sequelize } = await import('sequelize')
    const seq = new Sequelize({ dialect: 'sqlite', storage, logging: false })
    try {
      const kw = String(keyword || '').trim()
      const like = '%' + kw + '%'
      const [rows] = await seq.query(
        "select user_id, nickname, count(*) as c from messages where message_type='group' and is_bot=0 and user_id is not null and user_id != '' and (nickname = ? or nickname like ?) group by user_id, nickname order by c desc, max(timestamp) desc limit 10",
        { replacements: [kw, like] },
      )
      const list = (rows || []).map(r => ({ key: makeGroupUserKey(e, r.user_id), label: r.nickname || kw, exact: String(r.nickname || '') === kw }))
      const exact = list.filter(r => r.exact)
      const pool = exact.length ? exact : list
      const unique = [...new Map(pool.map(r => [r.key, r])).values()]
      if (unique.length === 1) return { targetKey: unique[0].key, label: unique[0].label }
      if (unique.length > 1) return { ambiguous: true, names: unique.map(r => r.label).slice(0, 5) }
    } finally {
      await seq.close().catch(() => {})
    }
  } catch {}
  return null
}

async function resolveTargetBySpec(e, spec) {
  const keyword = String(spec || '').trim()
  if (!keyword) return { notFound: true, keyword }
  // 1) 群成员昵称 / 群名片
  const member = await findGroupMemberByKeyword(e, keyword)
  if (member.targetKey) return { targetKey: member.targetKey, label: member.label }
  if (member.ambiguous) return member
  // 2) 已绑定账号的原神昵称 / UID / UID 尾号
  const found = getStore().findAccounts(keyword)
  if (found.length) {
    const bestScore = Math.max(...found.map(x => x.score))
    const best = found.filter(x => x.score === bestScore)
    const users = [...new Set(best.map(x => x.userKey))]
    if (users.length === 1) {
      const hit = best[0]
      return { targetKey: hit.userKey, label: hit.label, preferredUid: hit.preferredUid }
    }
    return { ambiguous: true, label: keyword, names: best.map(x => x.label).slice(0, 5) }
  }
  return { notFound: true, keyword }
}

function formatLocalTime(ts) {
  if (!ts) return '尚未同步'
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ts))
    const pick = type => parts.find(p => p.type === type)?.value || ''
    return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
  } catch {
    return '未知'
  }
}

function accountBrief(account, index, activeKey) {
  const key = accountKey(account.uid, account.region)
  const active = key === activeKey ? '（当前）' : ''
  const auth =
    account.authSource === 'miao'
      ? 'Cookie授权'
      : account.credential || account.authSource === 'qr'
        ? '扫码授权'
        : '未授权'
  return `${index + 1}. ${mdSafe(account.nickname)} · UID ${account.uid} · ${mdSafe(account.regionName)}${active} · ${auth} · 最近同步 ${formatLocalTime(account.lastSyncAt)}`
}

function resolveAccount(store, userKey, arg) {
  const user = store.getUser(userKey)
  const entries = Object.entries(user?.accounts || {})
  if (!entries.length) return { empty: true }
  const activeKey = user.active && user.accounts[user.active] ? user.active : entries[0][0]
  const listText = entries.map(([, acc], idx) => accountBrief(acc, idx, activeKey)).join('\n')
  if (!arg) return { key: activeKey, account: entries.find(([k]) => k === activeKey)[1], listText }
  const input = String(arg).trim()
  const exact = entries.find(([key, acc]) => key === input || String(acc.uid) === input)
  if (exact) return { key: exact[0], account: exact[1], listText }
  if (/^\d+$/.test(input) && input.length <= 2) {
    const idx = Number(input)
    if (idx >= 1 && idx <= entries.length) {
      const hit = entries[idx - 1]
      return { key: hit[0], account: hit[1], listText }
    }
  }
  const tail = entries.filter(([, acc]) => String(acc.uid).endsWith(input))
  if (tail.length === 1) return { key: tail[0][0], account: tail[0][1], listText }
  if (tail.length > 1) return { ambiguous: true, listText }
  return { notFound: true, listText }
}

function isTerminalTask(task) {
  return ['succeeded', 'partial', 'failed'].includes(String(task?.status || ''))
}

function describeTask(task, startedAt) {
  const pools = Array.isArray(task?.pools) ? task.pools : []
  let pages = 0
  let records = 0
  let done = 0
  for (const p of pools) {
    pages += Number(p.pages_read) || 0
    records += Number(p.attempted_record_count) || 0
    if (p.status === 'succeeded') done++
  }
  if (!records) records = Number(task?.received_count) || 0
  const stageNames = {
    queued: '排队中',
    identifying: '识别中',
    reading: '读取中',
    preparing: '核对中',
    saving: '保存中',
  }
  const stage = stageNames[task?.stage] || '处理中'
  const parts = [`已读 ${pages} 页 / ${records} 条`]
  if (pools.length) parts.push(`卡池 ${done}/${pools.length}`)
  parts.push(`已用时 ${Math.max(1, Math.floor((Date.now() - startedAt) / 1000))} 秒`)
  return `祈愿记录读取中（${stage}：${parts.join('，')}），请稍候…`
}

async function fetchReportWithRetry(api, importId) {
  let lastErr = null
  for (let i = 0; i < 5; i++) {
    try {
      const raw = await api.getReport(importId)
      const doc = normalizeReport(raw)
      if (doc) return doc
      lastErr = new GachaError('报告数据不完整，请稍后重试', { status: 502, code: 'REPORT_INVALID' })
    } catch (err) {
      lastErr = err
      const retryable =
        isTransientError(err) ||
        (err instanceof GachaError && ([404, 409, 425].includes(err.status) || /REPORT.*(PENDING|GENERAT|NOT_READY)/i.test(err.code)))
      if (!retryable) break
    }
    await sleep(1200 * (i + 1))
  }
  try {
    const detail = await api.getDetail(importId)
    const doc = normalizeReport(detail) || (detail ? detailToReport(detail) : null)
    if (doc) return doc
  } catch (err) {
    lastErr = err
  }
  throw lastErr || new GachaError('报告读取失败，请稍后重试', { status: 502, code: 'REPORT_UNAVAILABLE' })
}

async function executeImport(api, startTask, onProgress) {
  let task = await startTask()
  const startedAt = Date.now()
  const deadline = startedAt + config.importTimeoutMinutes * 60_000
  let delay = 1200
  let lastNotify = Date.now()
  let transient = 0

  while (!isTerminalTask(task) && task?.stage !== 'stopped') {
    if (Date.now() > deadline) {
      const err = new GachaError('读取祈愿记录超时', { code: 'IMPORT_TIMEOUT', status: 0 })
      err.task = task
      throw err
    }
    await sleep(delay)
    delay = Math.min(delay + 300, config.importPollMaxIntervalMs)
    try {
      const next = await api.getImport(task.import_id)
      if (next) task = next
      transient = 0
    } catch (err) {
      if (isTransientError(err) && transient++ < 3) continue
      throw err
    }
    const now = Date.now()
    if (onProgress && now - startedAt > 30_000 && now - lastNotify >= config.progressIntervalMs) {
      lastNotify = now
      try {
        await onProgress(describeTask(task, startedAt))
      } catch {}
    }
  }

  if (task.status === 'failed' || task.stage === 'stopped') {
    const err = new GachaError(
      task.error?.message || (task.stage === 'stopped' ? '导入已停止' : '导入未完成'),
      { status: 0, code: task.error?.code || 'IMPORT_FAILED' },
    )
    err.task = task
    throw err
  }

  const report = await fetchReportWithRetry(api, task.import_id)
  let fiveStarRecords = []
  try {
    fiveStarRecords = await api.getFiveStarRecords(task.import_id)
  } catch (err) {
    logWarn(`五星记录读取失败 code=${err?.code || ''} msg=${err?.message || err}`)
  }
  return { task, report, fiveStarRecords }
}

function partialNotice(task) {
  const failed = (Array.isArray(task?.pools) ? task.pools : []).filter(p => p.status === 'failed')
  const labels = failed.map(p => POOL_LABELS[p.key] || p.key).filter(Boolean)
  return `部分卡池未完成${labels.length ? '：' + labels.join('、') : ''}，以下为已完成卡池的结果。`
}

async function finalizeImport(e, store, userKey, key, account, task, report, fiveStarRecords = []) {
  const notice = task.status === 'partial' ? partialNotice(task) : ''
  store.markImportDone(userKey, key, {
    nickname: account.nickname,
    regionName: account.regionName,
    lastImportId: task.import_id,
    at: Date.now(),
  })
  const savedAt = store.saveReport(userKey, key, report, { fiveStarRecords })
  const meta = {
    uid: account.uid,
    region: account.region,
    regionName: account.regionName,
    nickname: account.nickname,
    savedAt: savedAt || Date.now(),
    notice,
    fiveStarRecords,
  }
  return replyReport(e, report, meta)
}

async function beginImport(e, userKey, key, options = {}) {
  if (runningImports.has(userKey)) {
    return e.reply('已有导入任务正在进行，请稍候…', true)
  }
  const store = getStore()
  const account = store.getAccount(userKey, key)
  if (!account) {
    return e.reply('未找到该账号，请发送 #抽卡导入 重新绑定。', true)
  }
  const credential = options.credential !== undefined ? options.credential : store.getCredential(userKey, key)
  if (!credential) {
    return e.reply(`账号 ${mdSafe(account.nickname)}（UID ${account.uid}）尚未授权，请发送 #抽卡导入 重新扫码。`, true)
  }

  runningImports.set(userKey, { startedAt: Date.now() })
  try {
    await e.reply(
      `开始读取 ${mdSafe(account.nickname)}（UID ${account.uid} · ${mdSafe(account.regionName)}）的祈愿记录，记录较多时可能需要几分钟…`,
      true,
    )
    const api = getApi(userKey)
    const { task, report, fiveStarRecords } = await executeImport(
      api,
      () => api.startImport({ credential, uid: account.uid, region: account.region }),
      async progressText => {
        await e.reply(progressText, true)
      },
    )
    return finalizeImport(e, store, userKey, key, account, task, report, fiveStarRecords)
  } catch (err) {
    logWarn(
      `导入失败 uid=${account.uid} code=${err?.code || ''} status=${err?.status || ''} msg=${err?.message || err}`,
    )
    if (authFailure(err)) {
      store.clearCredential(userKey, key)
      return e.reply(`米游社授权已失效（${mdSafe(account.nickname)} · UID ${account.uid}），请重新发送 #抽卡导入 扫码。`, true)
    }
    if (err?.code === 'IMPORT_TIMEOUT') {
      return e.reply('读取祈愿记录超时，服务端可能仍在处理。请稍后发送 #抽卡更新 重试。', true)
    }
    return e.reply(`读取失败：${mdSafe(friendlyError(err))}`, true)
  } finally {
    runningImports.delete(userKey)
  }
}

async function beginMiaoImport(e, userKey, key, role) {
  if (runningImports.has(userKey)) {
    return e.reply('已有导入任务正在进行，请稍候…', true)
  }
  const store = getStore()
  const account = store.getAccount(userKey, key)
  if (!account) {
    return e.reply('未找到该账号，请发送 #抽卡导入 重新绑定。', true)
  }
  if (!role?.cookie) {
    return e.reply('miao-plugin 的米游社 Cookie 不可用，请重新发送 #米游社登录 或使用 #抽卡导入 扫码导入。', true)
  }

  runningImports.set(userKey, { startedAt: Date.now() })
  try {
    await e.reply(
      `开始通过 miao-plugin 的米游社登录 Cookie 读取 ${mdSafe(account.nickname)}（UID ${account.uid} · ${mdSafe(account.regionName)}）的祈愿记录，记录较多时可能需要几分钟…`,
      true,
    )
    const api = getApi(userKey)
    const sourceUrl = await buildGachaSourceUrl({
      cookie: role.cookie,
      uid: account.uid,
      region: account.region,
    })
    const { task, report, fiveStarRecords } = await executeImport(
      api,
      () => api.startLinkImport(sourceUrl),
      async progressText => {
        await e.reply(progressText, true)
      },
    )
    store.setAuthSource(userKey, key, 'miao')
    return finalizeImport(e, store, userKey, key, account, task, report, fiveStarRecords)
  } catch (err) {
    logWarn(
      `Cookie导入失败 uid=${account.uid} code=${err?.code || ''} status=${err?.status || ''} msg=${err?.message || err}`,
    )
    if (err?.code === 'MIAO_COOKIE_EXPIRED') {
      if (store.getAccount(userKey, key)?.authSource === 'miao') store.setAuthSource(userKey, key, null)
      return e.reply(
        `miao-plugin 的米游社 Cookie 已失效（${mdSafe(account.nickname)} · UID ${account.uid}），请重新发送 #米游社登录 刷新 Cookie，或发送 #抽卡导入 改用扫码导入。`,
        true,
      )
    }
    if (err?.code === 'IMPORT_TIMEOUT') {
      return e.reply('读取祈愿记录超时，服务端可能仍在处理。请稍后发送 #抽卡更新 重试。', true)
    }
    return e.reply(`读取失败：${mdSafe(friendlyError(err))}`, true)
  } finally {
    runningImports.delete(userKey)
  }
}

async function finishMiaoRoleSelection(e, userKey, role) {
  const store = getStore()
  const uid = String(role?.uid || '')
  const region = String(role?.region || '')
  if (!uid || !region) {
    return e.reply('角色信息不完整，请重新发送 #抽卡导入。', true)
  }
  const info = {
    uid,
    region,
    regionName: roleRegionName(role),
    nickname: roleNickname(role),
    authSource: 'miao',
  }
  let key
  try {
    key = store.upsertAccount(userKey, info)
    store.setActive(userKey, key)
  } catch (err) {
    logWarn(`保存账号失败 uid=${uid} msg=${err?.message || err}`)
    return e.reply('保存账号信息失败，请检查插件 data 目录写入权限后重试。', true)
  }
  return beginMiaoImport(e, userKey, key, role)
}

async function finishRoleSelection(e, userKey, role, credential) {
  const store = getStore()
  const uid = String(role?.uid || '')
  const region = String(role?.region || '')
  if (!uid || !region) {
    return e.reply('角色信息不完整，请重新发送 #抽卡导入。', true)
  }
  const info = { uid, region, regionName: roleRegionName(role), nickname: roleNickname(role) }
  let key
  try {
    key = config.saveCredential
      ? store.upsertAccount(userKey, info, credential)
      : store.upsertAccount(userKey, info)
    store.setActive(userKey, key)
  } catch (err) {
    logWarn(`保存账号失败 uid=${uid} msg=${err?.message || err}`)
    return e.reply('保存账号信息失败，请检查插件 data 目录写入权限后重试。', true)
  }
  return beginImport(e, userKey, key, { credential })
}

export async function handleImport(plugin, e) {
  const target = await resolveTarget(e)
  const specErr = targetSpecErrorReply(e, target)
  if (specErr) return specErr
  if (otherQueryBlocked(e, target)) {
    return e.reply('当前配置未允许群聊查询他人数据（data/config.json 的 allowQueryOthers）。', true)
  }
  const userKey = target.targetKey
  const who = target.isOther ? `@${mdSafe(target.label || mentionName(e, userKey))} ` : ''
  if (runningImports.has(userKey)) {
    return e.reply(`${who}已有导入任务正在进行，请稍候…`, true)
  }
  pendingRoles.delete(target.senderKey)

  // 优先复用 miao-plugin 中通过 #米游社登录 绑定的米游社 Cookie（#抽卡扫码 可强制走扫码）
  const forceQr = String(e.msg || '').includes('扫码')
  let miao = { roles: [], expired: false }
  if (!forceQr) {
    try {
      miao = await getMiaoRolesForUser(userKey)
    } catch (err) {
      logWarn(`读取 miao Cookie 失败 code=${err?.code || ''} msg=${err?.message || err}`)
    }
  }
  if (miao.roles.length) {
    if (miao.roles.length === 1) {
      return finishMiaoRoleSelection(e, userKey, miao.roles[0])
    }
    pendingRoles.set(target.senderKey, {
      type: 'miao',
      targetUserKey: userKey,
      roles: miao.roles,
      expiresAt: Date.now() + 5 * 60_000,
    })
    const lines = [`检测到 ${who}miao-plugin 的米游社登录 Cookie，发现 ${miao.roles.length} 个角色，请选择要导入的角色（5 分钟内有效）：`]
    miao.roles.forEach((role, idx) => {
      lines.push(`${idx + 1}. ${mdSafe(roleNickname(role))} · UID ${role.uid} · ${mdSafe(roleRegionName(role))}`)
    })
    lines.push('请发送：#抽卡选择 序号')
    return e.reply(lines.join('\n'), true)
  }
  if (miao.expired) {
    try {
      await e.reply('检测到 miao-plugin 的米游社 Cookie 已失效，已改用扫码导入。', true)
    } catch {}
  }

  const prev = activeQr.get(userKey)
  if (prev) prev.canceled = true
  const token = { canceled: false }
  activeQr.set(userKey, token)

  const api = getApi(userKey)
  let qr
  try {
    qr = await api.createQr()
  } catch (err) {
    if (activeQr.get(userKey) === token) activeQr.delete(userKey)
    logWarn(`获取二维码失败 code=${err?.code || ''} status=${err?.status || ''} msg=${err?.message || err}`)
    return e.reply(`获取二维码失败：${mdSafe(friendlyError(err))}`, true)
  }
  if (token.canceled) return false

  let png
  try {
    png = makeQrPng(qr.url, { cellSize: 8, margin: 4 })
  } catch (err) {
    if (activeQr.get(userKey) === token) activeQr.delete(userKey)
    logWarn(`二维码生成失败 ${err?.message || err}`)
    return e.reply('二维码生成失败，请稍后重试。', true)
  }
  const image = globalThis.segment?.image?.(png, 'gacha-qr.png')
  if (!image) {
    if (activeQr.get(userKey) === token) activeQr.delete(userKey)
    return e.reply('当前环境无法发送二维码图片，请检查适配器配置。', true)
  }
  await e.reply(image, true)
  await e.reply(
    `请${target.isOther ? ` @${mdSafe(target.label || mentionName(e, userKey))} ` : ''}使用米游社 App 扫描上方二维码并确认授权（仅支持原神国服）。\n二维码约 3 分钟内有效，请勿分享；只有一台手机时，可截图后用「扫一扫 → 相册」识别。\n授权仅用于读取祈愿记录。`,
    true,
  )

  const maxSec = Math.max(30, Math.min(config.qrTimeoutSeconds, Number(qr.expires_in) || 180) - 3)
  const deadline = Date.now() + maxSec * 1000
  let credential = null
  let scannedNotified = false
  let transient = 0

  while (Date.now() < deadline && !token.canceled) {
    await sleep(config.qrPollIntervalMs)
    if (Date.now() >= deadline || token.canceled) break
    let res
    try {
      res = await api.pollQr(qr.ticket, qr.device_id)
      transient = 0
    } catch (err) {
      const code = err instanceof GachaError ? err.code : ''
      if (code === 'STOKEN_QR_EXPIRED') {
        if (activeQr.get(userKey) === token) activeQr.delete(userKey)
        return e.reply('二维码已过期，请重新发送 #抽卡导入 获取新的二维码。', true)
      }
      if (code === 'STOKEN_RATE_LIMITED' || code === 'STOKEN_PROVIDER_UNAVAILABLE' || isTransientError(err)) {
        if (transient++ < 3) continue
      }
      if (activeQr.get(userKey) === token) activeQr.delete(userKey)
      logWarn(`扫码轮询失败 code=${err?.code || ''} status=${err?.status || ''} msg=${err?.message || err}`)
      return e.reply(`查询扫码状态失败：${mdSafe(friendlyError(err))}`, true)
    }
    const status = String(res?.status || '')
    if (status === 'confirmed') {
      credential = res.credential
      break
    }
    if (status === 'scanned') {
      if (!scannedNotified) {
        scannedNotified = true
        await e.reply('已扫码，请在手机上确认授权…', true)
      }
      continue
    }
    if (['expired', 'canceled', 'cancelled', 'failed', 'denied'].includes(status)) {
      if (activeQr.get(userKey) === token) activeQr.delete(userKey)
      return e.reply('二维码已过期或已取消，请重新发送 #抽卡导入。', true)
    }
  }

  if (activeQr.get(userKey) === token) activeQr.delete(userKey)
  if (token.canceled) return false
  if (!credential) {
    return e.reply('二维码已过期，请重新发送 #抽卡导入 获取新的二维码。', true)
  }

  let roles
  try {
    roles = await api.getRoles(credential)
  } catch (err) {
    logWarn(`读取角色失败 code=${err?.code || ''} status=${err?.status || ''} msg=${err?.message || err}`)
    return e.reply(`读取角色失败：${mdSafe(friendlyError(err))}`, true)
  }
  if (!roles.length) {
    return e.reply('未找到原神国服角色，请先在米游社绑定国服角色后再试。', true)
  }
  if (roles.length === 1) {
    return finishRoleSelection(e, userKey, roles[0], credential)
  }

  pendingRoles.set(target.senderKey, {
    type: 'qr',
    targetUserKey: userKey,
    credential,
    roles,
    expiresAt: Date.now() + 5 * 60_000,
  })
  const lines = [`扫码成功，发现 ${roles.length} 个角色，请选择要导入的角色（5 分钟内有效）：`]
  roles.forEach((role, idx) => {
    lines.push(`${idx + 1}. ${mdSafe(roleNickname(role))} · UID ${role.uid} · ${mdSafe(roleRegionName(role))}`)
  })
  lines.push('请发送：#抽卡选择 序号')
  return e.reply(lines.join('\n'), true)
}

export async function handleChoose(plugin, e) {
  const senderKey = getUserKey(e)
  const arg = commandArg(e.msg, '抽卡选择') || String(e.msg || '').match(/(\d+)\s*$/)?.[1] || ''
  const pending = pendingRoles.get(senderKey)
  if (!pending || pending.expiresAt < Date.now()) {
    pendingRoles.delete(senderKey)
    return e.reply('当前没有待选择的角色，请先发送 #抽卡导入。', true)
  }
  const num = Number(arg)
  if (!Number.isInteger(num) || num < 1 || num > pending.roles.length) {
    return e.reply(`请输入 1-${pending.roles.length} 之间的序号，例如：#抽卡选择 1`, true)
  }
  pendingRoles.delete(senderKey)
  const userKey = pending.targetUserKey || senderKey
  if (pending.type === 'miao') {
    return finishMiaoRoleSelection(e, userKey, pending.roles[num - 1])
  }
  return finishRoleSelection(e, userKey, pending.roles[num - 1], pending.credential)
}

async function tryMiaoImportForUser(e, senderKey, userKey) {
  let miao = { roles: [], expired: false }
  try {
    miao = await getMiaoRolesForUser(userKey)
  } catch (err) {
    logWarn(`读取 miao Cookie 失败 code=${err?.code || ''} msg=${err?.message || err}`)
  }
  if (!miao.roles.length) return { handled: false, miao }
  if (miao.roles.length === 1) {
    const role = miao.roles[0]
    const store = getStore()
    const key = store.upsertAccount(userKey, {
      uid: String(role.uid),
      region: String(role.region),
      regionName: roleRegionName(role),
      nickname: roleNickname(role),
      authSource: 'miao',
    })
    store.setActive(userKey, key)
    const result = await beginMiaoImport(e, userKey, key, role)
    return { handled: true, result }
  }
  pendingRoles.set(senderKey, {
    type: 'miao',
    targetUserKey: userKey,
    roles: miao.roles,
    expiresAt: Date.now() + 5 * 60_000,
  })
  const lines = [`检测到 miao-plugin 的米游社登录 Cookie，发现 ${miao.roles.length} 个角色，请选择要导入的角色（5 分钟内有效）：`]
  miao.roles.forEach((role, i) => {
    lines.push(`${i + 1}. ${mdSafe(roleNickname(role))} · UID ${role.uid} · ${mdSafe(roleRegionName(role))}`)
  })
  lines.push('请发送：#抽卡选择 序号')
  const result = await e.reply(lines.join('\n'), true)
  return { handled: true, result }
}

export async function handleUpdate(plugin, e) {
  const target = await resolveTarget(e)
  const specErr = targetSpecErrorReply(e, target)
  if (specErr) return specErr
  if (otherQueryBlocked(e, target)) {
    return e.reply('当前配置未允许群聊查询他人数据（data/config.json 的 allowQueryOthers）。', true)
  }
  const userKey = target.targetKey
  const senderKey = target.senderKey
  const who = target.isOther ? `@${mdSafe(target.label || mentionName(e, userKey))} ` : ''
  const store = getStore()
  const arg = target.preferredUid || commandArg(e.msg, '抽卡更新')
  const picked = resolveAccount(store, userKey, arg)
  if (runningImports.has(userKey)) {
    return e.reply(`${who}已有导入任务正在进行，请稍候…`, true)
  }
  if (picked.empty) {
    const res = await tryMiaoImportForUser(e, senderKey, userKey)
    if (res.handled) return res.result
    return e.reply(
      res.miao.expired
        ? `${who}miao-plugin 的米游社 Cookie 已失效，请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`
        : `${who}还没有绑定账号，请发送 #抽卡导入 用米游社扫码导入${target.isOther ? '，或让对方先发送 #米游社登录' : ''}。`,
      true,
    )
  }
  if (picked.notFound) {
    return e.reply(`未找到匹配的账号，请发送 #抽卡账号 查看，或使用 UID / 序号指定：\n${picked.listText}`, true)
  }
  if (picked.ambiguous) {
    return e.reply(`匹配到多个账号，请使用完整 UID 指定：\n${picked.listText}`, true)
  }
  const account = picked.account
  const credential = store.getCredential(userKey, picked.key)
  const source = account.authSource || (credential ? 'qr' : null)

  const findMiaoRole = async () => {
    let miao = { roles: [], expired: false }
    try {
      miao = await getMiaoRolesForUser(userKey)
    } catch (err) {
      logWarn(`读取 miao Cookie 失败 code=${err?.code || ''} msg=${err?.message || err}`)
    }
    return { miao, role: miao.roles.find(r => String(r.uid) === String(account.uid)) || null }
  }

  if (source === 'miao') {
    const { miao, role } = await findMiaoRole()
    if (role) return beginMiaoImport(e, userKey, picked.key, role)
    if (credential) return beginImport(e, userKey, picked.key, { credential })
    return e.reply(
      miao.expired
        ? `${who}miao-plugin 的米游社 Cookie 已失效（${mdSafe(account.nickname)} · UID ${account.uid}），请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`
        : `${who}未在 miao-plugin 找到 ${mdSafe(account.nickname)}（UID ${account.uid}）的米游社登录 Cookie，请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`,
      true,
    )
  }

  if (!credential) {
    const { miao, role } = await findMiaoRole()
    if (role) {
      store.setAuthSource(userKey, picked.key, 'miao')
      return beginMiaoImport(e, userKey, picked.key, role)
    }
    return e.reply(
      miao.expired
        ? `${who}miao-plugin 的米游社 Cookie 已失效（${mdSafe(account.nickname)} · UID ${account.uid}），请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`
        : `${who}账号 ${mdSafe(account.nickname)}（UID ${account.uid}）尚未授权，请发送 #抽卡导入 用米游社扫码导入。`,
      true,
    )
  }
  return beginImport(e, userKey, picked.key, { credential })
}

export async function handleReport(plugin, e) {
  const target = await resolveTarget(e)
  const specErr = targetSpecErrorReply(e, target)
  if (specErr) return specErr
  if (otherQueryBlocked(e, target)) {
    return e.reply('当前配置未允许群聊查询他人数据（data/config.json 的 allowQueryOthers）。', true)
  }
  const userKey = target.targetKey
  const senderKey = target.senderKey
  const who = target.isOther ? `@${mdSafe(target.label || mentionName(e, userKey))} ` : ''
  const store = getStore()
  const arg = target.preferredUid || commandArg(e.msg, '抽卡报告')
  const picked = resolveAccount(store, userKey, arg)
  if (picked.empty) {
    const res = await tryMiaoImportForUser(e, senderKey, userKey)
    if (res.handled) return res.result
    return e.reply(
      res.miao.expired
        ? `${who}miao-plugin 的米游社 Cookie 已失效，请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`
        : `${who}还没有绑定账号，请发送 #抽卡导入 用米游社扫码导入${target.isOther ? '，或让对方先发送 #米游社登录' : ''}。`,
      true,
    )
  }
  if (picked.notFound || picked.ambiguous) {
    return e.reply(`请使用具体 UID 或序号指定账号：\n${picked.listText}`, true)
  }
  const cached = store.readReport(userKey, picked.key)
  const report = normalizeReport(cached?.report)
  if (report) {
    let fiveStarRecords = Array.isArray(cached.fiveStarRecords) ? cached.fiveStarRecords : undefined
    if (!fiveStarRecords && picked.account.lastImportId) {
      try {
        const recs = await getApi(userKey).getFiveStarRecords(picked.account.lastImportId)
        if (Array.isArray(recs) && recs.length) {
          fiveStarRecords = recs
          store.saveReport(userKey, picked.key, report, { fiveStarRecords: recs })
        }
      } catch {}
    }
    return replyReport(e, report, {
      uid: picked.account.uid,
      region: picked.account.region,
      regionName: picked.account.regionName,
      nickname: picked.account.nickname,
      savedAt: cached.savedAt,
      fiveStarRecords,
    })
  }
  const credential = store.getCredential(userKey, picked.key)
  if (picked.account.authSource === 'miao' || !credential) {
    const res = await tryMiaoImportForUser(e, senderKey, userKey)
    if (res.handled) return res.result
    if (res.miao.expired) {
      return e.reply(
        `${who}miao-plugin 的米游社 Cookie 已失效（${mdSafe(picked.account.nickname)} · UID ${picked.account.uid}），请重新发送 #米游社登录 或 #抽卡导入 扫码导入。`,
        true,
      )
    }
  }
  const hint = picked.account.credential || picked.account.authSource === 'miao' ? '#抽卡更新 拉取祈愿记录' : '#抽卡导入 重新扫码'
  return e.reply(`该账号还没有缓存的分析报告，请发送 ${hint}。`, true)
}

export async function handleAccounts(plugin, e) {
  const target = await resolveTarget(e)
  const specErr = targetSpecErrorReply(e, target)
  if (specErr) return specErr
  if (otherQueryBlocked(e, target)) {
    return e.reply('当前配置未允许群聊查询他人数据（data/config.json 的 allowQueryOthers）。', true)
  }
  const userKey = target.targetKey
  const who = target.isOther ? `@${mdSafe(target.label || mentionName(e, userKey))} ` : ''
  const store = getStore()
  const user = store.getUser(userKey)
  const entries = Object.entries(user?.accounts || {})
  if (!entries.length) {
    let miao = { roles: [], expired: false }
    try {
      miao = await getMiaoRolesForUser(userKey)
    } catch {}
    if (miao.roles.length) {
      return e.reply(
        `${who}还没有在本插件绑定账号，但检测到 miao-plugin Cookie 可用（${miao.roles.length} 个角色），发送 #抽卡导入${target.isOther ? ` @${mdSafe(target.label || mentionName(e, userKey))}` : ''} 即可读取。`,
        true,
      )
    }
    return e.reply(
      `${who}还没有绑定账号，请发送 #抽卡导入 用米游社扫码导入${target.isOther ? '，或让对方先发送 #米游社登录' : ''}。`,
      true,
    )
  }
  const activeKey = user.active && user.accounts[user.active] ? user.active : entries[0][0]
  const lines = [`${target.isOther ? `@${mdSafe(target.label || mentionName(e, userKey))} 的` : ''}已绑定账号（共 ${entries.length} 个）：`]
  entries.forEach(([, account], idx) => lines.push(accountBrief(account, idx, activeKey)))
  lines.push(`发送 #抽卡切换 序号/UID 可切换默认账号${target.isOther ? '（仅本人可切换）' : ''}。`)
  return e.reply(lines.join('\n'), true)
}

export async function handleSwitch(plugin, e) {
  const target = await resolveTarget(e)
  if (target.isOther) {
    return e.reply('只能切换自己的默认账号，不能替他人切换。', true)
  }
  const userKey = target.senderKey
  const store = getStore()
  const arg = commandArg(e.msg, '抽卡切换')
  if (!arg) {
    const user = store.getUser(userKey)
    const entries = Object.entries(user?.accounts || {})
    if (!entries.length) return e.reply('还没有绑定账号，请发送 #抽卡导入 用米游社扫码导入。', true)
    const activeKey = user.active || entries[0][0]
    return e.reply('请指定要切换的账号（序号或 UID）：\n' + entries.map(([, acc], idx) => accountBrief(acc, idx, activeKey)).join('\n'), true)
  }
  const picked = resolveAccount(store, userKey, arg)
  if (picked.empty) return e.reply('还没有绑定账号，请发送 #抽卡导入 用米游社扫码导入。', true)
  if (picked.notFound || picked.ambiguous) {
    return e.reply(`未找到唯一匹配的账号，请使用序号或完整 UID：\n${picked.listText}`, true)
  }
  store.setActive(userKey, picked.key)
  return e.reply(`已切换当前账号：${mdSafe(picked.account.nickname)}（UID ${picked.account.uid} · ${mdSafe(picked.account.regionName)}）`, true)
}

export async function handleClearAuth(plugin, e) {
  const target = await resolveTarget(e)
  if (target.isOther) {
    return e.reply('只能清除自己的授权，不能替他人清除。', true)
  }
  const userKey = target.senderKey
  const store = getStore()
  pendingRoles.delete(userKey)
  const count = store.clearCredential(userKey)
  return e.reply(
    count > 0
      ? '已清除保存的米游社授权与来源标记，抽卡记录缓存仍保留。需要更新记录时请重新发送 #抽卡导入。'
      : '当前没有保存的米游社授权。',
    true,
  )
}

export async function handleHelp(plugin, e) {
  const lines = [
    '【原神抽卡分析】',
    '· #抽卡导入 [@某人] — 优先复用 miao-plugin 的米游社登录 Cookie；没有可用 Cookie 时用米游社 App 扫码导入',
    '· #抽卡扫码 [@某人] — 忽略 miao-plugin Cookie，强制使用米游社 App 扫码导入',
    '· #抽卡选择 N — 发现多个角色时选择要导入的角色',
    '· #抽卡更新 [UID/序号] [@某人] — 用已保存授权或 miao-plugin Cookie 更新记录并重新分析',
    '· #抽卡报告 [UID/序号] [@某人] — 查看最近一次缓存的分析报告；无缓存时自动尝试用 miao Cookie 读取',
    '· #抽卡账号 [@某人] — 查看已绑定账号与授权状态（扫码授权 / Cookie授权）',
    '· #抽卡切换 UID/序号 — 切换自己的默认账号',
    '· #抽卡清除授权 — 删除本插件保存的授权（不会删除 miao-plugin 的 cookie）',
    '群聊指定对象：QQ 官方 Bot 需先 @机器人 唤醒；可用 &昵称 或 &UID 指定群友/账号，例如：@机器人 #抽卡报告&群友昵称、@机器人 #抽卡更新&182851497、@机器人 #抽卡账号&群友昵称。',
    '也支持消息里的 @某人 / @#已有测试：若平台没有下发第二个 @，请改用 &昵称 或 &UID 的写法（不依赖 QQ 的 @ 解析）。',
    '&昵称 会优先在当前群成员里匹配群名片/昵称；找不到时会匹配已绑定账号的原神昵称；&UID 会匹配已绑定账号的 UID 或尾号。',
    '通用用法：&昵称 / &UID 也可配合 miao-plugin 等插件指令使用，例如：#角色面板&微出玩家、#深渊&182851497（会把目标写成 e.at 后交给原插件处理）。',
    '说明：会读取被 @ 用户的 miao-plugin Cookie 与抽卡数据，可通过 data/config.json 的 allowQueryOthers=false 关闭（关闭后仅主人可用）。',
  ]
  return e.reply(lines.join('\n'), true)
}

function extractShimSpec(msg) {
  const s = String(msg || '').trim()
  if (!s) return null
  // 前置写法：&微出玩家 #角色面板
  let m = s.match(/^(?:[&＆]|[@＠])\s*([^&＆@＠\s]+)\s+([#/／].*)$/)
  if (m) return { spec: m[1].trim(), rest: m[2].trim() }
  // 后置写法：#角色面板&微出玩家 / #角色面板 &微出玩家 / #角色面板@微出玩家
  if (!/^[#/／]/.test(s)) return null
  m = s.match(/^([#/／].*?)(?:(?<![A-Za-z0-9])[&＆]|[@＠])\s*([^&＆@＠\s]+)\s*$/)
  if (m) {
    const rest = m[1].trim()
    if (!rest || rest === '#' || rest === '/') return null
    return { spec: m[2].trim(), rest }
  }
  return null
}

/**
 * 通用文本目标预处理：QQ 官方 Bot 会吞掉第二个 @，
 * 通过 &昵称 / &UID 解析出目标用户并写成 e.at，让 miao-plugin 等插件也能按目标查询。
 * 返回 false 让指令继续被后续插件处理；无法解析时回复错误并返回 true。
 */
export async function handleTextTargetShim(plugin, e) {
  const parsed = extractShimSpec(e?.msg)
  if (!parsed) return false
  const resolved = await resolveTargetBySpec(e, parsed.spec)
  if (resolved.targetKey) {
    e.at = resolved.targetKey
    e.atBot = false
    e.msg = parsed.rest
    e.original_msg = parsed.rest
    e._gachaTargetLabel = resolved.label || parsed.spec
    e._gachaPreferredUid = resolved.preferredUid || ''
    return false
  }
  const kw = mdSafe(parsed.spec)
  if (resolved.ambiguous) {
    const names = (resolved.names || []).map(mdSafe).join('、')
    await e.reply(`匹配到多个对象「${kw}」${names ? `（${names}）` : ''}，请写完整昵称或改用 &UID。`, true)
  } else {
    await e.reply(`没有找到昵称或 UID 为「${kw}」的群成员/已绑定账号，请确认昵称写法或改用 &UID。`, true)
  }
  return true
}
