// 只有用户主动聚焦该卡片时，键盘才可决定本次请求。普通输入和输入法确认不触发审批。
// 制作人：Moriarty_Dox
import { useState } from 'react'
import type { PermissionCard, PermissionChoice } from '../shared/api.js'
import { Icon } from './Icon.js'
import { CopyButton } from './CopyButton.js'

export function Approval({ request, disabled, decide }: {
  request: PermissionCard['request']; disabled: boolean; decide(choice: PermissionChoice): void
}) {
  const [original, showOriginal] = useState(false)
  const { diff, toolName, preview, title } = request
  const shell = toolName === 'run_command' || toolName === 'bash'
  const risk = shell ? '执行命令' : diff?.operation === 'delete' ? '删除文件'
    : diff || ['write_file', 'edit_file', 'notebook_edit'].includes(toolName) ? '写入文件' : '调用工具'
  return <section className={'permission-card' + (shell || diff?.operation === 'delete' ? ' elevated' : '')}
    aria-label="权限确认" tabIndex={-1}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!disabled) decide('deny')
      } else if (event.key === 'Enter' && event.target === event.currentTarget) {
        event.preventDefault()
        if (!disabled) decide('allow_once')
      }
    }}>
    <div className="message-label"><Icon name="shield" size={17} />等待授权 · {risk}<span className="permission-tool">{toolName}</span></div>
    <h3>{title}</h3>
    {diff && <div className="approval-stats">
      <span className="tool-success">+{diff.added}</span><span className="failed">−{diff.removed}</span>
      <button className="text-button" onClick={() => showOriginal(!original)}>{original ? '显示差异' : '查看原始预览'}</button>
    </div>}
    {diff && !original ? <div className="approval-diff" role="region" aria-label="待批准的文件差异" tabIndex={0}>
      {diff.lines.map((line, index) => <div key={index} className={'approval-line ' + line.type}>
        <span>{line.oldLine}</span><span>{line.newLine}</span>
        <span>{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ''}</span>
        <code>{line.text || ' '}</code>
      </div>)}
    </div> : preview && <div className="approval-raw">
      <pre>{preview}</pre>
      {shell && <CopyButton text={preview} label="复制命令预览" compact />}
    </div>}
    {(request.truncated || diff?.truncated) && <p className="failed" role="status">预览已截断，授权将应用全部操作。</p>}
    <div className="permission-actions">
      <span className="approval-tip">仅本次有效 · <kbd>Ctrl ⇧ A</kbd> 聚焦</span>
      <button className="primary" disabled={disabled} onClick={() => decide('allow_once')}>允许一次<kbd>↵</kbd></button>
      <button disabled={disabled} onClick={() => decide('deny')}>拒绝<kbd>Esc</kbd></button>
    </div>
  </section>
}
