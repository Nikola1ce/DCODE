// OpenAI 文本模型清单（GPT-5+ 通过 Responses API 调用）。
// 仅收录 OpenAI 文档中当前对外提供、未标记 Deprecated 的文本对话模型；
// 不含历史快照 id（如 gpt-4-0613）与已下线型号。
// 制作人：Moriarty_Dox

/**
 * 当前可用的 OpenAI 文本模型（按推荐优先级排序）。
 * 来源：https://developers.openai.com/api/docs/models/all （2026-12-19）。
 */
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna'

export const OPENAI_CHAT_MODELS: readonly string[] = [
  // 官方当前推荐的四档模型。较早的型号仍可在下方选择。
  'gpt-6.3-astra',
  'gpt-6.2-sol',
  'gpt-6.1-terra',
  'gpt-6-luna',
  'gpt-6.2-astra',
  'gpt-6-astra',
  'gpt-6.1-sol',
  'gpt-6-sol',
  'gpt-5.6-sol',
  'gpt-5.6',
  'gpt-5.6-terra',
  'gpt-5.6-luna',
  // —— 前沿 GPT-5.5 / 5.4 ——
  'gpt-5.5',
  'gpt-5.5-pro',
  'gpt-5.4',
  'gpt-5.4-pro',
  'gpt-5.4-mini',
  // —— GPT-5 系列 ——
  'gpt-5.2',
  'gpt-5.2-pro',
] as const

/** 主要模型的简短说明。 */
const OPENAI_MODEL_HINTS: Readonly<Record<string, string>> = {
  'gpt-6.3-astra': '旗舰 · 复杂编码、设计与研究',
  'gpt-6.2-sol': '日常编程与多步任务',
  'gpt-6.1-terra': '快速响应 · 视觉理解与写作',
  'gpt-6.2-astra': '复杂编程与文档编辑',
  'gpt-6-astra': '复杂推理与编码',
  'gpt-6.1-sol': '复杂编码与专业任务',
  'gpt-6-sol': '编程与工具调用',
  'gpt-6-luna': '高性价比 · 低延迟 · 1.05M 上下文',
  'gpt-5.6-sol': '复杂专业工作',
  'gpt-5.6': 'GPT-5.6 别名（Sol）',
  'gpt-5.6-terra': 'GPT-5.6 · 智能与成本平衡',
  'gpt-5.6-luna': 'GPT-5.6 · 高性价比高并发',
  'gpt-5.5': '前沿 · 复杂推理与编码',
  'gpt-5.5-pro': '前沿 Pro · 更强精度',
  'gpt-5.4': '前沿 · 专业工作',
  'gpt-5.4-pro': '前沿 Pro · 高难度任务',
  'gpt-5.4-mini': 'GPT-5.4 级 · 高性价比',
  'gpt-5.4-nano': 'GPT-5.4 级 · 极速低成本',
  'gpt-5.3-codex': 'Agentic 编码',
  'gpt-5.2': '上一代前沿',
  'gpt-5.2-pro': '上一代 Pro',
  'gpt-5.1': '编码与 Agent · 可调推理',
  'gpt-5.1-mini': '5.1 轻量',
  'gpt-4.1': 'GPT-4.1 旗舰',
  'gpt-4.1-mini': 'GPT-4.1 轻量',
  'gpt-4o-mini': '多模态 · 经济默认',
}

/**
 * 判断 OpenAI 模型是否允许自定义 temperature（非 API 默认值 1）。
 * GPT-5+ 前沿模型与 o 系列推理模型传 temperature=0.2 会返回 400。
 * @param modelId 模型 id。
 * @returns 允许自定义返回 true。
 */
export function openaiModelSupportsCustomTemperature(modelId: string): boolean {
  const id = modelId.toLowerCase()
  // o 系列推理模型。
  if (/^o\d/.test(id) || id.startsWith('o1') || id.startsWith('o3')) return false
  // GPT-5 及更新前沿系列（含 gpt-5.5、gpt-5.4-mini 等）。
  if (/^gpt-(?:[5-9]|\d{2,})(?:[.-]|$)/.test(id)) return false
  // Codex 专用模型。
  if (id.includes('codex')) return false
  return true
}

/**
 * 返回 OpenAI 模型在 /model 菜单中的 hint 文案。
 * @param modelId 模型 id。
 * @param defaultModelId 当前 Provider 默认模型（DCODE 配置默认）。
 * @returns hint 或 undefined。
 */
export function getOpenAIModelHint(modelId: string, defaultModelId: string): string | undefined {
  if (modelId === defaultModelId) return 'DCODE 默认 · 推荐'
  const id = normalizeOpenAIModelId(modelId)
  if (/^(?:gpt-5(?:-mini|-nano|-pro)?|o3(?:-pro)?)$/.test(id)) {
    return '官方已下线 · 请手动切换至 GPT-6 系列'
  }
  return Object.hasOwn(OPENAI_MODEL_HINTS, id) ? OPENAI_MODEL_HINTS[id] : undefined
}

/** 仅用于查找元数据。发给 API 的快照 ID 保持不变。 */
export function normalizeOpenAIModelId(model: string): string {
  return model.trim().toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, '')
}
