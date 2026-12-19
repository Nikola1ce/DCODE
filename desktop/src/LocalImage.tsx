// 本地位图只在内存中解码。沿用 img-src 'self' 和禁网策略，不开放文件 URL。
// 制作人：Moriarty_Dox
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icon.js'

export function LocalImage({ file, thumbnail = false }: { file: File; thumbnail?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  const [size, setSize] = useState('')
  useEffect(() => {
    let active = true
    setFailed(false)
    setSize('')
    void createImageBitmap(file).then(bitmap => {
      try {
        const target = canvas.current
        if (!active || !target) return
        // 限制展示画布的显存占用，原始文件仍用于生成发送版本。
        const scale = Math.min(1, (thumbnail ? 160 : 2560) / Math.max(bitmap.width, bitmap.height))
        target.width = Math.max(1, Math.round(bitmap.width * scale))
        target.height = Math.max(1, Math.round(bitmap.height * scale))
        const ctx = target.getContext('2d')
        if (!ctx) throw new Error('无法建立预览')
        ctx.drawImage(bitmap, 0, 0, target.width, target.height)
        setSize(bitmap.width + ' × ' + bitmap.height)
      } finally { bitmap.close() }
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [file, thumbnail])
  if (failed) return <span role="alert" className="empty-panel">无法预览图片</span>
  return <span className={thumbnail ? 'image-thumb' : 'image-stage'} aria-busy={!size}>
    <canvas ref={canvas} role="img" aria-label={file.name} hidden={!size} />
    {!thumbnail && size && <span className="image-caption">{size} px · {Math.max(1, Math.round(file.size / 1024)).toLocaleString()} KiB · {file.type.slice(6).toUpperCase()}</span>}
  </span>
}

export function ImageAttachment({ name, data, remove, disabled }: { name: string; data: string; remove: () => void; disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, setExpanded] = useState(false)
  const file = useMemo(() => {
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0))
    return new File([bytes], name, { type: 'image/jpeg' })
  }, [data, name])
  return <div className="image-attachment">
    <button type="button" className="image-open" aria-label="预览待发送图片" title={name} onClick={() => {
      setExpanded(true)
      dialog.current?.showModal()
    }}>
      <LocalImage file={file} thumbnail />
      <span className="attachment-meta"><strong className="truncate">{name}</strong><small>仅本轮发送 · 点击预览</small></span>
    </button>
    <button type="button" className="icon-button" aria-label="移除图片" title="移除图片" disabled={disabled} onClick={remove}><Icon name="close" size={14} /></button>
    <dialog className="image-dialog" ref={dialog} aria-label="待发送图片" onClose={() => setExpanded(false)}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close() }}>
      <div><header><strong className="truncate">{name}</strong>
        <button type="button" className="icon-button" aria-label="关闭图片预览" onClick={() => dialog.current?.close()}><Icon name="close" size={18} /></button>
      </header>
      {expanded && <LocalImage file={file} />}</div>
    </dialog>
  </div>
}
