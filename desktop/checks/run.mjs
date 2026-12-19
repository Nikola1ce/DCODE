// 隔离桌面冒烟测试。在临时 HOME 下运行离屏 Electron 和已构建的真实 CLI。
// 制作人：Moriarty_Dox
import electron from 'electron'
import { exerciseWorkbench } from './runner.mjs'
import { dirname, join } from 'node:path'
import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
await Promise.all(['../dist/cli.js', 'dist/renderer/index.html', 'dist/electron/preload.cjs'].map(name => access(join(root, name))))
await exerciseWorkbench(electron, root, false)
