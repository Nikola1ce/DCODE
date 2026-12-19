// 面板宽度及显隐保存在当前桌面分区，拖动和键盘操作使用相同边界。
// 制作人：Moriarty_Dox
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function readLayout(key: string) {
  try {
    // 已有用户首次打开某项目时沿用旧的全局偏好。
    const saved = JSON.parse(localStorage.getItem(key) ?? localStorage.getItem('dcode.layout') ?? '{}')
    return { key, width: Number.isFinite(saved.width) ? Math.max(240, Math.min(420, saved.width)) : 274,
      collapsed: saved.collapsed === true, split: saved.split !== false,
      fraction: Number.isFinite(saved.fraction) ? clamp(saved.fraction, .2, .8) : .5 }
  } catch { return { key, width: 274, collapsed: false, split: true, fraction: .5 } }
}

export function useWorkspaceLayout(cwd: string | null) {
  const key = cwd ? 'dcode.layout.v2:' + cwd : 'dcode.layout'
  const [layout, setLayout] = useState(() => readLayout(key))
  if (layout.key !== key) setLayout(readLayout(key))
  const body = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  useEffect(() => {
    if (!body.current) return
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0) setAvailable(Math.floor(entry.contentRect.width)) })
    observer.observe(body.current)
    return () => observer.disconnect()
  }, [])
  const drag = useRef<{ x: number; width: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const wide = available >= 840
  const min = Math.max(400, Math.ceil(available * .2))
  const max = Math.max(min, Math.min(available - 360, Math.floor(available * .8)))
  const chatWidth = clamp(Math.round(layout.fraction * available), min, max)
  function moveDivider(px: number) {
    if (wide) setLayout(value => ({ ...value, fraction: clamp(px, min, max) / available }))
  }
  useEffect(() => { if (!wide || !layout.split) setSplitting(false) }, [wide, layout.split])
  useEffect(() => {
    if (dragging || splitting) return
    const { key, ...preferences } = layout
    try { localStorage.setItem(key, JSON.stringify(preferences)) } catch { /* 存储不可用时保留窗口内状态。 */ }
  }, [layout, dragging, splitting])
  function resize(width: number) { setLayout((value) => ({ ...value, width: Math.max(240, Math.min(420, window.innerWidth - 420, width)) })) }
  return {
    ...layout, dragging: dragging || splitting, wide, body, chatWidth,
    divider: {
      'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': chatWidth,
      'aria-valuetext': '对话占 ' + Math.round(chatWidth / (available || 1) * 100) + '%',
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0 || !event.isPrimary) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        setSplitting(true)
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (event.currentTarget.hasPointerCapture(event.pointerId) && body.current) {
          moveDivider(event.clientX - body.current.getBoundingClientRect().left)
        }
      },
      onLostPointerCapture() { setSplitting(false) },
      onDoubleClick() { moveDivider(available / 2) },
      onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const target = { ArrowLeft: chatWidth - 16, ArrowRight: chatWidth + 16, Home: min, End: max, Enter: available / 2 }[event.key]
        if (typeof target === 'number') { event.preventDefault(); moveDivider(target) }
      },
    },
    toggleSplit: () => setLayout(value => ({ ...value, split: !value.split })),
    toggle: () => setLayout((value) => ({ ...value, collapsed: !value.collapsed })),
    expand: () => setLayout((value) => ({ ...value, collapsed: false })),
    separator: {
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return
        event.preventDefault()
        drag.current = { x: event.clientX, width: event.currentTarget.parentElement!.getBoundingClientRect().width }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (drag.current) resize(drag.current.width + event.clientX - drag.current.x)
      },
      onLostPointerCapture() { drag.current = null; setDragging(false) },
      onDoubleClick() { resize(274) },
    },
    resize,
  }
}
