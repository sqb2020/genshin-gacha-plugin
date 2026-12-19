import path from 'node:path'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { resourcesDir } from './Config.js'
import { attachIconPaths, pickRandomCharacterIcon } from './Icons.js'
import { buildReportView, buildTextReport } from './ReportView.js'

export async function buildTemplateData(report, meta = {}) {
  const records = Array.isArray(meta.fiveStarRecords) && meta.fiveStarRecords.length
    ? await attachIconPaths(meta.fiveStarRecords)
    : null
  const avatarSrc = meta.avatarSrc || pickRandomCharacterIcon()
  const view = buildReportView(report, { ...meta, avatarSrc, fiveStarRecords: records || undefined })
  const safeUid = String(view.uid || 'report').replace(/[^A-Za-z0-9_-]/g, '') || 'report'
  return {
    ...view,
    tplFile: path.join(resourcesDir, 'report', 'report.html'),
    pluginResources: resourcesDir,
    saveId: `gacha_report_${safeUid}_${Date.now()}`,
    imgType: 'png',
  }
}

export async function renderReportSegment(report, meta = {}) {
  try {
    const data = await buildTemplateData(report, meta)
    const img = await puppeteer.screenshot('genshin-gacha-plugin', data)
    if (img) return img
    throw new Error('渲染结果为空')
  } catch (err) {
    globalThis.logger?.warn?.(`[gacha] 报告图片渲染失败，已退回文字: ${err?.message || err}`)
    return null
  }
}

export async function replyReport(e, report, meta = {}) {
  const img = await renderReportSegment(report, meta)
  if (img) {
    return e.reply(img, true)
  }
  const view = buildReportView(report, meta)
  return e.reply(buildTextReport(view), true)
}
