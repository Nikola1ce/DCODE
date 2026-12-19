// 把用户任务放在首段，并将引用和图片描述与正文分开。草稿恢复仅取正文，不隐式重发引用或图片。
// 制作人：Moriarty_Dox
const DIVIDER = '【本轮参考内容】\n'

export function composePrompt(text: string, references: string[], image?: string) {
  const context = [
    ...(image ? ['[本轮图片：' + image.replace(/[\r\n\0]/g, ' ') + ']'] : []),
    ...references.map(item => '引用：' + item),
  ]
  return [text.trim(), context.length ? DIVIDER + context.join('\n\n') : ''].filter(Boolean).join('\n\n')
}

export function promptParts(text: string) {
  const marker = text.startsWith(DIVIDER) ? 0 : text.indexOf('\n\n' + DIVIDER)
  if (marker < 0) return { body: text, context: '' }
  const context = text.slice(marker + (marker ? 2 : 0) + DIVIDER.length)
  if (!/^(?:引用：|\[本轮图片：)/.test(context)) return { body: text, context: '' }
  return { body: text.slice(0, marker), context }
}

export function promptTitle(text: string) {
  const { body, context } = promptParts(text)
  return (body.trim() || context).replace(/\s+/g, ' ').slice(0, 80) || '新会话'
}

export function previousDraft(text?: string) {
  if (!text || text.startsWith('[本轮图片：')) return undefined
  const { body } = promptParts(text)
  return body && body.length <= 32_000 ? body : undefined
}
