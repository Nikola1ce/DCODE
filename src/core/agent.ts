// Agent 主循环。
// 这是 DCODE 的“大脑”：维护对话状态，驱动“流式生成 → 执行工具 → 回填结果 → 再生成”的循环，
// 直到模型不再发起工具调用为止。采用回调式接口（TurnHandlers），便于：
//   - 在 Ink UI 中把增量更新映射到 React 状态；
//   - 在无头(-p)模式下直接打印到标准输出。
// 同时负责：上下文超限时自动压缩、用量与成本累计、会话持久化、用户中断处理。
// 制作人：Moriarty_Dox

import type { DCodeConfig, PermissionMode } from '../config.js'
import { createLLMClient } from '../providers/factory.js'
import type { LLMClient, ProviderId } from '../providers/types.js'
import type { DeepSeekUsage, UsageTotals } from '../deepseek/pricing.js'
import { accumulateUsage, emptyUsageTotals } from '../deepseek/pricing.js'
import { buildSystemPrompt } from './systemPrompt.js'
import { compactMessages } from './compact.js'
import { estimateRequestTokens } from './contextUsage.js'
import { getAvailableTools, toOpenAITools } from '../tools/index.js'
import type { SkillDefinition } from './skills.js'
import { loadSkillByName } from './skills.js'
import {
  addExtraDir,
  clearExtraDirs,
  loadExtraDirs,
  removeExtraDir,
  type AddDirResult,
} from './workspaceDirs.js'
import { randomUUID } from 'node:crypto'
import { withSessionMessageIds, type SessionRecorder } from './session.js'
import { rewindSession, type RewindMode, type SessionRewindResult } from './sessionActions.js'
import { AgentRunner } from './agentRunner.js'
import type { AgentRunEvent, DeepMessage, PermissionDecision, PermissionRequest, TodoItem, ToolDefinition, ToolResult } from './types.js'

/**
 * 单轮对话的回调集合。
 * 上层（UI 或无头执行器）实现这些回调以接收增量更新并提供权限决策。
 */
export interface TurnHandlers {
  image?: string
  takeSteering?: () => string | undefined
  // 思维链增量（reasoner 模型）。
  onReasoning?: (delta: string) => void
  // 正文文本增量。
  onText?: (delta: string) => void
  // 一条 assistant 消息完成（含可能的工具调用）。
  onAssistantDone?: (message: DeepMessage) => void
  // 某次工具调用开始。
  onToolStart?: (info: { id: string; name: string; summary: string }) => void
  // 工具执行的实时进度输出。
  onToolProgress?: (info: { id: string; text: string }) => void
  // 某次工具调用结束。
  onToolEnd?: (info: { id: string; name: string; result: ToolResult }) => void
  // 一次 API 用量与本次成本。
  onUsage?: (usage: DeepSeekUsage, costUsd: number) => void
  // 即将进行上下文压缩。
  onCompacting?: () => void
  // 结构化运行事件（新增，可选；旧 UI/headless 不实现也不受影响）。
  onEvent?: (event: AgentRunEvent) => void
  // 请求用户授权（必填）。
  requestPermission: (req: PermissionRequest) => Promise<PermissionDecision>
  // 取消信号（必填）。
  abortSignal: AbortSignal
}

/**
 * Agent 类：封装一个会话的全部可变状态与主循环逻辑。
 */
export class Agent {
  // 当前生效配置。
  private config: DCodeConfig
  // LLM 客户端（provider / apiKey / baseURL 变更时会重建）。
  private client: LLMClient
  // 完整消息历史（含 system）。
  private messages: DeepMessage[]
  // 会话记录器（持久化）。
  private recorder: SessionRecorder | null
  // 当前权限模式。
  permissionMode: PermissionMode
  // 共享待办列表。
  private todos: TodoItem[] = []
  // 累计用量统计。
  usage: UsageTotals = emptyUsageTotals()
  // 当前工作目录。
  memorySources: string[] = []
  readonly cwd: string
  // 当前会话已加载的技能（/skill 注入 system 提示）。
  private activeSkills: SkillDefinition[] = []
  // 经 /add-dir 额外授权的工作目录（绝对路径）；启动时从项目 .dcode/workspace.json 加载。
  private extraDirs: string[] = []
  // 仅属于当前宿主连接，不写入全局工具注册表或共享配置。
  private hostTools: ToolDefinition[] = []

  /**
   * 构造函数。
   * @param opts 初始化选项。
   */
  constructor(opts: {
    config: DCodeConfig
    cwd: string
    recorder?: SessionRecorder | null
    initialMessages?: DeepMessage[]
    permissionMode?: PermissionMode
  }) {
    this.config = opts.config
    this.cwd = opts.cwd
    this.client = createLLMClient(opts.config)
    this.recorder = opts.recorder ?? null
    this.permissionMode = opts.permissionMode ?? 'default'
    // 启动时加载项目级额外工作目录（/add-dir 持久化的目录），并过滤掉已失效的。
    this.extraDirs = loadExtraDirs(this.cwd)

    // 初始化消息历史：若有历史则沿用，否则以 system 提示开场。
    if (opts.initialMessages && opts.initialMessages.length > 0) {
      this.messages = withSessionMessageIds(this.recorder?.id ?? randomUUID(), opts.initialMessages)
      // 普通会话日志通常只有 user/assistant；恢复时仍须补齐工具与工作区系统指令。
      if (!this.messages.some((m) => m.role === 'system' && m.metadata?.kind !== 'summary')) {
        this.refreshSystemPrompt()
      }
    } else {
      this.messages = [
        {
          role: 'system',
          content: buildSystemPrompt({
            onMemorySources: paths => { this.memorySources = paths },
            cwd: this.cwd,
            model: this.config.model,
            permissionMode: this.permissionMode,
            activeSkills: this.activeSkills,
            extraDirs: this.extraDirs,
          }),
        },
      ]
    }
  }

  /** 获取当前模型名。 */
  getModel(): string {
    return this.config.model
  }

  /** 与运行器共用发送视图和工具定义估算，避免状态栏与自动压缩各算一套。 */
  getContextTokens(): number {
    return estimateRequestTokens(this.messages, toOpenAITools(this.getToolsForMode(this.permissionMode)),
      this.getProviderId(), this.getModel())
  }

  /**
   * 是否已配置可用的 API Key（供启动检查与无头模式使用）。
   * @returns 已配置返回 true。
   */
  hasApiKey(): boolean {
    return this.client.hasApiKey()
  }

  /**
   * 获取当前会话 id（无持久化记录器时返回 null）。
   * @returns 会话 id 或 null。
   */
  getSessionId(): string | null {
    return this.recorder?.id ?? null
  }

  /** 更新当前连接声明的宿主工具。调用方必须在 Agent 空闲时更新。 */
  setHostTools(tools: ToolDefinition[]): void {
    const names = new Set(getAvailableTools('bypass').map((tool) => tool.name))
    for (const tool of tools) {
      if (names.has(tool.name)) throw new Error(`工具名称冲突：${tool.name}`)
      names.add(tool.name)
    }
    this.hostTools = [...tools]
    this.refreshSystemPrompt()
  }

  private getToolsForMode(mode: PermissionMode): ToolDefinition[] {
    return [...getAvailableTools(mode), ...this.hostTools.filter((tool) => mode !== 'plan' || tool.readOnly)]
  }

  private getHostToolPrompt(): string {
    if (!this.hostTools.length) return ''
    return '\n\n# 宿主工具\n以下工具由当前桌面或 IDE 宿主提供，仅在本连接可用；需要确认时等待用户授权：\n' +
      this.hostTools.map((tool) => `- ${tool.name}：${tool.description}`).join('\n')
  }

  /** 获取当前 Provider 标识。 */
  getProviderId(): ProviderId {
    return this.client.getProviderId()
  }

  /**
   * 应用一组配置补丁到 Agent。
   * 当 provider / apiKey / baseURL 变化时，重建 LLM 客户端使其立即生效；
   * 当 model 变化时，刷新系统提示。
   * @param patch 配置补丁。
   */
  applyConfigPatch(patch: Partial<DCodeConfig>): void {
    const prev = this.config
    const merged: Partial<DCodeConfig> = { ...patch }
    if (patch.providers) {
      merged.providers = { ...this.config.providers }
      for (const [id, overrides] of Object.entries(patch.providers)) {
        const pid = id as ProviderId
        merged.providers[pid] = { ...this.config.providers?.[pid], ...overrides }
      }
    }
    // 模型上下文长度选择按键深合并，保持与磁盘 updateConfig 一致，避免覆盖其它模型已存选择。
    if (patch.modelContextOverrides) {
      merged.modelContextOverrides = {
        ...this.config.modelContextOverrides,
        ...patch.modelContextOverrides,
      }
    }
    this.config = { ...this.config, ...merged }
    const needsClientRebuild =
      (merged.provider !== undefined && merged.provider !== prev.provider) ||
      (merged.apiKey !== undefined && merged.apiKey !== prev.apiKey) ||
      (merged.baseURL !== undefined && merged.baseURL !== prev.baseURL) ||
      merged.providers !== undefined ||
      merged.proxy !== undefined
    if (needsClientRebuild) {
      this.client = createLLMClient(this.config)
    }
    if (
      (patch.model && patch.model !== prev.model) ||
      (merged.provider !== undefined && merged.provider !== prev.provider)
    ) {
      this.refreshSystemPrompt()
    }
  }

  /** 切换模型并刷新系统提示中的模型字段。 */
  setModel(model: string): void {
    this.config.model = model
    this.refreshSystemPrompt()
  }

  /** 切换权限模式并刷新系统提示中的相关说明。 */
  setPermissionMode(mode: PermissionMode): void {
    this.permissionMode = mode
    this.refreshSystemPrompt()
  }

  /** 返回当前待办列表（只读副本）。 */
  getTodos(): TodoItem[] {
    return this.todos
  }

  /** 返回消息历史（供 UI 回放或导出）。 */
  getMessages(): DeepMessage[] {
    return this.messages
  }

  /** 回退当前会话；宿主须先等待主任务和子代理全部停止。 */
  rewindToMessage(messageId: string, mode: RewindMode): SessionRewindResult {
    if (!this.recorder) throw new Error('当前会话未启用持久化。')
    const { snapshot, result } = rewindSession(this.recorder, this.cwd, messageId, mode)
    if (mode !== 'files') {
      this.messages = snapshot.messages
      this.todos = []
      this.refreshSystemPrompt()
    }
    return result
  }

  /** 创建分支会话，不切换或改写原会话，也不复制文件检查点所有权。 */
  forkSession(messageId: string): { sessionId: string; parentSessionId: string; parentMessageId: string } {
    if (!this.recorder) throw new Error('当前会话未启用持久化。')
    const fork = this.recorder.fork(messageId)
    const { meta } = fork.snapshot()
    return { sessionId: fork.id, parentSessionId: this.recorder.id, parentMessageId: meta.parentMessageId ?? messageId }
  }

  /** 返回当前会话已加载的技能名列表。 */
  getActiveSkillNames(): string[] {
    return this.activeSkills.map((s) => s.name)
  }

  /** 返回当前会话已加载的技能（只读副本）。 */
  getActiveSkills(): SkillDefinition[] {
    return [...this.activeSkills]
  }

  /**
   * 加载技能到当前会话（注入 system 提示）。
   * @param name 技能名。
   * @returns 是否成功及提示信息。
   */
  loadSkill(name: string): { ok: boolean; message: string } {
    const skill = loadSkillByName(name, this.cwd)
    if (!skill) {
          return { ok: false, message: `未找到技能「${name}」。执行 /skills 查看可用技能。` }
    }
    if (this.activeSkills.some((s) => s.name === skill.name)) {
      return { ok: true, message: `技能「${skill.name}」已在当前会话中加载。` }
    }
    this.activeSkills.push(skill)
    this.refreshSystemPrompt()
    return {
      ok: true,
      message: `已加载技能「${skill.name}」：${skill.description}`,
    }
  }

  /**
   * 从当前会话卸载技能。
   * @param name 技能名。
   * @returns 是否成功及提示信息。
   */
  unloadSkill(name: string): { ok: boolean; message: string } {
    const before = this.activeSkills.length
    this.activeSkills = this.activeSkills.filter((s) => s.name !== name)
    if (this.activeSkills.length === before) {
      return { ok: false, message: `当前会话未加载技能「${name}」。` }
    }
    this.refreshSystemPrompt()
    return { ok: true, message: `已卸载技能「${name}」。` }
  }

  /** 返回当前会话生效的额外工作目录（只读副本）。 */
  getExtraDirs(): string[] {
    return [...this.extraDirs]
  }

  /**
   * 添加额外工作目录：持久化到项目 .dcode/workspace.json，并加入当前会话上下文。
   * 成功后刷新 system 提示，使模型即时知晓新目录可访问。
   * @param inputPath 目录路径（相对或绝对）。
   * @returns 添加结果（含解析后的绝对路径与是否已存在）。
   */
  addExtraDir(inputPath: string): AddDirResult {
    const result = addExtraDir(this.cwd, inputPath)
    if (result.ok && result.resolved) {
      // 内存状态与磁盘对齐：未在内存中则追加。
      if (!this.extraDirs.includes(result.resolved)) {
        this.extraDirs.push(result.resolved)
        this.refreshSystemPrompt()
      }
    }
    return result
  }

  /**
   * 移除额外工作目录：从持久化与当前会话上下文中删除。
   * @param inputPath 目录路径（相对或绝对）。
   * @returns 是否确实移除。
   */
  removeExtraDir(inputPath: string): { removed: boolean; resolved: string } {
    const result = removeExtraDir(this.cwd, inputPath)
    const before = this.extraDirs.length
    // 同步内存：按解析路径或原始字符串移除。
    this.extraDirs = this.extraDirs.filter(
      (d) => d !== result.resolved && d !== inputPath.trim(),
    )
    if (this.extraDirs.length !== before) {
      this.refreshSystemPrompt()
    }
    return result
  }

  /**
   * 清空全部额外工作目录（持久化 + 会话）。
   * @returns 被清除的目录数量。
   */
  clearExtraDirs(): number {
    const n = clearExtraDirs(this.cwd)
    if (this.extraDirs.length > 0) {
      this.extraDirs = []
      this.refreshSystemPrompt()
    }
    return n
  }

  /**
   * 用给定历史替换当前会话消息（保留/重建 system 提示）。
   * 供 /resume 恢复历史会话使用。
   * @param messages 要载入的历史消息（通常来自磁盘，可能不含 system）。
   */
  replaceMessages(messages: DeepMessage[]): void {
    messages = withSessionMessageIds(this.recorder?.id ?? randomUUID(), messages)
    const hasSystem = messages.some((m) => m.role === 'system' && m.metadata?.kind !== 'summary')
    if (hasSystem) {
      this.messages = [...messages]
    } else {
      // 历史不含 system 时，补一条最新的系统提示放在最前。
      const sys: DeepMessage = {
        role: 'system',
        content: buildSystemPrompt({
          onMemorySources: paths => { this.memorySources = paths },
          cwd: this.cwd,
          model: this.config.model,
          permissionMode: this.permissionMode,
          activeSkills: this.activeSkills,
          extraDirs: this.extraDirs,
        }) + this.getHostToolPrompt(),
      }
      this.messages = [sys, ...messages]
    }
    this.todos = []
    this.recorder?.replaceMessages(this.messages)
  }

  /** 重置对话（保留 system），用于 /clear。 */
  clear(): void {
    this.messages = this.messages.filter((m) => m.role === 'system').slice(0, 1)
    this.todos = []
    this.recorder?.replaceMessages(this.messages)
  }

  /**
   * 重新构建并替换首条 system 消息（模型/模式/记忆变化后调用）。
   */
  private refreshSystemPrompt(): void {
    const sys: DeepMessage = {
      role: 'system',
      content: buildSystemPrompt({
        onMemorySources: paths => { this.memorySources = paths },
        cwd: this.cwd,
        model: this.config.model,
        permissionMode: this.permissionMode,
        activeSkills: this.activeSkills,
        extraDirs: this.extraDirs,
      }) + this.getHostToolPrompt(),
    }
    if (this.messages[0]?.role === 'system' && this.messages[0].metadata?.kind !== 'summary') this.messages[0] = sys
    else this.messages.unshift(sys)
  }

  /**
   * 手动触发一次上下文压缩（供 /compact 命令调用）。
   * @returns 压缩前后估算 token 变化的提示信息。
   */
  async compactNow(): Promise<string> {
    const before = this.messages.length
    const compacted = await compactMessages(
      this.client,
      this.messages,
      this.config.model,
    )
    if (compacted === this.messages) return '未应用压缩：没有可压缩的旧历史，或摘要未完成、未节省上下文。原历史已保留。'
    this.messages = compacted
    this.recorder?.replaceMessages(this.messages)
    return `已压缩上下文：消息条数 ${before} → ${this.messages.length}。`
  }

  /**
   * 执行一轮对话：把用户输入加入历史并驱动主循环，直至模型给出最终答复。
   * @param userInput 用户本轮输入文本。
   * @param handlers 回调集合。
   */
  async runTurn(userInput: string, handlers: TurnHandlers): Promise<void> {
    const runner = new AgentRunner({
      client: this.client,
      config: this.config,
      cwd: this.cwd,
      extraDirs: this.extraDirs,
      permissionMode: this.permissionMode,
      model: this.config.model,
      userInput,
      image: handlers.image,
      takeSteering: handlers.takeSteering,
      abortSignal: handlers.abortSignal,
      requestPermission: handlers.requestPermission,
      getAvailableTools: (mode) => this.getToolsForMode(mode),
      getMessages: () => this.messages,
      setMessages: (messages) => {
        this.messages = messages
        this.recorder?.replaceMessages(messages)
      },
      appendMessage: (message) => {
        this.messages.push(message)
        this.recorder?.append(message)
      },
      getTodos: () => this.todos,
      setTodos: (todos) => {
        this.todos = todos
      },
      sessionId: this.recorder?.id ?? null,
    })

    for await (const event of runner.run()) {
      this.recorder?.appendEvent(event)
      this.handleRunEventForCompatibility(event, handlers)
      handlers.onEvent?.(event)
    }
  }

  private handleRunEventForCompatibility(
    event: AgentRunEvent,
    handlers: TurnHandlers,
  ): void {
    if (event.type === 'reasoning_delta') {
      handlers.onReasoning?.(event.delta)
    } else if (event.type === 'text_delta') {
      handlers.onText?.(event.delta)
    } else if (event.type === 'assistant_message') {
      handlers.onAssistantDone?.(event.message)
    } else if (event.type === 'tool_start') {
      handlers.onToolStart?.({
        id: event.id,
        name: event.name,
        summary: event.summary,
      })
    } else if (event.type === 'tool_progress') {
      handlers.onToolProgress?.({ id: event.id, text: event.text })
    } else if (event.type === 'tool_end') {
      handlers.onToolEnd?.({
        id: event.id,
        name: event.name,
        result: event.result,
      })
    } else if (event.type === 'llm_done' && event.usage) {
      const providerId = this.client.getProviderId()
      this.usage = accumulateUsage(
        this.usage,
        this.config.model,
        event.usage,
        providerId,
      )
      handlers.onUsage?.(event.usage, event.costUsd ?? 0)
    } else if (event.type === 'compact_start') {
      handlers.onCompacting?.()
    }
  }
}
