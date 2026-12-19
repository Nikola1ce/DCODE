// 发布检查和开发检查共用隔离环境。只使用临时目录与回环服务，不从本机带入配置或密钥。
// 制作人：Moriarty_Dox
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { dirname, join, basename } from 'node:path'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

export async function exerciseWorkbench(executable, appRoot, packaged) {
  const check = join(appRoot, 'dist/checks/workbench.cjs')
  await build({ entryPoints: [fileURLToPath(new URL('./workbench.ts', import.meta.url))], outfile: check,
    platform: 'node', target: 'node22', bundle: true, format: 'cjs', external: ['electron', 'node-pty'] })
  const temp = await realpath(tmpdir())
  const home = await mkdtemp(join(temp, 'dcode-workbench-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|LANG|LC_.+|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|LD_LIBRARY_PATH|USER|USERNAME|PROCESSOR_ARCHITECTURE)$/i.test(key)))
  Object.assign(env, { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home,
    APPDATA: home, LOCALAPPDATA: home, NO_PROXY: '*', DCODE_SKIP_UPDATE_CHECK: '1', DCODE_CHECK_HOME: home,
    DCODE_CHECK_PACKAGED: packaged ? '1' : '0' })
  try {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(executable, packaged ? [] : [check], { env, cwd: home, windowsHide: true, stdio: 'inherit' })
      child.on('error', reject)
      child.on('close', code => resolve(code ?? 1))
    })
    if (code !== 0) throw new Error('工作台联调失败，退出码 ' + code)
  } finally {
    if (dirname(home) !== temp || !basename(home).startsWith('dcode-workbench-') || await realpath(home) !== home) {
      throw new Error('临时目录已变化，取消清理。')
    }
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
