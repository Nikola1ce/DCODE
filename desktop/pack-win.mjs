// 使用项目已安装的 Windows Electron 运行时生成独立文件夹。仅在隔离验收通过后交付。
// 制作人：Moriarty_Dox
import { cp, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit'
import { brandIcon } from './brand.mjs'
import { exerciseWorkbench } from './checks/runner.mjs'

if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
  throw new Error('请在 Windows x64 或 ARM64 主机上构建对应架构的便携版。')
}
const root = dirname(fileURLToPath(import.meta.url))
const runtime = join(root, 'node_modules/electron/dist')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const output = await realpath(join(root, 'dist'))
const platform = 'win32-' + process.arch
const stage = await mkdtemp(join(output, '.dcode-stage-'))
const resources = join(stage, 'resources')
const application = join(resources, 'app')
const executable = join(stage, 'DCODE.exe')

async function brandExecutable() {
  // 只改写构建副本的应用资源，不触碰 node_modules 中的开发运行时。
  const exe = NtExecutable.from(await readFile(join(runtime, 'electron.exe')))
  const resources = NtExecutableResource.from(exe)
  const images = [16, 20, 24, 32, 40, 48, 64, 128, 256].map(size => Data.RawIconItem.from(brandIcon(size), size, size, 32))
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
  if (!groups.length) throw new Error('缺少 Windows 应用图标资源。')
  for (const { id, lang } of groups) Resource.IconGroupEntry.replaceIconsForResource(resources.entries, id, lang, images)
  for (const info of Resource.VersionInfo.fromEntries(resources.entries)) {
    for (const language of info.getAllLanguagesForStringValues()) {
      info.setFileVersion(manifest.version, language.lang)
      info.setProductVersion(manifest.version, language.lang)
      info.setStringValues(language, {
        FileDescription: 'DCODE Desktop', ProductName: 'DCODE Desktop', CompanyName: manifest.author,
        OriginalFilename: 'DCODE.exe', InternalName: 'DCODE', LegalCopyright: manifest.author,
      })
    }
    info.outputToResourceEntries(resources.entries)
  }
  resources.outputResource(exe)
  await writeFile(executable, Buffer.from(exe.generate()))
}

async function notices() {
  const notices = []
  for (const project of [resolve(root, '..'), root]) {
    const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'))
    for (const [path, info] of Object.entries(lock.packages)) {
      if (!path.startsWith('node_modules/') || path.includes('..') || info.dev) continue
      const directory = join(project, path)
      const files = await readdir(directory, { withFileTypes: true }).catch(() => [])
      const licenses = files.filter(file => file.isFile() && /^(?:licen[sc]e|notice|copyright)(?:[.-].*)?$/i.test(file.name))
      const texts = await Promise.all(licenses.map(file => readFile(join(directory, file.name), 'utf8')))
      notices.push([path.slice(13) + '@' + info.version + ' · ' + (info.license || ''), ...texts].join('\n'))
    }
  }
  await writeFile(join(stage, 'THIRD-PARTY-NOTICES.txt'), [...new Set(notices)].join('\n\n----\n\n'))
}

async function assemble() {
  await cp(runtime, stage, { recursive: true, filter: path => !['electron.exe', 'default_app.asar'].includes(basename(path)) })
  await brandExecutable()
  await mkdir(join(application, 'dist/electron'), { recursive: true })
  await mkdir(join(application, 'dist/renderer'), { recursive: true })
  await mkdir(join(resources, 'core'), { recursive: true })
  for (const asset of ['electron/main.cjs', 'electron/preload.cjs', 'electron/icon.png', 'renderer/index.html', 'renderer/index.css', 'renderer/index.js']) {
    await copyFile(join(output, asset), join(application, 'dist', asset))
  }
  await copyFile(join(root, '../dist/cli.js'), join(resources, 'core/cli.mjs'))
  await cp(join(root, '../dist/assets'), join(resources, 'core/assets'), {
    recursive: true, filter: async path => {
      const info = await lstat(path)
      return info.isDirectory() || (info.isFile() && /\.wav$/i.test(path))
    },
  })
  await copyFile(join(root, '../LICENSE'), join(stage, 'LICENSE-DCODE.txt'))
  await notices()
  const pty = 'node_modules/node-pty'
  for (const item of ['package.json', 'LICENSE', 'lib', 'prebuilds/' + platform]) {
    await cp(join(root, pty, item), join(application, pty, item), {
      recursive: true, filter: path => !/\.(?:map|pdb|test\.js)$/i.test(path),
    })
  }
  const writeManifest = main => writeFile(join(application, 'package.json'), JSON.stringify({
    name: manifest.name, productName: 'DCODE Desktop', version: manifest.version,
    author: manifest.author, license: manifest.license, main,
  }, null, 2))
  // 临时测试入口只在暂存目录存在；交付物使用正常入口，没有额外启动参数或调试通道。
  await writeManifest('dist/checks/workbench.cjs')
  await exerciseWorkbench(executable, application, true)
  await writeManifest('dist/electron/main.cjs')
  const checks = join(application, 'dist/checks')
  if (await realpath(checks) !== checks || dirname(stage) !== output) throw new Error('验收目录已变化。')
  await rm(checks, { recursive: true, maxRetries: 5, retryDelay: 200 })
  // 临时入口移除后再次启动内置 Node，验证最终发布布局不依赖开发目录或外部 Node。
  const { stdout } = await promisify(execFile)(executable, [join(resources, 'core/cli.mjs'), '--version'], {
    cwd: stage, timeout: 15_000, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      ELECTRON_RUN_AS_NODE: '1', DCODE_SKIP_UPDATE_CHECK: '1' },
  })
  if (!/DCODE v\d+/i.test(stdout)) throw new Error('发布目录的内核未返回版本信息。')
  await writeFile(join(stage, '使用说明.txt'), [
    'DCODE Desktop ' + manifest.version + ' · Windows ' + process.arch + ' · 本地未签名构建',
    '',
    '将整个目录解压到可写位置后，双击 DCODE.exe 启动。移动时请保留 resources 和所有运行库。',
    '若旧版仍在托盘运行，请先保存工作并在托盘菜单中退出旧版，再启动此目录中的程序。',
    '打开「设置 → 模型与连接」选择服务，再用 Ctrl+O 选择项目文件夹。Git 功能需要系统 Git。',
    '桌面与 CLI 共用当前系统用户的 ~/.dcode 配置和会话记录，配置文件中的密钥以明文保存。',
    '在原会话切换供应商后，下一次发送会包含对话历史。需要隔离上下文时请先按 Ctrl+N 新建会话。',
    '',
    'Alt+M 切换模型，Ctrl+Shift+M 调整强度，点击输入栏的用量圆环选择窗口。',
    '输入 @ 引用文件，输入 / 打开快捷操作，Ctrl+Shift+L 开启只读规划。',
    'Ctrl+Shift+A 聚焦审批、提问或计划，Ctrl+Shift+R 审阅改动。',
    'Ctrl+P 快速打开文件，Ctrl+Shift+B 切换分屏。拖动中线调整宽度，双击恢复等宽。',
    'Ctrl+F 查找，文件正文聚焦时 Ctrl+G 跳行。Ctrl+K 打开命令面板，Ctrl+/ 查看全部快捷键。',
  ].join('\r\n'))
}

try {
  await assemble()
  let dest = join(output, 'DCODE-' + platform)
  // 重复打包时保留原文件夹，避免替换正在运行的实例。
  if (await realpath(dest).catch(() => undefined)) dest += '-' + Date.now()
  await rename(stage, dest)
  console.log('已通过独立运行测试，双击启动：' + join(dest, 'DCODE.exe'))
} catch (error) {
  if (dirname(stage) === output && basename(stage).startsWith('.dcode-stage-') && await realpath(stage) === stage) {
    await rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  throw error
}
