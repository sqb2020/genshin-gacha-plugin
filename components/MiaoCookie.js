import { Sequelize } from 'sequelize'
import path from 'node:path'
import fs from 'node:fs'
import cfg from '../../../lib/config/config.js'
import { GachaError } from './GachaService.js'
import { REGION_LABELS } from './ReportView.js'

const MYS_ROLES_API = 'https://api-takumi.miyoushe.com/binding/api/getUserGameRolesByCookie?game_biz=hk4e_cn'
const GEN_AUTHKEY_API = 'https://api-takumi.miyoushe.com/binding/api/genAuthKeyByCookieToken'
const GACHA_LOG_URL = 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog'
const MIAO_REQUEST_HEADERS = {
  Accept: 'application/json',
  Origin: 'https://app.mihoyo.com',
  Referer: 'https://app.mihoyo.com/',
  'User-Agent': 'Mozilla/5.0',
}

function logWarn(message) {
  try {
    globalThis.logger?.warn?.(`[gacha] ${message}`)
  } catch {}
}

export function getMiaoDbPath() {
  try {
    const dialect = cfg?.db?.dialect
    if (dialect && dialect !== 'sqlite') return null
    const raw = cfg?.db?.storage || path.join('data', 'db', 'data.db')
    const storage = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw)
    return fs.existsSync(storage) ? storage : null
  } catch {
    return null
  }
}

async function resolveNoteUserId(userKey) {
  const qq = String(userKey || '')
  if (!qq) return qq
  try {
    const r = globalThis.redis
    if (r?.get) {
      const mainId = await r.get(`Yz:NoteUser:mainId:${qq}`)
      if (mainId) return String(mainId)
    }
  } catch {}
  return qq
}

/**
 * 读取 miao-plugin（genshin 数据库）中该 QQ 绑定的米游社 CK。
 * 只读查询 data.db，不修改 miao/genshin 数据。
 * @param {string} userKey QQ 号
 * @returns {Promise<Array<{ltuid:string, ck:string, uidList:string[], device:string, updatedAt:any}>>}
 */
export async function getMiaoAccounts(userKey) {
  const storage = getMiaoDbPath()
  if (!storage) return []
  const qq = String(userKey || '')
  if (!qq) return []
  const accountId = await resolveNoteUserId(qq)
  const seq = new Sequelize({ dialect: 'sqlite', storage, logging: false })
  try {
    let [users] = await seq.query('select id, ltuids from Users where id = ?', { replacements: [accountId] })
    if (!users.length && accountId !== qq) {
      ;[users] = await seq.query('select id, ltuids from Users where id = ?', { replacements: [qq] })
    }
    if (!users.length) return []
    const ltuids = String(users[0].ltuids || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    if (!ltuids.length) return []
    const result = []
    for (const ltuid of ltuids) {
      const [rows] = await seq.query(
        'select ltuid, ck, uids, device, updatedAt from MysUsers where ltuid = ?',
        { replacements: [ltuid] },
      )
      const row = rows[0]
      if (!row?.ck) continue
      let uids = {}
      try {
        uids = JSON.parse(row.uids || '{}') || {}
      } catch {}
      result.push({
        ltuid: String(row.ltuid ?? ltuid),
        ck: String(row.ck),
        uidList: Array.isArray(uids.gs) ? uids.gs.map(String) : [],
        device: String(row.device || ''),
        updatedAt: row.updatedAt,
      })
    }
    return result
  } catch (err) {
    logWarn(`读取 miao Cookie 数据库失败: ${err?.message || err}`)
    return []
  } finally {
    await seq.close().catch(() => {})
  }
}

/**
 * 把 miao 存储的精简 CK 补全为 genAuthKeyByCookieToken 需要的 v2 字段。
 */
export function buildMiaoCookie(ck, ltuid) {
  const map = new Map()
  for (const part of String(ck || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) map.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
  }
  const uid = String(ltuid || map.get('ltuid') || map.get('ltuid_v2') || map.get('account_id_v2') || '')
  const mid = map.get('account_mid_v2') || map.get('ltmid_v2') || ''
  if (uid) {
    map.set('ltuid', uid)
    map.set('ltuid_v2', uid)
    map.set('account_id_v2', uid)
  }
  if (mid) {
    map.set('account_mid_v2', mid)
    map.set('ltmid_v2', mid)
  }
  return [...map]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function isCookieExpired(json) {
  return (
    Number(json?.retcode) === -100 ||
    Number(json?.retcode) === 10001 ||
    /登录状态失效|重新登录|请先登录/.test(String(json?.message || ''))
  )
}

export async function fetchGenshinRoles(cookie) {
  let res
  let json
  try {
    res = await fetch(MYS_ROLES_API, {
      headers: { ...MIAO_REQUEST_HEADERS, Cookie: cookie },
      signal: AbortSignal.timeout(15000),
    })
    json = await res.json().catch(() => null)
  } catch (err) {
    throw new GachaError('读取米游社角色失败，请检查网络后重试', { status: 0, code: 'MIAO_ROLE_FETCH_FAILED' })
  }
  if (!json) {
    throw new GachaError('米游社角色接口返回异常', { status: res.status, code: 'MIAO_ROLE_FETCH_FAILED' })
  }
  if (Number(json.retcode) !== 0) {
    if (isCookieExpired(json)) {
      throw new GachaError('miao-plugin 的米游社 Cookie 已失效，请重新发送 #米游社登录', {
        status: 401,
        code: 'MIAO_COOKIE_EXPIRED',
      })
    }
    throw new GachaError(`读取米游社角色失败：${json.message || json.retcode}`, {
      status: 502,
      code: 'MIAO_ROLE_FETCH_FAILED',
    })
  }
  const list = Array.isArray(json.data?.list) ? json.data.list : []
  return list
    .filter(r => r && r.game_uid && r.region)
    .map(r => ({
      uid: String(r.game_uid),
      region: String(r.region),
      regionName: String(r.region_name || REGION_LABELS[r.region] || r.region),
      nickname: String(r.nickname || '旅行者'),
    }))
}

/**
 * 汇总该 QQ 在 miao-plugin 中所有有效米游社 CK 下的原神国服角色。
 * 返回的每个角色内部附带 cookie/ltuid，仅用于本次导入且不会写入插件数据或日志。
 */
export async function getMiaoRolesForUser(userKey) {
  const accounts = await getMiaoAccounts(userKey)
  if (!accounts.length) return { roles: [], expired: false }
  const roles = []
  const seen = new Set()
  let expired = false
  for (const acc of accounts) {
    const cookie = buildMiaoCookie(acc.ck, acc.ltuid)
    try {
      const list = await fetchGenshinRoles(cookie)
      for (const role of list) {
        const key = `${role.uid}:${role.region}`
        if (seen.has(key)) continue
        seen.add(key)
        roles.push({ ...role, cookie, ltuid: acc.ltuid })
      }
    } catch (err) {
      if (err instanceof GachaError && err.code === 'MIAO_COOKIE_EXPIRED') {
        expired = true
      } else {
        logWarn(`读取 miao 角色失败 ltuid=${acc.ltuid} code=${err?.code || ''} msg=${err?.message || err}`)
      }
    }
  }
  return { roles, expired: expired && roles.length === 0 }
}

/**
 * 用 miao 的米游社 Cookie 生成官方祈愿查询链接（authkey），作为祈愿查询链接提交导入。
 * 有效期约 24 小时；只在内存中使用，不落盘、不写日志。
 */
export async function buildGachaSourceUrl({ cookie, uid, region }) {
  const body = {
    game_uid: String(uid),
    region: String(region || 'cn_gf01'),
    game_biz: 'hk4e_cn',
    auth_appid: 'webview_gacha',
  }
  let res
  let json
  try {
    res = await fetch(GEN_AUTHKEY_API, {
      method: 'POST',
      headers: { ...MIAO_REQUEST_HEADERS, 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
    json = await res.json().catch(() => null)
  } catch (err) {
    throw new GachaError('生成祈愿查询链接失败，请检查网络后重试', { status: 0, code: 'MIAO_AUTHKEY_FAILED' })
  }
  if (!json) {
    throw new GachaError('authkey 接口返回异常', { status: res.status, code: 'MIAO_AUTHKEY_FAILED' })
  }
  if (Number(json.retcode) !== 0 || !json.data?.authkey) {
    if (isCookieExpired(json)) {
      throw new GachaError('miao-plugin 的米游社 Cookie 已失效，请重新发送 #米游社登录', {
        status: 401,
        code: 'MIAO_COOKIE_EXPIRED',
      })
    }
    throw new GachaError(`生成祈愿查询链接失败：${json.message || json.retcode || '未知错误'}`, {
      status: 502,
      code: 'MIAO_AUTHKEY_FAILED',
    })
  }
  const authkey = decodeURIComponent(String(json.data.authkey))
  const query = new URLSearchParams({
    authkey_ver: '1',
    sign_type: '2',
    auth_appid: 'webview_gacha',
    init_type: '301',
    gacha_id: 'fecafa7b6560db5f3182222395d88aaa6aaac1bc',
    timestamp: String(Math.floor(Date.now() / 1000)),
    lang: 'zh-cn',
    device_type: 'mobile',
    plat_type: 'ios',
    region: body.region,
    authkey,
    game_biz: 'hk4e_cn',
    gacha_type: '301',
    page: '1',
    size: '20',
    end_id: '0',
  })
  return `${GACHA_LOG_URL}?${query.toString()}`
}
