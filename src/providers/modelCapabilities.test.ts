// 新模型和历史配置共享同一套协议、视觉与推理能力判断。
// 制作人：Moriarty_Dox
import { describe, expect, it } from 'vitest'
import { OPENAI_CHAT_MODELS, getOpenAIModelHint, normalizeOpenAIModelId } from './openaiModels.js'
import { getModelContextOptions, getModelContextWindow, resolveContextWindow, contextOverrideKey } from './contextWindow.js'
import { effectiveEffort, getModelCapabilities, usesResponsesApi } from './modelCapabilities.js'
import { estimateRequestTokens } from '../core/contextUsage.js'
import type { DeepMessage } from '../core/types.js'

describe('最新模型能力目录', () => {
  it('优先推荐四个新档位，旧配置保留退役提示，日期快照窗口和协议一致', () => {
    expect(OPENAI_CHAT_MODELS.slice(0, 4)).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'])
    expect(new Set(OPENAI_CHAT_MODELS).size).toBe(OPENAI_CHAT_MODELS.length)
    for (const target of ['gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5-pro', 'o3', 'o3-pro']) {
      expect(OPENAI_CHAT_MODELS).not.toContain(target)
      expect(getOpenAIModelHint(target, 'gpt-6-luna')).toContain('下线')
    }
    const model = 'gpt-6.3-astra-2026-12-01'
    expect(normalizeOpenAIModelId(model)).toBe('gpt-6.3-astra')
    expect(usesResponsesApi(model)).toBe(true)
    expect(getModelContextWindow('openai', model)).toBe(1050000)
    expect(getModelContextOptions('openai', model)).toEqual([128000, 272000, 512000, 1050000])
    const overrides = { [contextOverrideKey('openai', model)]: 272000 }
    expect(resolveContextWindow('openai', model, overrides)).toBe(272000)
    expect(resolveContextWindow('openai', 'gpt-6.2-sol', overrides)).toBe(1050000)
    expect(getModelContextWindow('openai', 'gpt-5.4-nano')).toBe(400000)
    expect(getModelContextOptions('zhipu', 'glm-5.4')).toEqual([128000, 256000, 512000, 1000000])
  })

  it.each([
    ['openai', 'gpt-6.3-astra', true], ['openai', 'gpt-6.2-sol', true], ['openai', 'gpt-6.1-terra', true],
    ['custom', 'gpt-6.3-astra', false], ['openai', 'gpt-4o-transcribe', false],
    ['deepseek', 'deepseek-flash', true], ['deepseek', 'deepseek-v4-flash-vision-exp', true],
    ['deepseek', 'deepseek-v4-pro', false], ['zhipu', 'glm-5.3', false],
    ['zhipu', 'glm-5.4', true], ['zhipu', 'glm-5.3-flash', true], ['zhipu', 'glm-5.3-flashx', true],
    ['zhipu', 'glm-4.6v-flash', true], ['zhipu', 'glm-5v-turbo', true], ['zhipu', 'glm-4.7-flash', false],
    ['ollama', 'glm-5.4', false],
  ] as const)('%s/%s 的附图能力为 %s', (provider, model, image) => {
    expect(getModelCapabilities(provider, model).imageInput).toBe(image)
  })

  it('隐藏推理时强制型与可选型模型各自遵守协议', () => {
    const required = getModelCapabilities('zhipu', 'glm-5.4')
    const optional = getModelCapabilities('zhipu', 'glm-5.2')
    expect(effectiveEffort(required, 'xhigh', false)).toBe('max')
    expect(effectiveEffort(required, 'medium', false)).toBe('high')
    expect(effectiveEffort(optional, 'low')).toBe('high')
    expect(effectiveEffort(optional, 'max', false)).toBe('none')
    expect(effectiveEffort(getModelCapabilities('openai', 'gpt-6.2-sol'), 'xhigh', false)).toBe('xhigh')
    expect(effectiveEffort(getModelCapabilities('custom', 'gpt-6.2-sol'), 'xhigh')).toBeUndefined()
  })

  it('只在实际回传历史推理的请求中计入对应的 Token', () => {
    const messages: DeepMessage[] = [{ role: 'assistant', content: '完成', reasoning: 'reasoning '.repeat(1000), reasoningProvider: 'deepseek' }]
    const tools = [{ type: 'function' as const, function: { name: 'list_files' } }]
    const plain = estimateRequestTokens([{ role: 'assistant', content: '完成' }], tools)
    expect(estimateRequestTokens(messages, tools, 'deepseek', 'deepseek-flash')).toBeGreaterThan(plain + 1000)
    expect(estimateRequestTokens(messages, tools, 'zhipu', 'glm-5.4')).toBe(plain)
    expect(estimateRequestTokens(messages, [], 'deepseek', 'deepseek-flash')).toBeLessThan(plain)
  })
})
