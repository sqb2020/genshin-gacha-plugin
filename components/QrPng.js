import { createRequire } from 'node:module'
import zlib from 'node:zlib'

const require = createRequire(import.meta.url)
const qrcode = require('../lib/qrcode.cjs')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/**
 * 将文本编码为二维码灰度 PNG（零依赖，纯 Node）。
 * @param {string} text 二维码内容
 * @param {{cellSize?: number, margin?: number, errorCorrection?: string}} [options]
 * @returns {Buffer} PNG 文件内容
 */
export function makeQrPng(text, options = {}) {
  const cellSize = Math.max(2, Math.min(16, Math.round(options.cellSize || 8)))
  const margin = Math.max(1, Math.min(16, Math.round(options.margin ?? 4)))
  const qr = qrcode(0, options.errorCorrection || 'M')
  qr.addData(String(text))
  qr.make()
  const count = qr.getModuleCount()
  const size = (count + margin * 2) * cellSize
  const raw = Buffer.alloc((size + 1) * size, 255)
  for (let py = 0; py < size; py++) {
    const rowStart = py * (size + 1)
    raw[rowStart] = 0
    const moduleRow = Math.floor(py / cellSize) - margin
    for (let px = 0; px < size; px++) {
      const moduleCol = Math.floor(px / cellSize) - margin
      const dark =
        moduleRow >= 0 && moduleRow < count && moduleCol >= 0 && moduleCol < count && qr.isDark(moduleRow, moduleCol)
      raw[rowStart + 1 + px] = dark ? 0 : 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // grayscale
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
