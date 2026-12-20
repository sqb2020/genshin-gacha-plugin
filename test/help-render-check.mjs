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
const { buildHelpTemplateData } = await import('../components/Help.js')
const data = buildHelpTemplateData()
const { default: renderer } = await import('../../../lib/renderer/loader.js')
const buf = await renderer.render('genshin-gacha-plugin', data)
if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error('渲染结果为空')
const outDir = path.join(__dirname, 'out')
fs.mkdirSync(outDir, { recursive: true })
const out = path.join(outDir, 'help.png')
fs.writeFileSync(out, buf)
console.log('help png', buf.length, '->', out)
process.exit(0)
