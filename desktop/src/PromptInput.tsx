// 输入框与候选列表共享光标位置，异步搜索结果仅对发起它的会话和查询有效。
// 制作人：Moriarty_Dox
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { DesktopCommand } from './CommandPalette.js'
import { Icon } from './Icon.js'
import { completionAt, insertMention, LOCAL_COMMANDS, removeCompletion } from './completion.js'
import { unwrap } from './serviceHooks.js'

interface Suggestions { query: string; paths: string[]; error?: string; truncated?: boolean }

export function PromptInput({ prompt, mention, commands, draft, change, submit, disabled, modEnter, attach, reference, report, working, restore }: {
  prompt: RefObject<HTMLTextAreaElement>; mention: RefObject<() => void>; commands: DesktopCommand[]; draft: string; change(value: string): void
  disabled: boolean; modEnter: boolean; working: boolean; submit(): void; attach(file: File): void
  reference(path: string): boolean; report(error: string): void
  restore?: string
}) {
  const menu = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<[number, number] | null>(null)
  const [focus, setFocus] = useState(0)
  const [files, setFiles] = useState<Suggestions | null>(null)
  const composing = useRef(false)
  useImperativeHandle(mention, () => () => {
    const input = prompt.current
    if (!input || input.disabled) return
    const inserted = insertMention(input.value, input.selectionStart, input.selectionEnd)
    if (inserted.draft.length > input.maxLength) { report('草稿空间不足，请缩短输入。'); return }
    change(inserted.draft)
    setRange([inserted.cursor, inserted.cursor])
    requestAnimationFrame(() => {
      input.focus()
      input.setSelectionRange(inserted.cursor, inserted.cursor)
    })
  })
  const trigger = range && completionAt(draft, range[0], range[1])
  const query = trigger?.mode === 'file' ? trigger.query : null
  const loading = query !== null && files?.query !== query
  const options = query !== null ? (loading ? [] : files?.paths ?? []).map(path => ({
    id: path, label: path.split('/').at(-1)!, detail: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  })) : LOCAL_COMMANDS.flatMap(id => {
    const item = commands.find(cmd => cmd.id === id)
    return item && !item.disabled && id.startsWith(trigger?.query ?? '') ? [{ id, label: '/' + id, detail: item.label }] : []
  })
  const selected = Math.min(focus, options.length - 1)
  const visible = !!trigger && (query !== null || options.length > 0)

  useEffect(() => {
    setFocus(0)
    if (query === null) { setFiles(null); return }
    let active = true
    const timer = setTimeout(() => {
      void unwrap(window.dcode.searchFiles(query)).then(result => {
        if (active) setFiles({ query, paths: result.entries.map(entry => entry.path), truncated: result.truncated })
      }).catch((error: Error) => { if (active) setFiles({ query, paths: [], error: error.message }) })
    }, 170)
    return () => { active = false; clearTimeout(timer) }
  }, [query, trigger?.query])

  useLayoutEffect(() => {
    const input = prompt.current
    const list = menu.current
    if (!input || !list || !visible) return
    const position = () => {
      const rect = (input.closest('.composer-box') ?? input).getBoundingClientRect()
      if (!rect.width) { setRange(null); return }
      const above = rect.top >= innerHeight - rect.bottom
      list.style.width = Math.min(rect.width, 480) + 'px'
      list.style.left = Math.min(rect.left, innerWidth - list.offsetWidth - 10) + 'px'
      list.style.maxHeight = Math.max(110, (above ? rect.top : innerHeight - rect.bottom) - 18) + 'px'
      list.style.bottom = above ? innerHeight - rect.top + 6 + 'px' : 'auto'
      list.style.top = above ? 'auto' : rect.bottom + 6 + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(input.closest('.composer-box') ?? input)
    window.addEventListener('resize', position)
    return () => { observer.disconnect(); window.removeEventListener('resize', position) }
  }, [prompt, visible, draft])
  useLayoutEffect(() => { menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [selected, options.length])

  function locate(element: HTMLTextAreaElement) {
    if (!composing.current) setRange([element.selectionStart, element.selectionEnd])
  }
  function choose(index: number) {
    const item = options[index]
    if (!item || !trigger || disabled) return
    if (trigger.mode === 'file' && !reference(item.id)) return
    const result = removeCompletion(draft, trigger)
    change(result.draft)
    setRange(null)
    prompt.current?.setSelectionRange(result.cursor, result.cursor)
    if (trigger.mode === 'command') {
      void Promise.resolve().then(() => commands.find(cmd => cmd.id === item.id && !cmd.disabled)?.run())
        .catch((error: Error) => report(error.message))
    } else {
      requestAnimationFrame(() => {
        prompt.current?.focus()
        prompt.current?.setSelectionRange(result.cursor, result.cursor)
      })
    }
  }

  return <>
    <textarea ref={prompt} id="prompt" value={draft} maxLength={32_000} rows={2} disabled={disabled}
      aria-autocomplete="list" aria-controls={visible ? 'prompt-choices' : undefined}
      aria-activedescendant={visible && selected >= 0 ? 'prompt-choice-' + selected : undefined}
      placeholder={working ? '补充要求，或排到下一轮…' : '描述任务，输入 @ 引用文件，/ 查看命令'}
      onPaste={event => {
        const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/'))
        if (image) { event.preventDefault(); attach(image) }
      }}
      onBlur={() => setRange(null)}
      onSelect={event => locate(event.currentTarget)}
      onCompositionStart={() => { composing.current = true; setRange(null) }}
      onCompositionEnd={event => { composing.current = false; locate(event.currentTarget) }}
      onChange={event => { change(event.currentTarget.value); locate(event.currentTarget) }}
      onKeyDown={event => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
        if (!draft && restore && event.key === 'ArrowUp' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          event.preventDefault()
          change(restore)
          setRange(null)
          requestAnimationFrame(() => prompt.current?.setSelectionRange(restore.length, restore.length))
          return
        }
        if (visible && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
          if (event.key === 'Escape') { event.preventDefault(); setRange(null); return }
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
            event.preventDefault()
            setFocus((selected + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
            return
          }
          if (event.key === 'Enter' || (event.key === 'Tab' && selected >= 0)) {
            event.preventDefault()
            if (selected >= 0) choose(selected)
            else if (!loading) setRange(null)
            return
          }
        }
        if (event.key === 'Enter' && !event.shiftKey && (!modEnter || event.ctrlKey || event.metaKey)) {
          event.preventDefault(); submit()
        }
      }} />
    {visible && createPortal(<div className="prompt-choices" ref={menu} onMouseDown={event => event.preventDefault()}>
      <div className="completion-header">{query === null ? '快捷命令' : '引用项目文件'}<span>↑ ↓ 选择 · Tab 确认 · Esc 关闭</span></div>
      <div role="listbox" id="prompt-choices" aria-label="输入建议">
        {options.map((item, index) => <button key={item.id} id={'prompt-choice-' + index} type="button" role="option" title={item.id}
          tabIndex={-1} aria-selected={selected === index} onMouseMove={() => setFocus(index)} onClick={() => choose(index)}>
          <Icon name={query === null ? 'terminal' : 'files'} size={16} /><strong className="truncate">{item.label}</strong>
          <span className="truncate">{item.detail}</span>
        </button>)}
      </div>
      {selected < 0 && <p role="status">{loading ? '正在搜索文件…' : files?.error || '没有匹配的文件，可按 Esc 继续输入。'}</p>}
      {!loading && files?.truncated && <p>已达到搜索上限，请输入更具体的路径。</p>}
    </div>, document.body)}
  </>
}
