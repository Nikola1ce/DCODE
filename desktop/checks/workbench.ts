// 运行真实工作台、IPC、子进程与 OpenAI SDK。仅替代目录选择、原生对话框和模型远端。
// 制作人：Moriarty_Dox
import { app, BrowserWindow, nativeImage } from 'electron'
import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { getConfigDir } from '../../src/config.js'
import { AgentConnection } from '../electron/agentConnection.js'
import { resolveCoreEntry } from '../electron/corePath.js'
import { DesktopController } from '../electron/desktopController.js'
import { installIpcRoutes } from '../electron/ipc.js'
import { WorkspaceAuthority, samePath } from '../electron/workspaceAccess.js'
import { DesktopServices } from '../electron/services/index.js'
import { SettingsService } from '../electron/services/settings.js'
import { SECURE_WEB_PREFERENCES, isTrustedInvocation } from '../electron/windowSecurity.js'
import { applyRendererPolicy } from '../electron/rendererPolicy.js'
import { CHANNELS } from '../shared/channels.js'
import type { DesktopEvent } from '../shared/api.js'

const root = process.env.DCODE_CHECK_HOME
if (!root || !samePath(homedir(), root) || !samePath(getConfigDir(), join(root, '.dcode'))) {
  throw new Error('测试必须由 checks/run.mjs 在隔离的主目录下启动。')
}
app.setPath('userData', root)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('disable-background-networking')
const cwd = join(root, '示例工程')
const dist = resolve(__dirname, '..')
const renderer = join(dist, 'renderer/index.html')
const url = pathToFileURL(renderer).toString()
const errors: string[] = []
const chatCalls: { model: string; messages: { role: string; content: unknown; reasoning_content?: string }[]
  thinking: { type: string; clear_thinking?: boolean }; reasoning_effort?: string; temperature?: number; tool_stream?: boolean }[] = []
const calls: { model: string; input: { type?: string; content?: unknown }[]; tools: { name: string }[]; reasoning: { effort: string } }[] = []
const server = createServer(async (request, response) => {
  try {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (request.url === '/v1/chat/completions') {
      const glm = body.model.startsWith('glm-')
      assert.equal(request.headers.authorization, glm ? 'Bearer fixture-glm' : 'Bearer fixture-deepseek')
      chatCalls.push(body)
      const callTool = body.model === 'deepseek-flash' && body.messages.at(-1)?.role === 'user'
      const delta = callTool
        ? { role: 'assistant', reasoning_content: 'ds-tool-marker', tool_calls: [{ index: 0, id: 'read_cfg', type: 'function',
            function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/config.ts' }) } }] }
        : { role: 'assistant', reasoning_content: glm ? 'glm-only-marker' : 'ds-final-marker', content: '已确认重试次数为 3。' }
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      response.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: callTool ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 750, completion_tokens: 40, total_tokens: 790 } }) + '\n\ndata: [DONE]\n\n')
      return
    }
    assert.equal(request.url, '/v1/responses')
    assert.equal(request.headers.authorization, 'Bearer fixture-key')
    calls.push(body)
    const plan = !body.tools.some((tool: { name: string }) => tool.name === 'write_file')
    const wrote = body.input.at(-1)?.type === 'function_call_output'
    const text = plan ? '建议先读配置，再检查入口文件，最后运行测试。'
      : '已更新配置文件，并保留现有设置。\n\n```ts\nexport const retries = 3\n```\n\n检查完成。调用位置见 `src/client.ts:12`。'
    const output = plan && !wrote
      ? [{ id: 'fc_q', type: 'function_call', name: 'ask_user', call_id: 'call_q',
          arguments: JSON.stringify({ question: '需要调整哪些重试策略？', options: ['重试次数', '等待间隔', '超时策略'], multiple: true, recommended: 1 }) }]
      : plan && body.input.at(-1)?.call_id === 'call_q'
      ? [{ id: 'fc_tasks', type: 'function_call', name: 'todo_write', call_id: 'call_tasks',
          arguments: JSON.stringify({ todos: [
            { content: '定位重试配置', status: 'completed' }, { content: '确认修改范围', status: 'in_progress' },
            { content: '执行回归测试', status: 'pending' },
          ] }) }]
      : plan && body.input.at(-1)?.call_id === 'call_tasks'
      ? [{ id: 'fc_plan', type: 'function_call', name: 'submit_plan', call_id: 'call_plan',
          arguments: JSON.stringify({ title: '调整请求重试策略', markdown: '1. 阅读 `src/config.ts` 和现有测试。\n2. 将重试上限调整为 **3 次**，保留超时设置。\n3. 运行回归测试并记录结果。' }) }]
      : !plan && !wrote
      ? [{ id: 'fc_1', type: 'function_call', name: 'write_file', call_id: 'call_1',
          arguments: JSON.stringify({ path: 'src/config.ts', content: 'export const retries = 3\n' }) }]
      : [{ id: 'msg_' + calls.length, type: 'message', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }] }]
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    response.end('data: ' + JSON.stringify({ type: 'response.completed', response: {
      output, usage: { input_tokens: 1200, output_tokens: 80, total_tokens: 1280,
        input_tokens_details: { cached_tokens: 600, cache_write_tokens: 500 } },
    } }) + '\n\ndata: [DONE]\n\n')
  } catch (error) {
    errors.push(String(error))
    response.writeHead(400); response.end('{}')
  }
})

async function exercise() {
  assert.equal(app.isPackaged, process.env.DCODE_CHECK_PACKAGED === '1')
  const coreEntry = await resolveCoreEntry({ packaged: app.isPackaged, repoRoot: resolve(dist, '../..'),
    resourcesPath: process.resourcesPath, env: process.env })
  if (app.isPackaged) {
    assert.ok(samePath(coreEntry, join(process.resourcesPath, 'core', 'cli.mjs')))
    assert.ok(!nativeImage.createFromPath(join(dist, 'electron/icon.png')).isEmpty())
    assert.ok(require.resolve('node-pty').startsWith(app.getAppPath()))
    await new Promise<void>((resolve, reject) => {
      const shell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe')
      const pty = (require('node-pty') as typeof import('node-pty')).spawn(shell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Write-Output (617 * 73)'],
        { cwd: homedir(), useConptyDll: true, env: process.env })
      let result = ''
      const timer = setTimeout(() => { pty.kill(); reject(new Error('终端启动测试超时')) }, 12000)
      pty.onData(value => { result += value })
      pty.onExit(({ exitCode }) => {
        clearTimeout(timer)
        if (exitCode === 0 && result.includes(String(617 * 73))) resolve()
        else reject(new Error('打包后的终端没有返回预期结果。退出码 ' + exitCode + '，输出 ' + JSON.stringify(result.slice(-250))))
      })
    })
    console.log('已从便携版加载图标、原生 PTY 和独立 CLI。')
  }
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法启动本地测试接口')
  const baseURL = 'http://127.0.0.1:' + address.port + '/v1'
  await mkdir(join(cwd, 'src'), { recursive: true })
  await writeFile(join(cwd, 'src/config.ts'), 'export const retries = 1\n')
  const clientSource = [
    "import { retries } from './config'", '', '// 请求失败后，按重试次数延长等待时间。',
    'export const delayMs = 250', 'export const timeoutMs = 8_000', '',
    'export function backoff(attempt: number) {', '  if (attempt > retries) return null',
    '  return delayMs * 2 ** attempt', '}', '', 'export async function request(url: string) {',
    '  for (let i = 0; i <= retries; i++) {', '    const response = await fetch(url)',
    '    if (response.ok) return response.json()', '    const ms = backoff(i)',
    '    if (ms === null) break', '    await new Promise(r => setTimeout(r, ms))',
    '  }', "  throw new Error('请求失败')", '}', '',
  ]
  await writeFile(join(cwd, 'src/client.ts'), [...clientSource, ...Array.from({ length: 500 }, (_, n) => '// 示例 ' + n)].join('\r\n'))
  await writeFile(join(cwd, 'README.md'), '# 示例工程\n')
  const sample = nativeImage.createFromBitmap(Buffer.alloc(180 * 100 * 4, 'd9852eff', 'hex'), { width: 180, height: 100 }).toPNG()
  await writeFile(join(cwd, '示例.png'), sample)
  await mkdir(getConfigDir(), { recursive: true })
  await writeFile(join(getConfigDir(), 'config.json'), JSON.stringify({ provider: 'openai', model: 'gpt-6-luna', baseURL,
    hooksEnabled: false, soundEnabled: false, onboardingComplete: true, providers: {
      openai: { apiKey: 'fixture-key', baseURL }, deepseek: { apiKey: 'fixture-deepseek', baseURL }, zhipu: { apiKey: 'fixture-glm', baseURL },
    } }))
  const settings = new SettingsService(getConfigDir())
  await settings.update({ theme: 'light' })
  const win = new BrowserWindow({ show: false, frame: false, width: 1280, height: 820, useContentSize: true,
    webPreferences: { ...SECURE_WEB_PREFERENCES, offscreen: true, backgroundThrottling: false, preload: join(dist, 'electron/preload.cjs') } })
  const contents = win.webContents
  contents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  applyRendererPolicy(contents, renderer, () => false)
  const authority = new WorkspaceAuthority()
  const controller = new DesktopController({
    authority, chooseDirectory: async () => cwd,
    createConnection: async (grant, resumeId) => new AgentConnection({
      cwd: grant.cwd, resumeId, coreEntry, executable: process.execPath,
      validateLaunch: () => authority.validate(grant), maxRecoveryAttempts: 0,
    }),
  })
  const publish = (event: DesktopEvent) => {
    if (!contents.isDestroyed() && contents.mainFrame.url === url) contents.send(CHANNELS.event, event)
  }
  const revealed: string[] = []
  const services = new DesktopServices(controller, settings, {
    confirm: async () => false, trash: async () => { throw Error('未授权删除') }, reveal: path => revealed.push(path),
  }, publish)
  const removeRoutes = installIpcRoutes(contents.ipc, controller, event => isTrustedInvocation(event, contents, url), services)
  const unsubscribe = controller.subscribe(publish)
  const js = <T = unknown>(code: string): Promise<T> => contents.executeJavaScript(code)
  const element = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
  async function until(code: string, label = code) {
    for (let i = 0; i < 250; i++) {
      if (await js<boolean>('Boolean(' + code + ')')) return
      await delay(40)
    }
    const snapshot = controller.getSnapshot()
    const visible = await js<string>('document.body.innerText.slice(-600)')
    throw new Error('等待失败 ' + label + ' / ' + snapshot.phase + ' / ' + (snapshot.error?.message ?? '') + '\n' + visible)
  }
  async function click(selector: string) {
    await until(element(selector) + '?.matches(":enabled")', selector)
    await js(element(selector) + '.focus();' + element(selector) + '.click()')
    await delay(60)
  }
  async function input(value: string, selector = '#prompt') {
    await until(element(selector))
    await js(`(() => {
      const field = ${element(selector)}
      field.focus()
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)})
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await delay(40)
  }
  async function press(key: string, extra: Partial<KeyboardEventInit> = {}) {
    await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", ' +
      JSON.stringify({ key, bubbles: true, cancelable: true, ...extra }) + '))')
    await delay(60)
  }
  async function screenshot(name: string) {
    await delay(260)
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true)
    // 同时检查对话代码块和文件正文。使用渲染后的颜色，避免浅色主题遗漏新加的容器。
    const samples = await js<[string, string][]>(`Array.from(document.querySelectorAll('pre code [class*="hljs-"], .source-gutter'))
      .filter(el => el.getClientRects().length).map(el => [getComputedStyle(el).color, getComputedStyle(el.closest("pre") || el).backgroundColor])`)
    if (name === 'split') assert.ok(samples.length > 4)
    function brightness(rgb: string) {
      const [r, g, b] = rgb.match(/\d+/g)!.map(n => Number(n) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      return .2126 * r + .7152 * g + .0722 * b
    }
    for (const [fg, bg] of samples) {
      const a = brightness(fg), b = brightness(bg)
      assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, name + ' 代码颜色需要提高对比度 ' + fg + ' / ' + bg)
    }
    assert.equal(await js('document.querySelector(".notice.error, .inline-error:not([hidden])")?.innerText ?? ""'), '', name + ' 不应有错误提示')
    await writeFile(join(__dirname, name + '.png'), (await contents.capturePage()).toPNG())
  }
  async function ready() {
    await until('document.querySelector(".connection-dot.ready") && document.querySelector(".plan-toggle:enabled")')
  }

  async function switchTo(model: string) {
    await click('.model-trigger')
    await input(model, '.picker-search input')
    await until('document.querySelector("#model-choice-0 strong")?.textContent === ' + JSON.stringify(model))
    await click('#model-choice-0')
    await ready()
    await until('document.querySelector(".model-trigger")?.textContent.includes(' + JSON.stringify(model) + ')')
  }

  try {
    await win.loadFile(renderer)
    await click('.setup-guide button.primary')
    await ready()
    const original = controller.getSnapshot().sessionId
    assert.ok(original)
    await screenshot('workbench')
    await input('先检查配置')
    await press('m', { altKey: true })
    await input('6.3', '.picker-search input')
    await click('#model-choice-0')
    await ready()
    await until('document.querySelector(".model-trigger").innerText.includes("gpt-6.3-astra")')
    assert.equal(controller.getSnapshot().sessionId, original)
    assert.equal(await js('document.querySelector("#prompt").value'), '先检查配置')
    await click('.effort-trigger')
    await click('#model-choice-3')
    await ready()
    assert.equal(controller.getSnapshot().reasoningEffort, 'xhigh')
    await click('.context-gauge')
    await click('#model-choice-1')
    await ready()
    assert.equal(controller.getSnapshot().contextUsage?.window, 272000)
    assert.equal(calls.length, 0)
    console.log('模型、推理强度和上下文切换均保留会话与草稿，未触发模型请求。')

    await click('[aria-label="引用项目文件"]')
    await until('document.querySelector("#prompt-choice-0")')
    await input('请检查 @config')
    await until('document.querySelector("#prompt-choice-0")?.innerText.includes("config.ts")')
    await press('Tab')
    await until('document.querySelector(".reference-list")?.innerText.includes("src/config.ts")')
    await click('.reference-list button:first-child')
    await until('document.querySelector(".editor-body.split .document-view pre")?.innerText.includes("retries")')
    await until('document.querySelector(".file-content .hljs-keyword")')
    await click('button[aria-label="在文件夹中显示"]')
    await until('document.querySelector("button[aria-label=在文件夹中显示]:enabled")')
    assert.deepEqual(revealed, [join(cwd, 'src/config.ts')])
    const getSplit = () => js<number>('document.querySelector(".editor-body.split .conversation").clientWidth')
    const width = await getSplit()
    await js('document.querySelector(".split-resizer").focus()')
    await press('ArrowLeft')
    assert.equal(await getSplit(), width - 16)
    await press('Home')
    assert.equal(await getSplit(), 400)
    await press('Enter')
    assert.equal(await getSplit(), width)
    await press('p', { ctrlKey: true })
    await input('client.ts', '.palette-input-row input')
    await until('document.querySelector("#palette-option-0")?.innerText.includes("client.ts")')
    await press('Enter')
    await until('document.querySelector(".file-content .hljs-keyword") && document.querySelector(".file-content")?.innerText.includes("timeoutMs")')
    await js('document.querySelector(".file-content").focus()')
    await press('f', { ctrlKey: true })
    await input('export const', '.file-find input')
    await until('document.querySelector(".file-find [role=status]")?.innerText === "1 / 2"')
    await press('F3')
    await until('document.querySelector(".file-find [role=status]")?.innerText === "2 / 2"')
    assert.equal(await js('Array.from(CSS.highlights.get("source-focus"))[0].toString()'), 'export const')
    await screenshot('split')
    await js('const selectedCode = getSelection(); selectedCode.removeAllRanges(); selectedCode.addRange(Array.from(CSS.highlights.get("source-focus"))[0].cloneRange())')
    await until('document.querySelector(".document-actions button")?.innerText.includes("引用选区")')
    await click('.document-actions button')
    await until('document.querySelector(".reference-list")?.innerText.includes("src/client.ts:5")')
    assert.equal(await js('document.querySelector(".reference-list span:last-child button").title'), 'export const')
    await click('[aria-label="移除引用 src/client.ts"]')
    await js('document.querySelector(".file-content").focus()')
    await press('g', { ctrlKey: true })
    await input(':450', '.file-find input')
    await until('document.querySelector(".source-gutter")?.textContent.includes("450")')
    assert.equal(await js('Array.from(CSS.highlights.get("source-focus"))[0].toString()'), '// 示例 427')
    await press('Escape')
    await until('!document.querySelector(".file-find") && !!document.querySelector(".file-content")')
    assert.equal(await js('CSS.highlights.has("source-focus")'), false)
    console.log('分屏调整、代码着色、跨词查找、CRLF 行号、选区引用及长文件跳行通过。')
    await click('[aria-label="关闭预览"]')
    await press('p', { ctrlKey: true })
    await input('示例.png', '.palette-input-row input')
    await until('document.querySelector("#palette-option-0")?.innerText.includes("示例.png")')
    await press('Enter')
    await until('document.querySelector(".document-view .image-stage canvas:not([hidden])")?.width === 180')
    await click('.document-actions button.primary')
    await until('document.querySelector(".image-thumb canvas:not([hidden])")')
    await click('[aria-label="预览待发送图片"]')
    await until('document.querySelector("dialog[open] .image-caption")?.innerText.includes("JPEG")')
    await click('[aria-label="关闭图片预览"]')
    await click('[aria-label="移除图片"]')
    await click('[aria-label="关闭预览"]')
    await js(`(() => {
      const data = new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob('${sample.toString('base64')}'), c => c.charCodeAt(0))], '附件.png', { type: 'image/png' }))
      document.querySelector('#prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })()`)
    await until('document.querySelector(".image-attachment")?.innerText.includes("附件.png")')
    assert.equal(await js('JSON.stringify(localStorage).includes("data:image")'), false)
    await input('/plan')
    await press('Enter')
    await until('document.querySelector(".planning-note")')
    await input('请先给出修改计划')
    await click('.send-button')
    await until('document.querySelector(".answer-options")')
    assert.equal(await js('document.querySelector(".interaction-card .primary").disabled'), true)
    assert.ok(['ask_user', 'submit_plan'].every(name => calls[0].tools.some(tool => tool.name === name)))
    await press('a', { ctrlKey: true, shiftKey: true })
    await press('1')
    await press('2')
    assert.equal(await js('document.querySelectorAll(".answer-options [aria-pressed=true]").length'), 2)
    await input('间隔先保持原值', '.interaction-card textarea')
    await screenshot('question')
    await press('Enter', { ctrlKey: true })
    await until('document.querySelector(".plan-review strong")')
    assert.match(JSON.stringify(calls[1].input.at(-1)), /重试次数.*等待间隔.*间隔先保持原值/)
    await click('.interaction-heading button')
    await until('document.querySelector(".plan-document strong")?.textContent.includes("3 次")')
    assert.equal(await js('!!document.querySelector(".plan-review")'), false)
    await screenshot('plan-review')
    await click('[aria-label="关闭预览"]')
    await click('.interaction-card footer button.primary')
    await until('document.querySelector(".turn-summary")')
    assert.equal(calls.length, 4)
    assert.match(JSON.stringify(calls[3].input.at(-1)), /用户已采用计划/)
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 1/)
    assert.ok(calls.every(call => !call.tools.some(tool => tool.name === 'write_file')))
    await until('document.querySelector(".plan-receipt summary")?.textContent.includes("已采用")')
    console.log('选项、自由回答、实时任务清单与结构化计划审阅通过。采用计划未放开只读限制。')
    await until('document.querySelector(".task-list .in_progress")?.textContent.includes("确认修改范围")')
    assert.equal(await js('document.querySelector(".task-list [role=status]").textContent'), '1 / 3 已完成')
    await screenshot('plan')
    await click('.task-list button')
    assert.equal(await js('!!document.querySelector(".task-list ol")'), false)
    assert.equal(calls[0].model, 'gpt-6.3-astra')
    assert.equal(calls[0].reasoning.effort, 'xhigh')
    assert.ok(!calls[0].tools.some(tool => tool.name === 'write_file'))
    assert.match(JSON.stringify(calls[0].input), /src\/config\.ts/)
    assert.match(JSON.stringify(calls[0].input), /"type":"input_image","image_url":"data:image\/jpeg;base64,\/9j\//)
    assert.doesNotMatch(await readFile(join(getConfigDir(), 'sessions', original + '.jsonl'), 'utf8'), /data:image\//)
    assert.equal(await js('!!document.querySelector(".image-attachment")'), false)
    console.log('项目图片预览、压缩、移除、粘贴和单次发送通过，会话记录与草稿不含图片数据。')
    await click('.turn-summary button[title*="填写草稿"]')
    assert.ok(await js('document.querySelector("#prompt").value.includes("计划")'))
    assert.equal(calls.length, 4)
    await click('.send-button')
    await until('document.querySelector(".permission-card")')
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 1/)
    await until('document.querySelector(".approval-line.add")?.textContent.includes("retries = 3")')
    assert.equal(await js('document.querySelectorAll(".approval-line.del").length'), 1)
    await screenshot('approval')
    await press('a', { ctrlKey: true, shiftKey: true })
    await until('document.activeElement.matches(".permission-card")')
    await press('Enter', { isComposing: true })
    assert.equal(calls.length, 5)
    await press('Enter')
    await until('document.querySelectorAll(".turn-summary").length === 2')
    assert.equal(calls.length, 6)
    assert.doesNotMatch(JSON.stringify(calls.slice(4)), /data:image\//)
    assert.ok(calls[4].tools.some(tool => tool.name === 'write_file'))
    assert.equal(calls[5].input.at(-1)?.type, 'function_call_output')
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 3/)
    await until('document.querySelector(".code-block .hljs-keyword")')
    await click('.code-toolbar button[aria-label="自动换行"]')
    await until('document.querySelector(".wrap-code")')
    await screenshot('conversation')
    await click('button[title="在项目中打开 src/client.ts:12"]')
    await until('CSS.highlights.has("source-line")')
    assert.match(await js<string>('Array.from(CSS.highlights.get("source-line"))[0].toString()'), /function request/)
    await click('[aria-label="关闭预览"]')
    console.log('文件补全、分屏、只读规划、逐次审批、工具回传和语法高亮均通过。')

    await click('.turn-file-list button')
    await until('document.querySelector(".review-toolbar")')
    await until('document.querySelector(".diff-view.unified .diff-row.remove")')
    assert.equal(await js('document.querySelectorAll(".diff-row.add").length'), 1)
    assert.match(await js<string>('document.querySelector(".diff-row.remove code").textContent'), /retries = 1/)
    assert.match(await js<string>('document.querySelector(".diff-row.add code").textContent'), /retries = 3/)
    await screenshot('review')
    await click('.document-actions button:last-child')
    await until('document.querySelector(".diff-view.split .diff-row .add")')
    assert.equal(await js('document.querySelectorAll(".diff-row .remove").length'), 1)
    await click('.diff-row .remove button[title="评论原文件第 1 行"]')
    await until('document.querySelector(".line-comment label")?.textContent.includes("config.ts:1")')
    await click('.line-comment button[type=button]')
    await click('.hunk-actions button')
    await until('document.querySelector(".review-confirm")')
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 3/)
    await click('.review-confirm .danger')
    await until('document.querySelector(".review-toolbar")?.innerText.includes("撤销上次回退")')
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 1/)
    await click('.review-toolbar button:nth-of-type(2)')
    await until('document.querySelector(".diff-view .add code")?.textContent.includes("retries = 3")')
    assert.match(await readFile(join(cwd, 'src/config.ts'), 'utf8'), /retries = 3/)
    console.log('按块回退与撤销回退均已核对临时目录中文件的实际内容。')
    await click('[aria-label="关闭预览"]')
    await press('f', { ctrlKey: true })
    await input('检查', '.chat-find input')
    await until('document.querySelector(".chat-find [role=status]")?.textContent.includes("1 / 2")')
    await press('F3')
    await until('document.querySelector(".chat-find [role=status]")?.textContent.includes("2 / 2")')
    await until('document.querySelector("mark")?.textContent === "检查"')
    await press('Escape')
    await until('!document.querySelector(".chat-find")')
    await until('((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 3)(document.querySelector(".messages"))', '查找结束后回到最新消息')
    await input('')
    await press('ArrowUp')
    assert.equal(await js('document.querySelector("#prompt").value.includes("按刚才的计划")'), true)

    win.setContentSize(780, 600)
    await until('innerWidth === 780')
    await click('.model-trigger')
    await screenshot('model-narrow')
    assert.equal(await js('document.querySelector(".model-picker").getBoundingClientRect().right <= innerWidth'), true)
    await input('terra', '.picker-search input')
    await click('#model-choice-0')
    await ready()
    await until('document.querySelector(".model-trigger")?.textContent.includes("gpt-6.1-terra")')
    assert.equal(await js('document.querySelectorAll(".messages .message.user").length'), 2)
    assert.equal(await js('document.querySelectorAll(".messages .turn-summary").length'), 2)
    assert.equal(await js('document.querySelector("#prompt").value.includes("按刚才的计划")'), true)
    assert.equal(calls.length, 6)
    assert.equal(controller.getSnapshot().sessionId, original)
    await input('测'.repeat(22000))
    await until('document.querySelector(".composer .inline-error")?.textContent.includes("64 KiB")')
    assert.equal(await js('document.querySelector(".send-button").disabled'), true)
    await input('')
    win.setContentSize(1280, 820)
    await until('innerWidth === 1280')
    await press(',', { ctrlKey: true })
    await until('document.querySelector(".model-form")')
    await screenshot('settings')
    await click('.settings-navigation button:nth-child(2)')
    await click('.theme-option.theme-dark')
    await until('document.documentElement.dataset.theme === "dark"')
    await click('[aria-label="关闭设置"]')
    await until('document.querySelector(".messages .turn-summary")')
    await screenshot('dark')
    await click('.turn-file-list button')
    await until('document.querySelector(".diff-row.add")')
    await screenshot('review-dark')
    await click('[aria-label="关闭预览"]')
    await until('document.querySelector(".session-list")?.innerText.includes("请先给出修改计划")', '会话列表显示任务标题')
    console.log('历史对话切换模型、长中文草稿、设置与深色主题通过。')
    await switchTo('deepseek-flash')
    assert.ok(controller.getSnapshot().capabilities.includes('imageInput'))
    await input('帮我确认重试次数')
    await click('.send-button')
    await until('document.querySelectorAll(".turn-summary").length === 3')
    assert.equal(chatCalls.length, 2)
    assert.equal(chatCalls[0].reasoning_effort, 'high')
    assert.equal(chatCalls[0].temperature, undefined)
    assert.deepEqual(chatCalls[0].thinking, { type: 'enabled' })
    assert.equal(chatCalls[1].messages.at(-2)?.reasoning_content, 'ds-tool-marker')
    assert.equal(chatCalls[1].messages.at(-1)?.role, 'tool')
    assert.match(JSON.stringify(chatCalls[1].messages.at(-1)?.content), /retries = 3/)
    await switchTo('glm-5.4')
    assert.ok(controller.getSnapshot().capabilities.includes('imageInput'))
    await input('复核数值')
    await click('.send-button')
    await until('document.querySelectorAll(".turn-summary").length === 4')
    assert.equal(chatCalls.length, 3)
    assert.deepEqual(chatCalls[2].thinking, { type: 'enabled', clear_thinking: false })
    assert.equal(chatCalls[2].reasoning_effort, 'max')
    assert.equal(chatCalls[2].tool_stream, true)
    assert.equal(chatCalls[2].temperature, 1)
    assert.doesNotMatch(JSON.stringify(chatCalls[2].messages), /ds-(?:tool|final)-marker/)
    await switchTo('deepseek-v4-pro')
    assert.ok(!controller.getSnapshot().capabilities.includes('imageInput'))
    assert.equal(await js('!!document.querySelector("[aria-label=添加图片]")'), false)
    await input('读取现有结论')
    await click('.send-button')
    await until('document.querySelectorAll(".turn-summary").length === 5')
    assert.equal(chatCalls.length, 4)
    assert.doesNotMatch(JSON.stringify(chatCalls[3].messages), /glm-only-marker|data:image\//)
    assert.ok(chatCalls[3].messages.some(message => message.reasoning_content === 'ds-final-marker'))
    assert.equal(controller.getSnapshot().sessionId, original)
    assert.equal(calls.length, 6)
    console.log('真实 SDK 对接本地 OpenAI、DeepSeek、智谱响应通过，不跨供应商回放历史推理。')
    assert.deepEqual(errors, [])
    console.log('本轮审阅、全文查找、上条请求恢复和窄窗口通过。截图已写入 desktop/dist/checks。')
  } finally {
    unsubscribe()
    removeRoutes()
    await controller.dispose()
    await services.dispose()
    win.destroy()
  }
}

app.whenReady().then(exercise).then(() => {
  server.close()
  app.exit(0)
}).catch(error => {
  console.error(error, errors)
  server.close()
  app.exit(1)
})
