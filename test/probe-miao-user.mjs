globalThis.logger = {
  info: (...a) => console.log(...a), warn: (...a) => console.warn(...a), error: (...a) => console.error(...a),
  mark: (...a) => console.log(...a), debug: () => {}, green: s => s, red: s => s, yellow: s => s, blue: s => s, cyan: s => s,
}
const target = process.argv[2] || '3889964048:2F79548CACB87DD7051F93E12DEAC59E'
try {
  const { default: NoteUser } = await import('../../genshin/model/mys/NoteUser.js')
  const u = await NoteUser.create(target)
  console.log('NoteUser', { qq: u.qq, hasCk: u.hasCk, uidGs: u.getUid('gs'), uids: u.getUidList('gs')?.map(x => x.uid), ltuids: Object.keys(u.mysUsers || {}) })
  for (const [lt, mys] of Object.entries(u.mysUsers || {})) {
    console.log(' mys', lt, 'hasCk', !!mys.ck, 'uids', mys.uids, 'type', mys.type)
  }
} catch (e) { console.log('NoteUser ERR', e?.message, e?.stack?.split('\n').slice(0,3).join(' | ')) }
try {
  const { default: Character } = await import('../../miao-plugin/models/Character.js')
  const c = Character.get('冰神', 'gs')
  console.log('Character 冰神:', c ? { id: c.id, name: c.name, isRelease: c.isRelease } : null)
} catch (e) { console.log('Character ERR', e?.message, e?.stack?.split('\n').slice(0,3).join(' | ')) }
process.exit(0)
