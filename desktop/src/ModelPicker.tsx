// 会话内切换模型、推理强度与压缩窗口。只提交白名单选项，不接触密钥。
// 制作人：Moriarty_Dox
import { useLayoutEffect, useRef, useState } from 'react'
import type { ConnectionSnapshot } from '../shared/api.js'
import type { ModelSelection, ModelSettings } from '../shared/services.js'
import { Icon } from './Icon.js'
import { contextEstimate, pickerOptions, tokenLabel, type PickerMode, type PickerOption } from './modelChoices.js'

const titles = { model: '切换模型', effort: '推理强度', context: '上下文窗口' }

export function ContextGauge({ estimate, open, disabled }: {
  estimate: ReturnType<typeof contextEstimate>; open(): void; disabled: boolean
}) {
  const label = estimate ? `已用约 ${tokenLabel(estimate.used)} / ${tokenLabel(estimate.window)} Token，点击查看上下文` : '上下文窗口'
  return <button className={'context-gauge' + (estimate && estimate.used >= estimate.threshold ? ' warn' : '')}
    type="button" title={label} aria-label={label} disabled={disabled} onClick={open} aria-haspopup="dialog" data-picker="context">
    <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <circle cx="10" cy="10" r="7" opacity=".23" />
      <circle cx="10" cy="10" r="7" transform="rotate(-90 10 10)" strokeLinecap="round"
        pathLength="100" strokeDasharray={`${estimate?.percent ?? 0} 100`} />
    </svg>{estimate && <span>{estimate.percent}%</span>}
  </button>
}

export function ModelPicker({ mode, settings, snapshot, estimate, choose, manage, close, locked, hasHistory }: {
  mode: PickerMode; settings: ModelSettings; snapshot: ConnectionSnapshot; estimate: ReturnType<typeof contextEstimate>
  locked: boolean; hasHistory: boolean; choose(value: ModelSelection): void; manage(): void; close(): void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const options = pickerOptions(mode, settings, snapshot, query)
  const [cursor, setCursor] = useState(() => Math.max(0, options.findIndex(item => item.active)))
  const selected = Math.max(0, Math.min(cursor, options.length - 1))
  const key = options[selected]?.key
  useLayoutEffect(() => {
    const dialog = ref.current!
    const anchor = document.querySelector<HTMLElement>(`[data-picker="${mode}"]`)
    const previous = document.activeElement as HTMLElement | null
    const position = () => {
      const rect = anchor?.getBoundingClientRect()
      const visible = rect && rect.width > 0
      const height = visible ? Math.max(rect.top, innerHeight - rect.bottom) : innerHeight - 80
      dialog.style.maxHeight = Math.max(240, height - 20) + 'px'
      const left = visible ? rect.left : (innerWidth - dialog.offsetWidth) / 2
      dialog.style.left = Math.max(12, Math.min(innerWidth - dialog.offsetWidth - 12, left)) + 'px'
      if (visible && rect.top >= innerHeight - rect.bottom) {
        dialog.style.top = 'auto'
        dialog.style.bottom = (innerHeight - rect.top + 8) + 'px'
      } else {
        dialog.style.bottom = 'auto'
        dialog.style.top = (visible ? rect.bottom + 8 : 60) + 'px'
      }
    }
    dialog.showModal()
    position()
    dialog.querySelector<HTMLElement>('input, [aria-selected="true"]')?.focus({ preventScroll: true })
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('resize', position)
      dialog.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [mode])
  useLayoutEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [key])

  function pick(item?: PickerOption) {
    if (!item || locked || item.disabled) return
    close()
    if (!item.active) choose(item.selection)
  }

  return <dialog ref={ref} aria-label={titles[mode]} className={'model-picker picker-' + mode}
    onClick={event => { if (event.target === ref.current) close() }} onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || !(event.target as HTMLElement).closest('input, [role="option"]')) return
      if (event.key === 'Enter') { event.preventDefault(); pick(options[selected]) }
      if (options.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        const next = (selected + options.length + (event.key === 'ArrowDown' ? 1 : -1)) % options.length
        setCursor(next)
        if (mode !== 'model') ref.current?.querySelector<HTMLElement>('#model-choice-' + next)?.focus()
      }
    }}>
    <div className="picker-inner">
      {mode === 'model' ? <div className="picker-search"><Icon name="search" size={17} />
        <input aria-label="搜索模型" role="combobox" aria-expanded="true" aria-controls="model-choices" aria-autocomplete="list"
          aria-activedescendant={key ? 'model-choice-' + selected : undefined}
          value={query} onChange={event => { setQuery(event.target.value); setCursor(0) }} placeholder="搜索模型或供应商" /><kbd>Esc</kbd></div>
        : <h2>{titles[mode]}<span className="truncate">{snapshot.model ?? settings.model}</span></h2>}
      {mode === 'context' && estimate && <div className="context-detail">
        <strong>已用 {estimate.percent}%</strong><span>剩余约 {tokenLabel(estimate.remaining)} Token</span>
        <progress max={estimate.window} value={estimate.used} />
        <span>{estimate.used.toLocaleString('zh-CN')} / {estimate.window.toLocaleString('zh-CN')} Token</span>
        <p>含草稿估算，不含图片。约 {tokenLabel(estimate.threshold)} Token 时自动压缩历史。</p>
      </div>}
      {options.length > 0 ? <div className="picker-list" id="model-choices" role="listbox" aria-label={titles[mode]}>
        {options.map((item, i) => <button key={item.key} type="button" role="option" id={'model-choice-' + i} aria-selected={selected === i}
          tabIndex={mode !== 'model' && i === selected ? 0 : -1} aria-disabled={item.disabled || locked}
          onMouseMove={() => setCursor(i)} onFocus={() => setCursor(i)} onClick={() => pick(item)}>
          <span className="picker-option">
            <span className="picker-line"><strong className="truncate" title={item.title}>{item.title}</strong>
              {item.image && <span title="支持图片" aria-label="支持图片"><Icon name="image" size={14} /></span>}
              <small>{item.tag}</small></span>
            <span className="picker-note">{item.hint}</span>
          </span>
          {item.active && <Icon name="check" size={17} />}
        </button>)}
      </div> : <p className="picker-empty">{mode === 'model' ? '没有匹配的模型' : mode === 'context' ? '当前模型使用固定窗口。' : '当前模型使用默认推理设置。'}</p>}
      {locked ? <p className="picker-empty">本轮结束后可以切换。</p>
        : options.some(item => item.disabled) ? <p className="picker-empty">受环境变量控制的选项无法更改。</p>
        : mode === 'model' && hasHistory && !settings.environmentOverrides.includes('DCODE_PROVIDER') &&
          <p className="picker-empty">切换供应商后，下次发送会带上本会话的历史内容。</p>}
      <div className="picker-bottom"><button type="button" onClick={() => { close(); manage() }}><Icon name="settings" size={15} />管理模型连接</button>
        <span>{mode === 'context' ? '按模型保存' : '与命令行共享'}</span></div>
    </div>
  </dialog>
}
