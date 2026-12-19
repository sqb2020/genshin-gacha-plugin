import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const pluginRoot = path.resolve(__dirname, '..')
export const dataDir = path.join(pluginRoot, 'data')
export const resourcesDir = path.join(pluginRoot, 'resources')

export const defaultConfig = {
  qrTimeoutSeconds: 180,
  qrPollIntervalMs: 3000,
  importTimeoutMinutes: 12,
  importPollMaxIntervalMs: 3000,
  progressIntervalMs: 60000,
  maxTimelineItems: 14,
  saveCredential: true,
  allowQueryOthers: true,
}

function normalizeConfig(raw = {}) {
  const cfg = { ...defaultConfig }
  for (const [key, value] of Object.entries(raw || {})) {
    if (!(key in defaultConfig)) continue
    if (key === 'saveCredential' || key === 'allowQueryOthers') {
      if (typeof value === 'boolean') cfg[key] = value
      continue
    }
    const num = Number(value)
    if (Number.isFinite(num) && num > 0) cfg[key] = num
  }
  cfg.qrTimeoutSeconds = Math.min(300, Math.max(30, cfg.qrTimeoutSeconds))
  cfg.qrPollIntervalMs = Math.min(10000, Math.max(1500, cfg.qrPollIntervalMs))
  cfg.importTimeoutMinutes = Math.min(30, Math.max(2, cfg.importTimeoutMinutes))
  cfg.progressIntervalMs = Math.min(300000, Math.max(15000, cfg.progressIntervalMs))
  cfg.maxTimelineItems = Math.min(20, Math.max(1, Math.round(cfg.maxTimelineItems)))
  return cfg
}

export function loadConfig() {
  const configPath = path.join(dataDir, 'config.json')
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    if (!fs.existsSync(configPath)) {
      fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2) + '\n', { mode: 0o600 })
      return { ...defaultConfig }
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return normalizeConfig(raw)
  } catch {
    return { ...defaultConfig }
  }
}

export const config = loadConfig()
