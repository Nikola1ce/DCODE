// 正式窗口与离屏验收使用相同的导航、资源与权限限制。只允许构建清单中的本地文件。
import type { WebContents } from 'electron'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CONTENT_SECURITY_POLICY, isAllowedAssetUrl } from './windowSecurity.js'

export function applyRendererPolicy(contents: WebContents, rendererFile: string,
  clipboardAllowed: (permission: string, requester: WebContents | null) => boolean) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.on('will-frame-navigate', event => event.preventDefault())
  contents.on('will-redirect', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.session.setPermissionRequestHandler((requester, permission, callback) => callback(clipboardAllowed(permission, requester)))
  contents.session.setPermissionCheckHandler((requester, permission) => clipboardAllowed(permission, requester))
  const assets = new Set(['index.html', 'index.js', 'index.css']
    .map(name => pathToFileURL(join(dirname(rendererFile), name)).toString()))
  contents.session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedAssetUrl(details.url, assets) })
  })
  contents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: {
      ...details.responseHeaders,
      'Content-Security-Policy': [`${CONTENT_SECURITY_POLICY}; frame-ancestors 'none'`],
    } })
  })
}
