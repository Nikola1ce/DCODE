// 光标附近的补全和正文、引用分离回归。
// 制作人：Moriarty_Dox
import { describe, expect, it } from 'vitest'
import { completionAt, insertMention, removeCompletion } from './completion.js'
import { composePrompt, previousDraft, promptParts, promptTitle } from '../shared/prompt.js'

describe('输入区补全', () => {
  it('识别中文标点与光标所在位置，不吞掉后面的正文', () => {
    const draft = '看这里：@src/示例 然后测试'
    const cursor = draft.indexOf(' ')
    const match = completionAt(draft, cursor)!
    expect(match).toMatchObject({ mode: 'file', query: 'src/示例' })
    expect(removeCompletion(draft, match)).toEqual({ draft: '看这里： 然后测试', cursor: 4 })
    expect(completionAt(draft, cursor, cursor + 1)).toBeNull()
    expect(insertMention('修改这里', 2, 4)).toEqual({ draft: '修改 @', cursor: 4 })
  })
  it('跳过邮箱、路径与文本中的斜杠，支持换行后的命令', () => {
    for (const draft of ['a@b.com', '/etc/config', '提示 /plan', 'name@path', '/a_b', '@' + 'a'.repeat(201)]) {
      expect(completionAt(draft, draft.length)).toBeNull()
    }
    expect(completionAt('说明\n /PLAN', 9)).toMatchObject({ mode: 'command', query: 'plan' })
    expect(completionAt('@', 1)).toEqual({ mode: 'file', query: '', from: 0, end: 1 })
    expect(removeCompletion('前 @a 后', completionAt('前 @a 后', 4)!)).toEqual({ draft: '前 后', cursor: 2 })
  })
})

describe('用户消息与附加内容', () => {
  it('任务在前，标题和恢复草稿不带旧图片与引用，消息仍保留原引用', () => {
    const value = composePrompt('修改入口\n保留旧接口', ['app.ts:1\n一个选区'], '截图.png')
    expect(promptTitle(value)).toEqual('修改入口 保留旧接口')
    expect(previousDraft(value)).toBe('修改入口\n保留旧接口')
    expect(promptParts(value).context).toContain('引用：app.ts:1\n一个选区')
    expect(previousDraft(composePrompt('', [], '截图.png'))).toBeUndefined()
    expect(previousDraft('[本轮图片：旧格式.png]')).toBeUndefined()
    expect(previousDraft('标题\n\n【本轮参考内容】\n普通文本')).toBe('标题\n\n【本轮参考内容】\n普通文本')
    expect(composePrompt('纯文本  ', [])).toBe('纯文本')
  })
})
