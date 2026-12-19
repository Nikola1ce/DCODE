import { describe, expect, it } from 'vitest'
import { findSource, MAX_SOURCE_MATCHES } from './sourceSearch.js'

describe('文件内查找', () => {
  it('按字面量匹配特殊字符，保留原文本中中文和表情的偏移', () => {
    const term = '路径.$[x]*(a)+{1}?^\\|'
    const text = 'İ😃 ' + term.toUpperCase() + '\n' + term
    const { matches } = findSource(text, term)
    expect(matches.map(m => text.slice(m.start, m.end))).toEqual([term.toUpperCase(), term])
    expect(findSource(text, '😃').matches).toEqual([{ start: 1, end: 3 }])
    expect(findSource(text, '').matches).toEqual([])
  })
  it('跳行保留空行、末行和末尾换行，拒绝越界行号', () => {
    const text = '中文\n\nok\n'
    expect(findSource(text, ':1').matches).toEqual([{ start: 0, end: 2 }])
    expect(findSource(text, ':2').matches).toEqual([{ start: 3, end: 3 }])
    expect(findSource(text, ':3').matches).toEqual([{ start: 4, end: 6 }])
    expect(findSource(text, ':4').matches).toEqual([{ start: 7, end: 7 }])
    for (const query of [':', ':0', ':5', ':1000000000']) expect(findSource(text, query).matches).toHaveLength(0)
    expect(findSource('a:b', ':b').line).toBe(false)
  })
  it('限制高频匹配，准确标记还有更多结果', () => {
    const text = 'a'.repeat(MAX_SOURCE_MATCHES)
    expect(findSource(text, 'a').capped).toBe(false)
    const result = findSource(text + 'a', 'a')
    expect(result.capped).toBe(true)
    expect(result.matches).toHaveLength(MAX_SOURCE_MATCHES)
  })
})
