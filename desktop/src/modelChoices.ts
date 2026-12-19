// 仅使用主进程投影的可用档位和价格状态，渲染进程不加载内核或密钥。
// 制作人：Moriarty_Dox
import type { ModelChoice, ModelSelection, ModelSettings } from '../shared/services.js'
import type { ConnectionSnapshot } from '../shared/api.js'

export type PickerMode = 'model' | 'effort' | 'context'
export const EFFORT_NAMES = { none: '关闭', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' }
const EFFORT_DETAILS = {
  none: '不启用额外推理', low: '优先速度，适合简单修改', medium: '兼顾速度和推理深度',
  high: '适合调试与多步修改', xhigh: '适合复杂重构，耗时更长', max: '处理高难度任务，可能增加费用',
}

export function tokenLabel(tokens: number) {
  if (tokens < 1000) return String(tokens)
  const scale = tokens >= 1_000_000 ? 1_000_000 : 1000
  return Number((tokens / scale).toFixed(2)) + (scale === 1000 ? 'K' : 'M')
}

export function activeModel(configuration: ModelSettings | null, snapshot: ConnectionSnapshot) {
  const provider = configuration?.providers.find(item => item.id === (snapshot.provider ?? configuration.provider))
  const model = provider?.models.find(item => item.value === (snapshot.model ?? configuration?.model))
  return { provider, model, effort: model?.efforts.length ? snapshot.reasoningEffort ?? model.effectiveEffort : undefined }
}

export function contextEstimate(usage: ConnectionSnapshot['contextUsage'], draft: string) {
  if (!usage) return undefined
  const input = Math.ceil(draft.length / 3)
  const used = usage.used + input
  return { ...usage, used, input, remaining: Math.max(0, usage.window - used),
    percent: Math.min(100, Math.round(used / usage.window * 100)) }
}

export interface PickerOption {
  key: string; title: string; hint: string; tag?: string
  active: boolean; disabled?: boolean; image?: boolean; selection: ModelSelection
}

export function pickerOptions(mode: PickerMode, settings: ModelSettings, snapshot: ConnectionSnapshot, query: string): PickerOption[] {
  const { provider, model, effort } = activeModel(settings, snapshot)
  const overrides = settings.environmentOverrides
  if (mode === 'model') {
    const match = query.trim().toLowerCase().split(/\s+/)
    const sources = settings.providers.filter(item => item === provider || item.configured)
    return sources.sort((a, b) => Number(b === provider) - Number(a === provider)).flatMap(source =>
      source.models.filter(item => match.every(word =>
        [item.value, source.id, source.name, item.hint].join(' ').toLowerCase().includes(word)))
        .map((item): PickerOption => ({
          key: source.id + ':' + item.value, title: item.value, image: item.imageInput,
          tag: source.name, hint: [tokenLabel(item.contextWindow), modelDescription(item)].filter(Boolean).join(' · '),
          active: source === provider && item === model,
          disabled: overrides.includes('DCODE_MODEL') || (overrides.includes('DCODE_PROVIDER') && source !== provider),
          selection: { provider: source.id, model: item.value },
        })))
  }
  if (!provider || !model) return []
  const base = { provider: provider.id, model: model.value }
  if (mode === 'effort') {
    return model.efforts.map(value => ({
      key: value, active: effort === value, title: EFFORT_NAMES[value], tag: value, hint: EFFORT_DETAILS[value],
      disabled: overrides.includes('DCODE_REASONING_EFFORT'), selection: { ...base, reasoningEffort: value },
    }))
  }
  return model.contextOptions.map(value => ({
    key: String(value), title: tokenLabel(value),
    active: (snapshot.contextUsage?.window ?? model.contextWindow) === value,
    hint: value === model.contextOptions.at(-1) ? '默认窗口' : '更早压缩历史，减少长对话开销',
    selection: { ...base, contextWindow: value },
  }))
}

function modelDescription(item: ModelChoice) {
  return item.hint?.replace(/\s*· 多档上下文$/, '').replace(/(?:^| · )\d+(?:\.\d+)?[KM](?= · |$)/, '')
    .replace(/^ · /, '') || (item.pricing === 'unknown' ? '价格未知' : '')
}
