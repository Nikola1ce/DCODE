// 桌面端安全协议投影：只复用内核类型，运行时不加载内核模块或配置。
// 制作人：Moriarty_Dox
import type {
  ServerReadyMessage,
  ServerStatusMessage,
} from '../../src/ide/protocol.js'
import type { DesktopError, PermissionCard, PermissionDiff, StreamMessage } from '../shared/api.js'
import { DesktopFault } from './errors.js'
import { parseInteraction } from './interactions.js'

export type ReadyInfo = Pick<ServerReadyMessage,
  'type' | 'protocolVersion' | 'version' | 'model' | 'provider' | 'permissionMode' | 'cwd' | 'hasApiKey' | 'sessionId'
> & { capabilities: string[]; memorySources?: string[] } & ModelStatus
export type StatusInfo = Pick<ServerStatusMessage,
  'type' | 'model' | 'provider' | 'permissionMode' | 'sessionId' | 'memorySources'
> & { capabilities?: string[] } & ModelStatus
type ModelStatus = Pick<ServerReadyMessage, 'contextUsage' | 'reasoningEffort'>
export type DecodedMessage = ReadyInfo | StatusInfo | StreamMessage | (PermissionCard & { type: 'permission_request' }) | { type: 'steer_applied'; requestId: string }
  | { type: 'host_tool_cancel'; hostCallId: string }
  | { type: 'host_tool_call'; requestId: string; hostCallId: string; card: ReturnType<typeof parseInteraction> }

function invalid(): never {
  throw new DesktopFault('INVALID_MESSAGE', '内核消息结构无效，连接已停止。')
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  return value as Record<string, unknown>
}

function text(value: unknown, max = 4096): string {
  if (typeof value !== 'string' || value.length > max) return invalid()
  return value
}

function id(value: unknown): string {
  const result = text(value, 128)
  if (!/^[a-zA-Z0-9_-]+$/.test(result)) return invalid()
  return result
}

function session(value: unknown): string | null {
  return value === null ? null : id(value)
}

function toolId(value: unknown): string {
  const result = text(value, 256)
  if (!result || /[\x00-\x1f]/.test(result)) return invalid()
  return result
}

function mode(value: unknown): ReadyInfo['permissionMode'] {
  if (value !== 'default' && value !== 'acceptEdits' && value !== 'plan' && value !== 'bypass') return invalid()
  return value
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') return invalid()
  return value
}

function count(value: unknown): number | undefined {
  if (value === undefined) return undefined
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}

/**
 * 工具的详细内容仍留在内核。仅展示相对路径与改动统计，真正审阅时重新检查会话和检查点。
 * 其他宿主返回的绝对路径或非标准改动不提供快捷入口。
 */
function changes(value: unknown): Extract<StreamMessage, { type: 'tool_end' }>['changedFiles'] {
  if (!Array.isArray(value)) return undefined
  return value.slice(0, 200).flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const { path, operation, checkpointId, added, removed } = record(item)
    if (typeof path !== 'string' || path.length > 2048 || /[:\\\x00-\x1f]/.test(path)
      || path.split('/').some(segment => !segment || segment === '.' || segment === '..')
      || (operation !== 'create' && operation !== 'edit' && operation !== 'delete')) return []
    return [{ path, operation, added: count(added), removed: count(removed),
      checkpointId: checkpointId === undefined ? undefined : id(checkpointId) }]
  })
}

function taskProgress(value: unknown): Extract<StreamMessage, { type: 'tool_end' }>['taskProgress'] {
  if (!value || typeof value !== 'object') return
  const { items, completed, total } = record(value)
  if (!Array.isArray(items) || items.length > 64 || typeof total !== 'number' || !Number.isSafeInteger(total)
    || total < items.length || typeof completed !== 'number' || !Number.isSafeInteger(completed)
    || completed < 0 || completed > total) return
  const safe = []
  for (const task of items) {
    if (!task || typeof task !== 'object') return
    const { content, status } = record(task)
    if (typeof content !== 'string' || !content.trim() || content.length > 1024
      || status !== 'in_progress' && status !== 'pending' && status !== 'completed') return
    safe.push({ content, status } as const)
  }
  return { items: safe, total, completed }
}

// 审批页面只接收有界行号与原文。缺少结构化数据、内容异常时回退到原有文本预览。
function permissionDiff(value: unknown): PermissionDiff | undefined {
  if (!value || typeof value !== 'object') return
  const { kind, hunks, added, removed, operation } = record(value)
  if (kind !== 'file' || !Array.isArray(hunks) || !hunks.length || hunks.length > 200
    || operation !== 'create' && operation !== 'edit' && operation !== 'delete'
    || typeof added !== 'number' || typeof removed !== 'number' || !Number.isSafeInteger(added) || !Number.isSafeInteger(removed)) return
  const lines: PermissionDiff['lines'] = []
  let length = 0, additions = 0, deletions = 0
  const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  for (const hunk of hunks) {
    if (!hunk || !Array.isArray(hunk.lines) || !hunk.lines.length) return
    const first = hunk.lines[0]
    if (lines.length && first) lines.push({ type: 'hunk', text: '…' })
    for (const line of hunk.lines) {
      if (!line || typeof line.text !== 'string' || lines.length >= 400 || (length += line.text.length) > 48 * 1024) return
      const { type, text, oldLine, newLine } = line
      if (type === 'add' && positive(newLine)) { additions++; lines.push({ type, text, newLine }) }
      else if (type === 'del' && positive(oldLine)) { deletions++; lines.push({ type, text, oldLine }) }
      else if (type === 'ctx' && positive(oldLine) && positive(newLine)) lines.push({ type, text, oldLine, newLine })
      else return
    }
  }
  if (added < additions || removed < deletions) return
  return { operation, lines, added, removed, truncated: added !== additions || removed !== deletions }
}

function modelStatus(msg: Record<string, unknown>): ModelStatus {
  const status: ModelStatus = {}
  if (msg.contextUsage !== undefined) {
    const { used, window, threshold } = record(msg.contextUsage)
    if (typeof used !== 'number' || typeof window !== 'number' || typeof threshold !== 'number'
      || ![used, window, threshold].every(Number.isSafeInteger) || used < 0 || window <= 0
      || threshold <= 0 || threshold > window) return invalid()
    status.contextUsage = { used, window, threshold }
  }
  const effort = msg.reasoningEffort
  if (effort === 'none' || effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh' || effort === 'max') {
    status.reasoningEffort = effort
  }
  return status
}

/** 能力声明可缺省；仅识别显式为 true 的标记或字符串列表，不推测未声明能力。 */
export function normalizeCapabilities(value: unknown): string[] {
  const candidates = Array.isArray(value)
    ? value
    : value && typeof value === 'object'
      ? Object.entries(value).filter(([, enabled]) => enabled === true).map(([name]) => name)
      : []
  return [...new Set(candidates.filter((name): name is string =>
    typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(name),
  ))].slice(0, 64)
}

export function compatibilityWarning(version: number): DesktopError | null {
  return version === 4
    ? { code: 'PROTOCOL_V4_LIMITED', message: '当前内核为协议 v4，仅启用基础对话与审批；v5 高级能力尚不可用。' }
    : null
}

/** 后续功能调用前必须显式检查；v4 和未声明能力均产生稳定错误码。 */
export function requireCapability(version: number | null, capabilities: readonly string[], name: string): void {
  if (version !== 5 || !capabilities.includes(name)) {
    throw new DesktopFault('UNSUPPORTED_CAPABILITY', '当前内核未声明此能力，请升级内核后重试。')
  }
}

/** 未知扩展事件安全忽略；已使用的消息严格校验并重新构造，绝不直接透传对象。 */
export function decodeServerMessage(value: unknown): DecodedMessage | null {
  const msg = record(value)
  const type = text(msg.type, 80)
  const memorySources = (type === 'ready' || type === 'status') && Array.isArray(msg.memorySources)
    ? msg.memorySources.slice(0, 32).map(value => text(value, 32768)) : undefined
  switch (type) {
    case 'host_tool_cancel': return { type, hostCallId: id(msg.hostCallId) }
    case 'host_tool_call': {
      const requestId = id(msg.requestId)
      const hostCallId = id(msg.hostCallId)
      return { type, requestId, hostCallId, card: parseInteraction(msg.name, msg.input, requestId, hostCallId) }
    }
    case 'ready': {
      if (!Number.isSafeInteger(msg.protocolVersion)) return invalid()
      return {
        type, memorySources, protocolVersion: msg.protocolVersion as number, version: text(msg.version, 100),
        model: text(msg.model, 200), provider: text(msg.provider, 100), permissionMode: mode(msg.permissionMode),
        cwd: text(msg.cwd, 32_768), hasApiKey: boolean(msg.hasApiKey), sessionId: session(msg.sessionId),
        capabilities: normalizeCapabilities(msg.capabilities),
        ...modelStatus(msg),
      }
    }
    case 'status':
      return {
        type, memorySources, model: text(msg.model, 200), provider: text(msg.provider, 100),
        permissionMode: mode(msg.permissionMode), sessionId: session(msg.sessionId),
        ...(msg.capabilities === undefined ? {} : { capabilities: normalizeCapabilities(msg.capabilities) }),
        ...modelStatus(msg),
      }
    case 'turn_started':
    case 'assistant_done':
      return msg.messageId ? { type: 'message_identity', requestId: id(msg.requestId), role: type === 'turn_started' ? 'user' : 'assistant', messageId: id(msg.messageId) } : null
    case 'steer_applied': return { type, requestId: id(msg.requestId) }
    case 'text':
    case 'reasoning':
      return { type, requestId: id(msg.requestId), delta: text(msg.delta, 1024 * 1024) }
    case 'tool_start':
      return {
        type, requestId: id(msg.requestId), toolCallId: toolId(msg.toolCallId),
        name: text(msg.name, 200), summary: text(msg.summary, 16_384),
      }
    case 'tool_progress':
      return { type, requestId: id(msg.requestId), toolCallId: toolId(msg.toolCallId), text: text(msg.text, 1024 * 1024) }
    case 'tool_end':
      return {
        type, requestId: id(msg.requestId), toolCallId: toolId(msg.toolCallId), name: text(msg.name, 200),
        isError: boolean(msg.isError), summary: msg.summary === undefined ? undefined : text(msg.summary, 16_384),
        changedFiles: changes(msg.changedFiles),
        taskProgress: msg.name === 'todo_write' && msg.isError === false ? taskProgress(msg.taskProgress) : undefined,
      }
    case 'permission_request': {
      const request = record(msg.request)
      const toolName = text(request.toolName, 200)
      const preview = request.preview === undefined ? undefined : text(request.preview, 1024 * 1024)
      const diff = preview && ['write_file', 'edit_file', 'notebook_edit'].includes(toolName) ? permissionDiff(request.details) : undefined
      return {
        type, requestId: id(msg.requestId), permissionId: id(msg.permissionId),
        request: {
          toolName, title: text(request.title, 4096), preview: preview?.slice(0, 64 * 1024),
          ...(diff && { diff }), ...(preview && preview.length > 64 * 1024 ? { truncated: true } : {}),
        },
      }
    }
    case 'turn_done': {
      if (msg.reason !== 'final' && msg.reason !== 'max_iterations' && msg.reason !== 'aborted') return invalid()
      if (typeof msg.costUsd !== 'number' || !Number.isFinite(msg.costUsd) || msg.costUsd < 0) return invalid()
      const usage = msg.usage === undefined ? undefined : record(msg.usage)
      return { type, requestId: id(msg.requestId), reason: msg.reason, costUsd: msg.costUsd,
        costKnown: msg.costKnown === undefined ? undefined : boolean(msg.costKnown),
        usage: usage && { promptTokens: count(usage.promptTokens), completionTokens: count(usage.completionTokens),
          totalTokens: count(usage.totalTokens) } }
    }
    case 'turn_error':
      return { type, requestId: id(msg.requestId), message: text(msg.message, 64 * 1024) }
    default:
      // log / command_result / login_prompt / 任意未知扩展不会进入页面（可能含配置或端点）。
      return null
  }
}
