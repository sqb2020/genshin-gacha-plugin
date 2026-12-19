import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildReportView } from '../components/ReportView.js'

const require = createRequire(path.join(process.cwd(), 'package.json'))
const template = require('art-template')
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tplPath = path.join(__dirname, '..', 'resources', 'report', 'report.html')
const report = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-report.json'), 'utf8'))
const view = buildReportView(report, { savedAt: Date.now(), notice: '部分卡池未完成：新手祈愿，以下为已完成卡池的结果。' })
const html = template.render(fs.readFileSync(tplPath, 'utf8'), view)
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true })
const out = path.join(__dirname, 'out', 'rendered.html')
fs.writeFileSync(out, html)
assert.ok(html.includes('示例旅行者'))
assert.ok(html.includes('角色活动祈愿'))
assert.ok(html.includes('57'))
assert.ok(!html.includes('{{'))
console.log('rendered html bytes', html.length, '->', out)
