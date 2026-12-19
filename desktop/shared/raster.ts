// 仅接受本地静态预览支持的位图。解码前限制像素数，文件后缀、MIME 和内容须相符。
// 制作人：Moriarty_Dox
export type RasterMime = 'image/png' | 'image/jpeg' | 'image/webp'
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024
export const MAX_PREVIEW_IMAGE_BYTES = 8 * 1024 * 1024

export function rasterMime(path: string): RasterMime | undefined {
  switch (path.split('.').at(-1)?.toLowerCase()) {
    case 'png': return 'image/png'
    case 'jpg': case 'jpeg': return 'image/jpeg'
    case 'webp': return 'image/webp'
  }
}

function dimensions(width: number, height: number) {
  if (width < 1 || height < 1 || width > 16384 || height > 16384 || width * height > 32_000_000) return
  return { width, height }
}

// 只读文件头中的画布尺寸。像素解码和方向处理交给浏览器，不解析 EXIF 或执行主动内容。
export function rasterSize(bytes: Uint8Array, mime: string) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 12) return
  if (mime === 'image/png' && bytes.length >= 24 && data.getUint32(0) === 0x89504e47 &&
    data.getUint32(4) === 0x0d0a1a0a && data.getUint32(8) === 13 && data.getUint32(12) === 0x49484452) {
    return dimensions(data.getUint32(16), data.getUint32(20))
  }
  if (mime === 'image/webp' && bytes.length >= 25 && data.getUint32(0) === 0x52494646 && data.getUint32(8) === 0x57454250) {
    const type = data.getUint32(12)
    if (type === 0x5650384c && bytes[20] === 0x2f) {
      const size = data.getUint32(21, true)
      return dimensions(1 + (size & 0x3fff), 1 + ((size >>> 14) & 0x3fff))
    }
    if (bytes.length < 30) return
    if (type === 0x56503858) return dimensions(1 + (data.getUint32(23, true) >>> 8), 1 + (data.getUint32(26, true) >>> 8))
    if (type === 0x56503820 && bytes[23] === 0x9d && data.getUint16(24) === 0x012a) {
      return dimensions(data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff)
    }
  }
  if (mime !== 'image/jpeg' || data.getUint16(0) !== 0xffd8) return
  let offset = 2
  while (offset < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return
    const length = data.getUint16(offset)
    if (length < 2 || offset + length > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
      return dimensions(data.getUint16(offset + 5), data.getUint16(offset + 3))
    }
    offset += length
  }
}
