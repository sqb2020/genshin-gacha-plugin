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

const mod = await import('../index.js')
const { buildHelpText } = await import('../components/Help.js')
const Cls = mod.GenshinGachaPlugin
assert.ok(Cls, 'plugin class exported')
const inst = new Cls()
assert.equal(inst.name, '原神祈愿分析')
assert.ok(inst.priority < 50, 'priority should run before miao-plugin(50) and flower-plugin(1679)')
assert.ok(Array.isArray(inst.rule) && inst.rule.length === 9)
const cases = [
  ['#抽卡导入', 0], ['抽卡扫码', 0], ['#原神抽卡导入', 0], ['/原神抽卡导入', 0],
  ['#抽卡选择 2', 1], ['#抽卡选择2', 1],
  ['#抽卡更新', 2], ['#抽卡更新 123456789', 2], ['#抽卡更新 1234', 2],
  ['#抽卡报告', 3], ['#抽卡报告 1', 3], ['#抽卡报告&微出玩家', 3], ['#抽卡报告 @微出玩家', 3],
  ['#抽卡更新&微出玩家', 2], ['#抽卡导入&微出玩家', 0],
  ['#抽卡账号', 4], ['#抽卡账号&微出玩家', 4],
  ['#抽卡切换 2', 5], ['#抽卡切换 100000001', 5],
  ['#抽卡清除授权', 6],
  ['#抽卡帮助', 7],
  ['#角色面板&微出玩家', 8], ['&微出玩家 #角色面板', 8],
]
for (const [msg, idx] of cases) {
  const re = new RegExp(inst.rule[idx].reg)
  assert.ok(re.test(msg), `rule ${idx} should match ${msg}`)
  assert.equal(typeof inst[inst.rule[idx].fnc], 'function')
}
for (const msg of ['#抽卡分析', '#抽卡记录', '#喵喵抽卡分析']) {
  assert.ok(!inst.rule.some(r => new RegExp(r.reg).test(msg)), msg + ' should not match gacha rules')
}
const helpText = buildHelpText()
assert.ok(helpText.includes('#抽卡导入') && helpText.includes('#抽卡清除授权'))
assert.ok(!helpText.includes('@') && !helpText.includes('&'), 'help text should focus on core commands only')
console.log('plugin load & rules ok, rules=', inst.rule.length)
process.exit(0)
