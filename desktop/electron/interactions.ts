// 仅交互的宿主工具。问题选择、计划反馈都不会替用户授权文件或命令操作。
// 制作人：Moriarty_Dox
import type { ToolResult } from '../../src/core/types.js'
import type { HostToolDeclaration } from '../../src/ide/hostTools.js'
import type { Interaction, InteractionReply } from '../shared/interaction.js'
import { invalid, record } from './services/validation.js'

export const INTERACTION_TOOLS: HostToolDeclaration[] = [
  {
    name: 'ask_user', readOnly: true, requiresPermission: false, timeoutMs: 0,
    description: '遇到确实影响方案的选择时，请用户回答一个问题。提供 2–4 个不同选项，用户也可自由输入。不要索取密码、密钥或操作授权。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['question', 'options'],
      properties: {
        question: { type: 'string', minLength: 1, maxLength: 1000 },
        options: { type: 'array', minItems: 2, maxItems: 4, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 250 } },
        multiple: { type: 'boolean', description: '是否允许多选，默认为单选。' },
        recommended: { type: 'integer', minimum: 1, maximum: 4, description: '推荐项的序号，从 1 开始。' },
      },
    },
  },
  {
    name: 'submit_plan', readOnly: true, requiresPermission: false, timeoutMs: 0,
    description: '仅在用户要求规划时提交 Markdown 计划，等待用户采用、提出修改或放弃。采用计划不代表授权写入或执行命令，仍须遵循当前权限模式。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['title', 'markdown'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 160 },
        markdown: { type: 'string', minLength: 1, maxLength: 24000, description: '实施步骤、涉及的文件和验证方法。' },
      },
    },
  },
]

function bounded(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || !value.trim() || value.includes('\0')) invalid()
  return value.trim()
}

/** 模型生成的参数可能不符合声明。按普通工具错误返回，让模型可修正本次调用。 */
export function parseInteraction(name: unknown, input: unknown, requestId: string, hostCallId: string): Interaction | null {
  try {
    if (name === 'ask_user') {
      const { question, options, multiple, recommended } = record(input, ['question', 'options', 'multiple', 'recommended'])
      if (!Array.isArray(options) || options.length < 2 || options.length > 4 || multiple !== undefined && typeof multiple !== 'boolean') return null
      const labels = options.map(value => bounded(value, 250))
      if (new Set(labels).size !== labels.length) return null
      if (recommended !== undefined && (typeof recommended !== 'number' || !Number.isInteger(recommended) || recommended < 1 || recommended > labels.length)) return null
      return { kind: 'question', requestId, hostCallId, question: bounded(question, 1000), options: labels,
        multiple: multiple === true, recommended }
    }
    if (name === 'submit_plan') {
      const { title, markdown } = record(input, ['title', 'markdown'])
      return { kind: 'plan', requestId, hostCallId, title: bounded(title, 160), markdown: bounded(markdown, 24000) }
    }
  } catch { return null }
  return null
}

export function parseReply(value: unknown): InteractionReply {
  const { kind } = record(value, ['kind', 'text', 'indices'])
  if (kind === 'skip' || kind === 'accept') { record(value, ['kind']); return { kind } }
  if (kind === 'revise') return { kind, text: bounded(record(value, ['kind', 'text']).text, 4000) }
  if (kind !== 'answer') invalid()
  const { indices, text } = record(value, ['kind', 'indices', 'text'])
  if (!Array.isArray(indices) || indices.length > 4 || new Set(indices).size !== indices.length
    || !indices.every(index => Number.isInteger(index) && index >= 0 && index < 4)
    || typeof text !== 'string' || text.length > 4000 || text.includes('\0') || !indices.length && !text.trim()) invalid()
  return { kind, indices, text: text.trim() }
}

export function interactionResult(card: Interaction, reply: InteractionReply): ToolResult {
  if (reply.kind === 'skip') {
    return card.kind === 'question'
      ? { uiSummary: '已跳过问题', llmContent: '用户已跳过问题。请勿将跳过当成同意或授权。' }
      : { uiSummary: '已放弃计划', llmContent: '用户已放弃这份计划，请停止实施。' }
  }
  if (card.kind === 'question' && reply.kind === 'answer') {
    if ((!card.multiple && reply.indices.length > 1) || reply.indices.some(index => !card.options[index])) invalid()
    const answer = [...reply.indices.map(index => card.options[index]), reply.text].filter(Boolean).join('\n')
    return { uiSummary: '已收到用户回答', llmContent: '用户的回答：\n' + answer }
  }
  if (card.kind === 'plan' && reply.kind === 'accept') {
    return { uiSummary: '已采用计划', llmContent: '用户已采用计划。这不是写入或执行授权，请总结方案并等待用户发起实施请求。' }
  }
  if (card.kind === 'plan' && reply.kind === 'revise') {
    return { uiSummary: '已提交修改意见', llmContent: '用户希望调整计划，请按以下意见修改：\n' + reply.text }
  }
  return invalid()
}
