import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const file = path.join(__dirname, '..', 'data', 'config.json')
if (fs.existsSync(file)) {
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'))
  cfg.maxTimelineItems = 14
  if (typeof cfg.allowQueryOthers !== 'boolean') cfg.allowQueryOthers = true
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
  console.log('config updated', cfg)
} else {
  console.log('config not found, will use defaults on next load')
}
