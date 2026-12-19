// 渲染页面仅接收已验证的审批预览和任务状态，不透传工具输入、持久授权规则或任意详情。
// 制作人：Moriarty_Dox
import { describe, expect, it } from 'vitest'
import { decodeServerMessage } from './protocol.js'

describe('内核附加展示数据', () => {
  const permission = { type: 'permission_request', requestId: 'req', permissionId: 'id' }
  const request = { toolName: 'write_file', title: '写入', preview: '修改', input: 'hidden', ruleKey: 'hidden' }
  const details = { kind: 'file', operation: 'edit', added: 2, removed: 0, path: 'hidden',
    hunks: [{ lines: [{ type: 'add', text: 'next', newLine: 1, metadata: 'hidden' }] }] }
  it('文件审批取出安全字段并提示没有展示完整差异', () => {
    const decoded = decodeServerMessage({ ...permission, request: { ...request, details } })
    expect(decoded).toMatchObject({ request: { diff: { operation: 'edit', truncated: true, added: 2,
      lines: [{ type: 'add', text: 'next', newLine: 1 }] } } })
    expect(JSON.stringify(decoded)).not.toContain('hidden')
  })
  it('异常行号、过大差异和其他工具回退到原始文本预览', () => {
    for (const values of [
      { toolName: 'run_command', details }, { details: { ...details, hunks: [{ lines: [{ type: 'add', text: '', newLine: 0 }] }] } },
      { details: { ...details, hunks: Array(201).fill(details.hunks[0]) } },
    ]) {
      const decoded = decodeServerMessage({ ...permission, request: { ...request, ...values } })
      expect(decoded).toMatchObject({ request: { preview: '修改' } })
      expect(decoded).not.toHaveProperty('request.diff')
    }
    expect(decodeServerMessage({ ...permission, request: { ...request, preview: 'x'.repeat(65537) } }))
      .toMatchObject({ request: { truncated: true, preview: 'x'.repeat(65536) } })
  })
  it('只投影成功任务更新，保留清空事件并丢弃夹带字段', () => {
    const item = { status: 'completed', content: '验证', config: 'hidden' }
    const taskProgress = { items: [item], completed: 1, total: 1 }
    const event = { type: 'tool_end', requestId: 'req', toolCallId: 'todo', name: 'todo_write', taskProgress, detail: 'hidden', isError: false }
    expect(decodeServerMessage(event)).toMatchObject({ taskProgress: { completed: 1, items: [{ content: '验证' }] } })
    expect(JSON.stringify(decodeServerMessage(event))).not.toContain('hidden')
    expect(decodeServerMessage({ ...event, taskProgress: { items: [], completed: 0, total: 0 } }))
      .toMatchObject({ taskProgress: { items: [], completed: 0, total: 0 } })
    for (const values of [{ name: 'write_file' }, { isError: true }, { taskProgress: { ...taskProgress, completed: 2 } },
      { taskProgress: { ...taskProgress, items: [{ ...item, status: 'other' }] } }]) {
      expect(decodeServerMessage({ ...event, ...values })).toMatchObject({ taskProgress: undefined })
    }
  })
})
