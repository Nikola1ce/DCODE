// 文件、Git 差异与审阅共用的编辑器展示区。
// 制作人：Moriarty_Dox
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiffRow } from './diffModel.js'
import { checkpointRows, diffRows, pairedDiffRows } from './diffModel.js'
import type { CheckpointFileDiff, TextDiff } from '../shared/services.js'
import { unwrap, useAction, useResource } from './serviceHooks.js'
import { Icon } from './Icon.js'
import { CopyButton } from './CopyButton.js'
import { LocalImage } from './LocalImage.js'
import { Markdown } from './Markdown.js'
import { useSourcePreview } from './SourcePreview.js'
import { MAX_PREVIEW_IMAGE_BYTES, rasterMime } from '../shared/raster.js'

export interface ChatReference {
  path: string
  line?: number
  endLine?: number
  snippet?: string
  comment?: string
  source?: string
}
export type AddReference = (reference: ChatReference) => boolean

export function referenceLabel(ref: ChatReference) {
  return ref.path + (ref.line ? ':' + ref.line : '') + (ref.endLine && ref.endLine !== ref.line ? '–' + ref.endLine : '')
}

export interface DocumentPreview {
  title: string; text: string; diff?: boolean; truncated?: boolean
  revealLine?: number
  markdown?: boolean
  diffPath?: string
  hunks?: CheckpointFileDiff['hunks']
  filePath?: string
  reload?: () => Promise<TextDiff & { image?: File }>
  review?: { sessionId: string; checkpointId: string }
}

export function filePreview(path: string): DocumentPreview {
  return { title: path, filePath: path, text: '', reload: async () => {
    const file = await unwrap(window.dcode.readFile(path))
    if (file.kind === 'image') return { text: '', truncated: false,
      image: new File([Uint8Array.from(file.bytes)], path.split('/').at(-1)!, { type: file.mime }) }
    if (file.kind === 'binary' && rasterMime(path)) return { text: file.size > MAX_PREVIEW_IMAGE_BYTES
      ? '图片超过 8 MiB，无法在项目内预览。可使用对话框的附图按钮选择 16 MiB 以内的图片。'
      : '图片格式或尺寸不受支持。', truncated: false }
    return file.kind === 'text' ? { text: file.text, truncated: file.truncated }
      : { text: `二进制文件 · ${file.size.toLocaleString()} 字节`, truncated: false }
  } }
}

export function DocumentView({ document, revision = 0, addReference, attach, attachDisabled }: {
  document: DocumentPreview; revision?: number; addReference?: AddReference
  attach?: (file: File) => void; attachDisabled?: string
}) {
  const container = useRef<HTMLElement>(null)
  const [wide, setWide] = useState(false)
  const [preferredSplit, setSplit] = useState<boolean>()
  const split = preferredSplit ?? wide
  useEffect(() => {
    const element = container.current
    if (!element || !document.diff || preferredSplit !== undefined) return
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 620))
    observer.observe(element)
    return () => observer.disconnect()
  }, [document.diff, preferredSplit])
  const [metadata, setMetadata] = useState(false)
  const reveal = useAction()
  const latest = useResource<TextDiff & { image?: File }>(`${document.title}:${revision}`, () => document.reload ? document.reload() : Promise.resolve({ text: document.text, truncated: !!document.truncated }))
  const text = latest.error ? '' : latest.value?.text ?? document.text
  const image = latest.error ? undefined : latest.value?.image
  const rows = useMemo(() => {
    if (!document.diff) return []
    if (document.hunks?.length) return checkpointRows(document.hunks, document.title)
    return diffRows(text).filter((row) => metadata || row.kind !== 'meta' || !/^(index |--- |\+\+\+ |$)/.test(row.text))
  }, [text, metadata, document.diff, document.hunks, document.title])
  const pairs = useMemo(() => split ? pairedDiffRows(rows) : [], [rows, split])
  const { file, toggle, bar, source, onKeyDown } = useSourcePreview(document.filePath, text, document.revealLine)
  const [lineComment, setLineComment] = useState<ChatReference | null>(null)
  const [comment, setComment] = useState('')
  const [selection, setSelection] = useState<ChatReference | null>(null)
  useEffect(() => {
    const readSelection = () => {
      const selected = window.getSelection()
      const range = selected?.rangeCount ? selected.getRangeAt(0) : null
      const el = file.current
      if (!el || !document.filePath || !range || range.collapsed || !el.contains(range.commonAncestorContainer)) {
        setSelection(null)
        return
      }
      const prefix = range.cloneRange()
      prefix.selectNodeContents(el)
      prefix.setEnd(range.startContainer, range.startOffset)
      const line = prefix.toString().split('\n').length
      const snippet = range.toString()
      setSelection({ path: document.filePath, line, endLine: line + snippet.replace(/\n$/, '').split('\n').length - 1, snippet })
    }
    window.document.addEventListener('selectionchange', readSelection)
    return () => window.document.removeEventListener('selectionchange', readSelection)
  }, [document.filePath])
  function gutter(row: DiffRow | undefined, side: 'old' | 'new') {
    const number = side === 'old' ? row?.oldLine : row?.newLine
    if (!row || number === undefined || !addReference) return <span className="line-number">{number}</span>
    return <button className="line-number" title={`评论${side === 'old' ? '原' : '新'}文件第 ${number} 行`} onClick={() => {
      setLineComment({ path: document.diffPath ?? row.file ?? document.title, line: number, snippet: row.text,
        source: document.title + (side === 'old' ? ' · 更改前' : ' · 更改后') })
    }}>{number}</button>
  }
  return <section ref={container} className="document-view" aria-label="文件预览" onKeyDown={onKeyDown}>
    <div className="document-toolbar"><span className="path">{document.title}</span><div className="document-actions">
      {addReference && document.filePath && <button onMouseDown={event => event.preventDefault()} onClick={() => addReference(selection ?? { path: document.filePath! })}>{selection ? '引用选区' : image ? '引用路径' : '引用文件'}</button>}
      {image && attach && <button className="primary" title={attachDisabled ?? '压缩后添加到当前对话，发送前可预览'} disabled={!!attachDisabled || latest.loading}
        onClick={() => attach(image)}><Icon name="image" size={15} />附图到对话</button>}
      {toggle}
      {document.filePath && <button type="button" className="icon-button" aria-label="在文件夹中显示" title="在文件夹中显示"
        disabled={reveal.busy || latest.loading || !!latest.error} onClick={() => void reveal.run(() => unwrap(window.dcode.revealFile(document.filePath!)))}>
        <Icon name="projects" size={15} /></button>}
      {text && <CopyButton text={text} label={document.diff ? '复制差异' : document.markdown ? '复制计划' : '复制文件内容'} compact />}
      {document.diff && !document.hunks && <button aria-pressed={metadata} title="显示补丁元信息" onClick={() => setMetadata(!metadata)}><Icon name="info" size={14} /></button>}
      {document.diff && !!rows.length && <button onClick={() => setSplit(!split)}><Icon name="sidebar" size={14} />{split ? '统一视图' : '并排视图'}</button>}
    </div>
    </div>
    {bar}
    {reveal.error && <p className="inline-error" role="alert">{reveal.error}</p>}
    {lineComment && <form className="line-comment" onSubmit={event => {
      event.preventDefault()
      if (comment.trim() && addReference?.({ ...lineComment, comment: comment.trim() })) { setLineComment(null); setComment('') }
    }}><label>{referenceLabel(lineComment)}<input autoFocus aria-label="行评论" value={comment} maxLength={2000} onChange={event => setComment(event.target.value)} /></label>
      <button disabled={!comment.trim()}>加入对话草稿</button><button type="button" onClick={() => { setLineComment(null); setComment('') }}>取消</button></form>}
    {latest.error && <p className="inline-error" role="alert">{latest.error}<button onClick={latest.refresh}>重试读取</button></p>}
    {document.filePath && latest.loading && !latest.value && <p className="empty-panel" role="status">正在读取文件…</p>}
    {document.filePath && latest.value && !latest.error && !text && !image && <p className="empty-panel">文件为空</p>}
    {(latest.value?.truncated ?? document.truncated) && <p className="inline-notice">内容较大，当前显示部分预览。</p>}
    {document.diff ? <div className={`diff-view ${split ? 'split' : 'unified'}`}>
      {split && <div className="diff-head"><span>更改前</span><span>更改后</span></div>}
      {split ? pairs.map((pair, index) => pair.meta !== undefined
        ? <div className="diff-meta" key={index}>{pair.meta || ' '}</div>
        : <div className="diff-row" key={index}>
          <div className={pair.left?.kind ?? 'empty-cell'}>{gutter(pair.left, 'old')} <code>{pair.left?.text || ' '}</code></div>
          <div className={pair.right?.kind ?? 'empty-cell'}>{gutter(pair.right, 'new')} <code>{pair.right?.text || ' '}</code></div>
        </div>) : rows.map((row, index) => row.kind === 'meta'
        ? <div className="diff-meta" key={index}>{row.text || ' '}</div>
        : <div className={`diff-row ${row.kind}`} key={index}>
          {gutter(row, 'old')} {gutter(row, 'new')} <code>{row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ' '} {row.text || ' '}</code>
        </div>)}
      {!text && <p className="empty-panel">当前没有文本差异。</p>}
    </div> : image ? <LocalImage file={image} /> : document.markdown ? <div className="plan-document"><h2>{document.title}</h2><Markdown text={text} /></div>
      : document.filePath ? source : <pre className="file-content">{text}</pre>}
  </section>
}
