import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { dataDir } from './Config.js'

const STATE_VERSION = 1
const KEY_FILE = '.secret.key'
const STATE_FILE = 'state.json'

function sanitize(s) {
  return String(s ?? '').replace(/[^A-Za-z0-9_.-]/g, '_')
}

export function accountKey(uid, region) {
  return `${uid}:${region}`
}

export class Store {
  constructor(dir = dataDir) {
    this.dir = dir
    this.reportsDir = path.join(dir, 'reports')
    fs.mkdirSync(this.dir, { recursive: true })
    this.key = this._loadOrCreateKey()
    this.state = this._loadState()
  }

  _loadOrCreateKey() {
    const keyPath = path.join(this.dir, KEY_FILE)
    try {
      if (fs.existsSync(keyPath)) {
        const buf = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64')
        if (buf.length === 32) return buf
      }
    } catch {}
    const envKey = process.env.GACHA_KEY
    if (envKey) {
      const buf = Buffer.from(envKey, 'base64')
      if (buf.length === 32) {
        this._writePrivate(keyPath, envKey + '\n')
        return buf
      }
    }
    const key = crypto.randomBytes(32)
    this._writePrivate(keyPath, key.toString('base64') + '\n')
    return key
  }

  _writePrivate(file, content) {
    fs.writeFileSync(file, content, { mode: 0o600 })
    try {
      fs.chmodSync(file, 0o600)
    } catch {}
  }

  _loadState() {
    const statePath = path.join(this.dir, STATE_FILE)
    try {
      if (fs.existsSync(statePath)) {
        const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'))
        if (raw && typeof raw === 'object' && raw.users && typeof raw.users === 'object') {
          raw.version = STATE_VERSION
          return raw
        }
      }
    } catch {}
    return { version: STATE_VERSION, users: {} }
  }

  _save() {
    const statePath = path.join(this.dir, STATE_FILE)
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      this._writePrivate(statePath, JSON.stringify(this.state, null, 2))
    } catch (err) {
      globalThis.logger?.error?.(`[gacha] 保存数据失败: ${err?.message || err}`)
    }
  }

  seal(value) {
    const plain = typeof value === 'string' ? value : JSON.stringify(value)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv)
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return ['v1', iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join('.')
  }

  open(sealed) {
    try {
      const [ver, ivB64, tagB64, dataB64] = String(sealed || '').split('.')
      if (ver !== 'v1' || !ivB64 || !tagB64 || !dataB64) return null
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
      return plain
    } catch {
      return null
    }
  }

  getUser(userKey, create = false) {
    const key = String(userKey)
    let user = this.state.users[key]
    if (!user && create) {
      user = { guest: null, accounts: {}, active: null }
      this.state.users[key] = user
    }
    if (user) {
      user.accounts ??= {}
      user.active ??= null
      user.guest ??= null
    }
    return user || null
  }

  setGuest(userKey, guest) {
    const user = this.getUser(userKey, true)
    user.guest = guest
      ? {
          cookie: String(guest.cookie || ''),
          csrf: String(guest.csrf || ''),
          updatedAt: Date.now(),
        }
      : null
    this._save()
  }

  getGuest(userKey) {
    return this.getUser(userKey)?.guest || null
  }

  upsertAccount(userKey, info, credential) {
    const user = this.getUser(userKey, true)
    const key = accountKey(info.uid, info.region)
    const old = user.accounts[key]
    const hasNewCredential = credential !== undefined && credential !== null
    const authSource = info.authSource || (hasNewCredential ? 'qr' : old?.authSource || null)
    user.accounts[key] = {
      uid: String(info.uid),
      region: String(info.region),
      regionName: String(info.regionName || old?.regionName || info.region || ''),
      nickname: String(info.nickname || old?.nickname || '旅行者'),
      credential: hasNewCredential ? this.seal(credential) : old?.credential || null,
      authSource,
      lastSyncAt: old?.lastSyncAt || null,
      lastImportId: old?.lastImportId || null,
      createdAt: old?.createdAt || Date.now(),
    }
    if (!user.active) user.active = key
    this._save()
    return key
  }

  getAccount(userKey, key) {
    return this.getUser(userKey)?.accounts?.[key] || null
  }

  getCredential(userKey, key) {
    const account = this.getAccount(userKey, key)
    if (!account?.credential) return null
    const plain = this.open(account.credential)
    if (!plain) return null
    try {
      return JSON.parse(plain)
    } catch {
      return plain
    }
  }

  markImportDone(userKey, key, patch = {}) {
    const account = this.getAccount(userKey, key)
    if (!account) return
    if (patch.nickname) account.nickname = String(patch.nickname)
    if (patch.regionName) account.regionName = String(patch.regionName)
    if (patch.lastImportId) account.lastImportId = String(patch.lastImportId)
    account.lastSyncAt = patch.at || Date.now()
    this._save()
  }

  clearCredential(userKey, key = null) {
    const user = this.getUser(userKey)
    if (!user) return 0
    let count = 0
    for (const [k, account] of Object.entries(user.accounts)) {
      if (key && k !== key) continue
      if (account.credential || account.authSource) {
        account.credential = null
        account.authSource = null
        count++
      }
    }
    this._save()
    return count
  }

  findAccounts(keyword) {
    const kw = String(keyword || '').trim().toLowerCase()
    if (!kw) return []
    const results = []
    for (const [userKey, user] of Object.entries(this.state.users || {})) {
      for (const [key, account] of Object.entries(user?.accounts || {})) {
        const names = [account.nickname, account.uid, key].filter(Boolean).map(s => String(s).toLowerCase())
        let score = 0
        if (names.some(n => n === kw)) score = 2
        else if (/^\d{3,}$/.test(kw) && String(account.uid || '').endsWith(kw)) score = 2
        else if (kw.length >= 2 && names.some(n => n.includes(kw))) score = 1
        if (score) {
          results.push({
            userKey,
            key,
            account,
            score,
            preferredUid: String(account.uid || ''),
            label: String(account.nickname || account.uid || ''),
          })
        }
      }
    }
    return results
  }

  setAuthSource(userKey, key, authSource) {
    const account = this.getAccount(userKey, key)
    if (!account) return
    account.authSource = authSource || null
    this._save()
  }

  setActive(userKey, key) {
    const user = this.getUser(userKey, true)
    if (!user.accounts[key]) return false
    user.active = key
    this._save()
    return true
  }

  removeAccount(userKey, key) {
    const user = this.getUser(userKey)
    if (!user?.accounts?.[key]) return false
    delete user.accounts[key]
    if (user.active === key) {
      user.active = Object.keys(user.accounts)[0] || null
    }
    this._save()
    try {
      const file = this._reportPath(userKey, key)
      if (fs.existsSync(file)) fs.unlinkSync(file)
    } catch {}
    return true
  }

  _reportPath(userKey, key) {
    return path.join(this.reportsDir, sanitize(userKey), `${sanitize(key)}.json`)
  }

  saveReport(userKey, key, report, extra = {}) {
    const file = this._reportPath(userKey, key)
    const payload = {
      savedAt: Date.now(),
      uid: key.split(':')[0] || '',
      report,
      ...(extra && typeof extra === 'object' ? extra : {}),
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(payload))
      return payload.savedAt
    } catch (err) {
      globalThis.logger?.warn?.(`[gacha] 报告缓存写入失败: ${err?.message || err}`)
      return null
    }
  }

  readReport(userKey, key) {
    const file = this._reportPath(userKey, key)
    try {
      if (!fs.existsSync(file)) return null
      const payload = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!payload || typeof payload !== 'object' || !payload.report) return null
      return payload
    } catch {
      return null
    }
  }
}
