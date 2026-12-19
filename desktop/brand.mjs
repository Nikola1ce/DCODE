// 根据工作台 32 × 32 标志的几何轮廓生成多尺寸图标，无需依赖系统字体或外部图片。
// 制作人：Moriarty_Dox
import { crc32, deflateSync } from 'node:zlib'

function chunk(name, bytes) {
  const chunk = Buffer.alloc(12 + bytes.length)
  chunk.writeUInt32BE(bytes.length)
  chunk.write(name, 4, 4, 'ascii')
  bytes.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

function isMark(x, y) {
  const dy = Math.abs(y - 16)
  if (x >= 15.8) {
    const square = (x - 15.8) ** 2 + dy ** 2
    return square >= 36 && square <= 144
  }
  if (dy >= 6 && dy <= 12) return x >= 3 + (12 - dy) * 2 / 3
  return dy <= 4 && x >= 5 - dy * 0.75 && x <= 11 - dy * 0.75
}

export function brandIcon(size) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  const pixels = Buffer.alloc(size * (4 * size + 1))
  const samples = 4
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let inside = 0
    let foreground = 0
    for (let y = 0; y < samples; y++) for (let x = 0; x < samples; x++) {
      const u = ((col + (x + 0.5) / samples) / size - 0.5) * 32
      const v = ((row + (y + 0.5) / samples) / size - 0.5) * 32
      if (Math.max(0, Math.abs(u) - 8) ** 2 + Math.max(0, Math.abs(v) - 8) ** 2 > 8 ** 2) continue
      inside++
      if (isMark(u * 1.21 + 14.8, v * 1.21 + 16)) foreground++
    }
    if (!inside) continue
    const i = row * (4 * size + 1) + 1 + col * 4
    const mix = (col + row) / (size * 2)
    const color = [54 - 17 * mix, 124 - 53 * mix, 242 - 44 * mix]
    for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(color[c] + (255 - color[c]) * foreground / inside)
    pixels[i + 3] = Math.round(255 * inside / (samples ** 2))
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}
