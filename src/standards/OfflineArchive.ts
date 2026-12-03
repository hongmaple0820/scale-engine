// SCALE Engine — Pure-Node ZIP Archive & SHA-256 Checksum Helper
// 零第三方依赖，供 release 离线归档打包与本地/远程离线安装统一复用。

import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'

export interface ZipInputEntry {
  /** 归档内相对路径（自动统一为正斜杠） */
  name: string
  /** 文件内容 */
  data: Buffer | string
  /** Unix 权限（默认 0o644，脚本建议传 0o755） */
  mode?: number
}

export interface ZipExtractedEntry {
  name: string
  data: Buffer
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/** 校验并规范化归档内路径，阻断绝对路径与 `..` 目录穿越。 */
export function normalizeArchiveEntryName(rawName: string): string {
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
  if (!normalized || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Invalid archive entry path: ${rawName}`)
  }
  const segments = normalized.split('/')
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Unsafe archive entry path: ${rawName}`)
  }
  return normalized
}

/** 计算 Buffer 的小写十六进制 SHA-256 摘要。 */
export function computeSha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').toLowerCase()
}

/** 解析标准 `SHA256SUMS.txt`（`<64hex>  <filename>`）为 Map。 */
export function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of content.split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-fA-F]{64})\s+[*]?(.+)$/)
    if (!match) continue
    map.set(match[2].trim(), match[1].toLowerCase())
  }
  return map
}

/** 将文件条目打包为确定性 ZIP Buffer（Store method=0，兼容 Windows/macOS/Linux 解压与 Node 读取）。 */
export function createZipBuffer(entries: ZipInputEntry[]): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0

  const sorted = [...entries]
    .map(entry => ({
      name: normalizeArchiveEntryName(entry.name),
      data: typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf-8') : entry.data,
      mode: entry.mode ?? 0o644,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  for (const item of sorted) {
    const nameBuf = Buffer.from(item.name, 'utf-8')
    const crc = crc32(item.data)
    const size = item.data.length

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    local.writeUInt16LE(0, 8) // method: store
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x5421, 12) // deterministic date 2022-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)

    localChunks.push(local, item.data)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE((3 << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x5421, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(size, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE((item.mode & 0xffff) << 16, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)

    centralChunks.push(central)
    offset += local.length + size
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, ...centralChunks, eocd])
}

function findEocdOffset(buf: Buffer): number {
  const minPos = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i
  }
  throw new Error('Invalid ZIP archive: End of Central Directory not found')
}

/** 解压内存中的 ZIP Buffer（支持 Store=0 与 Deflate=8），并做路径穿越校验。 */
export function extractZipBuffer(buf: Buffer): ZipExtractedEntry[] {
  if (buf.length < 22) {
    throw new Error('Invalid ZIP archive: file too small')
  }
  const eocdPos = findEocdOffset(buf)
  const entryCount = buf.readUInt16LE(eocdPos + 10)
  const centralOffset = buf.readUInt32LE(eocdPos + 16)
  const entries: ZipExtractedEntry[] = []

  let cursor = centralOffset
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory header')
    }
    const method = buf.readUInt16LE(cursor + 10)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const rawName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf-8')
    cursor += 46 + nameLen + extraLen + commentLen

    if (rawName.endsWith('/')) continue
    const safeName = normalizeArchiveEntryName(rawName)
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid local header for ZIP entry: ${safeName}`)
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const slice = buf.subarray(dataStart, dataStart + compressedSize)

    let data: Buffer
    if (method === 0) {
      data = Buffer.from(slice)
    } else if (method === 8) {
      data = inflateRawSync(slice)
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${safeName}`)
    }
    entries.push({ name: safeName, data })
  }
  return entries
}
