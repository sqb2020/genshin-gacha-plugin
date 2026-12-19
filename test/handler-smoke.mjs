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

const firstReplies = []
const secondReplies = []
let secondPromise = null
const firstE = {
  user_id: 'smoke-test',
  msg: '#抽卡导入',
  reply: async m => {
    firstReplies.push(m)
    if (firstReplies.length === 1 && !secondPromise) {
      const secondE = {
        user_id: 'smoke-test',
        msg: '#抽卡导入',
        reply: async m2 => {
          secondReplies.push(m2)
          return true
        },
      }
      secondPromise = handleImport(inst, secondE).catch(err => {
        console.error('second import error', err)
        throw err
      })
    }
    return true
  },
}
const firstResult = await Promise.race([
  handleImport(inst, firstE),
  new Promise((_, reject) => setTimeout(() => reject(new Error('smoke timeout')), 25000)),
])
assert.equal(firstResult, false, 'cancelled QR flow should stop silently')
assert.equal(firstReplies[0]?.type, 'image')
assert.ok(Buffer.isBuffer(firstReplies[0].file))
assert.equal(firstReplies[0].file.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
assert.ok(firstReplies.some(m => typeof m === 'string' && m.includes('米游社')))
// wait briefly for the replacement QR flow to send its image, then exit
await new Promise(r => setTimeout(r, 2500))
assert.equal(secondReplies[0]?.type, 'image')
assert.ok(Buffer.isBuffer(secondReplies[0].file))
console.log('handler smoke ok', { firstReplies: firstReplies.length, secondReplies: secondReplies.length, firstQrBytes: firstReplies[0].file.length })
process.exit(0)
