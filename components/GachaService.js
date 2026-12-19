import crypto from 'node:crypto'

export const SERVICE_BASE = 'https://feixiaoqiu.com'
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const REPORT_DATA_VERSION = '1.0.0'
const SESSION_EXPIRED_CODES = new Set([
  'GUEST_IMPORT_EXPIRED',
  'AUTHENTICATION_REQUIRED',
  'CSRF_VALIDATION_FAILED',
])

export class GachaError extends Error {
  constructor(message, { status = 0, code = '', requestId = '' } = {}) {
    super(message)
    this.name = 'GachaError'
    this.status = status
    this.code = code || ''
    this.requestId = requestId || ''
  }
}

export function isTransientError(err) {
  if (!(err instanceof GachaError)) {
    return err instanceof TypeError || err?.name === 'AbortError' || err?.name === 'TimeoutError'
  }
  return err.status === 0 || err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export class GachaService {
  constructor({ cookie = '', csrf = '' } = {}) {
    this.cookieHeader = cookie || ''
    this.csrf = csrf || ''
    this.onUpdate = null
  }

  _parseSetCookies(headers) {
    let list = []
    if (typeof headers.getSetCookie === 'function') {
      list = headers.getSetCookie() || []
    } else {
      const raw = headers.get('set-cookie') || ''
      list = raw ? raw.split(/,(?=\s*[A-Za-z0-9_]+=)/) : []
    }
    const cookies = new Map()
    for (const sc of list) {
      const pair = String(sc).split(';')[0]
      const eq = pair.indexOf('=')
      if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim())
    }
    return cookies
  }

  _applyCookies(cookies) {
    if (!cookies.size) return
    const jar = new Map()
    for (const part of (this.cookieHeader || '').split(';')) {
      const eq = part.indexOf('=')
      if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
    }
    for (const [name, value] of cookies) {
      if (name === 'fxq_guest_import' || name === 'fxq_guest_import_csrf') jar.set(name, value)
    }
    this.cookieHeader = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    this.csrf = jar.get('fxq_guest_import_csrf') || this.csrf
  }

  async createGuestSession() {
    const res = await fetch(`${SERVICE_BASE}/api/v1/guest-imports/sessions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Guest-Import': '1',
        Origin: SERVICE_BASE,
        Referer: `${SERVICE_BASE}/app/start/genshin`,
        'User-Agent': UA,
      },
      body: '{}',
      signal: AbortSignal.timeout(20000),
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    if (!res.ok) {
      const e = json?.error || {}
      throw new GachaError(e.message || `创建访客会话失败（HTTP ${res.status}）`, {
        status: res.status,
        code: e.code,
        requestId: e.request_id || res.headers.get('x-request-id') || '',
      })
    }
    this.cookieHeader = ''
    this.csrf = ''
    this._applyCookies(this._parseSetCookies(res.headers))
    if (!this.csrf || !this.cookieHeader.includes('fxq_guest_import=')) {
      throw new GachaError('访客会话创建不完整，请稍后重试', { status: 502, code: 'GUEST_SESSION_INCOMPLETE' })
    }
    this.onUpdate?.({ cookie: this.cookieHeader, csrf: this.csrf })
  }

  async ensureSession() {
    if (this.csrf && this.cookieHeader.includes('fxq_guest_import=')) return
    await this.createGuestSession()
  }

  async _do(method, path, opts = {}) {
    const {
      body,
      guest = true,
      csrf = method !== 'GET',
      idempotencyKey = '',
      timeoutMs = 30000,
      extraHeaders = {},
    } = opts
    const headers = {
      Accept: 'application/json',
      Origin: SERVICE_BASE,
      Referer: `${SERVICE_BASE}/app/start/genshin`,
      'User-Agent': UA,
      ...extraHeaders,
    }
    if (guest) {
      headers.Cookie = this.cookieHeader
      headers['X-Fxq-Guest'] = '1'
    } else if (this.cookieHeader) {
      headers.Cookie = this.cookieHeader
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (csrf && method !== 'GET') {
      if (!this.csrf) throw new GachaError('访客会话校验信息缺失，请稍后重试', { status: 403, code: 'CSRF_TOKEN_MISSING' })
      headers['X-CSRFToken'] = this.csrf
    }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

    const res = await fetch(`${SERVICE_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
    this._applyCookies(this._parseSetCookies(res.headers))
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    if (!res.ok) {
      const e = json?.error || {}
      throw new GachaError(e.message || `请求失败（HTTP ${res.status}）`, {
        status: res.status,
        code: e.code,
        requestId: e.request_id || res.headers.get('x-request-id') || '',
      })
    }
    if (json === null) {
      throw new GachaError('接口返回内容无法解析', { status: 502, code: 'INVALID_JSON' })
    }
    return json
  }

  async request(method, path, opts = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (opts.guest !== false) await this.ensureSession()
      try {
        return await this._do(method, path, opts)
      } catch (err) {
        const canRetry =
          attempt === 0 &&
          opts.guest !== false &&
          opts.retrySession !== false &&
          err instanceof GachaError &&
          SESSION_EXPIRED_CODES.has(err.code)
        if (!canRetry) throw err
        await this.createGuestSession()
      }
    }
    throw new GachaError('请求失败', { code: 'REQUEST_FAILED' })
  }

  async createQr() {
    const json = await this.request('POST', '/api/v1/genshin/stoken/qr', { body: {} })
    const data = json?.data
    if (!data?.url || !data?.ticket || !data?.device_id) {
      throw new GachaError('二维码数据不完整，请稍后重试', { status: 502, code: 'QR_RESPONSE_INVALID' })
    }
    return data
  }

  async pollQr(ticket, deviceId) {
    const json = await this.request('POST', '/api/v1/genshin/stoken/qr/poll', {
      body: { ticket, device_id: deviceId },
    })
    return json?.data || {}
  }

  async getRoles(credential) {
    const json = await this.request('POST', '/api/v1/genshin/stoken/roles', { body: { credential } })
    const data = json?.data
    return Array.isArray(data) ? data : []
  }

  async startImport({ credential, uid, region }) {
    const json = await this.request('POST', '/api/v1/genshin/stoken/imports', {
      body: { credential, uid, region, mode: 'full', authorization_method: 'qr' },
      idempotencyKey: crypto.randomUUID(),
    })
    const data = json?.data
    if (!data || !data.import_id) {
      throw new GachaError('导入任务创建失败，请稍后重试', { status: 502, code: 'IMPORT_CREATE_INVALID' })
    }
    return data
  }

  async startLinkImport(sourceUrl) {
    const json = await this.request('POST', '/api/v1/guest-imports/genshin/imports', {
      body: { source_url: sourceUrl, mode: 'full' },
      idempotencyKey: crypto.randomUUID(),
    })
    const data = json?.data
    if (!data || !data.import_id) {
      throw new GachaError('导入任务创建失败，请稍后重试', { status: 502, code: 'IMPORT_CREATE_INVALID' })
    }
    return data
  }

  async getImport(importId) {
    const json = await this.request(
      'GET',
      `/api/v1/guest-imports/genshin/imports/${encodeURIComponent(importId)}`,
      { guest: true, csrf: false },
    )
    return json?.data || null
  }

  async getReport(importId) {
    const query = new URLSearchParams({
      data_version: REPORT_DATA_VERSION,
      include_prediction: 'true',
      include_radiance: 'true',
    })
    const json = await this.request(
      'GET',
      `/api/v1/guest-imports/genshin/imports/${encodeURIComponent(importId)}/report?${query.toString()}`,
      { guest: true, csrf: false },
    )
    if (json?.data && typeof json.data === 'object' && json.data.summary) return json.data
    return json
  }

  async getFiveStarRecords(importId) {
    const all = []
    for (let page = 1; page <= 6; page++) {
      const json = await this.request(
        'GET',
        `/api/v1/guest-imports/genshin/imports/${encodeURIComponent(importId)}/records?pool=all&rarity=5&page_size=100&page=${page}`,
        { guest: true, csrf: false },
      )
      const list = Array.isArray(json?.data) ? json.data : []
      all.push(...list)
      if (!json?.meta?.has_more) break
    }
    return all
  }

  async getDetail(importId) {
    const json = await this.request(
      'GET',
      `/api/v1/guest-imports/genshin/imports/${encodeURIComponent(importId)}/detail`,
      { guest: true, csrf: false },
    )
    return json?.data ?? json
  }
}

export { sleep }
