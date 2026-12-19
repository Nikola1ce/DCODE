// Provider 感知计费单元测试。
// 制作人：Moriarty_Dox

import { describe, expect, it } from 'vitest'
import { DEFAULT_MODEL } from '../constants.js'
import { formatCost } from '../deepseek/pricing.js'
import {
  calcCostForProvider,
  getModelPricingStatus,
  isFreeModelForProvider,
} from './pricing.js'
import { OPENAI_CHAT_MODELS } from './openaiModels.js'
import { ZHIPU_FREE_MODELS, ZHIPU_PAID_MODELS } from './zhipuModels.js'

const sampleUsage = {
  prompt_tokens: 1000,
  completion_tokens: 500,
  prompt_cache_hit_tokens: 200,
  prompt_cache_miss_tokens: 800,
}

describe('providers/pricing', () => {
  it.each([
    ['gpt-6.3-astra', 8, 0.4, 10, 40], ['gpt-6.2-sol', 2, 0.1, 2.5, 10],
    ['gpt-6.1-terra', 1, 0.05, 1.25, 5], ['gpt-6-luna', 0.1, 0.01, 0.125, 0.5],
  ] as const)('%s 缓存命中、30 分钟/12 小时写入按各自价格计费，不重复计算', (model, input, hit, write, output) => {
    const amount = calcCostForProvider('openai', model, { prompt_tokens: 1000, completion_tokens: 100,
      prompt_tokens_details: { cached_tokens: 300, cache_write_tokens: 600,
        cache_write_tokens_details: { ttl_30m_tokens: 500, ttl_12h_tokens: 100 } } })
    expect(amount).toBeCloseTo((100 * input + 300 * hit + 700 * write + 100 * output) / 1e6, 10)
  })

  it('按单次请求实际输入长度分档，快照 ID 保持同价，短窗口型号不触发长窗口加价', () => {
    const model = 'gpt-6.3-astra-2026-12-01'
    expect(getModelPricingStatus('openai', model)).toBe('priced')
    expect(calcCostForProvider('openai', model, { prompt_tokens: 272000, completion_tokens: 1000 }))
      .toBeCloseTo((272000 * 8 + 1000 * 40) / 1e6, 10)
    expect(calcCostForProvider('openai', model, { prompt_tokens: 272001, completion_tokens: 1000,
      prompt_cache_hit_tokens: 100000, prompt_cache_write_tokens: 50000 }))
      .toBeCloseTo((122001 * 16 + 100000 * 0.8 + 50000 * 20 + 1000 * 60) / 1e6, 10)
    expect(calcCostForProvider('openai', 'gpt-5.4-mini', { prompt_tokens: 300000 })).toBeCloseTo(0.225, 10)
  })

  it('智谱 GLM-5.4、Flash 按公开人民币单价换算，5.1 在 32K 分档', () => {
    expect(calcCostForProvider('zhipu', 'GLM-5.4', sampleUsage)).toBeCloseTo((800 * 8 + 200 * 2 + 500 * 28) / 7.2e6, 10)
    expect(calcCostForProvider('zhipu', 'glm-5.3-flash', sampleUsage)).toBeCloseTo((800 * 0.8 + 200 * 0.23 + 500 * 2.8) / 7.2e6, 10)
    expect(calcCostForProvider('zhipu', 'glm-5.1', { prompt_tokens: 31999 })).toBeCloseTo(31999 * 6 / 7.2e6, 10)
    expect(calcCostForProvider('zhipu', 'glm-5.1', { prompt_tokens: 32000 })).toBeCloseTo(32000 * 8 / 7.2e6, 10)
    expect(getModelPricingStatus('zhipu', 'glm-4.6v-flash')).toBe('free')
    expect(getModelPricingStatus('openai', 'constructor')).toBe('unknown')
  })

  it('GPT-6.1 按 OpenAI cached_tokens 计算缓存优惠', () => {
    const cost = calcCostForProvider('openai', 'gpt-6.1-sol', {
      prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 800 },
    })
    expect(cost).toBeCloseTo((800 * 0.1 + 200 * 2 + 100 * 10) / 1_000_000)
  })
  it('GPT-6 长输入按官方倍率估算，272K 边界不提前加价', () => {
    const atLimit = calcCostForProvider('openai', 'gpt-6-luna', { prompt_tokens: 272_000, completion_tokens: 100 })
    const above = calcCostForProvider('openai', 'gpt-6-luna', { prompt_tokens: 272_001, completion_tokens: 100 })
    expect(atLimit).toBeCloseTo((272_000 * 0.1 + 100 * 0.5) / 1_000_000)
    expect(above).toBeCloseTo((272_001 * 0.2 + 100 * 0.75) / 1_000_000)
  })
  it('缓存写入按单独费率计价，不重复计算未缓存输入', () => {
    expect(calcCostForProvider('openai', 'gpt-6.1-sol', {
      prompt_tokens: 1000, completion_tokens: 100,
      prompt_tokens_details: { cached_tokens: 400, cache_write_tokens: 300 },
    })).toBeCloseTo((400 * 0.1 + 300 * 2.5 + 300 * 2 + 100 * 10) / 1_000_000)
  })
  it('zhipu glm-4-flash 免费', () => {
    expect(isFreeModelForProvider('zhipu', 'glm-4-flash')).toBe(true)
    expect(calcCostForProvider('zhipu', 'glm-4-flash', sampleUsage)).toBe(0)
    expect(formatCost(0)).toBe('免费')
  })

  it('zhipu glm-4.7 按量计费', () => {
    expect(isFreeModelForProvider('zhipu', 'glm-4.7')).toBe(false)
    const cost = calcCostForProvider('zhipu', 'glm-4.7', sampleUsage)
    expect(cost).toBeGreaterThan(0)
  })

  it('deepseek 使用 DeepSeek 价目', () => {
    const cost = calcCostForProvider('deepseek', DEFAULT_MODEL, sampleUsage)
    expect(cost).toBeGreaterThan(0)
  })

  it('openai gpt-4o-mini 使用 OpenAI 价目', () => {
    const cost = calcCostForProvider('openai', 'gpt-4o-mini', sampleUsage)
    expect(cost).toBeGreaterThan(0)
  })

  it('openai 未知模型不回退 DeepSeek 价', () => {
    const cost = calcCostForProvider('openai', 'unknown-model-xyz', sampleUsage)
    expect(cost).toBe(0)
  })

  it('ollama 免费', () => {
    expect(calcCostForProvider('ollama', 'llama3.2', sampleUsage)).toBe(0)
  })
})

describe('定价表与可选模型清单一致性（回归保护）', () => {
  it('每个 OpenAI 可选模型都必须有定价条目（否则会被误显示为免费）', () => {
    const missing = OPENAI_CHAT_MODELS.filter(
      (m) => getModelPricingStatus('openai', m) !== 'priced',
    )
    expect(missing).toEqual([])
  })

  it('每个智谱「付费」可选模型都必须有定价条目', () => {
    const missing = ZHIPU_PAID_MODELS.filter(
      (m) => getModelPricingStatus('zhipu', m) !== 'priced',
    )
    expect(missing).toEqual([])
  })

  it('智谱免费模型状态为 free', () => {
    for (const m of ZHIPU_FREE_MODELS) {
      expect(getModelPricingStatus('zhipu', m)).toBe('free')
    }
  })
})

describe('getModelPricingStatus（区分免费/有价/未知）', () => {
  it('本地 Ollama 免费，自定义后端价格未知', () => {
    expect(getModelPricingStatus('ollama', 'any')).toBe('free')
    expect(getModelPricingStatus('custom', 'any')).toBe('unknown')
  })

  it('DeepSeek 任意模型视为 priced（未知模型回退默认价仍可估算）', () => {
    expect(getModelPricingStatus('deepseek', DEFAULT_MODEL)).toBe('priced')
    expect(getModelPricingStatus('deepseek', 'unknown-ds-model')).toBe('priced')
  })

  it('OpenAI/智谱 未配置价目的收费模型为 unknown（不再误判免费）', () => {
    expect(getModelPricingStatus('openai', 'unknown-model-xyz')).toBe('unknown')
    expect(getModelPricingStatus('zhipu', 'glm-unknown-paid')).toBe('unknown')
  })

  it('此前缺失定价的 gpt-5.3-codex 现已为 priced', () => {
    expect(getModelPricingStatus('openai', 'gpt-5.3-codex')).toBe('priced')
    expect(calcCostForProvider('openai', 'gpt-5.3-codex', sampleUsage)).toBeGreaterThan(0)
  })
})
