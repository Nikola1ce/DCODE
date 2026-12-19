// Markdown 的可读布局和 HTML/外部资源边界回归。
// 制作人：Moriarty_Dox
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown, OpenProjectLink } from './Markdown.js'
import { projectLink } from './projectLinks.js'

describe('回复 Markdown', () => {
  it('识别项目路径和行号，链接文字内部的代码不会产生嵌套按钮', () => {
    expect(projectLink('./src/%E4%B8%AD%20%E6%96%87.ts#L12-L19')).toEqual({ path: 'src/中 文.ts', line: 12 })
    expect(projectLink('src\\config.ts:2:8', true)).toEqual({ path: 'src/config.ts', line: 2 })
    const text = '[`src/config.ts`](src/config.ts#L12) 和 `docs/说明.md:8`。\n\n```ts\nsrc/code.ts\n```'
    const html = renderToStaticMarkup(<OpenProjectLink.Provider value={() => {}}><Markdown text={text} /></OpenProjectLink.Provider>)
    expect(html.match(/class="project-file-link"/g)).toHaveLength(2)
    expect(html).toContain('在项目中打开 src/config.ts:12')
    expect(html).toContain('在项目中打开 docs/说明.md:8')
  })
  it('跳过环境外路径、绝对路径、无效行号和协议链接', () => {
    for (const target of ['../src/a.ts', '%2E%2E/readme.md', '/a.js', 'src/%00a.js', 'C:\\src\\a.ts', '//host/a.ts',
      'src/a.ts:0', 'src/a.ts:99999999999999999999', 'src/.git/config.json', 'mailto:me@example.com', 'javascript:run.js',
      'https://example.com/path.ts', 'example.org/README', 'file:///secret.md', 'src/CON.js', 'x%.md']) {
      expect(projectLink(target), target).toBeNull()
    }
    expect(projectLink('npm run build.js', true)).toBeNull()
    expect(projectLink('config.model', true)).toBeNull()
  })
  it('未知语言及超长代码保留纯文本和转义，不触发自动探测', () => {
    for (const [language, value] of [['unfamiliar', 'const x = 1'], ['js', 'const x = 1' + 'x'.repeat(20000)]]) {
      const html = renderToStaticMarkup(<Markdown text={'```' + language + '\n' + value + '<script>\n```'} />)
      expect(html).not.toContain('hljs-')
      expect(html).toContain('&lt;script&gt;')
      expect(html).toContain('复制代码')
    }
  })
  it('展示标题、列表、表格与可复制的代码块', () => {
    const html = renderToStaticMarkup(<Markdown text={'## 结果\n\n- 完成检查\n\n| 文件 | 状态 |\n| --- | --- |\n| app.ts | 通过 |\n\n```ts\nconst value = 1\n```'} />)
    expect(html).toContain('<h2>结果</h2>')
    expect(html).toContain('<li>完成检查</li>')
    expect(html).toContain('<table>')
    expect(html).toContain('复制代码')
    expect(html).toContain('hljs-keyword')
    expect(html).toContain('自动换行')
    expect(html.replace(/<[^>]+>/g, '')).toContain('const value = 1')
  })
  it('禁止原始 HTML 执行和远程图片加载，代码中的标签保持转义', () => {
    const html = renderToStaticMarkup(<Markdown text={'<script>alert(1)</script>\n\n<img src="file:///private" onerror="alert(1)" />\n\n![图](https://example.invalid/tracker)\n\n```html\n<script>test</script>\n```'} />)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('onerror=')
    expect(html.replace(/<[^>]+>/g, '')).toContain('&lt;script&gt;test&lt;/script&gt;')
  })
  it('外部引用通过复制链接使用，协议脚本不生成可导航元素', () => {
    const html = renderToStaticMarkup(<Markdown text={'[文档](https://example.com/docs)\n\n[脚本](javascript:alert%281%29)'} />)
    expect(html).not.toContain('href=')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('复制链接')
    expect(html).toContain('https://example.com/docs')
  })
})
