// 仅查询当前会话已保存的可展示内容。页、序号与查询绑定，过期结果不会覆盖新输入。
// 制作人：Moriarty_Dox
import { useEffect, useRef, useState } from 'react'
import type { SessionHistory } from '../shared/services.js'
import { unwrap } from './serviceHooks.js'
import { Icon } from './Icon.js'

export function useChatFind(sessionId: string | null) {
  const input = useRef<HTMLInputElement>(null)
  const [session, setSession] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [result, setResult] = useState<{ key: string; page?: SessionHistory; error?: string }>()
  const active = !!session && session === sessionId
  const text = query.trim()
  const key = JSON.stringify([sessionId, text, index])
  const resolved = active && result?.key === key ? result : undefined
  const match = resolved?.page?.match
  const loading = !!text && !resolved
  const count = match?.count ?? 0
  function close() { setSession(null); setQuery(''); setIndex(0); setResult(undefined) }
  function open() {
    setSession(sessionId)
    requestAnimationFrame(() => { input.current?.focus(); input.current?.select() })
  }
  function move(step: number) {
    if (match && count) setIndex((match.index + step + count) % count)
  }
  useEffect(() => { if (!active) close() }, [active])
  useEffect(() => {
    if (!active || !text || !sessionId) return
    let current = true
    const timer = setTimeout(() => {
      void unwrap(window.dcode.getSessionHistory(sessionId, index, text)).then(page => {
        if (current) setResult({ key, page })
      }).catch((error: Error) => { if (current) setResult({ key, error: error.message }) })
    }, index ? 0 : 140)
    return () => { current = false; clearTimeout(timer) }
  }, [sessionId, active, text, index, key])

  const bar = active && <div className="chat-find" role="search" aria-label="在当前会话中查找">
    <Icon name="search" size={16} />
    <input ref={input} autoFocus maxLength={200} aria-label="查找当前会话" value={query} placeholder="查找已保存的对话和工具输出"
      onChange={event => { setQuery(event.currentTarget.value); setIndex(0) }} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1) }
      }} />
    <span role="status" title={resolved?.error || (match?.capped ? '只显示前 2,000 处匹配' : undefined)}>
      {!text ? '' : loading ? '查找中' : resolved?.error ? '查找失败' : match && count ? `${match.index + 1} / ${count}${match.capped ? '+' : ''}` : '无匹配'}
    </span>
    <button className="icon-button" title="上一处 Shift+F3" aria-label="上一处" disabled={count < 2} onClick={() => move(-1)}><Icon name="arrow" size={16} /></button>
    <button className="icon-button" title="下一处 F3" aria-label="下一处" disabled={count < 2} onClick={() => move(1)}><Icon name="down" size={16} /></button>
    <button className="icon-button" title="关闭查找 Esc" aria-label="关闭查找" onClick={close}><Icon name="close" size={16} /></button>
  </div>
  // 异步切换命中项时保留上一页，避免短暂切回实时对话、丢失阅读位置。
  const page = active && text ? result?.page : undefined
  return { active, open, close, move, bar, count, index, hit: page?.match?.count ? { page, hit: 'find', query } : null }
}
