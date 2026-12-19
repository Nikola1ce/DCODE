// 归约当前窗口的流式对话、命令输出和回合状态。
// 制作人：Moriarty_Dox
import type { ConnectionSnapshot, DesktopEvent, StreamMessage } from '../shared/api.js'
import { EMPTY_SNAPSHOT } from '../shared/api.js'

type Changes = NonNullable<Extract<StreamMessage, { type: 'tool_end' }>['changedFiles']>
type TurnUsage = Extract<StreamMessage, { type: 'turn_done' }>['usage']
interface FileEdit { path: string; checkpointId?: string; added?: number; removed?: number; edits: number }

export interface TurnView {
  requestId: string
  prompt: string
  planOnly?: true
  text: string
  reasoning: string
  userId?: string
  answerId?: string
  guidance?: { text: string; priorAnswer: string }[]
  tools: { id: string; name: string; summary: string; failed: boolean; complete: boolean; output?: string }[]
  toolCount: number
  toolErrors: number
  tasks?: Extract<StreamMessage, { type: 'tool_end' }>['taskProgress']
  answers?: Extract<DesktopEvent, { type: 'interaction_answered' }>[]
  files: FileEdit[]
  status: 'running' | 'done' | 'aborted' | 'error' | 'limit'
  error?: string
  costUsd?: number
  usage?: TurnUsage
}
export interface ChatState {
  snapshot: ConnectionSnapshot
  turns: TurnView[]
}
export const INITIAL_CHAT_STATE: ChatState = { snapshot: EMPTY_SNAPSHOT, turns: [] }

function updateFiles(files: FileEdit[], changes?: Changes): FileEdit[] {
  if (!changes?.length) return files
  const byPath = new Map(files.map(file => [file.path, file]))
  for (const { path, checkpointId, added, removed } of changes) {
    const previous = byPath.get(path)
    // 连续改同一文件时，不能相加得出净行数。完整差异由审阅服务计算。
    byPath.set(path, previous
      ? { path, edits: previous.edits + 1, checkpointId: previous.checkpointId && checkpointId }
      : { path, added, removed, checkpointId, edits: 1 })
  }
  return [...byPath.values()].slice(-200)
}

function updateTurn(turn: TurnView, message: StreamMessage): TurnView {
  switch (message.type) {
    case 'message_identity': return message.role === 'user' ? { ...turn, userId: message.messageId } : { ...turn, answerId: message.messageId }
    case 'text': return { ...turn, text: (turn.text + message.delta).slice(0, 256 * 1024) }
    case 'reasoning': return { ...turn, reasoning: (turn.reasoning + message.delta).slice(0, 64 * 1024) }
    case 'tool_start': return {
      ...turn, toolCount: turn.toolCount + 1,
      tools: [...turn.tools, { id: message.toolCallId, name: message.name, summary: message.summary, failed: false, complete: false }].slice(-20),
    }
    case 'tool_end': return {
      ...turn, toolErrors: turn.toolErrors + Number(message.isError), files: updateFiles(turn.files, message.changedFiles),
      tasks: message.taskProgress ?? turn.tasks,
      tools: turn.tools.map((tool) => tool.id === message.toolCallId
        ? { ...tool, summary: message.summary ?? tool.summary, failed: message.isError, complete: true } : tool),
    }
    case 'tool_progress': return { ...turn, tools: turn.tools.map(tool => tool.id === message.toolCallId
      ? { ...tool, output: ((tool.output ?? '') + message.text).slice(-16384) } : tool) }
    case 'turn_done': return { ...turn, status: message.reason === 'aborted' ? 'aborted' : message.reason === 'max_iterations' ? 'limit' : 'done',
      costUsd: message.costKnown === false ? undefined : message.costUsd, usage: message.usage }
    case 'turn_error': return { ...turn, status: 'error', error: message.message }
  }
}

export function reduceEvents(state: ChatState, events: readonly DesktopEvent[]): ChatState {
  let result = state
  for (const event of events) {
    if (event.type === 'connection') {
      const old = result.snapshot
      const next = event.snapshot
      const changed = old.cwd !== next.cwd || (old.sessionId && old.sessionId !== next.sessionId)
      result = { snapshot: next, turns: changed ? [] : result.turns }
    } else if (event.type === 'interaction_answered') {
      result = { ...result, turns: result.turns.map(turn => turn.requestId === event.card.requestId
        ? { ...turn, answers: [...(turn.answers ?? []), event].slice(-12) } : turn) }
    } else if (event.type === 'guidance') {
      result = { ...result, turns: result.turns.map(turn => turn.requestId === event.requestId ? { ...turn, text: '', reasoning: '', guidance: [...(turn.guidance ?? []), { text: event.text, priorAnswer: turn.text }].slice(-20) } : turn) }
    } else if (event.type === 'turn_started') {
      result = { ...result, turns: [...result.turns, {
        requestId: event.requestId, planOnly: event.planOnly, prompt: event.text, text: '', reasoning: '', tools: [], toolCount: 0, toolErrors: 0, files: [], status: 'running' as const,
      }].slice(-40) }
    } else if (event.type === 'turn_interrupted') {
      result = { ...result, turns: result.turns.map((turn) => turn.requestId === event.requestId
        ? { ...turn, status: 'error' as const, error: event.error.message } : turn) }
    } else if (event.type === 'stream') {
      const message = event.message
      result = { ...result, turns: result.turns.map((turn) => turn.requestId === message.requestId
        ? updateTurn(turn, message) : turn) }
    }
  }
  return result
}
