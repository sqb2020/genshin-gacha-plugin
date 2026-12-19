import { Sequelize } from 'sequelize'
const msgSeq = new Sequelize({ dialect: 'sqlite', storage: '/root/TRSS_AllBot/TRSS-Yunzai/plugins/QQBot-Plugin/data/db/messages.db', logging: false })
const [rows] = await msgSeq.query("select user_id, nickname, count(*) c from messages where message_type='group' and is_bot=0 and nickname like '%微出玩家%' group by user_id, nickname order by c desc limit 10")
console.log('qqbot messages matches', rows)
await msgSeq.close()
const miaoSeq = new Sequelize({ dialect: 'sqlite', storage: '/root/TRSS_AllBot/TRSS-Yunzai/data/db/data.db', logging: false })
for (const r of rows) {
  const [users] = await miaoSeq.query('select id, ltuids, games from Users where id = ?', { replacements: [r.user_id] })
  console.log('miao user', r.user_id, users.map(u => ({ id: u.id, ltuids: u.ltuids, games: String(u.games).slice(0, 250) })))
  if (users[0]?.ltuids) {
    for (const ltuid of String(users[0].ltuids).split(',')) {
      const [mys] = await miaoSeq.query('select ltuid, uids from MysUsers where ltuid = ?', { replacements: [ltuid] })
      console.log('  mys', mys.map(m => ({ ltuid: m.ltuid, uids: m.uids })))
    }
  }
}
await miaoSeq.close()
// also check group member db? messages only
process.exit(0)
