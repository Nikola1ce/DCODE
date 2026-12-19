// 有界目录/文本预览与防抖监听，复用内核忽略规则和路径边界。
// 制作人：Moriarty_Dox
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { join } from 'node:path'
import { createIgnoreFilter } from '../../../src/core/ignore.js'
import { resolveWithinCwd } from '../../../src/tools/util.js'
import { DesktopFault } from '../errors.js'
import { samePath } from '../workspaceAccess.js'
import { relativePath } from './validation.js'
import type { FileListing, FilePreview } from '../../shared/services.js'
import { MAX_PREVIEW_IMAGE_BYTES, rasterMime, rasterSize } from '../../shared/raster.js'

const MAX_PREVIEW_BYTES = 256 * 1024
const MAX_DIRECTORY_ENTRIES = 2000

/** 缺失末段供 Git 删除项使用，已有路径各段禁止符号链接与 junction。 */
export async function workspacePath(cwd: string, input: string, allowMissing = false): Promise<string> {
  const path = relativePath(input, true)
  if (!samePath(await realpath(cwd), cwd)) throw new DesktopFault('WORKSPACE_CHANGED', '工作区路径已变化，请重新选择目录。')
  let current = cwd
  for (const part of path.split('/').filter(Boolean)) {
    current = join(current, part)
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new DesktopFault('FORBIDDEN', '请直接访问工作区内的普通文件或目录。')
    } catch (error) {
      if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') break
      throw error
    }
  }
  try {
    const resolved = resolveWithinCwd(cwd, path || '.')
    if (!samePath(resolved, join(cwd, path))) throw new Error('path changed')
    return resolved
  } catch {
    throw new DesktopFault('FORBIDDEN', '该路径超出已授权工作区。')
  }
}

export class WorkspaceService {
  private watcher: FSWatcher | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private index?: { cwd: string; expires: number; files: Promise<FileListing> }

  async list(cwd: string, path: string, filter = createIgnoreFilter(cwd)): Promise<FileListing> {
    const directory = await workspacePath(cwd, path)
    const entries: FileListing['entries'] = []
    let truncated = false
    const handle = await opendir(directory)
    for await (const entry of handle) {
      const child = path ? `${path}/${entry.name}` : entry.name
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())
        || entry.name.toLowerCase() === '.git' || filter.ignores(child, entry.isDirectory())) continue
      if (entries.length === MAX_DIRECTORY_ENTRIES) { truncated = true; break }
      entries.push({ name: entry.name, path: child, kind: entry.isDirectory() ? 'directory' : 'file' })
    }
    entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name))
    return { entries, truncated }
  }

  // @ 引用和快速打开共用索引。只在监听正常时短暂复用文件名，打开文件仍逐次验证路径。
  async search(cwd: string, query: string): Promise<FileListing> {
    const needle = query.toLowerCase().replaceAll('\\', '/').trim()
    let index = this.index
    if (!index || index.cwd !== cwd || index.expires <= Date.now()) {
      // 输入单个 @ 时，优先尽快展示首批文件。
      if (!needle) return this.scan(cwd, 200)
      index = this.index = { cwd, expires: Infinity, files: this.scan(cwd) }
      try {
        await index.files
        index.expires = this.watcher ? Date.now() + 10_000 : 0
      } catch (error) {
        if (this.index === index) this.index = undefined
        throw error
      }
    }
    const listing = await index.files
    const groups: FileListing['entries'][] = [[], [], [], []]
    let matches = 0
    for (const entry of listing.entries) {
      const path = entry.path.toLowerCase()
      if (!path.includes(needle)) continue
      const name = entry.name.toLowerCase()
      const rank = !needle || path === needle || name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3
      if (groups[rank].length < 200) groups[rank].push(entry)
      matches++
    }
    return { entries: groups.flat().slice(0, 200), truncated: listing.truncated || matches > 200 }
  }

  private async scan(cwd: string, limit = 10_000): Promise<FileListing> {
    const filter = createIgnoreFilter(cwd)
    const directories = ['']
    const entries: FileListing['entries'] = []
    let scanned = 0
    let truncated = false
    // 小批量并行读取目录，仍按原先的广度优先顺序合并。目录消失时跳过，根目录异常仍然报错。
    for (let index = 0; index < directories.length;) {
      const batch = directories.slice(index, index + 4)
      index += batch.length
      const listings = await Promise.all(batch.map(async directory => {
        try { return await this.list(cwd, directory, filter) }
        catch (error) {
          if (!directory || !['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
          return { entries: [], truncated: true }
        }
      }))
      for (const listing of listings) {
        truncated ||= listing.truncated
        for (const entry of listing.entries) {
          if (++scanned > 10_000) return { entries, truncated: true }
          if (entry.kind === 'directory') directories.push(entry.path)
          else if (entries.length >= limit) return { entries, truncated: true }
          else entries.push(entry)
        }
      }
    }
    return { entries, truncated }
  }

  async fileTarget(cwd: string, path: string): Promise<string> {
    const target = await workspacePath(cwd, relativePath(path))
    if (!(await lstat(target)).isFile()) throw new DesktopFault('INVALID_ARGUMENT', '请选择普通文件。')
    return target
  }

  async read(cwd: string, path: string): Promise<FilePreview> {
    const target = await this.fileTarget(cwd, path)
    const file = await open(target, 'r')
    try {
      await workspacePath(cwd, path)
      const stat = await file.stat()
      if (!stat.isFile()) throw new DesktopFault('INVALID_ARGUMENT', '请选择普通文件。')
      const mime = rasterMime(path)
      const image = mime && stat.size <= MAX_PREVIEW_IMAGE_BYTES
      const buffer = Buffer.alloc(image ? stat.size : Math.min(stat.size, MAX_PREVIEW_BYTES + 1))
      let bytesRead = 0
      while (bytesRead < buffer.length) {
        const chunk = await file.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead)
        if (!chunk.bytesRead) break
        bytesRead += chunk.bytesRead
      }
      if (image && bytesRead === stat.size && rasterSize(buffer, mime)) {
        return { kind: 'image', path, size: bytesRead, mime, bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead) }
      }
      const bytes = buffer.subarray(0, Math.min(bytesRead, MAX_PREVIEW_BYTES))
      if (bytes.includes(0)) return { kind: 'binary', path, size: stat.size }
      const truncated = stat.size > MAX_PREVIEW_BYTES || bytesRead > MAX_PREVIEW_BYTES
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated })
        return { kind: 'text', path, size: stat.size, text, truncated }
      } catch {
        return { kind: 'binary', path, size: stat.size }
      }
    } finally { await file.close() }
  }

  startWatch(cwd: string, changed: () => void, failed: () => void): void {
    this.dispose()
    const watcher = watch(cwd, { recursive: true }, (event, filename) => {
      const path = filename?.toString().replaceAll('\\', '/')
      if (!path || event === 'rename' || path === '.gitignore' || path === '.dcodeignore') this.index = undefined
      if (path && createIgnoreFilter(cwd).ignores(path)) return
      if (this.timer) clearTimeout(this.timer)
      this.timer = setTimeout(() => { this.timer = null; changed() }, 150)
    })
    this.watcher = watcher
    watcher.on('error', () => {
      if (this.watcher !== watcher) return
      this.dispose()
      failed()
    })
  }

  dispose(): void {
    this.index = undefined
    this.watcher?.close()
    this.watcher = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
