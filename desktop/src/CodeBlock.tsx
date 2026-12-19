// 仅解析代码围栏明确指定的语言，不自动探测，不执行 HTML 或加载外部资源。
// 制作人：Moriarty_Dox
import { isValidElement, memo, useState, type ReactNode } from 'react'
import { createLowlight } from 'lowlight'
import type { RootContent } from 'hast'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import json from 'highlight.js/lib/languages/json'
import css from 'highlight.js/lib/languages/css'
import xml from 'highlight.js/lib/languages/xml'
import python from 'highlight.js/lib/languages/python'
import bash from 'highlight.js/lib/languages/bash'
import powershell from 'highlight.js/lib/languages/powershell'
import diff from 'highlight.js/lib/languages/diff'
import sql from 'highlight.js/lib/languages/sql'
import rust from 'highlight.js/lib/languages/rust'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import cpp from 'highlight.js/lib/languages/cpp'
import yaml from 'highlight.js/lib/languages/yaml'
import csharp from 'highlight.js/lib/languages/csharp'
import { Icon } from './Icon.js'
import { CopyButton } from './CopyButton.js'

const syntax = createLowlight({ javascript, typescript, json, css, xml, python, bash, powershell,
  diff, sql, rust, go, java, cpp, yaml, csharp })
syntax.registerAlias({ bash: ['shell', 'zsh'], powershell: ['pwsh', 'ps1', 'psm1'], typescript: ['tsx', 'mts', 'cts'],
  javascript: ['jsx', 'mjs', 'cjs'], json: ['jsonc'], cpp: ['h', 'hpp', 'c'] })

function tokens(node: RootContent, index: number): ReactNode {
  if (node.type === 'text') return node.value
  if (node.type !== 'element') return null
  const names = node.properties.className
  const classes = Array.isArray(names) ? names.filter(name => typeof name === 'string' && /^hljs-[\w-]+$/.test(name)).join(' ') : ''
  return <span className={classes} key={index}>{node.children.map(tokens)}</span>
}

export const Highlight = memo(function Highlight({ language, text }: { language: string; text: string }) {
  const id = language.toLowerCase()
  if (text.length > 20_000 || !syntax.registered(id)) return <code>{text}</code>
  try {
    return <code>{syntax.highlight(id, text).children.map(tokens)}</code>
  } catch { return <code>{text}</code> }
})

export function CodeBlock({ children }: { children?: ReactNode }) {
  const [wrap, setWrap] = useState(false)
  const code = isValidElement<{ children?: ReactNode; className?: string }>(children) ? children.props : null
  const text = String(code?.children ?? '').replace(/\n$/, '')
  const language = code?.className?.replace('language-', '') ?? '代码'
  return <div className="code-block">
    <div className="code-toolbar"><span className="truncate">{language}</span>
      <button type="button" title="自动换行" aria-label="自动换行" className="icon-button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}><Icon name="wrap" size={15} /></button>
      <CopyButton text={text} label="复制代码" /></div>
    <pre className={wrap ? 'wrap-code' : undefined}><Highlight language={language} text={text} /></pre>
  </div>
}
