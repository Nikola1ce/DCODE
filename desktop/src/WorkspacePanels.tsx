// 工作区导航、会话管理、历史、检查点审阅及用量面板。
// 制作人：Moriarty_Dox
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DesktopSession } from '../shared/services.js'
import type { DocumentPreview } from './DocumentView.js'
import { DocumentView, filePreview, type AddReference } from './DocumentView.js'
import { unwrap, useAction, useResource } from './serviceHooks.js'
import { Icon } from './Icon.js'
import { ContextMenu } from './ContextMenu.js'

export interface PanelProps { revision: number; open(document: DocumentPreview): void }

export function ProjectsPanel({ locked, revision }: { locked: boolean; revision: number }) {
  const recent = useResource(String(revision), () => unwrap(window.dcode.listRecentWorkspaces()))
  const action = useAction(recent.refresh)
  return <><div className="panel-heading"><h2>最近项目</h2></div><div className="panel-controls">
    <button className="primary" disabled={locked || action.busy} onClick={() => void action.run(() => unwrap(window.dcode.chooseWorkspace()))}><Icon name="projects" size={16} />选择项目文件夹</button></div>
    {(recent.error || action.error) && <p className="inline-error">{recent.error || action.error}</p>}
    <div className="panel-scroll">{recent.value?.map((workspace) => <button className="recent-project" key={workspace.id} title={workspace.path} disabled={locked || action.busy}
      onClick={() => void action.run(() => unwrap(window.dcode.openRecentWorkspace(workspace.id)))}>
      <strong>{workspace.path.split(/[\\/]/).filter(Boolean).at(-1)}</strong><span className="path muted">{workspace.path}</span>
    </button>)}
      {recent.value?.length === 0 && <p className="empty-panel">打开过的项目会保留在这里。</p>}
    </div></>
}

export function FilesPanel({ revision, open, search, selectedPath }: PanelProps & { search(): void; selectedPath?: string }) {
  const [directory, setDirectory] = useState('')
  const files = useResource(`${directory}:${revision}`, async () => ({ directory, ...await unwrap(window.dcode.listFiles(directory)) }))
  const listing = files.value?.directory === directory ? files.value : undefined
  const parts = directory.split('/').filter(Boolean)
  const breadcrumb = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (breadcrumb.current) breadcrumb.current.scrollLeft = breadcrumb.current.scrollWidth
  }, [directory])
  return <>
    <div className="panel-heading"><h2>资源管理器</h2><button className="icon-button" title="刷新文件" aria-label="刷新文件" onClick={files.refresh}><Icon name="refresh" size={16} className={files.loading ? 'spin' : ''} /></button></div>
    <div className="panel-controls"><button className="file-search-trigger" onClick={search}><Icon name="search" size={15} />快速打开文件<kbd>Ctrl P</kbd></button></div>
    <nav className="breadcrumb" ref={breadcrumb} aria-label="文件夹路径">{['项目根目录', ...parts].map((part, index) => {
      const path = parts.slice(0, index).join('/')
      return <span key={path}>{index > 0 && <Icon name="right" size={12} />}
        {index === parts.length ? <strong aria-current="location" title={path || part}>{part}</strong>
          : <button title={path || part} onClick={() => setDirectory(path)}>{part}</button>}</span>
    })}</nav>
    {files.error && <p className="inline-error" role="alert">{files.error}<button onClick={files.refresh}>重试</button></p>}
    <div key={directory} className="panel-scroll">
      {!listing && !files.error && <p className="empty-panel" role="status">正在读取目录…</p>}
      {listing?.entries.map((entry) => <button className="tree-row" key={entry.path} title={entry.path}
        aria-current={entry.path === selectedPath ? 'true' : undefined}
        onClick={() => entry.kind === 'directory' ? setDirectory(entry.path) : open(filePreview(entry.path))}>
        <Icon name={entry.kind === 'directory' ? 'projects' : 'files'} size={16} /><span className="truncate">{entry.name}</span>
        {entry.kind === 'directory' && <Icon name="right" size={12} />}</button>)}
      {listing?.entries.length === 0 && !files.error && <p className="empty-panel">目录为空</p>}
      {listing?.truncated && <p className="inline-notice">目录较大，仅显示前 2000 项。</p>}
    </div>
  </>
}

export function SessionsPanel({ revision, locked, sessionId, select }: {
  revision: number; locked: boolean; sessionId: string | null; select(id: string | null, target?: string, query?: string): Promise<void>
}) {
  const [archived, setArchived] = useState(false)
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => { const timer = setTimeout(() => setQuery(filter.trim()), 220); return () => clearTimeout(timer) }, [filter])
  const listingKey = JSON.stringify([revision, archived, query])
  const sessions = useResource(listingKey, () => unwrap(window.dcode.listSessions(archived, query)))
  const listing = query === filter.trim() && sessions.resolvedKey === listingKey ? sessions.value : undefined
  const action = useAction(sessions.refresh)
  const disabled = locked || action.busy
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const target = listing?.sessions.find(session => session.id === menu?.id)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { setMenu(null); setRenaming(null) }, [sessionId, archived, query])
  useEffect(() => { if (disabled) setMenu(null) }, [disabled])
  function rename(session: DesktopSession) { setRenaming(session.id); setTitle(session.title) }
  return <>
    <div className="panel-heading"><h2>{archived ? '已归档' : '会话'}</h2>
      <button className="icon-button" title={archived ? '返回会话' : '查看已归档会话'} aria-label="已归档会话" aria-pressed={archived} onClick={() => setArchived(!archived)}><Icon name="archive" size={16} /></button>
      <button className="icon-button" title="新建会话 Ctrl+N" aria-label="新建会话" disabled={disabled} onClick={() => void action.run(async () => { await select(null); setArchived(false); setFilter('') })}><Icon name="edit" size={17} /></button>
    </div>
    <div className="panel-controls"><div className="session-search"><Icon name="search" size={15} />
      <input ref={search} aria-label="搜索会话" maxLength={200} placeholder="搜索标题和对话内容" value={filter} onChange={event => setFilter(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape' && filter) { event.preventDefault(); setFilter('') } }} />
      {filter && <button className="icon-button" aria-label="清除搜索" onClick={() => { setFilter(''); search.current?.focus() }}><Icon name="close" size={14} /></button>}
    </div></div>
    {(sessions.error || action.error) && <p className="inline-error" role="alert">{sessions.error || action.error}</p>}
    <div className="panel-scroll session-list">
      {listing?.sessions.map((session, index) => {
        const date = new Date(session.updatedAt)
        const time = date.toDateString() === new Date().toDateString()
          ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
        return <article className={`session-item ${session.id === sessionId ? 'selected' : ''}`} key={session.id}>
        {!query && (!!session.pinned && !index || !session.pinned && listing.sessions[index - 1]?.pinned) &&
          <div className="session-group">{session.pinned ? '已置顶' : '最近'}</div>}
        {renaming === session.id ? <form onSubmit={event => {
          event.preventDefault()
          void action.run(async () => { await unwrap(window.dcode.updateSession(session.id, { title: title.trim() })); setRenaming(null) })
        }}><input autoFocus aria-label="会话名称" maxLength={200} value={title} onFocus={event => event.target.select()} onChange={event => setTitle(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setRenaming(null) } }} />
          <div className="row-actions"><button disabled={disabled || !title.trim()} type="submit">保存</button><button type="button" onClick={() => setRenaming(null)}>取消</button></div></form>
          : <div className="session-row" onContextMenu={event => {
            event.preventDefault()
            if (!disabled) setMenu({ id: session.id, x: event.clientX, y: event.clientY })
          }}>
            <button className="session-title" disabled={disabled} aria-current={session.id === sessionId ? 'page' : undefined}
              title={session.title + '\n' + date.toLocaleString('zh-CN') + ' · ' + session.messageCount + ' 条消息'}
              onClick={() => void action.run(() => select(session.id, session.match?.id, query))}>
              {session.pinned && <Icon name="pin" size={13} />}<span className="truncate">{session.title}</span><time>{time}</time>
              {session.match && <small className="search-excerpt">{session.match.snippet}</small>}
            </button>
            <button className="session-menu icon-button" aria-label={'会话操作 ' + session.title} aria-haspopup="menu" aria-expanded={menu?.id === session.id}
              disabled={disabled} onClick={event => {
                const rect = event.currentTarget.getBoundingClientRect()
                setMenu({ id: session.id, x: rect.left, y: rect.bottom + 2 })
              }}><Icon name="more" size={16} /></button>
          </div>}
      </article>})}
      {menu && target && !disabled && <ContextMenu label="会话操作" menu={{ ...menu, items: [
        { label: '重命名', run: () => rename(target) },
        { label: target.pinned ? '取消置顶' : '置顶', run: () => void action.run(() => unwrap(window.dcode.updateSession(target.id, { pinned: !target.pinned }))) },
        { label: archived ? '恢复会话' : '归档', run: () => void action.run(() => unwrap(window.dcode.updateSession(target.id, { archived: !archived }))) },
        { label: '删除会话…', disabled: target.id === sessionId, danger: true, run: () => void action.run(() => unwrap(window.dcode.deleteSession(target.id))) },
      ] }} close={() => setMenu(null)} />}
      {!listing && !sessions.error && <p className="empty-panel">正在读取会话…</p>}
      {listing?.sessions.length === 0 && !query && <p className="empty-panel">{archived ? '还没有归档会话' : '按 Ctrl+N 开始新会话'}</p>}
      {listing?.sessions.length === 0 && query && <p className="empty-panel">没有匹配的会话<button className="text-button" onClick={() => setFilter('')}>清除搜索</button></p>}
      {!!sessions.value?.skipped && <p className="inline-notice">已跳过 {sessions.value.skipped} 个无法读取的记录。</p>}
      {sessions.value?.truncated && <p className="inline-notice">已达到 2000 个会话的扫描上限。</p>}
    </div>
  </>
}

export function ReviewPanel({ revision, sessionId, open }: PanelProps & { sessionId: string }) {
  const listing = useResource(String(revision), () => unwrap(window.dcode.listReviews(sessionId)))
  return <>
    <div className="panel-heading"><h2>文件审阅</h2><button className="icon-button" title="刷新审阅" aria-label="刷新审阅" onClick={listing.refresh}><Icon name="refresh" size={16} className={listing.loading ? 'spin' : ''} /></button></div>
    {listing.error && <p className="inline-error" role="alert">{listing.error}</p>}
    <div className="panel-scroll">{listing.value?.turns.map((turn, index) => <details className="review-group" key={turn.turnId ?? `${turn.timestamp}-${index}`} open>
      <summary>{new Date(turn.timestamp).toLocaleString()} <span className="count">{turn.files.length}</span></summary>
      {turn.files.map((file) => <button className="tree-row" key={file.checkpointId} onClick={() => open({ title: `${file.path} · 审阅`, text: '',
        review: { sessionId, checkpointId: file.checkpointId } })}>
        <span className="file-symbol"><Icon name="files" size={15} /></span><span className="truncate">{file.path}</span><span className="muted small">{file.complete ? `${file.checkpointCount} 次` : '待完成'}</span></button>)}
    </details>)}
      {listing.value?.turns.length === 0 && <p className="empty-panel">本会话产生文件修改后，可在这里查看差异并回退。</p>}
    </div>
  </>
}

export function ReviewEditor({ sessionId, checkpointId, locked, revision, addReference }: { addReference: AddReference; sessionId: string; checkpointId: string; locked: boolean; revision: number }) {
  const review = useResource(`${sessionId}:${checkpointId}:${revision}`, async () => {
    const result = await unwrap(window.dcode.getReview(sessionId, checkpointId))
    if (!result.ok) throw new Error(result.error)
    return result.review
  })
  const action = useAction(review.refresh)
  const [confirmation, setConfirmation] = useState<{ target: number | 'file'; revision: string } | null>(null)
  const current = review.value
  async function revert() {
    if (!current || confirmation === null) return
    const result = await unwrap(window.dcode.revertReview(sessionId, checkpointId, confirmation.revision, confirmation.target === 'file' ? null : confirmation.target))
    if (!result.ok) throw new Error(result.error)
    setConfirmation(null)
  }
  return <div className="review-editor">
    {(review.error || action.error) && <p className="inline-error" role="alert">{review.error || action.error}</p>}
    {current && <>
      <div className="review-toolbar"><span>+{current.diff.added ?? '—'} −{current.diff.removed ?? '—'}</span>
        <button className="danger" disabled={locked || action.busy || review.loading || !current.canRevert} onClick={() => setConfirmation({ target: 'file', revision: current.revision })}>回退此文件</button>
        {current.undoCheckpointId && <button disabled={locked || action.busy} onClick={() => void action.run(async () => {
          const result = await unwrap(window.dcode.undoReview(sessionId, current.undoCheckpointId!))
          if (!result.ok) throw new Error(result.errors.join('\n'))
        })}>撤销上次回退</button>}
        <button disabled={action.busy} onClick={review.refresh}>刷新</button>
      </div>
      {current.blockedReason && <p className="inline-notice">{current.blockedReason}</p>}
      {confirmation && <div className="review-confirm" role="alert">
        <span>{confirmation.revision !== current.revision ? '文件已变化，请重新选择回退范围。'
          : confirmation.target === 'file' ? '确认回退此文件的全部变更？' : '确认回退选中的变更块？'}</span>
        <button className="danger" disabled={locked || review.loading || action.busy || !current.canRevert || confirmation.revision !== current.revision}
          onClick={() => void action.run(revert)}>确认回退</button><button onClick={() => setConfirmation(null)}>取消</button></div>}
      <div className="hunk-actions">{current.diff.hunks.map((hunk, index) => <button key={index} disabled={locked || action.busy || review.loading || !current.canRevert}
        onClick={() => setConfirmation({ target: index, revision: current.revision })}>回退第 {hunk.newStart || hunk.oldStart} 行附近变更</button>)}</div>
      <DocumentView key={current.revision} addReference={addReference} document={{ title: current.checkpoint.path, text: current.diff.preview, hunks: current.diff.hunks, diffPath: current.checkpoint.path, diff: true, truncated: current.diff.truncated }} />
    </>}
  </div>
}

export function UsagePanel({ sessionId, revision }: { sessionId: string; revision: number }) {
  const usage = useResource(`${sessionId}:${revision}`, () => unwrap(window.dcode.getUsage(sessionId)))
  return <><div className="panel-heading"><h2>会话用量</h2><button className="icon-button" title="刷新用量" aria-label="刷新用量" onClick={usage.refresh}>↻</button></div>
    {usage.error && <p className="inline-error">{usage.error}</p>}
    {usage.value && <div className="panel-scroll usage-panel"><div className="cost-total">${usage.value.total.costUsd.toFixed(4)}<span>已知费用 · USD</span></div>
      <dl className="usage-stats"><dt>模型请求</dt><dd>{usage.value.total.requests}</dd><dt>输入 Token</dt><dd>{usage.value.total.promptTokens.toLocaleString()}</dd>
        <dt>输出 Token</dt><dd>{usage.value.total.completionTokens.toLocaleString()}</dd><dt>缓存命中 Token</dt><dd>{usage.value.total.cacheHitTokens.toLocaleString()}</dd></dl>
      {!!usage.value.total.unpricedRequests && <p className="inline-notice">{usage.value.total.unpricedRequests} 次请求缺少价格，费用待计入。</p>}
      <h3>按轮次</h3>{usage.value.turns.map((turn) => <div className="usage-turn" key={turn.turnId}><span>{new Date(turn.timestamp).toLocaleString()}</span><strong>${turn.usage.costUsd.toFixed(4)}</strong></div>)}
    </div>}
  </>
}
