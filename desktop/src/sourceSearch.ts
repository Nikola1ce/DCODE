// 返回浏览器文本节点使用的 UTF-16 偏移，避免中文、表情或带组合字符的大小写转换导致偏移。
export interface SourceMatch { start: number; end: number }
export const MAX_SOURCE_MATCHES = 2000

export function findSource(text: string, query: string) {
  const matches: SourceMatch[] = []
  const line = /^:\d*$/.test(query)
  if (line) {
    const n = Number(query.slice(1))
    if (n > 0 && n <= text.length + 1) {
      let start = 0
      for (let i = 1; i < n; i++) {
        start = text.indexOf('\n', start) + 1
        if (!start) return { line, matches, capped: false }
      }
      const end = text.indexOf('\n', start)
      matches.push({ start, end: end < 0 ? text.length : end })
    }
  } else if (query) {
    const pattern = new RegExp(query.replace(/[\$.*+?^{}()|[\]\\]/g, '\\$&'), 'giu')
    for (const result of text.matchAll(pattern)) {
      if (matches.length === MAX_SOURCE_MATCHES) return { line, matches, capped: true }
      matches.push({ start: result.index, end: result.index + result[0].length })
    }
  }
  return { line, matches, capped: false }
}

// 语法着色会把一行拆成多个节点。用同一个游标按顺序映射所有命中，不改动代码节点或用户选区。
export function textRanges(container: HTMLElement, matches: SourceMatch[]) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode() as Text | null
  let base = 0
  function locate(index: number, end = false) {
    while (node && (end ? base + node.length < index : base + node.length <= index)) {
      const next = walker.nextNode() as Text | null
      if (!next) break
      base += node.length
      node = next
    }
    if (!node || index > base + node.length) return
    return { node, offset: index - base }
  }
  const ranges: Range[] = []
  for (const match of matches) {
    const start = locate(match.start)
    const end = locate(match.end, true)
    if (!start || !end) break
    const range = document.createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    ranges.push(range)
  }
  return ranges
}
