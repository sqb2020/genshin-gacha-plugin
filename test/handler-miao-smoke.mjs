import assert from 'node:assert/strict'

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
globalThis.segment = { image: (file, name) => ({ type: 'image', file, name }) }

const mod = await import('../index.js')
const { handleImport } = await import('../apps/gacha.js')
const inst = new mod.GenshinGachaPlugin()
const userKey = process.argv[2]
if (!userKey) {
  console.error('用法: node handler-miao-smoke.mjs <QQ号或QQBot用户ID>')
  process.exit(1)
}
const replies = []
const e = {
  user_id: userKey,
  msg: '#抽卡导入',
  reply: async (m, quote) => {
    replies.push(m)
    return true
  },
}
const res = await Promise.race([
  handleImport(inst, e),
  new Promise((_, reject) => setTimeout(() => reject(new Error('handler timeout')), 200000)),
])
const summary = replies.map(m =>
  typeof m === 'string'
    ? m.slice(0, 90)
    : { type: m?.type, fileCtor: m?.file?.constructor?.name, fileLen: typeof m?.file === 'string' ? m.file.length : m?.file?.length || 0, name: m?.name },
)
console.log('replies', replies.length)
for (const s of summary) console.log(' >', s)
assert.ok(replies.some(m => typeof m === 'string' && m.includes('开始通过 miao-plugin')), 'should use miao cookie path')
assert.ok(replies.some(m => m && typeof m === 'object' && m.type === 'image'), 'should reply with rendered report image')
assert.ok(!replies.some(m => typeof m === 'string' && /失败|已失效/.test(m)), 'should not contain failure')
console.log('handler miao smoke ok')
process.exit(0)
