// 多 Provider 用量与成本估算。
// 按 Provider + 模型选择价目；免费模型（智谱 Flash、Ollama 等）成本为 0，不再回退 DeepSeek 价。
// 制作人：Moriarty_Dox

import { DEFAULT_MODEL, PRO_MODEL } from '../constants.js'
import type { DeepSeekUsage } from '../deepseek/pricing.js'
import { normalizeOpenAIModelId, OPENAI_CHAT_MODELS } from './openaiModels.js'
import type { ProviderId } from './types.js'
import { isZhipuFreeModel, ZHIPU_PAID_MODELS } from './zhipuModels.js'

/** 单模型价格（美元 / 百万 token）。 */
interface ModelPricing {
  inputCacheHit: number
  inputCacheMiss: number
  inputCacheWrite?: number
  output: number
}

// DeepSeek 高峰价，低峰价为一半，采用高峰价做保守预算估算。
// 来源：https://api-docs.deepseek.com/quick_start/pricing/
const DEEPSEEK_FLASH_PRICE: ModelPricing = { inputCacheHit: 0.006, inputCacheMiss: 0.3, output: 1.2 }
/** DeepSeek 价目表。 */
const DEEPSEEK_PRICING: Record<string, ModelPricing> = {
  [DEFAULT_MODEL]: DEEPSEEK_FLASH_PRICE,
  [PRO_MODEL]: {
    inputCacheHit: 0.044,
    inputCacheMiss: 1.32,
    output: 3.96,
  },
  'deepseek-v4-flash': DEEPSEEK_FLASH_PRICE,
  'deepseek-v4-flash-vision-exp': DEEPSEEK_FLASH_PRICE,
  'deepseek-chat': {
    inputCacheHit: 0.0028,
    inputCacheMiss: 0.14,
    output: 0.28,
  },
  'deepseek-reasoner': {
    inputCacheHit: 0.0028,
    inputCacheMiss: 0.14,
    output: 0.28,
  },
}

/** OpenAI 简化价目（USD / 1M tokens，参考官方公开价）。 */
const OPENAI_PRICING: Record<string, ModelPricing> = {
  // https://developers.openai.com/api/docs/pricing（2026-12-19，Standard，短上下文）
  'gpt-6.3-astra': { inputCacheHit: 0.4, inputCacheMiss: 8, inputCacheWrite: 10, output: 40 },
  'gpt-6.2-astra': { inputCacheHit: 0.4, inputCacheMiss: 8, inputCacheWrite: 10, output: 40 },
  'gpt-6.2-sol': { inputCacheHit: 0.1, inputCacheMiss: 2, inputCacheWrite: 2.5, output: 10 },
  'gpt-6.1-terra': { inputCacheHit: 0.05, inputCacheMiss: 1, inputCacheWrite: 1.25, output: 5 },
  'gpt-6-sol': { inputCacheHit: 0.2, inputCacheMiss: 2, inputCacheWrite: 2.5, output: 10 },
  'gpt-6-astra': { inputCacheHit: 1, inputCacheMiss: 10, inputCacheWrite: 12.5, output: 50 },
  'gpt-6.1-sol': { inputCacheHit: 0.1, inputCacheMiss: 2, inputCacheWrite: 2.5, output: 10 },
  'gpt-6-luna': { inputCacheHit: 0.01, inputCacheMiss: 0.1, inputCacheWrite: 0.125, output: 0.5 },
  'gpt-5.6-sol': { inputCacheHit: 0.5, inputCacheMiss: 5, inputCacheWrite: 6.25, output: 30 },
  'gpt-5.6': { inputCacheHit: 0.5, inputCacheMiss: 5, inputCacheWrite: 6.25, output: 30 },
  'gpt-5.6-terra': { inputCacheHit: 0.2, inputCacheMiss: 2, inputCacheWrite: 2.5, output: 12 },
  'gpt-5.6-luna': { inputCacheHit: 0.02, inputCacheMiss: 0.2, inputCacheWrite: 0.25, output: 1.2 },
  'gpt-4o-mini': { inputCacheHit: 0.075, inputCacheMiss: 0.15, output: 0.6 },
  'gpt-4o': { inputCacheHit: 1.25, inputCacheMiss: 2.5, output: 10 },
  'gpt-4.1': { inputCacheHit: 0.5, inputCacheMiss: 2, output: 8 },
  'gpt-4.1-mini': { inputCacheHit: 0.1, inputCacheMiss: 0.4, output: 1.6 },
  'gpt-4.1-nano': { inputCacheHit: 0.1, inputCacheMiss: 0.1, output: 0.4 },
  'gpt-5.5': { inputCacheHit: 0.5, inputCacheMiss: 5, output: 30 },
  'gpt-5.5-pro': { inputCacheHit: 30, inputCacheMiss: 30, output: 180 },
  'gpt-5.4': { inputCacheHit: 0.25, inputCacheMiss: 2.5, output: 15 },
  'gpt-5.4-pro': { inputCacheHit: 30, inputCacheMiss: 30, output: 180 },
  'gpt-5.4-mini': { inputCacheHit: 0.075, inputCacheMiss: 0.75, output: 4.5 },
  'gpt-5.4-nano': { inputCacheHit: 0.02, inputCacheMiss: 0.2, output: 1.25 },
  'gpt-5': { inputCacheHit: 2.5, inputCacheMiss: 2.5, output: 10 },
  'gpt-5-mini': { inputCacheHit: 0.5, inputCacheMiss: 0.5, output: 2 },
  'gpt-5-nano': { inputCacheHit: 0.15, inputCacheMiss: 0.15, output: 0.6 },
  'gpt-5-pro': { inputCacheHit: 5, inputCacheMiss: 5, output: 20 },
  'gpt-5.2': { inputCacheHit: 0.175, inputCacheMiss: 1.75, output: 14 },
  'gpt-5.2-pro': { inputCacheHit: 21, inputCacheMiss: 21, output: 168 },
  // Codex 编码专用模型：定价对齐同代 gpt-5.4 档（输入 2.5 / 输出 15）。
  // 此前缺该条目，导致选用 gpt-5.3-codex 时成本被算作 0、误显示为「免费」。
  'gpt-5.3-codex': { inputCacheHit: 2.5, inputCacheMiss: 2.5, output: 15 },
  'gpt-5.1': { inputCacheHit: 0.125, inputCacheMiss: 1.25, output: 10 },
  'gpt-5.1-mini': { inputCacheHit: 0.5, inputCacheMiss: 0.5, output: 2 },
  'o3': { inputCacheHit: 10, inputCacheMiss: 10, output: 40 },
  'o3-pro': { inputCacheHit: 20, inputCacheMiss: 20, output: 80 },
}

// 国产端点按人民币计费；统一美元展示使用固定预算换算（1 USD = 7.2 CNY），
// 这不是实时汇率，实际扣费以智谱账单为准。来源：docs.bigmodel.cn/cn/guide/start/pricing
function cnyPrice(input: number, cached: number, output: number): ModelPricing {
  return { inputCacheMiss: input / 7.2, inputCacheHit: cached / 7.2, output: output / 7.2 }
}

/** 智谱按量计费预算（USD / 1M tokens）。 */
const ZHIPU_PRICING: Record<string, ModelPricing> = {
  'glm-5.4': cnyPrice(8, 2, 28),
  'glm-5.3': cnyPrice(8, 2, 28),
  'glm-5.3-flash': cnyPrice(0.8, 0.23, 2.8),
  'glm-5.3-flashx': cnyPrice(2, 0.57, 7),
  'glm-5.2': cnyPrice(8, 2, 28),
  'glm-5.1': cnyPrice(6, 1.3, 24),
  'glm-5': cnyPrice(4, 1, 18),
  'glm-5-turbo': cnyPrice(5, 1.2, 22),
  'glm-5v-turbo': cnyPrice(5, 1.2, 22),
  'glm-4.7': cnyPrice(2, 0.4, 8),
  'glm-4.6': { inputCacheHit: 0.11, inputCacheMiss: 0.6, output: 2.2 },
  'glm-4.5': { inputCacheHit: 0.11, inputCacheMiss: 0.6, output: 2.2 },
  'glm-4.5-x': { inputCacheHit: 0.45, inputCacheMiss: 2.2, output: 8.9 },
  'glm-4.5-air': cnyPrice(0.8, 0.16, 2),
  'glm-4.5-airx': { inputCacheHit: 0.22, inputCacheMiss: 1.1, output: 4.5 },
  'glm-4.7-flashx': cnyPrice(0.5, 0.1, 3),
  'glm-4-flashx-250414': cnyPrice(0.1, 0.05, 0.1),
  'glm-4-long': cnyPrice(1, 0.5, 1),
}

/** 智谱部分模型按整次请求的输入长度、输出长度分档。 */
function zhipuPrice(model: string, usage: DeepSeekUsage): ModelPricing {
  if ((usage.prompt_tokens ?? 0) >= 32_000) {
    if (model === 'glm-5.1') return cnyPrice(8, 2, 28)
    if (model === 'glm-5') return cnyPrice(6, 1.5, 22)
    if (model === 'glm-5-turbo' || model === 'glm-5v-turbo') return cnyPrice(7, 1.8, 26)
    if (model === 'glm-4.7') return cnyPrice(4, 0.8, 16)
    if (model === 'glm-4.5-air') return cnyPrice(1.2, 0.24, 8)
  } else if ((usage.completion_tokens ?? 0) >= 200) {
    if (model === 'glm-4.7') return cnyPrice(3, 0.6, 14)
    if (model === 'glm-4.5-air') return cnyPrice(0.8, 0.16, 6)
  }
  return ZHIPU_PRICING[model]
}

/**
 * 判断该 Provider+模型 是否按免费计（成本恒为 0）。
 * @param providerId Provider 标识。
 * @param model 模型名。
 * @returns 免费返回 true。
 */
export function isFreeModelForProvider(providerId: ProviderId, model: string): boolean {
  if (providerId === 'ollama') return true
  if (providerId === 'zhipu') {
    return isZhipuFreeModel(model)
  }
  return false
}

/**
 * 模型的「定价已知度」状态。
 * - free：明确免费（本地后端、智谱免费模型等），成本恒为 0；
 * - priced：已配置价目表，成本可按 token 估算；
 * - unknown：既非免费、又未在价目表中登记——成本无法估算（旧实现会误算作 0/显示「免费」）。
 */
export type ModelPricingStatus = 'free' | 'priced' | 'unknown'

/**
 * 返回某 Provider+模型 的定价已知度状态，供展示层区分「免费」与「未知价格」。
 * 关键作用：避免把「未配置价目的收费模型」误显示为「免费」而误导用户。
 * 注意：DeepSeek 对未知模型会回退到默认模型价目（始终视为 priced），与 OpenAI/智谱「未知即 unknown」不同——
 * 这是有意为之：DeepSeek 全系同源、价位相近，回退估算比显示「未知」更有参考价值。
 * @param providerId Provider 标识。
 * @param model 模型名。
 * @returns 定价状态。
 */
export function getModelPricingStatus(
  providerId: ProviderId,
  model: string,
): ModelPricingStatus {
  if (isFreeModelForProvider(providerId, model)) return 'free'
  if (providerId === 'deepseek') return 'priced' // 未知模型回退默认价，仍可估算。
  if (providerId === 'openai') return Object.hasOwn(OPENAI_PRICING, normalizeOpenAIModelId(model)) ? 'priced' : 'unknown'
  if (providerId === 'zhipu') return Object.hasOwn(ZHIPU_PRICING, model.trim().toLowerCase()) ? 'priced' : 'unknown'
  // 自定义端点可能收费，不能凭 Provider 名称推断免费。
  return 'unknown'
}

/**
 * 按 token 用量与价目表计算单次请求成本（美元）。
 * @param pricing 价目。
 * @param usage 用量。
 * @returns 成本美元数。
 */
function calcCostFromPricing(pricing: ModelPricing, usage: DeepSeekUsage): number {
  const promptTokens = usage.prompt_tokens ?? 0
  const cacheHit = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0
  const cacheMiss = usage.prompt_cache_miss_tokens ?? Math.max(0, promptTokens - cacheHit)
  const ttl = usage.prompt_tokens_details?.cache_write_tokens_details
  const writeTotal = usage.prompt_cache_write_tokens ?? usage.prompt_tokens_details?.cache_write_tokens
    ?? (ttl?.ttl_30m_tokens ?? 0) + (ttl?.ttl_12h_tokens ?? 0)
  const cacheWrite = Math.min(cacheMiss, Math.max(0, writeTotal))
  // 12 小时写入按 30 分钟的两倍计。两个时长均已包含在写入总量中。
  const longWrite = pricing.inputCacheWrite ? Math.min(cacheWrite, Math.max(0, ttl?.ttl_12h_tokens ?? 0)) : 0
  const outputTokens = usage.completion_tokens ?? 0
  return (
    (cacheHit * pricing.inputCacheHit +
      (cacheMiss - cacheWrite) * pricing.inputCacheMiss +
      (cacheWrite + longWrite) * (pricing.inputCacheWrite ?? pricing.inputCacheMiss) +
      outputTokens * pricing.output) /
    1_000_000
  )
}

/**
 * 根据 Provider + 模型 + usage 计算单次请求成本（美元）。
 * @param providerId Provider 标识。
 * @param model 模型名。
 * @param usage 接口返回的用量。
 * @returns 成本（美元）；免费或未知 OpenAI 模型为 0。
 */
export function calcCostForProvider(
  providerId: ProviderId,
  model: string,
  usage: DeepSeekUsage,
): number {
  if (isFreeModelForProvider(providerId, model)) return 0
  model = providerId === 'openai' ? normalizeOpenAIModelId(model) : model.trim().toLowerCase()

  if (providerId === 'deepseek') {
    const pricing = Object.hasOwn(DEEPSEEK_PRICING, model) ? DEEPSEEK_PRICING[model] : DEEPSEEK_FLASH_PRICE
    return calcCostFromPricing(pricing, usage)
  }

  if (providerId === 'openai') {
    if (!Object.hasOwn(OPENAI_PRICING, model)) return 0
    const pricing = OPENAI_PRICING[model]
    if (!pricing) return 0
    if (/^gpt-(?:6(?:[.-]|$)|5\.6(?:-|$)|5\.[45](?:-pro)?$)/.test(model) && (usage.prompt_tokens ?? 0) > 272_000) {
      return calcCostFromPricing({ inputCacheHit: pricing.inputCacheHit * 2,
        inputCacheMiss: pricing.inputCacheMiss * 2,
        inputCacheWrite: pricing.inputCacheWrite === undefined ? undefined : pricing.inputCacheWrite * 2,
        output: pricing.output * 1.5 }, usage)
    }
    return calcCostFromPricing(pricing, usage)
  }

  if (providerId === 'zhipu') {
    if (!Object.hasOwn(ZHIPU_PRICING, model)) return 0
    return calcCostFromPricing(zhipuPrice(model, usage), usage)
  }

  return 0
}

/** 导出智谱已知收费模型列表（供测试断言）。 */
export const ZHIPU_PRICED_MODELS = [...ZHIPU_PAID_MODELS.filter((m) => m in ZHIPU_PRICING)]

/** 导出 OpenAI 已知模型列表（供测试断言）。 */
export const OPENAI_PRICED_MODELS = [...OPENAI_CHAT_MODELS.filter((m) => m in OPENAI_PRICING)]
