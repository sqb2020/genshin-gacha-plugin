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
const { handleReport, handleAccounts, handleClearAuth } = await import('../apps/gacha.js')
const inst = new mod.GenshinGachaPlugin()
const targetId = process.argv[2]
if (!targetId) { console.error('用法: node mention-check.mjs <被@用户的QQBot UserID，如 3889964048:openid>'); process.exit(1) }
const botId = targetId.split(':')[0]
const sender = 'fake-sender-without-data'

async function run(fn, e) {
  const replies = []
  e.reply = async m => { replies.push(m); return true }
  await fn(inst, e)
  return replies
}

// 1) @target in message segments + e.at
let replies = await run(handleReport, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [
    { type: 'at', qq: botId },
    { type: 'text', text: '#抽卡报告' },
    { type: 'at', qq: targetId, card: '我是原神高手' },
  ],
  at: targetId,
  mentions: [
    { member_openid: targetId.split(':')[1], is_you: false, username: '我是原神高手', member_nickname: '我是原神高手' },
  ],
})
console.log('case1 report replies', replies.map(m => typeof m === 'string' ? m.slice(0, 80) : { type: m?.type, fileCtor: m?.file?.constructor?.name, len: typeof m?.file === 'string' ? m.file.length : m?.file?.length }))
assert.ok(replies.some(m => m && typeof m === 'object' && m.type === 'image'), 'should reply report image for mentioned target')

// 1b) raw mentions correct but message at segment carries a wrong/unprefixed id: mentions must win
replies = await run(handleAccounts, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [
    { type: 'at', qq: botId, is_you: true, bot: true },
    { type: 'at', qq: sender, nickname: 'wrong-segment' },
    { type: 'text', text: '#抽卡账号' },
  ],
  at: sender,
  mentions: [
    { id: 'bot', member_openid: 'bot-openid', is_you: true, bot: true, username: 'bot' },
    { id: targetId.split(':')[1], member_openid: targetId.split(':')[1], is_you: false, bot: false, username: '我是原神高手', member_nickname: '我是原神高手' },
  ],
})
console.log('case1b mentions-priority', replies[0]?.slice(0, 120))
assert.ok(typeof replies[0] === 'string' && replies[0].includes('182851497'), 'raw mentions member_openid should win over wrong at segments')

// 1c) e.at only (no mentions, bot segment filtered)
replies = await run(handleAccounts, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'at', qq: botId, is_you: true }, { type: 'text', text: '#抽卡账号' }],
  at: targetId,
})
console.log('case1c eat-only', replies[0]?.slice(0, 120))
assert.ok(typeof replies[0] === 'string' && replies[0].includes('182851497'), 'e.at target should work')

// 2) only e.mentions fallback (no at segment, no e.at)
replies = await run(handleAccounts, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'text', text: '#抽卡账号' }],
  mentions: [{ member_openid: targetId.split(':')[1], is_you: false, bot: false, username: '我是原神高手', member_nickname: '我是原神高手' }],
})
console.log('case2 accounts', replies[0]?.slice(0, 150))
assert.ok(typeof replies[0] === 'string' && replies[0].includes('UID 182851497') && replies[0].includes('Cookie授权'))

// 3) @bot only -> target should remain sender, not leak target
replies = await run(handleAccounts, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'at', qq: botId }, { type: 'text', text: '#抽卡账号' }],
  mentions: [{ member_openid: targetId.split(':')[1], is_you: true, bot: true, username: 'bot' }],
})
console.log('case3 self', replies[0]?.slice(0, 100))
assert.ok(typeof replies[0] === 'string' && !replies[0].includes('182851497'), 'bot-only mention must not target another user')

// 4) clear auth on another user must be refused
replies = await run(handleClearAuth, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'at', qq: botId }, { type: 'text', text: '#抽卡清除授权' }, { type: 'at', qq: targetId }],
  at: targetId,
})
console.log('case4 clear', replies[0])
assert.ok(typeof replies[0] === 'string' && replies[0].includes('只能清除自己'))
// 5) &群昵称：通过群成员列表匹配 -> 读取对应用户缓存
const memberMap = new Map()
memberMap.set(targetId, { card: '微出玩家', nickname: '微出玩家', openid: targetId.split(':')[1], bot: false })
replies = await run(handleAccounts, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'text', text: '#抽卡账号&微出玩家' }],
  msg: '#抽卡账号&微出玩家',
  group: { getMemberMap: () => memberMap, getGroupMemberList: async () => [] },
  reply: async () => true,
})
console.log('case5 name-spec accounts', replies[0]?.slice(0, 140))
assert.ok(typeof replies[0] === 'string' && replies[0].includes('182851497'), '&nickname should resolve group member and query their data')

// 6) &UID：按已绑定账号的 UID 尾号定位到对应用户与账号
replies = await run(handleReport, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'text', text: '#抽卡报告&1497' }],
  msg: '#抽卡报告&1497',
})
console.log('case6 uid-spec report', replies.map(m => typeof m === 'string' ? m.slice(0, 90) : { type: m?.type, len: m?.file?.length }))
assert.ok(replies.some(m => m && typeof m === 'object' && m.type === 'image'), '&UID should resolve bound account owner and reply report')

// 7) unknown &name
replies = await run(handleReport, {
  self_id: botId,
  user_id: sender,
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'text', text: '#抽卡报告&没有这个人xyz' }],
  msg: '#抽卡报告&没有这个人xyz',
})
console.log('case7 notfound', replies[0]?.slice(0, 100))
assert.ok(typeof replies[0] === 'string' && replies[0].includes('没有找到'))

console.log('mention check ok')
process.exit(0)
