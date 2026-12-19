import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { config } from './Config.js'

export const POOL_LABELS = {
  character: '角色活动祈愿',
  weapon: '武器活动祈愿',
  standard: '常驻祈愿',
  chronicled: '集录祈愿',
  beginner: '新手祈愿',
}

const POOL_SHORT_LABELS = {
  character: '角色池',
  weapon: '武器池',
  standard: '常驻池',
  chronicled: '集录池',
  beginner: '新手池',
}

export const REGION_LABELS = {
  cn_gf01: '国服',
  cn_qd01: '渠道服',
  prod_gf_cn: '星穹列车服',
  prod_qd_cn: '无名客服',
}

const UP_LABELS = {
  featured: 'UP',
  off_banner: '歪',
  not_applicable: '',
  unknown: '未知',
}

const GUARANTEE_LABELS = {
  guaranteed: '当前大保底',
  not_guaranteed: '当前小保底',
  not_applicable: '',
  unknown: '保底状态未知',
}

const COVERAGE_LABELS = {
  full: '记录完整',
  partial: '部分记录',
  unknown: '覆盖未知',
  complete: '覆盖完整',
}

export function mdSafe(input) {
  return String(input ?? '')
    .replace(/\*+/g, '＊')
    .replace(/_+/g, '＿')
    .replace(/~+/g, '～')
    .replace(/`+/g, '｀')
    .replace(/\[/g, '［')
    .replace(/\]/g, '］')
    .replace(/#/g, '＃')
    .replace(/@/g, '＠')
}

function maskUid(uid) {
  const s = String(uid ?? '')
  if (s.length < 4) return s || '—'
  return '尾号 ' + s.slice(-4)
}

function formatBeijing(value) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return value
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date)
    const pick = type => parts.find(p => p.type === type)?.value || ''
    return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16)
  }
}

function fmtInt(value) {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  return Number.isFinite(n) ? String(Math.round(n)) : '—'
}

function fmtAvg(value) {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(1) : '—'
}

function fmtCompact(value) {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return String(Math.round(n * 10) / 10)
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

export function detailToReport(detail) {
  const d = detail && typeof detail === 'object' ? detail : {}
  const overview = d.overview || d.summary || {}
  return {
    schema_version: '1.0.0',
    game: 'genshin',
    audience: 'private',
    generated_at: new Date().toISOString(),
    time_basis: 'provider-local',
    account: d.account || {},
    summary: {
      total_count: overview.total_count ?? 0,
      five_star_count: overview.five_star_count ?? 0,
      four_star_count: overview.four_star_count ?? 0,
      three_star_count: overview.three_star_count ?? 0,
      average_draws: overview.average_draws ?? null,
      first_time: overview.first_time ?? null,
      last_time: overview.last_time ?? null,
      latest_import_time: overview.latest_import_time ?? null,
      unknown_pool_count: overview.unknown_pool_count ?? 0,
    },
    luck: d.luck || null,
    pity: { pools: asArray(d.pools || d.pity?.pools) },
    timeline: d.timeline || { items: [], total: overview.five_star_count ?? 0, truncated: false },
    collection: d.collection || { items: [] },
    statistics: d.statistics || { coverage: { status: 'unknown' } },
  }
}

export function normalizeReport(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.summary && raw.pity) return raw
  if (raw.overview || raw.pools) return detailToReport(raw)
  return null
}

function mapStarItem(item) {
  const poolKey = String(item.pool || item.poolKey || '')
  const upStatus = String(item.up_status || 'unknown')
  const upText = UP_LABELS[upStatus] ?? ''
  const name = String(item.name || '未知')
  const drawCount = fmtInt(item.draw_count ?? item.drawCount)
  const guarantee = String(item.guarantee_type || '')
  const guaranteePrefix =
    (poolKey === 'character' || poolKey === 'weapon') && (guarantee === 'big' || guarantee === 'small')
      ? guarantee === 'big'
        ? '大'
        : '小'
      : ''
  const iconSrc = String(item.iconSrc || '')
  return {
    name,
    avatarChar: Array.from(name)[0] || '★',
    drawCount,
    countLabel: guaranteePrefix ? `${guaranteePrefix}${drawCount}` : drawCount,
    iconSrc,
    hasIcon: Boolean(iconSrc),
    poolLabel: String(item.pool_label || POOL_LABELS[poolKey] || item.pool || ''),
    upText,
    isUp: upStatus === 'featured',
    isOff: upStatus === 'off_banner',
    badgeClass: upStatus === 'featured' ? 'up' : upStatus === 'off_banner' ? 'off' : 'none',
    kindClass: item.item_type === 'weapon' || item.item_type === '武器' ? 'weapon' : 'character',
    timeShort: String(item.time || '').slice(0, 10),
    poolKey,
  }
}

function computePoolVerdict(pool) {
  const key = String(pool?.key || '')
  const featureCount = Number(pool?.featured_count) || 0
  const offCount = Number(pool?.off_banner_count) || 0
  const base = featureCount + offCount
  if (key !== 'character' && key !== 'weapon') {
    const neutral = key === 'standard' ? '常驻' : key === 'chronicled' ? '集录' : '新手'
    return { text: neutral, cls: 'neutral' }
  }
  if (base <= 0) return { text: '平稳', cls: 'mid' }
  const rate = (featureCount / base) * 100
  const [good, mid, bad] = key === 'character' ? [75, 60, 45] : [80, 65, 50]
  if (rate >= good) return { text: '小欧', cls: 'good' }
  if (rate >= mid) return { text: '平稳', cls: 'mid' }
  if (rate >= bad) return { text: '略非', cls: 'bad' }
  return { text: '大非酋', cls: 'bad' }
}

function buildPoolView(pool, items, index) {
  const p = pool && typeof pool === 'object' ? pool : {}
  const key = String(p.key || '')
  const featureCount = Number(p.featured_count) || 0
  const offCount = Number(p.off_banner_count) || 0
  const upBase = featureCount + offCount
  const upRate = upBase > 0 ? ((featureCount / upBase) * 100).toFixed(1) : null

  const prediction = p.prediction && typeof p.prediction === 'object' ? p.prediction : null
  let predictionText = ''
  if (prediction && Number.isFinite(Number(prediction.draw_min)) && Number.isFinite(Number(prediction.draw_max))) {
    const min = fmtInt(prediction.draw_min)
    const max = fmtInt(prediction.draw_max)
    predictionText = min === max ? `预计 ${min} 抽后出金` : `预计 ${min}～${max} 抽后出金`
  }
  let nextText = ''
  if (prediction && prediction.next_type && Number.isFinite(Number(prediction.type_probability))) {
    const typeLabel = prediction.next_type === 'weapon' ? '武器' : prediction.next_type === 'character' ? '角色' : String(prediction.next_type)
    nextText = `下个五星：${typeLabel}约 ${fmtCompact(prediction.type_probability)}%`
  }

  const guaranteeText = GUARANTEE_LABELS[p.guarantee_state] || ''
  const guaranteeClass =
    p.guarantee_state === 'guaranteed'
      ? 'guaranteed'
      : p.guarantee_state === 'not_guaranteed'
        ? 'not_guaranteed'
        : p.guarantee_state === 'unknown'
          ? 'unknown'
          : ''

  const mappedItems = items.map(item => mapStarItem(item))
  const verdict = computePoolVerdict(p)
  const avgFeaturedRaw = fmtAvg(p.average_featured_draws)
  return {
    index,
    key,
    shortLabel: POOL_SHORT_LABELS[key] || String(p.label || key || '卡池').replace('祈愿', ''),
    label: String(p.label || POOL_LABELS[key] || key || '未知卡池'),
    verdictText: verdict.text,
    verdictClass: verdict.cls,
    total: fmtInt(p.total_count),
    five: fmtInt(p.five_star_count),
    fiveNum: Number(p.five_star_count) || 0,
    avg: fmtAvg(p.average_draws),
    avgFeaturedText: avgFeaturedRaw === '—' ? '' : avgFeaturedRaw,
    hasUpRate: upRate !== null,
    upRatePercent: upRate === null ? '—' : upRate,
    upRateLabel: key === 'weapon' ? 'UP 占比' : '不歪概率',
    currentPity: fmtInt(p.current_pity),
    currentPityNum: Number(p.current_pity) || 0,
    featured: fmtInt(p.featured_count),
    offBanner: fmtInt(p.off_banner_count),
    guaranteeText,
    guaranteeClass,
    predictionText,
    nextText,
    items: mappedItems,
    hasItems: mappedItems.length > 0,
    itemsTruncated: (Number(p.five_star_count) || 0) > mappedItems.length && mappedItems.length > 0,
    showPityTile: (Number(p.current_pity) || 0) > 0,
  }
}

function timeValue(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/)
  if (!m) return NaN
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
}

function computeStreaks(items) {
  const list = items
    .filter(i => String(i.pool || i.poolKey || '') === 'character')
    .slice()
    .sort((a, b) => timeValue(a.time) - timeValue(b.time))
  let maxUp = 0
  let maxOff = 0
  let curUp = 0
  let curOff = 0
  for (const item of list) {
    const status = String(item.up_status || '')
    if (status === 'featured') {
      curUp++
      curOff = 0
      if (curUp > maxUp) maxUp = curUp
    } else if (status === 'off_banner') {
      curOff++
      curUp = 0
      if (curOff > maxOff) maxOff = curOff
    }
  }
  return {
    maxUp: list.length ? String(maxUp) : '—',
    maxOff: list.length ? String(maxOff) : '—',
  }
}

function computeMaxGapDays(items) {
  const times = items
    .map(i => timeValue(i.time))
    .filter(n => Number.isFinite(n))
    .sort((a, b) => a - b)
  if (times.length < 2) return '—'
  let maxGap = 0
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1]
    if (gap > maxGap) maxGap = gap
  }
  return String(Math.max(0, Math.round(maxGap / 86400000)))
}

export function buildReportView(report, meta = {}) {
  const r = report && typeof report === 'object' ? report : {}
  const account = r.account && typeof r.account === 'object' ? r.account : {}
  const summary = r.summary && typeof r.summary === 'object' ? r.summary : {}
  const uid = String(account.uid || meta.uid || '')
  const rawRegion = String(account.region || meta.region || '')
  const regionName = String(meta.regionName || account.regionName || REGION_LABELS[rawRegion] || rawRegion || '国服')
  const reportNick = String(account.nick_name || '').trim()
  const metaNick = String(meta.nickname || '').trim()
  const nickname = (reportNick && reportNick !== '旅行者' ? reportNick : metaNick) || reportNick || '旅行者'

  const luckRaw = r.luck && typeof r.luck === 'object' ? r.luck : null
  const luck = luckRaw
    ? {
        score: luckRaw.score === null || luckRaw.score === undefined ? '—' : fmtInt(luckRaw.score),
        label: String(luckRaw.label || '暂无评价'),
        explanation: String(luckRaw.explanation || ''),
      }
    : null

  const rawTimeline = asArray(r.timeline?.items)
  const maxPerPool = Math.max(1, Math.min(20, Number(config.maxTimelineItems) || 14))
  const rawPools = asArray(r.pity?.pools)
  const records = Array.isArray(meta.fiveStarRecords) ? meta.fiveStarRecords : null
  const sourceItems = records && records.length ? records : rawTimeline

  const timeline = sourceItems.slice(0, maxPerPool).map(item => mapStarItem(item))

  const pools = []
  rawPools.forEach(pool => {
    if (!pool || typeof pool !== 'object') return
    if ((Number(pool.total_count) || 0) <= 0) return
    const key = String(pool.key || '')
    const items = sourceItems.filter(item => String(item.pool || item.poolKey || '') === key).slice(0, maxPerPool)
    pools.push(buildPoolView(pool, items, pools.length))
  })

  const poolTabs = pools.map(p => ({ key: p.key, shortLabel: p.shortLabel, fiveText: `${p.five} 个五星` }))
  const charPool = pools.find(p => p.key === 'character') || null
  const weaponPool = pools.find(p => p.key === 'weapon') || null
  const streaks = computeStreaks(sourceItems)
  const maxGapDays = computeMaxGapDays(sourceItems)

  const stats = [
    { label: '小保底不歪', value: charPool?.hasUpRate ? charPool.upRatePercent : '—', unit: charPool?.hasUpRate ? '%' : '' },
    { label: '总抽数', value: fmtInt(summary.total_count), unit: '' },
    { label: 'UP角色平均', value: charPool?.avgFeaturedText || '—', unit: charPool?.avgFeaturedText ? '抽' : '' },
    { label: '限定武器平均', value: weaponPool?.avgFeaturedText || '—', unit: weaponPool?.avgFeaturedText ? '抽' : '' },
    { label: '最多连UP', value: streaks.maxUp, unit: '' },
    { label: '最多连歪', value: streaks.maxOff, unit: '' },
    { label: '最长出金间隔', value: maxGapDays, unit: maxGapDays === '—' ? '' : '天' },
    { label: '五星数量', value: fmtInt(summary.five_star_count), unit: '个' },
  ]

  const coverageStatus = String(r.statistics?.coverage?.status || 'unknown')
  const generatedAtText = formatBeijing(r.generated_at || meta.savedAt || Date.now())
  const savedAtText = formatBeijing(meta.savedAt || Date.now())
  const latestImportTime = summary.latest_import_time
    ? formatBeijing(summary.latest_import_time)
    : meta.savedAt
      ? formatBeijing(meta.savedAt)
      : generatedAtText

  return {
    uid,
    uidTail: maskUid(uid),
    accountInitial: Array.from(nickname)[0] || '原',
    avatarSrc: String(meta.avatarSrc || ''),
    regionName,
    nickname,
    total: fmtInt(summary.total_count),
    fiveStarCount: fmtInt(summary.five_star_count),
    fourStarCount: fmtInt(summary.four_star_count),
    threeStarCount: fmtInt(summary.three_star_count),
    averageDraws: fmtAvg(summary.average_draws),
    firstTime: summary.first_time || '—',
    lastTime: summary.last_time || '—',
    latestImportTime,
    luck,
    verdictLabel: luck?.label || '平稳发挥',
    verdictScore: luck?.score || '—',
    stats,
    pools,
    poolTabs,
    timeline,
    timelineTotal: fmtInt(r.timeline?.total ?? summary.five_star_count ?? timeline.length),
    timelineTruncated: timeline.length < rawTimeline.length || Boolean(r.timeline?.truncated),
    generatedAtText,
    savedAtText,
    coverageText: COVERAGE_LABELS[coverageStatus] || coverageStatus || '覆盖未知',
    notice: String(meta.notice || ''),
    fontCss: buildFontCss(),
  }
}

export function buildTextReport(view) {
  const lines = []
  lines.push(`【原神抽卡分析】${mdSafe(view.nickname)}（UID ${view.uidTail} · ${mdSafe(view.regionName)}）`)
  lines.push(`欧非评价：${mdSafe(view.verdictLabel)}（评分 ${view.verdictScore}）`)
  lines.push(`总祈愿数 ${view.total} 抽 · 五星 ${view.fiveStarCount} 个 · 五星平均 ${view.averageDraws} 抽`)
  lines.push(`记录时间：${view.firstTime} ~ ${view.lastTime}`)
  if (view.notice) lines.push(`提示：${mdSafe(view.notice)}`)

  lines.push('')
  lines.push('【抽卡总结】')
  if (!view.pools.length) {
    lines.push('· 暂无卡池数据')
  } else {
    for (const p of view.pools) {
      const bits = [`${p.total} 抽`, `五星 ${p.five}`, `平均 ${p.avg} 抽`]
      if (p.avgFeaturedText) bits.push(`UP 平均 ${p.avgFeaturedText} 抽`)
      if (p.hasUpRate) bits.push(`${p.upRateLabel} ${p.upRatePercent}%`)
      if (p.guaranteeText) bits.push(p.guaranteeText)
      bits.push(`已垫 ${p.currentPity} 抽`)
      if (p.predictionText) bits.push(p.predictionText)
      if (p.nextText) bits.push(p.nextText)
      lines.push(`· ${mdSafe(p.label)}（${p.verdictText}）：${bits.join(' / ')}`)
    }
  }

  lines.push('')
  lines.push(`【最近五星】共 ${view.timelineTotal} 个${view.timelineTruncated ? `（展示最近 ${view.timeline.length} 个）` : ''}`)
  if (!view.timeline.length) {
    lines.push('· 暂无五星记录')
  } else {
    view.timeline.forEach((item, index) => {
      const badge = item.upText ? ` · ${item.upText}` : ''
      lines.push(`${index + 1}. ${mdSafe(item.name)} · ${item.countLabel} 抽${badge} · ${mdSafe(item.poolLabel)}`)
    })
  }

  lines.push('')
  lines.push(`${view.coverageText} · 分析生成于 ${view.generatedAtText}`)
  if (view.savedAtText && view.savedAtText !== view.generatedAtText) lines.push(`本地缓存于 ${view.savedAtText}`)
  lines.push('仅供娱乐参考，历史结果不代表未来概率。')
  return lines.join('\n')
}

let cachedFontCss = null
export function buildFontCss() {
  if (cachedFontCss !== null) return cachedFontCss
  const fontDir = path.join(process.cwd(), 'plugins', 'miao-plugin', 'resources', 'common', 'font')
  const regular = path.join(fontDir, 'tttgbnumber.ttf')
  const bold = path.join(fontDir, 'HYWH-65W.ttf')
  let css = ''
  try {
    if (fs.existsSync(regular)) {
      css += `@font-face{font-family:"GachaNum";src:url("${pathToFileURL(regular).href}") format("truetype");font-display:swap;}`
    }
    if (fs.existsSync(bold)) {
      css += `@font-face{font-family:"GachaBold";src:url("${pathToFileURL(bold).href}") format("truetype");font-display:swap;}`
    }
  } catch {}
  cachedFontCss = css
  return css
}
