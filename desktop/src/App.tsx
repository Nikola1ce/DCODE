// 桌面工作台：会话、资源管理器、源代码管理、审阅、用量与设置。
// 制作人：Moriarty_Dox
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import type { ConnectionPhase, DesktopEvent, Result } from '../shared/api.js'
import { MAX_PROMPT_BYTES } from '../shared/api.js'
import { composePrompt, previousDraft } from '../shared/prompt.js'
import { INITIAL_CHAT_STATE, reduceEvents } from './state.js'
import type { DesktopPreferences, ModelSettings, HistoryCursor, SessionHistory } from '../shared/services.js'
import { TerminalPanel } from './TerminalPanel.js'
import { prepareImage } from './prepareImage.js'
import { ImageAttachment } from './LocalImage.js'
import { WorktreeDialog } from './WorktreeDialog.js'
import { CommandPalette } from './CommandPalette.js'
import type { DesktopCommand } from './CommandPalette.js'
import { DocumentView, filePreview, referenceLabel, type ChatReference } from './DocumentView.js'
import type { DocumentPreview } from './DocumentView.js'
import { SourceControl } from './SourceControl.js'
import { FilesPanel, ProjectsPanel, ReviewPanel, ReviewEditor, SessionsPanel, UsagePanel } from './WorkspacePanels.js'
import { readWhenReady, unwrap, useDraft } from './serviceHooks.js'
import { Icon, DcodeMark } from './Icon.js'
import { ContextGauge, ModelPicker } from './ModelPicker.js'
import { activeModel, contextEstimate, EFFORT_NAMES, type PickerMode } from './modelChoices.js'
import { PromptInput } from './PromptInput.js'
import type { ModelSelection } from '../shared/services.js'
import { Markdown, OpenProjectLink } from './Markdown.js'
import type { ProjectLink } from './projectLinks.js'
import { Turn, UserPrompt } from './Turn.js'
import { Approval } from './Approval.js'
import { InteractionCard } from './InteractionCard.js'
import { CopyButton } from './CopyButton.js'
import { SettingsPage, SettingsNavigation } from './SettingsPage.js'
import type { SettingsSection } from './SettingsPage.js'
import { useWorkspaceLayout } from './useWorkspaceLayout.js'
import { useChatFind } from './useChatFind.js'

const PHASE_LABELS: Record<ConnectionPhase, string> = {
  disconnected: '未连接', starting: '连接中', ready: '就绪', running: '执行中',
  cancelling: '停止中', stopping: '关闭中', idle: '已空闲回收', recovering: '恢复会话中', failed: '连接失败',
}

export function App() {
  const [state, dispatch] = useReducer(reduceEvents, INITIAL_CHAT_STATE)
  const [panel, setPanel] = useState('sessions')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('models')
  const previousPanel = useRef('sessions')
  const layout = useWorkspaceLayout(state.snapshot.cwd)
  const [worktreeDialog, setWorktreeDialog] = useState<string | null>(null)
  const [palette, setPalette] = useState<'commands' | 'files' | null>(null)
  const [configuration, setConfiguration] = useState<ModelSettings | null>(null)
  const [picker, setPicker] = useState<PickerMode | null>(null)
  const [planningFor, setPlanningFor] = useState<string | null>(null)
  const [previewTab, setPreviewTab] = useState<{ document: DocumentPreview; identity: string; visible: boolean } | null>(null)
  const chatTab = useRef<HTMLButtonElement>(null)
  const [revision, setRevision] = useState(0)
  const [preferences, setPreferences] = useState<DesktopPreferences>({ theme: 'system', sendKey: 'enter', notifications: true, preventSleep: true,
    closeBehavior: 'ask', notifyPermission: true, notifyComplete: true, notifyError: true })
  const [history, setHistory] = useState<SessionHistory>({ messages: [], truncated: false })
  const [browsing, setBrowsing] = useState<{ session: string; page: SessionHistory; hit?: string; query?: string } | null>(null)
  const pageRequest = useRef(0)
  const [paging, setPaging] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const messages = useRef<HTMLElement>(null)
  const messageContent = useRef<HTMLDivElement>(null)
  const prompt = useRef<HTMLTextAreaElement>(null)
  const insertFile = useRef<() => void>(null)
  const followOutput = useRef(true)
  const beforeFind = useRef<{ identity: string; top: number; follow: boolean } | null>(null)
  const [showLatest, setShowLatest] = useState(false)
  const loadedHistory = useRef<string | null>(null)
  const { snapshot, turns } = state
  const { model, effort } = activeModel(configuration, snapshot)
  const projectName = snapshot.cwd?.split(/[\\/]/).filter(Boolean).at(-1) ?? '工作台'
  const finder = useChatFind(snapshot.sessionId)
  const historical = finder.hit ?? (browsing?.session === snapshot.sessionId ? browsing : null)
  const visibleHistory = historical?.page ?? history
  const identity = `${snapshot.cwd}:${snapshot.sessionId}`
  const supportsPlanning = snapshot.capabilities.includes('planOnly')
  const planOnly = planningFor === identity
  const preview = previewTab?.identity === identity ? previewTab.document : null
  const showingPreview = !!preview && !!previewTab?.visible
  const split = showingPreview && layout.wide && layout.split
  const reviewingPlan = split && !!preview?.markdown && snapshot.interaction?.kind === 'plan'
    && preview.text === snapshot.interaction.markdown && preview.title === snapshot.interaction.title
  const lastPrompt = turns.at(-1)?.prompt ?? history.messages.findLast(message => message.role === 'user' && !message.continued)?.text
  const restorable = previousDraft(lastPrompt)
  const currentIdentity = useRef(identity)
  currentIdentity.current = identity
  const openLink = useCallback(({ path, line }: ProjectLink) => {
    if (currentIdentity.current !== identity) return
    setPreviewTab({ document: { ...filePreview(path), revealLine: line }, identity, visible: true })
  }, [identity])
  function openDocument(document: DocumentPreview) {
    if (currentIdentity.current === identity) {
      setPreviewTab({ document, identity, visible: true })
      if (panel === 'settings') navigate('files')
    }
  }
  const [draft, setDraft] = useDraft(`chat:${snapshot.cwd ?? ''}:${snapshot.sessionId ?? ''}`)
  const [terminalSession, setTerminalSession] = useState<string | null>(null)
  const [terminalVisible, setTerminalVisible] = useState(false)
  function toggleTerminal() {
    if (terminalSession !== identity) { setTerminalSession(identity); setTerminalVisible(true) }
    else setTerminalVisible(visible => !visible)
  }
  const [picture, setPicture] = useState<{ identity: string; data: string; name: string } | null>(null)
  const imagePicker = useRef<HTMLInputElement>(null)
  const attachedImage = picture?.identity === identity ? picture : null
  const hasVision = snapshot.capabilities.includes('imageInput')
  const [readingImage, setReadingImage] = useState(false)
  async function attachImage(file?: File) {
    if (!file || readingImage || pending) return
    if (!hasVision || working) {
      setError(working ? '请等当前回合结束后再附图。' : '当前模型不支持图片，可切换至标有图片图标的模型。')
      return
    }
    setError(null)
    setReadingImage(true)
    try {
      const data = await prepareImage(file)
      if (currentIdentity.current === identity) {
        setPicture({ identity, data, name: file.name })
        focusPrompt()
      }
    } catch (reason) { if (currentIdentity.current === identity) setError(reason instanceof Error ? reason.message : '无法读取图片。') }
    finally { setReadingImage(false) }
  }
  const [savedRefs, saveRefs] = useDraft('refs:' + identity)
  const references: ChatReference[] = (() => {
    try {
      const values: unknown = JSON.parse(savedRefs)
      return Array.isArray(values) ? values.filter(ref => ref && typeof ref.path === 'string' && [ref.snippet, ref.comment, ref.source].every(field => field === undefined || typeof field === 'string')).slice(0, 16) : []
    } catch { return [] }
  })()
  function addReference(ref: ChatReference) {
    if (!ref.line && !ref.snippet && !ref.comment && references.some(item => item.path === ref.path && !item.line && !item.snippet && !item.comment)) return true
    const next = JSON.stringify([...references, ref])
    if (next.length > 32000 || references.length >= 16) {
      setError('引用内容过多，请缩短选区或移除已有引用。')
      showChat()
      return false
    }
    saveRefs(next)
    if (!ref.comment) { if (!split) showChat(); requestAnimationFrame(() => prompt.current?.focus()) }
    return true
  }
  const messageText = composePrompt(draft, references.map(ref => [referenceLabel(ref), ref.source, ref.snippet,
    ref.comment && '审阅意见：' + ref.comment].filter(Boolean).join('\n')), attachedImage?.name)
  const working = snapshot.phase === 'running' || snapshot.phase === 'cancelling'
  const connecting = ['starting', 'recovering', 'stopping'].includes(snapshot.phase)
  const workspaceReady = !!snapshot.cwd && !connecting && snapshot.phase !== 'disconnected'
  const estimate = contextEstimate(snapshot.contextUsage, messageText)
  const awaiting = !!snapshot.permissions.length || !!snapshot.interaction
  const attentionLabel = snapshot.interaction?.kind === 'question' ? '等待回答' : snapshot.interaction ? '计划待审阅' : '待授权操作'
  const empty = !historical && !turns.length && !history.messages.length && !historyLoading && !awaiting
  const sendKey = preferences.sendKey === 'enter' ? 'Enter' : 'Ctrl+Enter'
  // 先按 UTF-16 长度排除短消息，输入法每次更新时不重复编码整条草稿。
  const tooLarge = messageText.length > 32000 || (messageText.length * 3 > MAX_PROMPT_BYTES && new TextEncoder().encode(messageText).length > MAX_PROMPT_BYTES)
  const canSend = snapshot.phase === 'ready' && snapshot.hasApiKey && !pending && !historyLoading && !!messageText && !readingImage && (!attachedImage || hasVision) && !tooLarge && (!planOnly || supportsPlanning)
  const canFollow = !attachedImage && snapshot.phase === 'running' && !snapshot.followUp && !pending && !!messageText && !tooLarge
  const locked = working || connecting || !!pending

  function navigate(next: string) {
    if (next === 'sessions') showChat()
    if (next !== 'settings') previousPanel.current = next
    setPanel(next)
    layout.expand()
  }
  function showChat() {
    setPreviewTab(tab => tab?.visible ? { ...tab, visible: false } : tab)
  }
  function closePreview() {
    setPreviewTab(null)
    chatTab.current?.focus()
  }
  function leaveSettings() {
    setPanel(previousPanel.current)
    layout.expand()
  }
  function modelSettings() { setSettingsSection('models'); navigate('settings') }
  function latestMessage() {
    beforeFind.current = null
    finder.close()
    pageRequest.current++
    setPaging(false)
    setBrowsing(null)
    followOutput.current = true
    setShowLatest(false)
    messages.current?.scrollTo({ top: messages.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  function focusApproval() {
    if (!awaiting) return
    if (panel === 'settings') leaveSettings()
    if (!split) showChat()
    latestMessage()
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>('.interaction-card, .permission-card')
      card?.focus({ preventScroll: true })
      card?.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
  }
  function togglePlan() {
    if (locked || !snapshot.cwd || (!supportsPlanning && !planOnly)) return
    setPlanningFor(planOnly ? null : identity)
    focusPrompt()
  }
  function suggest(text: string) {
    const result = [draft.trimEnd(), text].filter(Boolean).join('\n\n')
    if (result.length > 32000) { setError('草稿空间不足，请先缩短输入。'); return }
    setDraft(result)
    focusPrompt()
  }
  function focusPrompt(mention = false) {
    if (panel === 'settings') leaveSettings()
    if (!split) showChat()
    requestAnimationFrame(() => {
      if (mention) insertFile.current?.()
      else prompt.current?.focus()
    })
  }
  function openPicker(mode: PickerMode) {
    if (!configuration || !snapshot.cwd) { modelSettings(); return }
    if (panel === 'settings') leaveSettings()
    if (!split) showChat()
    setPicker(mode)
  }
  function openFind() {
    if (!snapshot.sessionId) return
    if (!finder.active) beforeFind.current = { identity, top: messages.current?.scrollTop ?? 0, follow: followOutput.current }
    if (panel === 'settings') leaveSettings()
    if (!split) showChat()
    pageRequest.current++
    setPaging(false)
    finder.open()
  }
  function toggleSplit() {
    if (!preview || !layout.wide) return
    if (!showingPreview) setPreviewTab(tab => tab && { ...tab, visible: true })
    if (showingPreview || !layout.split) layout.toggleSplit()
  }
  async function selectModel(selection: ModelSelection) {
    if (locked || readingImage) return
    if (attachedImage && !configuration?.providers.find(source => source.id === selection.provider)?.models
      .find(item => item.value === selection.model)?.imageInput) {
      setError('草稿中有图片。请先移除图片，或选择支持图片的模型。')
      return
    }
    const result = await run('model', () => window.dcode.selectModel(selection))
    if (!result) return
    setConfiguration(result.settings)
    if (result.connectionError) setError(result.connectionError)
    else requestAnimationFrame(() => prompt.current?.focus())
  }

  useEffect(() => { setPreviewTab(null); setPicker(null) }, [identity])

  useEffect(() => {
    if (!window.dcode) { setError('请通过 Electron 启动桌面程序，而非直接打开 HTML。'); return }
    let active = true
    let frame = 0
    let receivedEvent = false
    const queue: DesktopEvent[] = []
    const flush = () => {
      frame = 0
      if (active) dispatch(queue.splice(0))
    }
    const unsubscribe = window.dcode.subscribe((event) => {
      if (event.type === 'preferences') { setPreferences(event.value); return }
      if (event.type === 'terminal_data' || event.type === 'terminal_exit') return
      receivedEvent = true
      queue.push(event)
      if (event.type === 'workspace_changed' || (event.type === 'stream' && ['turn_done', 'turn_error'].includes(event.message.type))) {
        setRevision((value) => value + 1)
      }
      if (event.type === 'workspace_watch_error') setError('文件监听已中断，可使用面板刷新按钮重新读取。')
      // 最小化窗口会暂停 rAF；达到上限立即消耗，避免隐藏窗口无限累积流式事件。
      if (queue.length >= 32) {
        cancelAnimationFrame(frame)
        flush()
      } else if (!frame) frame = requestAnimationFrame(flush)
    })
    void window.dcode.getSnapshot().then((result) => {
      if (!active || receivedEvent) return
      if (result.ok) dispatch([{ type: 'connection', snapshot: result.value }])
      else setError(`${result.error.code}：${result.error.message}`)
    }).catch(() => { if (active) setError('无法连接桌面主进程。') })
    return () => { active = false; unsubscribe(); cancelAnimationFrame(frame) }
  }, [])

  useEffect(() => {
    void unwrap(window.dcode.getSettings()).then(setPreferences).catch((reason: Error) => setError(reason.message))
    refreshConfiguration()
  }, [])

  function refreshConfiguration() {
    void unwrap(window.dcode.getModelSettings()).then(setConfiguration).catch((reason: Error) => setError(reason.message))
  }

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = preferences.theme === 'system' ? media.matches ? 'dark' : 'light' : preferences.theme }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [preferences.theme])

  useEffect(() => {
    if (loadedHistory.current === identity || !workspaceReady) return
    setHistory({ messages: [], truncated: false })
    const sessionId = snapshot.sessionId
    if (!sessionId) { setHistoryLoading(false); return }
    let active = true
    setHistoryLoading(true)
    void readWhenReady(() => unwrap(window.dcode.getSessionHistory(sessionId)), () => active).then((value) => {
      if (active) { loadedHistory.current = identity; setHistory(value) }
    }).catch((reason: Error) => { if (active) setError(reason.message) })
      .finally(() => { if (active) setHistoryLoading(false) })
    return () => { active = false }
  }, [identity, workspaceReady])

  useEffect(() => {
    if (!workspaceReady) return
    let active = true
    void readWhenReady(() => unwrap(window.dcode.watchWorkspace(true)), () => active)
      .catch((reason: Error) => { if (active) setError(reason.message) })
    const refresh = () => setRevision((value) => value + 1)
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [snapshot.cwd, workspaceReady])

  useEffect(() => { followOutput.current = true; setShowLatest(false) }, [identity])
  useEffect(() => {
    const element = messages.current
    const content = messageContent.current
    if (!element || !content) return
    // Markdown 延后渲染、展开工具详情和输入框增高都会改变可见区域。
    const observer = new ResizeObserver(() => {
      if (followOutput.current && element.clientHeight) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const element = messages.current
    if (element && !historical && followOutput.current) element.scrollTop = element.scrollHeight
  }, [turns, history, historical?.page, snapshot.permissions.length, snapshot.interaction?.hostCallId, showingPreview, panel])
  async function run<T>(key: string, operation: () => Promise<Result<T>>): Promise<T | undefined> {
    setPending(key)
    setError(null)
    try {
      const result = await operation()
      if (!result.ok) { setError(`${result.error.code}：${result.error.message}`); return undefined }
      return result.value
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '桌面连接暂时不可用，请检查连接后重试。')
      return undefined
    } finally {
      setPending(null)
    }
  }

  async function send(event?: FormEvent, mode: 'queue' | 'steer' = 'queue') {
    event?.preventDefault()
    if (!canSend && !canFollow) return
    followOutput.current = true
    setShowLatest(false)
    const result = await run('send', () => window.dcode.sendPrompt(messageText, canFollow && snapshot.activeRequestId ? { mode, requestId: snapshot.activeRequestId } : undefined, attachedImage?.data, !canFollow && planOnly ? true : undefined))
    if (result && currentIdentity.current === identity) {
      latestMessage(); setPicture(null); saveRefs(''); setDraft('')
      requestAnimationFrame(() => prompt.current?.focus())
    }
  }

  async function readPage(id: string, target?: string | HistoryCursor, query?: string) {
    beforeFind.current = null
    finder.close()
    const request = ++pageRequest.current
    setPaging(true)
    try {
      const page = await unwrap(window.dcode.getSessionHistory(id, target, query))
      if (pageRequest.current !== request) return
      followOutput.current = false
      setShowLatest(false)
      setBrowsing({ session: id, page, hit: typeof target === 'string' ? target : undefined, query })
    } catch (reason) {
      if (pageRequest.current === request) setError(reason instanceof Error ? reason.message : '读取历史失败。')
    } finally { if (pageRequest.current === request) setPaging(false) }
  }

  useLayoutEffect(() => {
    const saved = beforeFind.current
    if (!finder.active && saved) {
      beforeFind.current = null
      if (saved.identity === identity && messages.current) {
        followOutput.current = saved.follow
        setShowLatest(!saved.follow && !historical)
        messages.current.scrollTop = saved.follow ? messages.current.scrollHeight : saved.top
        return
      }
    }
    if (!historical || !messages.current) return
    followOutput.current = false
    setShowLatest(false)
    messages.current.scrollTop = 0
    messages.current.querySelector('mark')?.scrollIntoView({ block: 'center' })
  }, [historical?.page, finder.active, identity])

  async function selectSession(id: string | null, target?: string, query?: string) {
    beforeFind.current = null
    finder.close()
    pageRequest.current++
    setPaging(false)
    setBrowsing(null)
    showChat()
    if (panel === 'settings') navigate('sessions')
    if (!id || id !== snapshot.sessionId) {
      await unwrap(window.dcode.openSession(id))
      const next = await unwrap(window.dcode.getSnapshot())
      dispatch([{ type: 'connection', snapshot: next }])
      setRevision(value => value + 1)
    }
    if (id && target) await readPage(id, target, query)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || palette || picker || document.querySelector('dialog[open], [role="menu"]')) return
      const modifier = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (modifier && event.shiftKey && key === 'a' && awaiting) {
        event.preventDefault(); focusApproval(); return
      }
      if (modifier && event.shiftKey && key === 'l') { event.preventDefault(); togglePlan(); return }
      if (modifier && key === 'l' && snapshot.cwd) { event.preventDefault(); focusPrompt(); return }
      if (modifier && key === 'f' && snapshot.cwd) {
        event.preventDefault()
        if (!event.shiftKey) openFind()
        else {
          navigate('sessions')
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.session-search input')?.select())
        }
        return
      }
      if (finder.active && (event.key === 'F3' || modifier && !event.shiftKey && key === 'g')) {
        event.preventDefault(); finder.move(event.shiftKey ? -1 : 1); return
      }
      if (finder.active && event.key === 'Escape') { event.preventDefault(); finder.close(); focusPrompt(); return }
      if (modifier && key === ',') { event.preventDefault(); navigate('settings'); return }
      if (modifier && key === '/') { event.preventDefault(); setSettingsSection('shortcuts'); navigate('settings'); return }
      if (modifier && key === 'o') { event.preventDefault(); if (!locked) void run('choose', () => window.dcode.chooseWorkspace()); return }
      if (!modifier && event.altKey && key === 'm') { event.preventDefault(); openPicker('model'); return }
      if (modifier && event.shiftKey && key === 'm') { event.preventDefault(); openPicker('effort'); return }
      if (modifier && event.shiftKey && key === 'e') { event.preventDefault(); navigate('files'); return }
      if (modifier && event.shiftKey && key === 'b') { event.preventDefault(); toggleSplit(); return }
      if (modifier && event.altKey && key === 'b' && preview) {
        event.preventDefault(); setPreviewTab(tab => tab && { ...tab, visible: !tab.visible }); return
      }
      if (modifier && (event.code === 'Backquote' || key === 'j') && snapshot.sessionId) { event.preventDefault(); toggleTerminal(); return }
      if (modifier && key === 'b') { event.preventDefault(); layout.toggle(); return }
      if (modifier && (key === 'k' || key === 'p')) {
        event.preventDefault(); setPalette(key === 'p' && !event.shiftKey ? 'files' : 'commands'); return
      }
      if (modifier && key === 'n') {
        event.preventDefault()
        if (snapshot.cwd && !locked) void run('new-session', async () => { await selectSession(null); return { ok: true, value: undefined } })
        return
      }
      if (modifier && event.shiftKey && (key === 'r' || key === 'g')) { event.preventDefault(); navigate('review'); return }
      const step = event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key) ? (event.key === 'ArrowUp' ? -1 : 1)
        : modifier && event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0
      const ordinal = modifier && !event.shiftKey && /^[1-9]$/.test(key) ? Number(key) : 0
      if ((step || ordinal) && snapshot.cwd && !locked) {
        event.preventDefault()
        void run('switch-session', async () => {
          const listing = await unwrap(window.dcode.listSessions(false))
          const index = listing.sessions.findIndex((session) => session.id === snapshot.sessionId)
          const next = listing.sessions[ordinal ? ordinal - 1 : (index + step + listing.sessions.length) % listing.sessions.length]
          if (next) await selectSession(next.id)
          return { ok: true, value: undefined }
        })
        return
      }
      if (event.key === 'Escape' && panel === 'settings') { event.preventDefault(); leaveSettings(); return }
      if (event.key === 'Escape' && showingPreview) { event.preventDefault(); closePreview(); return }
      if (event.key === 'Escape' && awaiting) { event.preventDefault(); focusApproval(); return }
      if (event.key === 'Escape' && snapshot.phase === 'running' && !pending) {
        event.preventDefault()
        void run('cancel', () => window.dcode.cancelTurn())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [snapshot.phase, awaiting, snapshot.cwd, snapshot.sessionId, planOnly, supportsPlanning, pending, palette, picker, configuration, showingPreview, locked, panel, terminalSession, identity, finder.active, finder.count, finder.index, preview, layout.wide, layout.split])

  function forkButton(target?: string) {
    if (!target || !snapshot.sessionId) return null
    return <button className="message-fork" disabled={locked} onClick={() => void run('fork', async () => {
      const child = await unwrap(window.dcode.forkSession(snapshot.sessionId!, target))
      await selectSession(child)
      navigate('sessions')
      return { ok: true, value: child }
    })}>从这里分叉</button>
  }

  const commands: DesktopCommand[] = [
    { id: 'model', label: '切换模型', shortcut: 'Alt+M', run: () => openPicker('model') },
    { id: 'find', label: '在当前会话中查找', shortcut: 'Ctrl+F', disabled: !snapshot.sessionId, run: openFind },
    { id: 'split', label: '切换对话与文件分屏', shortcut: 'Ctrl+Shift+B', disabled: !preview || !layout.wide, run: toggleSplit },
    { id: 'approval', label: '查看' + attentionLabel, shortcut: 'Ctrl+Shift+A', disabled: !awaiting, run: focusApproval },
    { id: 'plan', label: planOnly ? '退出只读规划，恢复逐次审批' : '开启只读规划', shortcut: 'Ctrl+Shift+L', disabled: locked || !snapshot.cwd || (!supportsPlanning && !planOnly), run: togglePlan },
    { id: 'effort', label: '调整推理强度', shortcut: 'Ctrl+Shift+M', disabled: !snapshot.cwd || !model?.efforts.length, run: () => openPicker('effort') },
    { id: 'context', label: '查看上下文用量与窗口', disabled: !snapshot.cwd, run: () => openPicker('context') },
    { id: 'focus', label: '聚焦消息输入框', shortcut: 'Ctrl+L', disabled: !snapshot.cwd, run: () => focusPrompt() },
    { id: 'mention', label: '引用项目文件', shortcut: '@', disabled: !snapshot.cwd, run: () => focusPrompt(true) },
    { id: 'terminal', label: '显示或隐藏项目终端', shortcut: 'Ctrl+`', disabled: !snapshot.sessionId, run: toggleTerminal },
    { id: 'manage-worktrees', label: '管理并行工作树', disabled: !snapshot.cwd || locked, run: () => setWorktreeDialog(snapshot.cwd) },
    { id: 'worktree', label: '从当前提交新建并行工作树窗口', disabled: !snapshot.cwd || connecting,
      run: async () => { await unwrap(window.dcode.openWorktree()) } },
    { id: 'rules', label: '查看本次会话加载的规则文件', disabled: !snapshot.cwd, run: () => openDocument({ title: '会话规则', text: snapshot.memorySources?.join('\n') || '当前会话没有报告已加载的规则文件。' }) },
    { id: 'project', label: '打开项目文件夹', shortcut: 'Ctrl+O', run: async () => { await unwrap(window.dcode.chooseWorkspace()) }, disabled: locked },
    { id: 'new', label: '新建会话', shortcut: 'Ctrl+N', run: () => selectSession(null), disabled: locked || !snapshot.cwd },
    { id: 'reconnect', label: '重新连接当前会话', run: async () => { await unwrap(window.dcode.reconnect()) }, disabled: locked || !snapshot.cwd },
    { id: 'cancel', label: '停止当前回合', shortcut: 'Esc', run: async () => { await unwrap(window.dcode.cancelTurn()) }, disabled: snapshot.phase !== 'running' },
    ...([['sessions', '查看会话'], ['files', '资源管理器'], ['git', '源代码管理'], ['review', '文件审阅'], ['usage', '会话用量'], ['settings', '设置 / 供应商 / 模型 / 推理强度']] as const)
      .map(([id, label]) => ({ id, label, run: () => navigate(id) })),
    { id: 'sidebar', label: '展开 / 收起侧栏', shortcut: 'Ctrl+B', run: layout.toggle },
  ]

  return (
    <div className={`workspace-shell ${layout.collapsed ? 'sidebar-collapsed' : ''} ${layout.dragging ? 'resizing' : ''}`} style={{ '--sidebar-width': `${layout.width}px` } as CSSProperties}>
      <header className="app-toolbar">
        <div className="brand"><DcodeMark size={24} /><strong>DCODE</strong></div>
        <button className="command-trigger" aria-label="打开命令面板" onClick={() => setPalette('commands')}><Icon name="search" size={15} /><span>搜索命令或快速操作</span><kbd>Ctrl K</kbd></button>
        <div className="toolbar-actions"><button className="icon-button" aria-label="切换侧栏" aria-expanded={!layout.collapsed} title="切换侧栏 Ctrl+B" onClick={layout.toggle}><Icon name="sidebar" /></button></div>
      </header>
      {picker && configuration && <ModelPicker key={picker} mode={picker} snapshot={snapshot} estimate={estimate} settings={configuration}
        hasHistory={!!(turns.length || history.messages.length)}
        locked={locked || readingImage} close={() => setPicker(null)} manage={modelSettings} choose={value => void selectModel(value)} />}
      {worktreeDialog && worktreeDialog === snapshot.cwd && <WorktreeDialog close={() => setWorktreeDialog(null)} />}
      {palette && <CommandPalette key={`${palette}:${snapshot.cwd}`} mode={palette} commands={commands} cwd={snapshot.cwd} close={() => setPalette(null)} open={openDocument} />}
      <nav className="activity-bar" aria-label="工作台导航">
        {([['projects', '最近项目', 'projects'], ['sessions', '对话', 'chat'], ['files', '资源管理器', 'files'], ['git', '源代码管理', 'git'], ['review', '文件审阅', 'review'], ['usage', '会话用量', 'usage'], ['settings', '设置', 'settings']] as const).map(([id, label, icon]) =>
          <button key={id} aria-label={label} aria-pressed={panel === id} className={panel === id ? 'active' : ''} onClick={() => navigate(id)}><Icon name={icon} size={21} /><span className="nav-tooltip">{label}</span></button>)}
      </nav>
      <aside className="sidebar">
        <div className="project-switcher"><button className="project-name" title={snapshot.cwd ?? '选择项目文件夹'} disabled={locked}
          onClick={() => void run('choose', () => window.dcode.chooseWorkspace())}><Icon name="projects" size={17} /><span className="truncate">{snapshot.cwd?.split(/[\\/]/).filter(Boolean).at(-1) ?? '打开项目'}</span><Icon name="chevron" size={14} /></button>
          {snapshot.cwd && <button className="icon-button" title={snapshot.phase === 'idle' ? '唤醒内核' : '重新连接'} aria-label="重新连接" disabled={locked}
            onClick={() => void run('reconnect', () => window.dcode.reconnect())}><Icon name="refresh" size={16} className={connecting ? 'spin' : ''} /></button>}</div>
        <div className="panel-content" key={snapshot.cwd}>
          {panel === 'settings' ? <SettingsNavigation section={settingsSection} select={setSettingsSection} />
            : panel === 'projects' || !snapshot.cwd ? <ProjectsPanel locked={locked} revision={revision} />
            : connecting ? <div className="loading-skeleton" aria-label="正在连接项目"><i /><i /><i /></div>
            : panel === 'git' ? <SourceControl manageWorktrees={() => setWorktreeDialog(snapshot.cwd)} cwd={snapshot.cwd} revision={revision} locked={locked} open={openDocument} />
            : panel === 'files' ? <FilesPanel revision={revision} open={openDocument} selectedPath={showingPreview ? preview?.filePath : undefined} search={() => setPalette('files')} />
            : panel === 'review' && snapshot.sessionId ? <ReviewPanel key={snapshot.sessionId} sessionId={snapshot.sessionId} revision={revision} open={openDocument} />
            : panel === 'usage' && snapshot.sessionId ? <UsagePanel sessionId={snapshot.sessionId} revision={revision} />
            : <SessionsPanel revision={revision} locked={locked} sessionId={snapshot.sessionId} select={selectSession} />}
        </div>
        <div className="sidebar-bottom muted small" title={snapshot.cwd ?? ''}><Icon name="projects" size={13} /><span className="truncate">{snapshot.cwd ?? '打开项目以开始'}</span></div>
        <div className="sidebar-resizer" role="separator" aria-label="调整侧栏宽度" aria-orientation="vertical" aria-valuemin={240} aria-valuemax={420} aria-valuenow={layout.width} tabIndex={layout.collapsed ? -1 : 0} {...layout.separator}
          onKeyDown={(event) => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); layout.resize(layout.width + (event.key === 'ArrowLeft' ? -16 : 16)) } }} />
      </aside>

      <main className="main-area">
        {panel === 'settings' && <SettingsPage section={settingsSection} locked={locked} saved={refreshConfiguration} preferences={preferences} update={async (patch) => setPreferences(await unwrap(window.dcode.updateSettings(patch)))} close={leaveSettings} />}
        <div className="editor-surface" hidden={panel === 'settings'}>
        <div className="editor-tabs" role="group" aria-label="工作区标签">
          <button ref={chatTab} aria-pressed={!showingPreview} className={'chat-tab' + (!showingPreview ? ' active' : '')} onClick={showChat}>
            <Icon name="chat" size={16} /><span className="truncate">{!snapshot.cwd ? '开始使用' : empty ? '新会话' : '项目对话'}{showingPreview && references.length ? ` · ${references.length} 条引用` : ''}{awaiting ? ' · ' + attentionLabel : ''}</span>
          </button>
          {preview && <div className={`editor-tab ${showingPreview ? 'active' : ''}`}><button className="preview-trigger" title={preview.title} aria-pressed={showingPreview}
            onClick={() => setPreviewTab(tab => tab && { ...tab, visible: true })}><Icon name={preview.diff ? 'git' : preview.review ? 'review' : 'files'} size={14} /><span className="truncate">{preview.filePath?.split('/').at(-1) ?? preview.title}</span></button>
            <button className="icon-button" title="关闭预览" aria-label="关闭预览" onClick={closePreview}><Icon name="close" size={14} /></button></div>}
          <div className="tab-actions">
            {awaiting && <button className="icon-button pending-approval" aria-label={'查看' + attentionLabel} title={'查看' + attentionLabel + ' Ctrl+Shift+A'} onClick={focusApproval}><Icon name={snapshot.interaction ? 'chat' : 'shield'} size={17} /></button>}
            {snapshot.sessionId && <button className="icon-button" title="查找当前会话 Ctrl+F" aria-label="查找会话内容" aria-pressed={finder.active} onClick={() => finder.active ? finder.close() : openFind()}><Icon name="search" size={16} /></button>}
            {preview && <button className="icon-button" title={layout.wide ? '切换分屏 Ctrl+Shift+B' : '加宽窗口或收起侧栏后可分屏'} disabled={!layout.wide} aria-label="切换分屏" aria-pressed={split} onClick={toggleSplit}><Icon name="split" size={16} /></button>}
            <button className="icon-button" title="项目终端 Ctrl+`" aria-label="项目终端" disabled={!snapshot.sessionId} aria-pressed={terminalSession === identity && terminalVisible} onClick={toggleTerminal}><Icon name="terminal" size={17} /></button>
          <button className="new-conversation icon-button" aria-label="新建项目对话" title="新建会话 Ctrl+N" disabled={locked || !snapshot.cwd} onClick={() => void run('new-session', async () => { await selectSession(null); return { ok: true, value: undefined } })}><Icon name="plus" size={17} /></button></div>
        </div>
        <OpenProjectLink.Provider value={snapshot.cwd ? openLink : null}>
        <div ref={layout.body} className={'editor-body' + (split ? ' split' : '')}
          style={split ? { '--chat-width': layout.chatWidth + 'px' } as CSSProperties : undefined}>
        {split && <div role="separator" aria-label="调整对话与预览宽度" aria-orientation="vertical" tabIndex={0}
          title="拖动或按左右键调整宽度，双击或按 Enter 恢复等宽" className="split-resizer" {...layout.divider} />}
        {preview && <div className="preview-surface" hidden={!showingPreview}>{preview.review ? <ReviewEditor addReference={addReference} key={preview.review.checkpointId} {...preview.review} locked={locked} revision={revision} />
          : <DocumentView addReference={addReference} key={preview.title} document={preview} revision={revision}
              attach={file => { if (!split) showChat(); void attachImage(file) }}
              attachDisabled={!hasVision ? '当前模型不支持图片' : locked || readingImage ? '请稍后附图' : undefined} />}</div>}
        <div className={'conversation' + (empty ? ' is-new' : '')} hidden={showingPreview && !split}>
        {finder.bar}
        <div className="notices">
          {historical && !finder.hit && <div className="notice history-hit"><span>{historical.hit ? '搜索命中 · ' + (historical.query ?? '') : '正在浏览会话历史'}</span><button onClick={latestMessage}>返回最新对话</button></div>}
          {error && <div className="notice error" role="alert"><Icon name="info" size={16} /><span>{error}</span><button className="icon-button" aria-label="关闭提示" onClick={() => setError(null)}><Icon name="close" size={14} /></button></div>}
          {snapshot.error && <div className="notice error" role="alert"><strong>{snapshot.error.code}</strong>：{snapshot.error.message}
            {snapshot.phase === 'ready' && ' 会话进程已重新连接，请检查上一轮后手动继续。'}
          </div>}
          {snapshot.compatibilityWarning && <div className="notice">{snapshot.compatibilityWarning.code}：{snapshot.compatibilityWarning.message}</div>}
          {snapshot.phase === 'ready' && !snapshot.hasApiKey && <div className="notice"><Icon name="bolt" size={16} /><span>连接模型后即可发送消息</span><button onClick={modelSettings}>配置连接<Icon name="right" size={14} /></button></div>}
        </div>

        <section className="messages" aria-label="对话消息" ref={messages} onScroll={(event) => {
          const element = event.currentTarget
          const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80
          if (historical) return
          followOutput.current = nearBottom
          setShowLatest(!nearBottom)
        }}>
          <div ref={messageContent} className="message-content">
          {historyLoading && <div className="loading-skeleton" aria-label="正在加载会话历史"><i /><i /><i /></div>}
          {!historical && turns.length >= 40 && <button className="history-page" disabled={paging} onClick={() => void readPage(snapshot.sessionId!)}>浏览已保存记录</button>}
          {visibleHistory.before && <button className="history-page" disabled={paging} onClick={() => void readPage(snapshot.sessionId!, visibleHistory.before!)}>上一页 · 更早的记录</button>}
          {visibleHistory.messages.map(message => {
            const range = message.highlight
            const content = range ? <>{message.text.slice(0, range[0])}<mark>{message.text.slice(range[0], range[1])}</mark>{message.text.slice(range[1])}</> : message.text
            return message.tool ? <details open={range ? true : undefined} className={'tool-card history-tool' + (message.failed ? ' failed' : '')} key={message.id + ':' + message.offset}>
              <summary><Icon name="terminal" size={16} />{message.role === 'tool' ? '工具结果 · ' : ''}{message.tool}{message.continued && ' · 分段'}</summary><pre>{content}</pre>{message.role === 'assistant' && forkButton(message.id)}</details>
              : <div key={message.id + ':' + message.offset} className={'message ' + message.role}><div className="message-label">{message.role === 'user' ? '你' : <><DcodeMark size={19} />DCODE</>}{message.continued && ' · 分段'}{forkButton(message.id)}<CopyButton text={message.text} label="复制消息" compact /></div>
                {range ? <p className="preserve">{content}</p> : message.role === 'user' ? <UserPrompt text={message.text} /> : <Markdown text={message.text} />}</div>
          })}
          {visibleHistory.after && <button className="history-page" disabled={paging} onClick={() => void readPage(snapshot.sessionId!, visibleHistory.after!)}>下一页 · 更新的记录</button>}
          {!historical && turns.map(turn => <Turn key={turn.requestId} turn={turn} fork={forkButton} suggest={suggest}
            waiting={awaiting && turn.requestId === snapshot.activeRequestId ? attentionLabel : undefined}
            canImplement={turn === turns.at(-1) && !locked && !draft && !references.length && !attachedImage}
            implement={() => { setPlanningFor(null); suggest('请按刚才的计划逐步实施，完成后运行相关验证。') }}
            usage={() => navigate('usage')} reviewAll={() => navigate('review')} review={(path, checkpointId) => {
              if (snapshot.sessionId) openDocument({ title: path + ' · 审阅', text: '', review: { sessionId: snapshot.sessionId, checkpointId } })
            }} />)}
          {snapshot.interaction && <InteractionCard card={snapshot.interaction} key={snapshot.interaction.hostCallId}
            sideBySide={reviewingPlan} openPlan={(title, text) => reviewingPlan ? showChat() : openDocument({ title, text, markdown: true })}
            disabled={!!pending || snapshot.phase !== 'running'}
            respond={reply => { const { hostCallId } = snapshot.interaction!; void run(hostCallId, () => window.dcode.respondInteraction(hostCallId, reply)) }} />}
          {snapshot.permissions.map(card => <Approval key={card.permissionId} request={card.request}
            disabled={!!pending || snapshot.phase !== 'running'}
            decide={choice => void run(card.permissionId, () => window.dcode.respondPermission(card.permissionId, choice))} />)}
          </div>
        </section>
        <div className="scroll-control">{showLatest && <button className="jump-latest" onClick={latestMessage}><Icon name="down" size={15} />最新消息</button>}</div>

        {empty && <div className="welcome">
          <DcodeMark size={44} />
          <h2>{snapshot.cwd ? '今天想完成什么？' : '打开项目，开始编程'}</h2>
          {snapshot.cwd ? <span className="welcome-project" title={snapshot.cwd}><Icon name="projects" size={15} /><span className="truncate">{projectName}</span></span>
            : <><p>选择本地文件夹，和 DCODE 一起读代码、排查问题、审阅改动。</p>
              <div className="setup-guide"><button className="primary" disabled={locked} onClick={() => void run('choose', () => window.dcode.chooseWorkspace())}><Icon name="projects" size={17} />打开项目文件夹</button>
                <button className="text-button" onClick={modelSettings}><Icon name="settings" size={16} />{configuration?.providers.find(item => item.id === configuration.provider)?.hasApiKey ? '管理模型连接' : '配置模型连接'}</button>
              </div></>}
        </div>}
        <form className="composer" hidden={!snapshot.cwd} onSubmit={event => void send(event)}
          onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
          onDrop={event => {
            if (!event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            const file = event.dataTransfer.files[0]
            if (event.dataTransfer.files.length === 1 && file?.type.startsWith('image/')) void attachImage(file)
            else setError('一次可拖入一张图片。引用项目文件请在输入框中键入 @。')
          }}>
          <label className="sr-only" htmlFor="prompt">给 DCODE 的消息</label>
          <div className={`composer-box ${working ? 'is-working' : ''}`}>
          {planOnly && <div className="planning-note" role="status"><Icon name="review" size={15} />
            <span>{supportsPlanning ? '只读规划 · 仅阅读和检索，不执行写入或命令' : '当前内核不支持只读规划，本条消息无法发送'}</span>
            <button type="button" disabled={locked} onClick={togglePlan}>退出规划</button></div>}
          {readingImage && <div className="pending-follow" role="status">正在处理图片…</div>}
          {attachedImage && <ImageAttachment name={attachedImage.name} data={attachedImage.data} remove={() => setPicture(null)} disabled={!!pending || readingImage} />}
          {snapshot.followUp && <div className="pending-follow"><span className="truncate" title={snapshot.followUp.text}>{({ queue: '下轮待发', steer: '等待下一步采用', unsent: '未发送' })[snapshot.followUp.mode]} · {snapshot.followUp.text}</span>
            {snapshot.followUp.mode !== 'steer' && <button type="button" disabled={!!pending} onClick={async () => {
              const item = snapshot.followUp!
              const next = [draft, item.text].filter(Boolean).join('\n\n')
              if (next.length > 32000) { setError('草稿空间不足，请先缩短输入。'); return }
              if (await run('withdraw', () => window.dcode.sendPrompt('撤回', { mode: 'withdraw', requestId: item.requestId }))) setDraft(next)
            }}>取回草稿</button>}</div>}
          {!!references.length && <div className="reference-list" aria-label="待发送引用">{references.map((ref, index) => <span key={index}>
            <button type="button" title={ref.comment || ref.snippet || ref.path} onClick={() => openDocument(ref.comment
              ? { title: referenceLabel(ref), text: [ref.source, ref.snippet, ref.comment].filter(Boolean).join('\n\n') }
              : { ...filePreview(ref.path), revealLine: ref.line })}>{ref.comment ? '评论 · ' : ''}{referenceLabel(ref)}</button>
            <button type="button" aria-label={'移除引用 ' + ref.path} onClick={() => saveRefs(JSON.stringify(references.filter((_, i) => i !== index)))}>×</button></span>)}</div>}
          <PromptInput key={identity} prompt={prompt} mention={insertFile} commands={commands} draft={draft} change={setDraft} disabled={pending === 'send' || pending === 'withdraw'}
            restore={!references.length && !attachedImage && !working ? restorable : undefined}
            modEnter={preferences.sendKey === 'mod-enter'} working={working} report={setError} submit={() => void send()}
            attach={file => void attachImage(file)} reference={path => addReference({ path })} />
          <div className="composer-actions">
            <button type="button" className="icon-button" title="引用项目文件 @" aria-label="引用项目文件" onClick={() => focusPrompt(true)}><Icon name="at" size={18} /></button>
            {hasVision && <><input type="file" ref={imagePicker} hidden accept="image/png,image/jpeg,image/webp" onChange={event => { void attachImage(event.target.files?.[0]); event.target.value = '' }} />
              <button type="button" className="icon-button" title="添加图片，也可粘贴或拖入" aria-label="添加图片" disabled={locked || readingImage} onClick={() => imagePicker.current?.click()}><Icon name="image" size={18} /></button></>}
            <div className="composer-divider" />
            <button type="button" className="model-trigger" data-picker="model" aria-haspopup="dialog" title="切换模型 Alt+M"
              onClick={() => openPicker('model')}><span className="truncate">{pending === 'model' ? '切换中…' : snapshot.model ?? configuration?.model ?? '配置模型'}</span><Icon name="chevron" size={13} /></button>
            {effort && <button type="button" className="effort-trigger" title={'推理强度 · ' + effort + ' Ctrl+Shift+M'} data-picker="effort" aria-haspopup="dialog"
              onClick={() => openPicker('effort')}><Icon name="effort" size={16} />{EFFORT_NAMES[effort]}<Icon name="chevron" size={13} /></button>}
            <span className="action-space" />
            <ContextGauge estimate={estimate} disabled={!configuration} open={() => openPicker('context')} />
            {snapshot.phase === 'running' && <><button className="follow-action" type="submit" disabled={!canFollow}>排到下轮</button>
              {snapshot.capabilities.includes('steer') && <button className="follow-action" type="button" disabled={!canFollow} onClick={() => void send(undefined, 'steer')}>补充本轮</button>}</>}
            {working ? <button type="button" className="stop-button" aria-label="停止回合" title="停止回合 Esc" disabled={!!pending || snapshot.phase === 'cancelling'}
              onClick={() => void run('cancel', () => window.dcode.cancelTurn())}><Icon name={snapshot.phase === 'cancelling' ? 'refresh' : 'stop'} size={17} className={snapshot.phase === 'cancelling' ? 'spin' : ''} /></button>
              : <button type="submit" className="primary send-button" aria-label="发送消息" title={!snapshot.cwd ? '请先打开项目' : !snapshot.hasApiKey ? '请先配置模型连接' : sendKey + ' 发送'} disabled={!canSend}><Icon name="arrow" size={19} /></button>}
          </div></div>
          {tooLarge && <p className="inline-error" role="alert">消息和引用合计不能超过 32,000 个字符或 64 KiB，请缩短正文或移除部分引用。</p>}
          {empty && !draft && !references.length && !attachedImage ? <div className="suggestions">{([
            ['files', '了解项目', '请梳理这个项目的目录结构、技术栈和核心模块，并说明如何运行。'],
            ['terminal', '排查问题', '请先检查项目结构和现有测试，帮我排查当前可能存在的问题。'],
            ['git', '审阅改动', '请审阅当前 Git 更改，检查潜在问题并给出修改建议。'],
          ] as const).map(([icon, title, text]) => <button type="button" key={title} onClick={() => suggest(text)}><Icon name={icon} size={15} />{title}</button>)}</div>
            : <div className="composer-footnote"><span>{working && !snapshot.followUp ? '可继续输入补充要求' : '@ 引用文件　/ 快捷命令'}</span><span>{sendKey} {working ? '排队' : '发送'} · Shift+Enter 换行</span></div>}
        </form>
        </div>
        </div>
        </OpenProjectLink.Provider>
        </div>
        {terminalSession === identity && snapshot.sessionId && <TerminalPanel visible={terminalVisible} hide={() => setTerminalVisible(false)} session={snapshot.sessionId} close={() => setTerminalSession(null)} quote={value => {
          if (value.length + draft.length > 31998) { setError('选中输出过长，请缩短选区。'); return }
          navigate('sessions'); setDraft([draft, value].filter(Boolean).join('\n\n')); requestAnimationFrame(() => prompt.current?.focus())
        }} />}
        <footer className="statusbar"><span role="status"><i className={`connection-dot ${snapshot.phase}`} />{awaiting ? attentionLabel : PHASE_LABELS[snapshot.phase]}</span>
          {snapshot.permissionMode === 'default' && (supportsPlanning || planOnly
            ? <button className="plan-toggle" disabled={locked} aria-pressed={planOnly} title="切换只读规划 Ctrl+Shift+L" onClick={togglePlan}>
                <Icon name={planOnly ? 'review' : 'shield'} size={14} />{planOnly ? '只读规划' : '逐次审批'}<Icon name="chevron" size={13} /></button>
            : <span title="文件写入与命令执行需授权"><Icon name="shield" size={13} />逐次审批</span>)}
          {snapshot.sessionId && <button onClick={() => navigate('usage')}><Icon name="usage" size={14} />用量</button>}
        </footer>
      </main>
    </div>
  )
}
