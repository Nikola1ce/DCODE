// 模型菜单仅使用主进程提供的能力与覆盖来源，不能虚构模型可用性。
// 制作人：Moriarty_Dox
import { describe, expect, it } from 'vitest'
import { EMPTY_SNAPSHOT } from '../shared/api.js'
import type { ModelSettings, ProviderSettings } from '../shared/services.js'
import { activeModel, contextEstimate, pickerOptions, tokenLabel } from './modelChoices.js'

const source: ProviderSettings = {
  id: 'openai', name: 'OpenAI', baseURL: '', model: 'gpt-6.3-astra', hasApiKey: true,
  configured: true, requiresApiKey: true, environmentKey: true, hasProxy: false,
  models: [{ value: 'gpt-6.3-astra', label: 'Astra', reasoning: 'responses', imageInput: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effectiveEffort: 'low', pricing: 'priced',
    contextWindow: 1050000, contextOptions: [128000, 272000, 1050000], hint: '旗舰 · 多档上下文' }],
}
const config: ModelSettings = { provider: 'openai', model: source.model, reasoningEffort: 'none', showThinking: false,
  environmentOverrides: [], providers: [source, { ...source, id: 'zhipu', name: '智谱 AI', configured: false, hasApiKey: false }] }

describe('会话内的模型选择', () => {
  it('只有已配置的免密钥本地服务进入快选', () => {
    const local = { ...source, name: 'Ollama', id: 'ollama' as const, hasApiKey: false, requiresApiKey: false }
    for (const configured of [true, false]) {
      const settings = { ...config, providers: [...config.providers, { ...local, configured }] }
      expect(pickerOptions('model', settings, EMPTY_SNAPSHOT, 'ollama')).toHaveLength(configured ? 1 : 0)
    }
  })
  it('模型搜索支持多词，未配置供应商不混入列表', () => {
    expect(pickerOptions('model', config, EMPTY_SNAPSHOT, 'astra 旗舰')).toMatchObject([{
      title: 'gpt-6.3-astra', image: true, active: true, hint: '1.05M · 旗舰', tag: 'OpenAI',
    }])
    expect(pickerOptions('model', config, EMPTY_SNAPSHOT, '智谱')).toEqual([])
    expect(activeModel(config, EMPTY_SNAPSHOT).effort).toBe('low')
    expect(activeModel(config, { ...EMPTY_SNAPSHOT, reasoningEffort: 'xhigh' }).effort).toBe('xhigh')
  })
  it('环境控制时禁用对应选项，按实际窗口和模型能力高亮档位', () => {
    const locked = { ...config, environmentOverrides: ['DCODE_MODEL', 'DCODE_REASONING_EFFORT'] }
    expect(pickerOptions('model', locked, EMPTY_SNAPSHOT, '')[0].disabled).toBe(true)
    const options = pickerOptions('effort', locked, EMPTY_SNAPSHOT, '')
    expect(options.map(item => item.key)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(options.every(item => item.disabled)).toBe(true)
    const snapshot = { ...EMPTY_SNAPSHOT, contextUsage: { used: 0, window: 272000, threshold: 244800 } }
    expect(pickerOptions('context', config, snapshot, '').filter(item => item.active)).toMatchObject([{ title: '272K' }])
  })
  it('草稿估算只计正文，无内核用量时不编造进度，超出上限时剩余为零', () => {
    expect(contextEstimate(undefined, 'abc')).toBeUndefined()
    expect(contextEstimate({ used: 99, window: 100, threshold: 90 }, '1234')).toMatchObject({ input: 2, used: 101, remaining: 0, percent: 100 })
    expect([99, 128000, 1050000].map(tokenLabel)).toEqual(['99', '128K', '1.05M'])
  })
})
