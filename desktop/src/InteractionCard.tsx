// 交互卡只提交用户明确选定的答案；推荐项没有预选或自动提交行为。
// 制作人：Moriarty_Dox
import { useState } from 'react'
import type { Interaction, InteractionReply } from '../shared/interaction.js'
import { Icon } from './Icon.js'
import { Markdown } from './Markdown.js'

export function InteractionCard({ card, disabled, respond, openPlan, sideBySide }: {
  card: Interaction; disabled: boolean; sideBySide: boolean; respond(reply: InteractionReply): void; openPlan(title: string, text: string): void
}) {
  const [indices, setIndices] = useState<number[]>([])
  const [text, setText] = useState('')
  const [editing, edit] = useState(false)
  const question = card.kind === 'question'
  const canSubmit = !disabled && (question ? !!indices.length || !!text.trim() : !editing || !!text.trim())
  function select(index: number) {
    if (disabled || !question || index < 0 || index >= card.options.length) return
    setIndices(values => values.includes(index) ? values.filter(i => i !== index) : card.multiple ? [...values, index] : [index])
  }
  function submit() {
    if (!canSubmit) return
    respond(question ? { kind: 'answer', indices, text } : editing ? { kind: 'revise', text } : { kind: 'accept' })
  }
  return <section className="interaction-card" tabIndex={-1} aria-label={question ? '等待回答' : '审阅计划'}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.repeat || event.altKey || event.shiftKey) return
      const input = event.target instanceof HTMLTextAreaElement
      if (event.key === 'Escape') {
        event.preventDefault()
        if (editing) edit(false)
        else event.currentTarget.focus()
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        submit()
      } else if (!input && !event.ctrlKey && !event.metaKey && question && /^[1-4]$/.test(event.key)) {
        event.preventDefault()
        select(Number(event.key) - 1)
      }
    }}>
    <div className="interaction-heading"><Icon name={question ? 'chat' : 'review'} size={17} />
      <strong>{question ? (card.multiple ? '请选择，可多选' : '请选择一项') : '计划待审阅'}</strong>
      {question ? <small>聚焦后按数字键选择</small> : <button className="text-button" onClick={() => openPlan(card.title, card.markdown)}><Icon name="split" size={14} />{sideBySide ? '收起分屏' : '展开计划'}</button>}
    </div>
    <h3>{question ? card.question : card.title}</h3>
    {question ? <div className="answer-options" role="group" aria-label="回答选项">
      {card.options.map((option, index) => <button type="button" key={index} aria-pressed={indices.includes(index)}
        disabled={disabled} onClick={() => select(index)}>
        <kbd>{indices.includes(index) ? <Icon name="check" size={14} /> : index + 1}</kbd>
        <span>{option}</span>{card.recommended === index + 1 && <small>推荐</small>}
      </button>)}
    </div> : !sideBySide && <div className="plan-review" tabIndex={0}><Markdown text={card.markdown} /></div>}
    {(question || editing) && <textarea aria-label={question ? '补充回答' : '修改意见'} rows={2} autoFocus={editing}
      value={text} onChange={event => setText(event.currentTarget.value)} disabled={disabled} maxLength={4000}
      placeholder={question ? '也可以直接填写答案，或补充说明…' : '希望调整哪些步骤？'} />}
    <footer>
      <span>{question ? '回答会发送给当前模型，请勿填写密钥。' : '采用计划后仍需单独发起实施。'}</span>
      <button className="text-button" disabled={disabled} onClick={() => respond({ kind: 'skip' })}>{question ? '跳过' : '放弃计划'}</button>
      {!question && <button disabled={disabled} onClick={() => edit(!editing)}>{editing ? '取消修改' : '提出修改'}</button>}
      <button className="primary" disabled={!canSubmit} title="Ctrl+Enter 提交" onClick={submit}>{question ? '提交回答' : editing ? '提交意见' : '采用计划'}</button>
    </footer>
  </section>
}

export function InteractionHistory({ card, reply }: { card: Interaction; reply: InteractionReply }) {
  if (card.kind === 'question') {
    const response = reply.kind === 'answer' ? [...reply.indices.map(index => card.options[index]), reply.text].filter(Boolean).join(' · ') : '已跳过'
    return <div className="answer-receipt"><span>{card.question}</span><strong>{response}</strong></div>
  }
  return <details className="plan-receipt">
    <summary>{reply.kind === 'accept' ? '已采用' : reply.kind === 'revise' ? '已提出修改' : '已放弃'} · {card.title}</summary>
    <Markdown text={card.markdown} />
    {reply.kind === 'revise' && <p className="preserve">修改意见　{reply.text}</p>}
  </details>
}
