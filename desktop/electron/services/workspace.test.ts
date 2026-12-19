// 临时目录验证忽略规则、有界预览、路径边界与监听清理。
// 制作人：Moriarty_Dox
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceService, workspacePath } from './workspace.js'
import { MAX_PREVIEW_IMAGE_BYTES, rasterSize } from '../../shared/raster.js'

let root: string
let service: WorkspaceService
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dcode-files-')); service = new WorkspaceService() })
afterEach(async () => { service.dispose(); await rm(root, { recursive: true, force: true }) })

describe('工作区服务', () => {
  it('并发补全共用扫描与忽略规则，精确文件名优先，新增文件会使缓存失效', async () => {
    await mkdir(join(root, 'src'))
    await writeFile(join(root, 'a-config.ts'), 'content')
    await writeFile(join(root, 'src', 'config.ts'), 'content')
    const list = vi.spyOn(service, 'list')
    const changed = vi.fn()
    service.startWatch(root, changed, () => {})
    const [first, second] = await Promise.all([service.search(root, 'config.ts'), service.search(root, 'src\\con')])
    expect(first.entries.map(entry => entry.path)).toEqual(['src/config.ts', 'a-config.ts'])
    expect(second.entries.map(entry => entry.path)).toEqual(['src/config.ts'])
    expect(list).toHaveBeenCalledTimes(2)
    await service.search(root, 'config')
    expect(list).toHaveBeenCalledTimes(2)
    await writeFile(join(root, 'config.yaml'), 'ok')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 3000 })
    expect((await service.search(root, 'config.yaml')).entries.map(entry => entry.path)).toEqual(['config.yaml'])
    const nested = join(root, 'src')
    service.startWatch(nested, changed, () => {})
    expect((await service.search(nested, 'config')).entries.map(entry => entry.path)).toEqual(['config.ts'])
  })
  it('按目录优先排序并复用 .gitignore/.dcodeignore；监听忽略文件变化后重新读取规则', async () => {
    await mkdir(join(root, 'src'))
    await mkdir(join(root, '.git'))
    for (const file of ['a.txt', 'keep.log', 'hide.log']) await writeFile(join(root, file), '内容')
    await writeFile(join(root, '.gitignore'), '*.log\n')
    await writeFile(join(root, '.dcodeignore'), '!keep.log\n')
    const result = await service.list(root, '')
    expect(result.entries[0].path).toBe('src')
    expect(result.entries.map((entry) => entry.path)).toContain('keep.log')
    expect(result.entries.map((entry) => entry.path)).not.toContain('hide.log')
    expect(result.entries.map((entry) => entry.path)).not.toContain('.git')
    await writeFile(join(root, '.dcodeignore'), '!keep.log\n!hide.log\n')
    expect((await service.list(root, '')).entries.map((entry) => entry.path)).toContain('hide.log')
  })

  it.each(['../secret', '/secret', 'C:/secret', 'src/../secret', 'a\\b', 'x:stream', 'x\0', '.git/config', 'CON.txt', 'a./b'])('拒绝危险路径 %s', async (path) => {
    await expect(service.read(root, path)).rejects.toBeDefined()
  })

  it('拒绝外部 junction 以及被 junction 替换的父目录', async () => {
    await mkdir(join(root, 'project'))
    await mkdir(join(root, 'outside'))
    await writeFile(join(root, 'outside', 'secret.txt'), 'secret')
    await symlink(join(root, 'outside'), join(root, 'project', 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(service.read(join(root, 'project'), 'link/secret.txt')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(workspacePath(join(root, 'project'), 'link/new.txt', true)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await service.list(join(root, 'project'), '')).entries).toEqual([])
  })

  it('UTF-8、空文件、二进制与截断的中文字符都有明确结果', async () => {
    await writeFile(join(root, 'text.txt'), '中文\r\n文本')
    await writeFile(join(root, 'empty.txt'), '')
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 255]))
    await writeFile(join(root, 'large.txt'), '你'.repeat(100_000))
    expect(await service.read(root, 'text.txt')).toMatchObject({ kind: 'text', text: '中文\r\n文本', truncated: false })
    expect(await service.read(root, 'empty.txt')).toMatchObject({ kind: 'text', text: '', size: 0 })
    expect(await service.read(root, 'binary.bin')).toMatchObject({ kind: 'binary', size: 3 })
    const large = await service.read(root, 'large.txt')
    expect(large).toMatchObject({ kind: 'text', truncated: true, size: 300_000 })
    if (large.kind === 'text') expect(large.text).toBe('你'.repeat(Math.floor(256 * 1024 / 3)))
  })

  it('预览仅接受受限尺寸、文件类型与签名一致的工作区位图', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d494844520000008000000040', 'hex')
    await writeFile(join(root, '示例.PNG'), png)
    await writeFile(join(root, '不是.jpg'), png)
    await writeFile(join(root, '外部.svg'), '<svg>内容</svg>')
    await writeFile(join(root, '大图.png'), Buffer.concat([png, Buffer.alloc(MAX_PREVIEW_IMAGE_BYTES)]))
    const result = await service.read(root, '示例.PNG')
    expect(result).toMatchObject({ kind: 'image', mime: 'image/png', size: png.length })
    if (result.kind === 'image') expect(rasterSize(result.bytes, result.mime)).toEqual({ width: 128, height: 64 })
    expect((await service.read(root, '不是.jpg')).kind).toBe('binary')
    expect((await service.read(root, '大图.png')).kind).toBe('binary')
    expect((await service.read(root, '外部.svg')).kind).toBe('text')
    png.writeUInt32BE(10000, 16)
    png.writeUInt32BE(10000, 20)
    expect(rasterSize(png, 'image/png')).toBeUndefined()
  })

  it('处理 JPEG 段跳转、三种 WebP 头与截断的文件头', () => {
    const jpeg = Buffer.from('ffd8ffe000040102ffc2000b080020004001000000', 'hex')
    expect(rasterSize(jpeg, 'image/jpeg')).toEqual({ width: 64, height: 32 })
    expect(rasterSize(jpeg.subarray(0, 18), 'image/jpeg')).toBeUndefined()
    const riff = '524946461600000057454250'
    for (const data of ['565038580a000000000000003f00001f0000', '565038200a0000000000009d012a40002000', '5650384c050000002f3fc00700']) {
      const webp = Buffer.from(riff + data, 'hex')
      expect(rasterSize(webp, 'image/webp')).toEqual({ width: 64, height: 32 })
      expect(rasterSize(webp.subarray(0, 24), 'image/webp')).toBeUndefined()
    }
  })

  it('监听合并刷新，dispose 取消待发事件并释放句柄', async () => {
    const changed = vi.fn()
    const failed = vi.fn()
    service.startWatch(root, changed, failed)
    await writeFile(join(root, 'new.txt'), '1')
    await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 3000 })
    service.dispose()
    changed.mockClear()
    await writeFile(join(root, 'new.txt'), '2')
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(changed).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })
})
