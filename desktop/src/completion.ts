// 在光标位置识别引用或本地命令。邮箱、绝对路径和已有选区不触发。
// 制作人：Moriarty_Dox
export interface Completion {
  mode: 'file' | 'command'
  from: number
  end: number
  query: string
}

export function completionAt(draft: string, cursor: number, end = cursor): Completion | null {
  if (end !== cursor || cursor < 1 || cursor > draft.length) return null
  const before = draft.slice(0, cursor)
  const file = /(?:^|[\s，。！？（(：:])@([^\s@\x00-\x1f]{0,200})$/u.exec(before)
  if (file) return { mode: 'file', from: cursor - file[1]!.length - 1, end: cursor, query: file[1]! }
  const command = /(?:^|\n)[\t ]*\/([a-zA-Z-]{0,32})$/.exec(before)
  if (!command) return null
  return { mode: 'command', from: cursor - command[1]!.length - 1, end: cursor, query: command[1]!.toLowerCase() }
}

export function removeCompletion(draft: string, trigger: Completion) {
  const before = draft.slice(0, trigger.from)
  const after = draft.slice(trigger.end)
  const trim = before.endsWith(' ') && after.startsWith(' ') ? 1 : 0
  return { draft: before + after.slice(trim), cursor: before.length }
}

export function insertMention(draft: string, start: number, end: number) {
  const before = draft.slice(0, start)
  const prefix = before + (before.length && !/\s$/.test(before) ? ' @' : '@')
  return { draft: prefix + draft.slice(end), cursor: prefix.length }
}

export const LOCAL_COMMANDS = ['model', 'plan', 'effort', 'context', 'files', 'git', 'review', 'terminal', 'new', 'rules', 'usage', 'settings']
