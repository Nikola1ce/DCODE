// 模型能力由内核统一解析，供请求构造、命令提示、桌面设置和 IDE 握手共用。
// 制作人：Moriarty_Dox
import { DEFAULT_MODEL, REASONING_EFFORTS, mapEffortToDeepSeek, type ReasoningEffort } from '../constants.js'
import { normalizeOpenAIModelId } from './openaiModels.js'
import type { ProviderId } from './types.js'
import type { DeepMessage } from '../core/types.js'

export interface ModelCapabilities {
  imageInput: boolean
  efforts: readonly ReasoningEffort[]
  reasoning: 'responses' | 'deepseek' | 'glm-required' | 'glm-optional' | 'default'
}

/** GPT-5+ 与 Pro/Codex 使用 Responses，其它供应商即使使用同名模型也不改变协议。 */
export function usesResponsesApi(model: string): boolean {
  return /^gpt-(?:[5-9]|\d{2,})(?:[.-]|$)/i.test(model) || /^(?:o\d.*-pro|codex-)/i.test(model)
}

export function getModelCapabilities(provider: ProviderId, model: string): ModelCapabilities {
  const id = provider === 'openai' ? normalizeOpenAIModelId(model) : model.trim().toLowerCase()
  if (provider === 'openai') {
    const imageInput = /^(?:gpt-4o|gpt-4\.1|gpt-[56])(?:[.-]|$)/.test(id) && !/audio|tts|transcribe/.test(id)
    if (!usesResponsesApi(id)) return { imageInput, efforts: [], reasoning: 'default' }
    let efforts: readonly ReasoningEffort[] = ['low', 'medium', 'high']
    if (/^gpt-6(?:\.\d+)?-(?:astra|sol)$/.test(id) && id !== 'gpt-6-sol') {
      efforts = ['low', 'medium', 'high', 'xhigh', 'max']
    } else if (/^gpt-(?:5\.6|6|[7-9]|\d{2,})(?:[.-]|$)/.test(id)) {
      efforts = REASONING_EFFORTS
    } else if (/^gpt-5\.[2-5](?:-|$)/.test(id)) {
      efforts = id.endsWith('-pro') ? ['medium', 'high', 'xhigh']
        : id.includes('codex') ? ['low', 'medium', 'high', 'xhigh']
        : ['none', 'low', 'medium', 'high', 'xhigh']
    } else if (id === 'gpt-5-pro') efforts = ['high']
    return { imageInput, efforts, reasoning: 'responses' }
  }
  if (provider === 'deepseek') {
    const imageInput = [DEFAULT_MODEL, 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(id)
    return { imageInput, efforts: ['none', 'low', 'high', 'max'], reasoning: 'deepseek' }
  }
  if (provider === 'zhipu') {
    const imageInput = /^glm-[\d.]+v(?:-|$)/.test(id) || /^glm-5\.(?:4|3-flashx?)$/.test(id)
    if (/^glm-5\.(?:4|3(?:-flashx?)?)$/.test(id)) {
      return { imageInput, efforts: ['low', 'high', 'max'], reasoning: 'glm-required' }
    }
    if (id === 'glm-5.2') return { imageInput, efforts: ['none', 'high', 'max'], reasoning: 'glm-optional' }
    return { imageInput, efforts: [], reasoning: 'default' }
  }
  return { imageInput: false, efforts: [], reasoning: 'default' }
}

/** 切换模型时只映射本次请求，不改写用户原先的全局偏好。 */
export function effectiveEffort(
  caps: ModelCapabilities,
  preferred: ReasoningEffort,
  thinking = true,
): ReasoningEffort | undefined {
  const { efforts, reasoning } = caps
  if (!efforts.length) return undefined
  if (!thinking && (reasoning === 'deepseek' || reasoning === 'glm-optional')) return 'none'
  if (efforts.includes(preferred)) return preferred
  if (reasoning === 'deepseek') return mapEffortToDeepSeek(preferred)
  if (preferred === 'none' || preferred === 'low') return efforts.find(value => value !== 'none')
  if (preferred === 'max' || preferred === 'xhigh') return efforts[efforts.length - 1]
  return 'high'
}

/** 用户主动选择强度时，可关闭推理的 Chat 模型同步更新开关。单纯换模型不改变偏好。 */
export function effortPatch(caps: ModelCapabilities, reasoningEffort: ReasoningEffort) {
  return caps.reasoning === 'deepseek' || caps.reasoning === 'glm-optional'
    ? { reasoningEffort, showThinking: reasoningEffort !== 'none' } : { reasoningEffort }
}

/** Chat Completions 的历史推理回传策略。Responses 由独立的 output 项续接。 */
function reasoningReplay(provider: ProviderId, model: string, hasTools: boolean) {
  const { reasoning } = getModelCapabilities(provider, model)
  if (reasoning === 'deepseek') return hasTools ? 'all' : 'none'
  if (reasoning === 'glm-required' || reasoning === 'glm-optional') return 'all'
  return provider === 'openai' ? 'none' : 'tools'
}

/** 请求构造和上下文估算必须选中同一批历史推理。 */
export function replayReasoningFor(provider: ProviderId, model: string, hasTools: boolean) {
  const mode = reasoningReplay(provider, model, hasTools)
  return (msg: DeepMessage): boolean => msg.role === 'assistant' && !!msg.reasoning && !msg.responseOutput
    && (!msg.reasoningProvider || msg.reasoningProvider === provider)
    && (mode === 'all' || (mode === 'tools' && !!msg.toolCalls?.length))
}

export function describeEffort(provider: ProviderId, model: string, preferred: ReasoningEffort, thinking: boolean): string {
  const caps = getModelCapabilities(provider, model)
  const applied = effectiveEffort(caps, preferred, thinking)
  if (!applied) return '使用模型默认设置'
  const note = caps.reasoning === 'glm-required' ? '（该模型始终开启思考）' : ''
  return `当前模型使用 ${applied}${note}`
}
