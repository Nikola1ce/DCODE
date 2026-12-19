// 上下文压缩模块。
// 当对话历史增长到接近模型上下文上限时，把较早的消息交给模型做结构化摘要，
// 用一条“摘要消息”替换大量历史，从而在保留关键信息的同时释放上下文空间。
// 借鉴 Claude Code 的 /compact 思路：保留最近若干轮原文，其余压缩为要点。
// 制作人：Moriarty_Dox

import { COMPACT_TOKEN_THRESHOLD } from '../constants.js'
import { getCompactThreshold } from '../providers/contextWindow.js'
import { replayReasoningFor } from '../providers/modelCapabilities.js'
import type { LLMClient } from '../providers/types.js'
import type { DeepMessage } from './types.js'
import { trimHistoryForRequest } from './historyTrim.js'

// 压缩时保留的最近消息条数（不参与摘要，原样保留）。
const KEEP_RECENT = 6

/**
 * 将对话历史拆分为不可再分的消息组（assistant+tool_calls 与其 tool 结果同组）。
 * @param convo 不含 system 的消息列表。
 * @returns 消息组数组。
 */
export function splitConversationGroups(convo: DeepMessage[]): DeepMessage[][] {
  const groups: DeepMessage[][] = []
  let i = 0
  while (i < convo.length) {
    const m = convo[i]
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const group: DeepMessage[] = [m]
      i++
      while (i < convo.length && convo[i].role === 'tool') {
        group.push(convo[i])
        i++
      }
      groups.push(group)
    } else {
      groups.push([m])
      i++
    }
  }
  return groups
}

/**
 * 按消息条数从尾部选取保留组，保证不在 assistant/tool 组中间切分。
 * @param groups 消息组。
 * @param keepRecent 保留的最近消息条数上限。
 * @returns [待摘要组, 保留组]。
 */
export function partitionGroupsForCompact(
  groups: DeepMessage[][],
  keepRecent: number,
): [DeepMessage[][], DeepMessage[][]] {
  const keptGroups: DeepMessage[][] = []
  let keptCount = 0
  for (let g = groups.length - 1; g >= 0 && keptCount < keepRecent; g--) {
    keptGroups.unshift(groups[g])
    keptCount += groups[g].length
  }
  const summarizeCount = groups.length - keptGroups.length
  return [groups.slice(0, summarizeCount), keptGroups]
}

/**
 * 粗略估算一段文本的 token 数。
 * 中文按约 1.5 字符/token、英文按约 4 字符/token，混合场景取折中系数 3。
 * 仅用于触发阈值判断，不要求精确。
 * @param text 文本。
 * @returns 估算 token 数。
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 3)
}

/**
 * 估算整个消息历史的 token 数（含工具调用入参）。
 * @param messages 消息历史。
 * @returns 估算 token 总数。
 */
export function estimateMessagesTokens(
  messages: DeepMessage[],
  replay: (message: DeepMessage) => boolean = message => !!message.toolCalls?.length,
): number {
  let total = 0
  for (const m of messages) {
    total += estimateTextTokens(m.content)
    if (m.toolCalls && m.toolCalls.length > 0) {
      for (const tc of m.toolCalls) total += estimateTextTokens(tc.argsJson)
    }
    if (m.reasoning && replay(m)) total += estimateTextTokens(m.reasoning)
  }
  return total
}

/**
 * 判断是否应触发自动压缩。
 * 阈值取「当前生效模型最大上下文长度 × 90%」（见 getCompactThreshold），随模型切换动态变化；
 * 仅当未提供 contextWindow（理论上不会发生）时回退到固定常量 COMPACT_TOKEN_THRESHOLD 兜底。
 * @param messages 消息历史。
 * @param contextWindow 当前生效的模型最大上下文长度（token）；省略则用固定兜底阈值。
 * @returns 估算已用 token 超过阈值返回 true。
 */
export function shouldCompact(
  messages: DeepMessage[],
  contextWindow?: number,
): boolean {
  const threshold =
    typeof contextWindow === 'number' && contextWindow > 0
      ? getCompactThreshold(contextWindow)
      : COMPACT_TOKEN_THRESHOLD
  return estimateMessagesTokens(messages) > threshold
}

/** 是否存在可摘要的旧消息组；大工具组必须完整留在最近历史中。 */
export function canCompactMessages(messages: DeepMessage[]): boolean {
  return getCompactPartition(messages) !== null
}

function getCompactPartition(messages: DeepMessage[]): [DeepMessage[][], DeepMessage[][]] | null {
  const convo = messages.filter((m) => !(m.role === 'system' && m.metadata?.kind !== 'summary'))
  if (convo.length <= KEEP_RECENT + 2) return null
  const partition = partitionGroupsForCompact(splitConversationGroups(convo), KEEP_RECENT)
  return partition[0].length ? partition : null
}

/**
 * 对消息历史执行压缩。
 * 流程：分离出 system 消息与最近 KEEP_RECENT 条消息，把中间的历史请模型总结为要点，
 * 然后重组为 [system, 摘要(system), ...最近消息]。
 * 若历史过短、摘要未完整完成、取消或没有释放空间，原样返回。
 * @param client LLM 客户端。
 * @param messages 原始消息历史。
 * @param model 用于摘要的模型名。
 * @returns 压缩后的新消息历史。
 */
export async function compactMessages(
  client: LLMClient,
  messages: DeepMessage[],
  model: string,
  abortSignal?: AbortSignal,
  hasTools = true,
): Promise<DeepMessage[]> {
  if (abortSignal?.aborted) return messages
  // 与 canCompactMessages 共用完整分组判定，调用方可以避免虚假的压缩开始提示。
  const partition = getCompactPartition(messages)
  if (!partition) return messages
  // 拆出真正的系统提示（始终保留在最前）。旧摘要会作为历史输入重新压缩，
  // 避免多次 compact 后堆叠多条 summary system 消息。
  const systemMsgs = messages.filter(
    (m) => m.role === 'system' && m.metadata?.kind !== 'summary',
  )
  // 按完整消息组划分，避免 assistant+tool_calls 与 tool 结果被拆到不同段。
  const [summarizeGroups, keptGroups] = partition

  const toSummarize = summarizeGroups.flat()
  const recent = keptGroups.flat()

  // 摘要请求也使用发送视图，避免旧工具巨量原文在压缩请求里重新撑满窗口。
  // 仅替换摘要输入，保留段与原始历史仍引用完整消息。
  const summaryInput = trimHistoryForRequest(messages)
    .filter((m) => !(m.role === 'system' && m.metadata?.kind !== 'summary'))
    .slice(0, toSummarize.length)
  const transcript = summaryInput
    .map((m) => {
      if (m.role === 'assistant' && m.toolCalls?.length) {
        const calls = m.toolCalls.map((t) => `调用工具 ${t.name}(${t.argsJson})`).join('；')
        return `助手：${m.content}\n${calls}`
      }
      if (m.role === 'tool') return `工具结果(${m.toolName})：${m.content}`
      if (m.role === 'user') return `用户：${m.content}`
      if (m.role === 'system' && m.metadata?.kind === 'summary') {
        return `先前摘要：${m.content}`
      }
      return `助手：${m.content}`
    })
    .join('\n\n')

  // 构造摘要请求。
  const summaryPrompt: DeepMessage[] = [
    {
      role: 'system',
      content:
        '你是对话压缩器。请把下面的编程会话历史压缩成结构化要点，保留：用户的目标与需求、' +
        '已做出的关键决策、已修改的文件与改动要点、尚未完成的事项、重要的命令输出结论。' +
        '丢弃寒暄与冗余细节。用简体中文，分条输出，尽量精炼。',
    },
    { role: 'user', content: `以下是需要压缩的历史：\n\n${transcript}` },
  ]

  try {
    // 只接受完成事件里的完整摘要。增量可能因断流或 token 上限缺失关键结尾，
    // 不能用已经收到的文本兜底覆盖用户历史。
    let summary: string | null = null
    for await (const ev of client.streamChat({
      messages: summaryPrompt,
      tools: [],
      model,
      temperature: 0.2,
      thinking: 'disabled',
      abortSignal,
    })) {
      if (abortSignal?.aborted) return messages
      if (ev.type === 'done') {
        if (
          summary !== null || ev.finishReason !== 'stop' ||
          ev.message.role !== 'assistant' || ev.message.toolCalls?.length
        ) return messages
        summary = ev.message.content.trim()
      }
    }
    if (abortSignal?.aborted || !summary) return messages

    // 组装压缩后的历史。
    const summaryMsg: DeepMessage = {
      role: 'system',
      content: `【以下是先前对话的压缩摘要，请据此延续工作】\n${summary}`,
      timestamp: Date.now(),
      metadata: { kind: 'summary', source: 'system' },
    }
    const compacted = [...systemMsgs, summaryMsg, ...recent]
    // 摘要也有提示前缀成本；按实际发送视图比较，避免旧工具原文虽然变短，
    // 生成的摘要却比原先已瘦身的输入更大，反而挤占上下文。
    const replay = replayReasoningFor(client.getProviderId(), model, hasTools)
    if (
      estimateMessagesTokens(trimHistoryForRequest(compacted), replay) >=
      estimateMessagesTokens(trimHistoryForRequest(messages), replay)
    ) return messages
    return compacted
  } catch {
    // 压缩失败则保持原状，保证可用性优先。
    return messages
  }
}
