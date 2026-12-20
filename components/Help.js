import fs from 'node:fs'
import path from 'node:path'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { pluginRoot, resourcesDir } from './Config.js'
import { buildFontCss } from './ReportView.js'
import { pickRandomCharacterIcon } from './Icons.js'

const HELP_BACKGROUNDS = [
  'https://t.alcy.cc/pc',
  'https://t.alcy.cc/ysz',
]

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
      kicker: 'QUICK START · 3 COMMANDS',
      title: '快速开始',
      hint: '导入祈愿记录',
      items: [
        { badge: '入', tone: 'blue', command: '#抽卡导入', desc: '优先复用 miao-plugin 的米游社登录 Cookie；没有可用 Cookie 时改用米游社 App 扫码导入' },
        { badge: '扫', tone: 'cyan', command: '#抽卡扫码', desc: '忽略 miao-plugin Cookie，强制使用米游社 App 扫码导入' },
        { badge: '选', tone: 'pink', command: '#抽卡选择 N', desc: '检测到多个角色时，选择要导入的角色' },
      ],
    },
    {
      kicker: 'RECORDS · 3 COMMANDS',
      title: '祈愿记录',
      hint: '更新与分析',
      items: [
        { badge: '更', tone: 'violet', command: '#抽卡更新 [UID/序号]', desc: '使用已保存授权或 miao-plugin Cookie 更新记录并重新分析' },
        { badge: '报', tone: 'amber', command: '#抽卡报告 [UID/序号]', desc: '查看最近一次抽卡分析报告；无缓存时自动尝试用 miao Cookie 读取' },
        { badge: '号', tone: 'teal', command: '#抽卡账号', desc: '查看已绑定账号、授权状态与最近同步时间' },
      ],
    },
    {
      kicker: 'MANAGE · 3 COMMANDS',
      title: '账号与授权',
      hint: '本地管理',
      items: [
        { badge: '换', tone: 'indigo', command: '#抽卡切换 UID/序号', desc: '切换自己的默认账号' },
        { badge: '清', tone: 'rose', command: '#抽卡清除授权', desc: '删除本插件保存的授权（不会删除 miao-plugin 的 Cookie）' },
        { badge: '助', tone: 'slate', command: '#抽卡帮助', desc: '查看本帮助图片' },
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
    kicker: 'COMMAND HANDBOOK',
    title: '原神祈愿分析',
    subtitle: '祈愿记录导入 · 抽卡分析报告',
    avatarSrc: pickRandomCharacterIcon(),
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
