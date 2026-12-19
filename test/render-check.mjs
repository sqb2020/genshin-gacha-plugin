import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

globalThis.logger = {
  info: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
  mark: (...a) => console.log(...a),
  debug: () => {},
  green: s => s,
  red: s => s,
  yellow: s => s,
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const { buildTemplateData } = await import('../components/Render.js')
const inputPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, 'sample-report.json')
const outName = process.argv[3] || 'report.png'
const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'))
const report = raw.report || raw
const data = await buildTemplateData(report, {
  savedAt: raw.savedAt || Date.now(),
  notice: process.argv[4] || '',
  uid: report?.account?.uid,
  nickname: process.argv[5] || undefined,
  fiveStarRecords: Array.isArray(raw.fiveStarRecords) ? raw.fiveStarRecords : undefined,
})
const { default: renderer } = await import('../../../lib/renderer/loader.js')
const buf = await renderer.render('genshin-gacha-plugin', data)
if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error('渲染结果为空')
const candidate = path.join(__dirname, outName)
const out = process.argv[2] ? candidate : path.join(__dirname, 'out', outName)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, buf)
console.log('report png', buf.length, '->', out)
process.exit(0)
