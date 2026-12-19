import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let indexCache = null
let cachedRoot = ''

function resolveMetaRoot() {
  const candidates = [
    path.join(process.cwd(), 'plugins', 'miao-plugin', 'resources', 'meta-gs'),
    path.join(process.cwd(), 'TRSS-Yunzai', 'plugins', 'miao-plugin', 'resources', 'meta-gs'),
  ]
  return candidates.find(p => fs.existsSync(p)) || ''
}

function buildIndex() {
  const root = resolveMetaRoot()
  if (indexCache && cachedRoot === root) return indexCache
  cachedRoot = root
  const index = new Map()
  if (!root) {
    indexCache = index
    return index
  }
  try {
    const characterRoot = path.join(root, 'character')
    if (fs.existsSync(characterRoot)) {
      for (const name of fs.readdirSync(characterRoot)) {
        const face = path.join(characterRoot, name, 'imgs', 'face.webp')
        if (fs.existsSync(face)) index.set(`character:${name}`, face)
      }
    }
  } catch {}
  try {
    const weaponRoot = path.join(root, 'weapon')
    if (fs.existsSync(weaponRoot)) {
      for (const type of fs.readdirSync(weaponRoot)) {
        const typeDir = path.join(weaponRoot, type)
        let stat
        try {
          stat = fs.statSync(typeDir)
        } catch {
          continue
        }
        if (!stat.isDirectory()) continue
        for (const name of fs.readdirSync(typeDir)) {
          const dir = path.join(typeDir, name)
          const candidates = [path.join(dir, 'icon.webp'), path.join(dir, 'gacha.webp'), path.join(dir, 'awaken.webp')]
          const file = candidates.find(p => fs.existsSync(p))
          if (file) index.set(`weapon:${name}`, file)
        }
      }
    }
  } catch {}
  indexCache = index
  return index
}

export function clearIconIndex() {
  indexCache = null
  cachedRoot = ''
}

export async function attachIconPaths(records) {
  if (!Array.isArray(records) || !records.length) return records
  const index = buildIndex()
  return records.map(rec => {
    const name = String(rec?.name || '')
    const kind = rec?.item_type === '武器' || rec?.item_type === 'weapon' ? 'weapon' : 'character'
    const file = index.get(`${kind}:${name}`) || null
    return { ...rec, iconSrc: file ? pathToFileURL(file).href : '' }
  })
}

export function pickRandomCharacterIcon() {
  try {
    const index = buildIndex()
    const files = [...index.entries()].filter(([key]) => key.startsWith('character:')).map(([, file]) => file)
    if (!files.length) return ''
    return pathToFileURL(files[Math.floor(Math.random() * files.length)]).href
  } catch {
    return ''
  }
}
