import { useEffect, useRef } from 'react'
import { createJSONEditor } from 'vanilla-jsoneditor'
import type { Content, JSONEditorPropsOptional } from 'vanilla-jsoneditor'
import 'vanilla-jsoneditor/themes/jse-theme-dark.css'

interface Props {
  /** Giá trị khởi tạo (text JSON). Component không đọc lại prop này sau khi mount, tránh ghi đè khi đang gõ. */
  initialText: string
  onTextChange: (text: string) => void
}

const contentToText = (content: Content): string => ('text' in content ? content.text : JSON.stringify(content.json ?? null))

/**
 * JSON editor (tree + text). Chỉ giữ dữ liệu trong bộ nhớ của editor: không lưu storage, không gọi mạng.
 * Tải lười, chỉ trên tab Inspector.
 */
export default function JsonEditorPane({ initialText, onTextChange }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const callback = useRef(onTextChange)
  callback.current = onTextChange

  useEffect(() => {
    if (!host.current) return
    const options: JSONEditorPropsOptional = {
      mode: 'text' as JSONEditorPropsOptional['mode'],
      mainMenuBar: true,
      navigationBar: false,
      statusBar: true,
      onChange: content => callback.current(contentToText(content)),
    }
    const editor = createJSONEditor({ target: host.current, props: { content: { text: initialText }, ...options } })
    return () => { void editor.destroy() }
    // initialText chỉ dùng lúc mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return <div ref={host} className={`dev-json-editor${dark ? ' jse-theme-dark' : ''}`} />
}
