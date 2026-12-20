import fs from 'node:fs'
import path from 'node:path'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { pluginRoot, resourcesDir } from './Config.js'
import { buildFontCss } from './ReportView.js'

const HELP_BACKGROUNDS = [
  'https://t.alcy.cc/pc',
  'https://t.alcy.cc/ysz',
]

const svg = inner => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'
const ICONS = {
  download: svg('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>'),
  scan: svg('<path d="M4 8V5a1 1 0 0 1 1-1h3"/><path d="M16 4h3a1 1 0 0 1 1 1v3"/><path d="M20 16v3a1 1 0 0 1-1 1h-3"/><path d="M8 20H5a1 1 0 0 1-1-1v-3"/><rect x="9" y="9" width="6" height="6" rx="1"/>'),
  select: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>'),
  refresh: svg('<path d="M20 11a8 8 0 0 0-14.9-3"/><path d="M4 5v4h4"/><path d="M4 13a8 8 0 0 0 14.9 3"/><path d="M20 19v-4h-4"/>'),
  chart: svg('<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M21 20H3"/>'),
  user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>'),
  swap: svg('<path d="M4 8h14l-3-3"/><path d="M20 16H6l3 3"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-.9.7-1.7 1.2-1.7 2.4"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/>'),
  search: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
  book: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5V21"/><path d="M9 7h7"/><path d="M9 11h5"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  flask: svg('<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 15h9"/>'),
  bell: svg('<path d="M6 17h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v4.5z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  bellOff: svg('<path d="M4 4l16 16"/><path d="M7 17h11l-1.5-2.5V10a4.5 4.5 0 0 0-7.8-3.1"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
  activity: svg('<path d="M3 12h4l2.5-7 4 14 2.5-7h5"/>'),
  send: svg('<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>'),
  users: svg('<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 6a3 3 0 0 1 0 6"/><path d="M18 20a5 5 0 0 0-2-4"/>'),
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>'),
  layers: svg('<path d="M12 3 3 8l9 5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>'),
  target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r=".8" fill="currentColor" stroke="none"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/>'),
  tag: svg('<path d="M4 12V5a1 1 0 0 1 1-1h7l8 8-8 8z"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/>'),
  sliders: svg('<path d="M4 7h10"/><path d="M18 7h2"/><circle cx="16" cy="7" r="2"/><path d="M4 17h2"/><path d="M10 17h10"/><circle cx="8" cy="17" r="2"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  upgrade: svg('<path d="M12 20V6"/><path d="m6 12 6-6 6 6"/><path d="M4 21h16"/>'),
  card: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M7 15h4"/>'),
  gamepad: svg('<rect x="3" y="8" width="18" height="10" rx="4"/><path d="M8 11v4"/><path d="M6 13h4"/><circle cx="15.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="14" r="1" fill="currentColor" stroke="none"/>'),
  gift: svg('<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M12 9v11"/><path d="M4 13h16"/><path d="M12 9c-3 0-4-2-3-3s3 0 3 3c0-3 2-4 3-3s0 3-3 3z"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3.5 10h17"/>'),
  hash: svg('<path d="M9 3 7 21"/><path d="M17 3l-2 18"/><path d="M4 9h17"/><path d="M3 15h17"/>'),
  toggleOn: svg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="2.5"/>'),
  toggleOff: svg('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="8" cy="12" r="2.5"/>'),
  list: svg('<path d="M8 6h12"/><path d="M8 12h12"/><path d="M8 18h12"/><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none"/>'),
  xCircle: svg('<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6"/><path d="m15 9-6 6"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9"/><path d="m16 7 3 3"/><path d="m19 4 2 2"/>'),
  undo: svg('<path d="M9 7H4V2"/><path d="M4 7a8 8 0 1 1 1.5 8.5"/>'),
  link: svg('<path d="M10 14a4 4 0 0 1 0-6l2-2a4 4 0 0 1 6 6l-1 1"/><path d="M14 10a4 4 0 0 1 0 6l-2 2a4 4 0 0 1-6-6l1-1"/>'),
  shield: svg('<path d="M12 3l7 3v5c0 4.5-2.8 8-7 10-4.2-2-7-5.5-7-10V6z"/><path d="m9 12 2 2 4-4"/>')
}

let cachedVersion = ''
let cachedLensMap = null

function getPluginVersion() {
  if (cachedVersion) return cachedVersion
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8'))
    cachedVersion = pkg.version || '1.5.3'
  } catch {
    cachedVersion = '1.5.3'
  }
  return cachedVersion
}

function getLensMap() {
  if (cachedLensMap !== null) return cachedLensMap
  try {
    const file = path.join(resourcesDir, 'help', 'lens-map.jpg')
    cachedLensMap = 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64')
  } catch {
    cachedLensMap = ''
  }
  return cachedLensMap
}

export function buildHelpSections() {
  return [
    {
      title: '快速开始',
      items: [
        { icon: ICONS.download, tone: 'blue', command: '#抽卡导入', desc: '优先复用 miao-plugin 的米游社登录 Cookie；没有可用 Cookie 时改用米游社 App 扫码导入' },
        { icon: ICONS.scan, tone: 'cyan', command: '#抽卡扫码', desc: '忽略 miao-plugin Cookie，强制使用米游社 App 扫码导入' },
        { icon: ICONS.select, tone: 'pink', command: '#抽卡选择 N', desc: '检测到多个角色时，选择要导入的角色' },
      ],
    },
    {
      title: '祈愿记录',
      items: [
        { icon: ICONS.refresh, tone: 'violet', command: '#抽卡更新 [UID/序号]', desc: '使用已保存授权或 miao-plugin Cookie 更新记录并重新分析' },
        { icon: ICONS.chart, tone: 'amber', command: '#抽卡报告 [UID/序号]', desc: '查看最近一次抽卡分析报告；无缓存时自动尝试用 miao Cookie 读取' },
        { icon: ICONS.user, tone: 'teal', command: '#抽卡账号', desc: '查看已绑定账号、授权状态与最近同步时间' },
      ],
    },
    {
      title: '账号与授权',
      items: [
        { icon: ICONS.swap, tone: 'indigo', command: '#抽卡切换 UID/序号', desc: '切换自己的默认账号' },
        { icon: ICONS.trash, tone: 'rose', command: '#抽卡清除授权', desc: '删除本插件保存的授权（不会删除 miao-plugin 的 Cookie）' },
        { icon: ICONS.help, tone: 'blue', command: '#抽卡帮助', desc: '查看本帮助图片' },
      ],
    },
  ]
}

export function buildHelpText() {
  return [
    '【原神祈愿分析】',
    '· #抽卡导入 — 优先复用 miao-plugin 的米游社登录 Cookie；没有可用 Cookie 时用米游社 App 扫码导入',
    '· #抽卡扫码 — 忽略 miao-plugin Cookie，强制使用米游社 App 扫码导入',
    '· #抽卡选择 N — 发现多个角色时选择要导入的角色',
    '· #抽卡更新 [UID/序号] — 用已保存授权或 miao-plugin Cookie 更新记录并重新分析',
    '· #抽卡报告 [UID/序号] — 查看最近一次缓存的分析报告；无缓存时自动尝试用 miao Cookie 读取',
    '· #抽卡账号 — 查看已绑定账号与授权状态（扫码授权 / Cookie授权）',
    '· #抽卡切换 UID/序号 — 切换自己的默认账号',
    '· #抽卡清除授权 — 删除本插件保存的授权（不会删除 miao-plugin 的 cookie）',
    '· #抽卡帮助 — 查看本帮助图片',
  ].join('\n')
}

export function buildHelpTemplateData() {
  const version = getPluginVersion()
  const backgroundUrl = HELP_BACKGROUNDS[Math.floor(Math.random() * HELP_BACKGROUNDS.length)]
  return {
    version,
    title: '原神祈愿分析',
    backgroundUrl,
    lensMap: getLensMap(),
    sections: buildHelpSections(),
    footerTitle: '授权仅加密保存在本机',
    footerDesc: 'AES-256-GCM 加密存储 · 祈愿记录来自米游社历史 · 解析服务由非小酋提供',
    fontCss: buildFontCss(),
    tplFile: path.join(resourcesDir, 'help', 'help.html'),
    pluginResources: resourcesDir,
    saveId: `gacha_help_${Date.now()}`,
    imgType: 'png',
  }
}

export async function renderHelpSegment() {
  try {
    const data = buildHelpTemplateData()
    const img = await puppeteer.screenshot('genshin-gacha-plugin', data)
    if (img) return img
    throw new Error('渲染结果为空')
  } catch (err) {
    globalThis.logger?.warn?.(`[gacha] 帮助图片渲染失败，已退回文字: ${err?.message || err}`)
    return null
  }
}

export async function replyHelp(e) {
  const img = await renderHelpSegment()
  if (img) return e.reply(img, true)
  return e.reply(buildHelpText(), true)
}
