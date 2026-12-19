// 只识别项目相对路径。点击后仍由主进程按当前授权目录重新校验，外部 URI 不在此处导航。
export interface ProjectLink { path: string; line?: number }

export function projectLink(value: string | undefined, inline = false): ProjectLink | null {
  if (!value || value.length > 4096) return null
  let name = value
  if (!inline) {
    try { name = decodeURIComponent(value) } catch { return null }
  }
  const suffix = /(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/i.exec(name)
  const line = suffix ? Number(suffix[1] ?? suffix[2]) : undefined
  if (line !== undefined && (!Number.isSafeInteger(line) || line < 1)) return null
  const path = (suffix ? name.slice(0, suffix.index) : name).replaceAll('\\', '/').replace(/^\.\//, '')
  if (/[<>:"|?*#\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(path) || path !== path.trim()) return null
  if (path.split('/').some(part => !part || /[. ]$/.test(part) || /^\.git$/i.test(part)
    || /^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)/i.test(part))) return null
  if (/^(?:www\.|[a-z0-9-]+\.(?:com|net|org|io|cn|dev)(?:\/|$))/i.test(path)) return null
  // 普通内联代码（如对象属性、命令或域名）保持原样。
  if (!/(?:^|\/)(?:Dockerfile|Makefile|LICENSE|AGENTS\.md|README(?:\.md)?)$/i.test(path)) {
    if (!/\.[\w-]{1,16}$/.test(path)) return null
    if (inline && (!/\.(?:[cm]?[jt]sx?|jsonc?|py|go|rs|cpp|[ch]|hpp|cs|java|kt|vue|svelte|rb|php|swift|html?|css|scss|mdx?|toml|ya?ml|sql|sh|ps1|txt|xml|lua|gd|png|webp|jpe?g)$/i.test(path)
      || /\s/.test(path))) return null
  }
  return { path, line }
}
