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
const { handleTextTargetShim } = await import('../apps/gacha.js')
const inst = new mod.GenshinGachaPlugin()
const targetId = process.argv[2]
if (!targetId) { console.error('用法: node shim-check.mjs <目标QQBot用户ID>'); process.exit(1) }
const botId = targetId.split(':')[0]
const sender = 'fake-sender-without-data'
const memberMap = new Map()
memberMap.set(targetId, { card: '微出玩家', nickname: '微出玩家', openid: targetId.split(':')[1], bot: false })

function makeE(msg) {
  const replies = []
  return {
    self_id: botId,
    user_id: sender,
    message_type: 'group',
    isGroup: true,
    message: [{ type: 'text', text: msg }],
    msg,
    group: { getMemberMap: () => memberMap, getGroupMemberList: async () => [] },
    reply: async m => { replies.push(m); return true },
    replies,
  }
}

// 1) 尾部 &群昵称：剥离目标并设置 e.at，返回 false 让后续插件继续处理（如 miao-plugin）
let e = makeE('#角色面板&微出玩家')
e.original_msg = '#角色面板&微出玩家' // 模拟 miao-plugin 的 accept() 在预处理前已保存 original_msg
let res = await inst.textTargetShim(e)
console.log('shim tail', { res, msg: e.msg, original_msg: e.original_msg, at: e.at, label: e._gachaTargetLabel })
assert.equal(res, false)
assert.equal(e.msg, '#角色面板')
assert.equal(e.original_msg, '#角色面板')
assert.equal(e.at, targetId)

// 1d) 批量验证 miao-plugin 常见 @他人 指令
const miaoCommands = [
  '#冰神面板', '#冰神圣遗物', '#冰神伤害', '#冰神武器',
  '#深渊', '#幻想真境', '#幽境危战',
  '#角色卡片', '#老婆卡片', '#练度统计', '#今日材料', '#面板列表',
]
for (const cmd of miaoCommands) {
  e = makeE(cmd + '&微出玩家')
  e.original_msg = cmd + '&微出玩家'
  res = await inst.textTargetShim(e)
  assert.equal(res, false, cmd + ' should continue')
  assert.equal(e.msg, cmd, cmd + ' msg should be stripped')
  assert.equal(e.original_msg, cmd, cmd + ' original_msg should be stripped')
  assert.equal(e.at, targetId, cmd + ' e.at should be target')
}
console.log('shim miao commands ok:', miaoCommands.length)

// 2) 前置 &群昵称
e = makeE('&微出玩家 #深渊')
res = await inst.textTargetShim(e)
console.log('shim lead', { res, msg: e.msg, at: e.at })
assert.equal(res, false)
assert.equal(e.msg, '#深渊')
assert.equal(e.at, targetId)

// 3) 尾部 &UID：解析到绑定账号所属用户并写 e.at
e = makeE('#角色面板&1497')
res = await inst.textTargetShim(e)
console.log('shim uid', { res, msg: e.msg, at: e.at, preferredUid: e._gachaPreferredUid })
assert.equal(res, false)
assert.equal(e.msg, '#角色面板')
assert.equal(e.at, targetId)
assert.equal(e._gachaPreferredUid, '182851497')

// 3b) 模拟 OneBot（无前缀纯 QQ 号）：&群昵称 应解析为纯 QQ，而不是 self_id:QQ
const onebotTarget = '222333444'
const onebotMap = new Map()
onebotMap.set(onebotTarget, { card: '微出玩家', nickname: '微出玩家', user_id: onebotTarget, bot: false })
const oe = {
  self_id: '3889964048',
  user_id: '123456789',
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'at', qq: '3889964048' }, { type: 'text', text: '#冰神面板&微出玩家' }],
  msg: '#冰神面板&微出玩家',
  original_msg: '#冰神面板&微出玩家',
  group: { getMemberMap: () => onebotMap, getGroupMemberList: async () => [] },
  reply: async () => true,
  replies: [],
}
res = await inst.textTargetShim(oe)
console.log('shim onebot name', { res, msg: oe.msg, original_msg: oe.original_msg, at: oe.at })
assert.equal(res, false)
assert.equal(oe.msg, '#冰神面板')
assert.equal(oe.original_msg, '#冰神面板')
assert.equal(oe.at, onebotTarget)

// 3c) 模拟 OneBot 原生 @某人（at 段已被适配器转为 e.at，e.msg 中无 &）：预处理不应干扰
const oe2 = {
  self_id: '3889964048',
  user_id: '123456789',
  message_type: 'group',
  isGroup: true,
  message: [{ type: 'at', qq: '3889964048' }, { type: 'text', text: '#冰神面板' }, { type: 'at', qq: onebotTarget }],
  msg: '#冰神面板',
  at: onebotTarget,
  reply: async () => true,
  replies: [],
}
res = await inst.textTargetShim(oe2)
console.log('shim onebot native-at', { res, msg: oe2.msg, at: oe2.at })
assert.equal(res, false)
assert.equal(oe2.msg, '#冰神面板')
assert.equal(oe2.at, onebotTarget)

// 4) 普通命令/普通聊天不拦截
e = makeE('#角色面板')
res = await inst.textTargetShim(e)
assert.equal(res, false)
assert.equal(e.msg, '#角色面板')
assert.equal(e.at, undefined)

// 5) 找不到目标：回复错误并拦截
e = makeE('#角色面板&没有这个人xyz')
res = await inst.textTargetShim(e)
console.log('shim missing', { res, reply: e.replies[0]?.slice(0, 80) })
assert.equal(res, true)
assert.ok(e.replies[0].includes('没有找到'))
console.log('shim check ok')
process.exit(0)
