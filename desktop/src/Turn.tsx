// 运行中的执行记录与本轮改动。打开文件审阅仍经过主进程的检查点校验。
// 制作人：Moriarty_Dox
import { useState, type ReactNode } from 'react'
import { DcodeMark, Icon } from './Icon.js'
import { Markdown } from './Markdown.js'
import { CopyButton } from './CopyButton.js'
import type { TurnView } from './state.js'
import { InteractionHistory } from './InteractionCard.js'
import { previousDraft, promptParts } from '../shared/prompt.js'

export function UserPrompt({ text }: { text: string }) {
  const { body, context } = promptParts(text)
  if (!context) return <p className="preserve">{text}</p>
  return <div className="preserve user-prompt">
    {body}
    <details open={!body}><summary>{context.startsWith('[本轮图片：') ? '图片与参考内容' : '查看引用内容'}</summary>
      <div>{context}</div>
    </details>
  </div>
}

function ExecutionLog({ turn }: { turn: TurnView }) {
  const [expanded, setExpanded] = useState<boolean>()
  if (!turn.tools.length) return null
  const running = turn.status === 'running'
  const open = expanded ?? (running || turn.toolErrors > 0 || turn.tools.length <= 2)
  const latest = turn.tools.at(-1)
  return <div className="execution-log">
    <button className="log-toggle" type="button" aria-expanded={open} onClick={() => setExpanded(!open)}>
      <Icon name="layers" size={15} />
      {turn.toolCount} 次工具调用
      {!!turn.toolErrors && <span className="failed">{turn.toolErrors} 次失败</span>}
      {running && !open && <span className="truncate">{latest?.summary}</span>}
      <Icon name={open ? 'chevron' : 'right'} size={14} />
    </button>
    <div className="tool-list" hidden={!open}>
      {turn.tools.length < turn.toolCount && <p className="muted small">仅展示最近 {turn.tools.length} 次调用</p>}
      {turn.tools.map(tool => <details className={'tool-card' + (tool.failed ? ' failed' : '')} key={tool.id}>
        <summary title={tool.name + ' · ' + tool.summary}>
          <Icon name={tool.failed || !tool.complete && !running ? 'info' : tool.complete ? 'check' : 'refresh'}
            size={15} className={tool.complete ? tool.failed ? 'failed' : 'tool-success' : running ? 'spin' : ''} />
          <span>{tool.complete ? tool.summary || tool.name : tool.name === 'ask_user' ? '等待你的回答'
            : tool.name === 'submit_plan' ? '等待审阅计划' : tool.summary || tool.name}</span>
          {tool.failed && <small>失败</small>}{!tool.complete && <small>{running ? '进行中' : '未完成'}</small>}
          <Icon name="chevron" size={14} />
        </summary>
        <pre>{tool.output || tool.summary || tool.name}</pre>
      </details>)}
    </div>
  </div>
}

function TaskList({ tasks }: { tasks: NonNullable<TurnView['tasks']> }) {
  const [expanded, setExpanded] = useState<boolean>()
  if (!tasks.total) return null
  const open = expanded ?? tasks.completed < tasks.total
  const active = tasks.items.find(item => item.status === 'in_progress')
  return <section className="task-list" aria-label="任务清单">
    <button type="button" aria-expanded={open} onClick={() => setExpanded(!open)}>
      <Icon name="review" size={16} /><strong>任务清单</strong>
      <span role="status">{tasks.completed} / {tasks.total} 已完成</span>
      {!open && active && <span className="truncate">{active.content}</span>}
      <Icon name={open ? 'chevron' : 'right'} size={15} />
    </button>
    {open && <ol>{tasks.items.map((item, index) =>
      <li key={index} className={item.status}>
        <span className="task-icon" role="img" aria-label={({ completed: '已完成', in_progress: '进行中', pending: '待处理' })[item.status]}>
          {item.status === 'completed' && <Icon name="check" size={13} />}
        </span>
        <span>{item.content}</span>
      </li>)}
      {tasks.total > tasks.items.length && <li className="muted">仅显示前 {tasks.items.length} 项</li>}
    </ol>}
  </section>
}

function TurnSummary({ turn, usage, suggest, review, reviewAll, canImplement, implement }: {
  turn: TurnView; usage(): void; suggest(text: string): void
  canImplement: boolean; implement(): void
  review(path: string, checkpointId: string): void; reviewAll(): void
}) {
  if (turn.status === 'running') return null
  const label = { aborted: '已停止', limit: '已达到步数上限', error: '已中断', done: '本轮完成' }[turn.status]
  const stats = turn.usage
  const plan = turn.answers?.findLast(answer => answer.card.kind === 'plan')
  const price = turn.costUsd === undefined ? '费用未知' : turn.costUsd === 0 ? '$0'
    : turn.costUsd < 0.0001 ? '< $0.0001' : '约 $' + turn.costUsd.toFixed(4)
  return <>
    {turn.error && <p className="failed preserve" role="alert">{turn.error}</p>}
    {!!turn.files.length && <div className="turn-files">
      <div><strong>本轮改动 · {turn.files.length} 个文件</strong><button onClick={reviewAll}>打开审阅<Icon name="right" size={14} /></button></div>
      <div className="turn-file-list">
        {turn.files.map(file => <button key={file.path} title={file.checkpointId ? '查看差异 · ' + file.path : '未保存完整检查点'}
          disabled={!file.checkpointId} onClick={() => review(file.path, file.checkpointId!)}>
          <Icon name="files" size={15} /><span className="truncate">{file.path}</span>
          {file.added !== undefined && <span className="tool-success">+{file.added}</span>}
          {file.removed !== undefined && <span className="failed">−{file.removed}</span>}
          {file.edits > 1 && <small>{file.edits} 次编辑</small>}
          {file.checkpointId ? <Icon name="right" size={14} /> : <small>无检查点</small>}
        </button>)}
      </div>
    </div>}
    <div className="turn-summary">
      <span>{label}</span>
      {(turn.planOnly || plan) && (!plan || plan.reply.kind === 'accept') && turn.status === 'done' && (!!turn.text || plan) && canImplement &&
        <button title="切回逐次审批并填写草稿，确认后再发送" onClick={implement}><Icon name="edit" size={14} />起草实施请求</button>}
      {(stats || turn.costUsd !== undefined) && <button onClick={usage}
        title={stats ? `累计输入 ${stats.promptTokens ?? '—'} · 输出 ${stats.completionTokens ?? '—'} Token，查看会话用量` : '查看会话用量'}>
        <Icon name="usage" size={13} />
        {stats?.totalTokens !== undefined && stats.totalTokens.toLocaleString('zh-CN') + ' Token · '}{price}
      </button>}
      {turn.status !== 'done' && (turn.status === 'limit' || previousDraft(turn.prompt)) && <button title="填入正文，请重新确认附件和引用后发送" onClick={() => suggest(turn.status === 'limit'
        ? '请先核对已完成的步骤，再继续剩余工作。' : previousDraft(turn.prompt)!)}>
        <Icon name="edit" size={14} />{turn.status === 'limit' ? '起草继续请求' : '重新编辑请求'}
      </button>}
    </div>
  </>
}

export function Turn({ turn, fork, waiting, ...actions }: {
  waiting?: string
  turn: TurnView; fork(id?: string): ReactNode; usage(): void; suggest(text: string): void
  canImplement: boolean; implement(): void
  review(path: string, checkpointId: string): void; reviewAll(): void
}) {
  return <article className="turn">
    <div className="message user">
      <div className="message-label">你{fork(turn.userId)}<CopyButton text={turn.prompt} label="复制消息" compact /></div>
      <UserPrompt text={turn.prompt} />
    </div>
    <div className="message assistant">
      <div className="message-label"><DcodeMark size={19} />DCODE
        {turn.planOnly && <span className="plan-label">只读规划</span>}
        {turn.status === 'running' && <span className="working-label"><i />{waiting ?? '正在处理'}</span>}
        {fork(turn.answerId)}{turn.text && <CopyButton text={turn.text} label="复制回复" compact />}
      </div>
      {turn.guidance?.map((item, index) => <div key={index}>{item.priorAnswer && <Markdown text={item.priorAnswer} />}<p className="inline-notice preserve">已补充要求 · {item.text}</p></div>)}
      {turn.reasoning && <details><summary>推理过程</summary><pre>{turn.reasoning}</pre></details>}
      <ExecutionLog turn={turn} />
      {turn.tasks && <TaskList tasks={turn.tasks} />}
      {turn.answers?.map(answer => <InteractionHistory key={answer.card.hostCallId} card={answer.card} reply={answer.reply} />)}
      {turn.text ? <Markdown text={turn.text} /> : turn.status === 'running' && !waiting
        ? <div className="thinking-dots" role="status" aria-label="等待模型响应"><i /><i /><i /></div>
        : turn.status === 'done' && <p className="muted small">本轮没有文本输出。</p>}
      <TurnSummary turn={turn} {...actions} />
    </div>
  </article>
}
