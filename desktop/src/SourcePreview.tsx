// 项目源文件视图。行号单独绘制，复制和引用选区始终仅包含文件内容。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Highlight } from './CodeBlock.js'
import { Icon } from './Icon.js'
import { findSource, textRanges } from './sourceSearch.js'

function LineNumbers({ file, lines }: { file: RefObject<HTMLPreElement>; lines: number }) {
  const numbers = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = file.current
    const gutter = numbers.current
    if (!el || !gutter) return
    const style = getComputedStyle(el)
    const line = parseFloat(style.lineHeight)
    const top = parseFloat(style.paddingTop)
    const update = () => {
      const first = Math.max(0, Math.floor((el.scrollTop - top) / line))
      const count = Math.min(lines - first, Math.ceil(el.clientHeight / line) + 1)
      gutter.style.transform = 'translateY(' + (first * line - el.scrollTop + top) + 'px)'
      gutter.textContent = Array.from({ length: count }, (_, i) => String(first + i + 1)).join('\n')
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    update()
    return () => { observer.disconnect(); el.removeEventListener('scroll', update) }
  }, [file, lines])
  return <div className="source-gutter" aria-hidden="true" style={{ width: String(lines).length + 4 + 'ch' }}>
    <div ref={numbers} />
  </div>
}

export function useSourcePreview(path: string | undefined, raw: string, revealLine?: number) {
  const file = useRef<HTMLPreElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [cursor, setCursor] = useState(0)
  const text = useMemo(() => path ? raw.replace(/\r\n?/g, '\n') : '', [raw, path])
  const lines = useMemo(() => {
    let count = 1
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') count++
    return count
  }, [text])
  const active = !!text && query !== null
  const { matches, line, capped } = useMemo(() => findSource(text, query ?? ''), [text, query])
  const index = Math.max(0, Math.min(cursor, matches.length - 1))
  const move = (by: number) => { if (matches.length) setCursor((index + by + matches.length) % matches.length) }
  function close() { setQuery(null); setCursor(0); file.current?.focus({ preventScroll: true }) }
  function open(jump = false) {
    const selected = window.getSelection()
    const term = selected?.anchorNode && file.current?.contains(selected.anchorNode) ? selected.toString() : ''
    setQuery(jump ? ':' : term && !term.includes('\n') && term.length <= 240 ? term : line ? '' : query ?? '')
    setCursor(0)
    requestAnimationFrame(() => {
      input.current?.focus()
      if (!jump) input.current?.select()
      else input.current?.setSelectionRange(1, 1)
    })
  }
  function onKeyDown(event: KeyboardEvent) {
    if (!text || event.nativeEvent.isComposing) return
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (key === 'f' || key === 'g')) {
      event.preventDefault()
      open(key === 'g')
    } else if (active && key === 'escape') {
      event.preventDefault()
      close()
    } else if (active && (key === 'f3' || key === 'enter' && event.target === input.current)) {
      event.preventDefault()
      move(event.shiftKey ? -1 : 1)
    }
  }
  useLayoutEffect(() => {
    const el = file.current
    if (!el || !revealLine || !text) return
    const line = findSource(text, ':' + revealLine)
    if (!line.matches.length) return
    const highlight = new window.Highlight(...textRanges(el, line.matches))
    highlight.priority = -1
    CSS.highlights.set('source-line', highlight)
    el.scrollTop = (revealLine - 1) * parseFloat(getComputedStyle(el).lineHeight) - el.clientHeight / 3
    return () => { CSS.highlights.delete('source-line') }
  }, [path, text, revealLine])
  const ranges = useRef<Range[]>([])
  useLayoutEffect(() => {
    if (!file.current || !matches.length) return
    ranges.current = textRanges(file.current, matches)
    CSS.highlights.set('source-match', new window.Highlight(...ranges.current))
    return () => {
      CSS.highlights.delete('source-match')
      CSS.highlights.delete('source-focus')
      ranges.current = []
    }
  }, [matches])
  useLayoutEffect(() => {
    const el = file.current
    const focus = ranges.current[index]
    if (!el || !focus) return
    const highlight = new window.Highlight(focus)
    highlight.priority = 1
    CSS.highlights.set('source-focus', highlight)
    const bounds = el.getBoundingClientRect()
    const hit = focus.getBoundingClientRect()
    if (line) {
      el.scrollTop = (Number(query!.slice(1)) - 1) * parseFloat(getComputedStyle(el).lineHeight) - el.clientHeight / 3
      el.scrollLeft = 0
    } else {
      if (hit.top < bounds.top || hit.bottom > bounds.bottom) el.scrollTop += hit.top - bounds.top - el.clientHeight / 3
      if (hit.left < bounds.left || hit.right > bounds.right) el.scrollLeft += hit.left - bounds.left - 12
    }
  }, [matches, index, line, query])
  const toggle = text && <button className="icon-button" title="在文件中查找 Ctrl+F，跳转到行 Ctrl+G" aria-label="在文件中查找"
    aria-pressed={active} onClick={() => active ? close() : open()}><Icon name="search" size={15} /></button>
  const bar = active && <div className="chat-find file-find">
    <Icon name="search" size={15} />
    <input ref={input} aria-label="查找代码或跳到行" placeholder="查找代码或输入 :行号" value={query} maxLength={240}
      onChange={event => { setQuery(event.target.value); setCursor(0) }} />
    <span role="status">{line ? (query === ':' ? '输入行号' : matches.length ? '第 ' + Number(query.slice(1)) + ' 行' : '超出范围')
      : !query ? '' : matches.length ? (index + 1) + ' / ' + matches.length + (capped ? '+' : '') : '无匹配'}</span>
    <button className="icon-button" aria-label="上一个文件匹配" title="上一处 Shift+F3" disabled={matches.length < 2} onClick={() => move(-1)}><Icon name="arrow" size={16} /></button>
    <button className="icon-button" aria-label="下一个文件匹配" title="下一处 F3" disabled={matches.length < 2} onClick={() => move(1)}><Icon name="down" size={16} /></button>
    <button className="icon-button" aria-label="关闭文件查找" title="关闭 Esc" onClick={close}><Icon name="close" size={16} /></button>
  </div>
  const source = text && <div className="source-page">
    <LineNumbers file={file} lines={lines} />
    <pre ref={file} className="file-content" tabIndex={0} aria-label="文件正文"><Highlight language={path!.split('.').at(-1)!} text={text} /></pre>
  </div>
  return { file, toggle, bar, source, onKeyDown }
}
