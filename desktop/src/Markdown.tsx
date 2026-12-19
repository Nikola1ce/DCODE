// 安全 Markdown 展示，代码可复制，外部图片显示替代文本。
// 制作人：Moriarty_Dox
import { createContext, memo, useContext, useDeferredValue, type ReactNode } from 'react'
import { CodeBlock } from './CodeBlock.js'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CopyButton } from './CopyButton.js'
import { projectLink, type ProjectLink } from './projectLinks.js'

export const OpenProjectLink = createContext<((reference: ProjectLink) => void) | null>(null)

function FileLink({ reference, children }: { reference: ProjectLink | null; children: ReactNode }) {
  const open = useContext(OpenProjectLink)
  if (!open || !reference) return <>{children}</>
  const label = reference.path + (reference.line ? ':' + reference.line : '')
  return <button type="button" className="project-file-link" title={'在项目中打开 ' + label} onClick={() => open(reference)}>{children}</button>
}

// 保持组件引用稳定，流式文本更新时保留每个代码块的换行状态。
const components: import('react-markdown').Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  img: ({ alt }) => <span className="muted">{alt || '图片'}</span>,
  code: ({ children }) => <FileLink reference={typeof children === 'string' ? projectLink(children, true) : null}><code>{children}</code></FileLink>,
  a: ({ href, children }) => <span className="markdown-link" title={href}>
    <FileLink reference={projectLink(href)}><OpenProjectLink.Provider value={null}>{children}</OpenProjectLink.Provider></FileLink>
    {href && <CopyButton text={href} label="复制链接" compact />}</span>,
  table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const content = useDeferredValue(text)
  return <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>{content}</ReactMarkdown></div>
})
