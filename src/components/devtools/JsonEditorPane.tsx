import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createJSONEditor, createValueSelection, expandAll } from 'vanilla-jsoneditor'
import type { Content, JSONEditorPropsOptional, JsonEditor, Mode } from 'vanilla-jsoneditor'
import 'vanilla-jsoneditor/themes/jse-theme-dark.css'
import type { JsonPath } from '../../lib/devtools/jsonTools'

export type EditorMode = 'text' | 'tree' | 'table'

export interface JsonEditorHandle {
  /** Thay nội dung nhưng giữ lịch sử undo và chế độ xem */
  setText: (text: string) => void
  /** Chuyển sang dạng cây, mở và chọn đúng vị trí */
  reveal: (path: JsonPath) => Promise<void>
  setMode: (mode: EditorMode) => void
  /** Mở hộp truy vấn / lọc / sắp xếp của editor */
  transform: () => void
  expandAll: () => void
  collapseAll: () => void
}

interface Props {
  /** Giá trị khởi tạo (text JSON). Component không đọc lại prop này sau khi mount, tránh ghi đè khi đang gõ. */
  initialText: string
  onTextChange: (text: string) => void
  initialMode?: EditorMode
  onModeChange?: (mode: EditorMode) => void
}

const contentToText = (content: Content): string => ('text' in content ? content.text : JSON.stringify(content.json ?? null, null, 2))
const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark'

/**
 * JSON editor (text / tree / table). Chỉ giữ dữ liệu trong bộ nhớ của editor: không lưu storage, không gọi mạng.
 * Tải lười, chỉ khi mở Dev Tools.
 */
const JsonEditorPane = forwardRef<JsonEditorHandle, Props>(function JsonEditorPane({ initialText, onTextChange, initialMode = 'text', onModeChange }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<JsonEditor | null>(null)
  const callbacks = useRef({ onTextChange, onModeChange })
  callbacks.current = { onTextChange, onModeChange }
  const [dark, setDark] = useState(isDark)

  useEffect(() => {
    if (!host.current) return
    const options: JSONEditorPropsOptional = {
      mode: initialMode as Mode,
      // Thanh công cụ do JsonWorkbench vẽ (tiếng Việt), không dùng menu gốc của editor
      mainMenuBar: false,
      navigationBar: true,
      statusBar: true,
      askToFormat: false,
      onChange: content => callbacks.current.onTextChange(contentToText(content)),
      onChangeMode: mode => callbacks.current.onModeChange?.(mode as EditorMode),
    }
    editor.current = createJSONEditor({ target: host.current, props: { content: { text: initialText }, ...options } })
    return () => { void editor.current?.destroy(); editor.current = null }
    // initialText và initialMode chỉ dùng lúc mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Đổi theme sáng / tối khi người dùng bấm nút theme trên navbar
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDark()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useImperativeHandle(ref, () => ({
    setText: text => { editor.current?.update({ text }) },
    setMode: mode => { editor.current?.updateProps({ mode: mode as Mode }); callbacks.current.onModeChange?.(mode) },
    transform: () => { editor.current?.transform() },
    expandAll: () => { editor.current?.expand([], expandAll) },
    collapseAll: () => { editor.current?.collapse([], true) },
    reveal: async rawPath => {
      // vanilla-jsoneditor dùng path dạng chuỗi, kể cả chỉ số mảng
      const path = rawPath.map(String)
      const instance = editor.current
      if (!instance) return
      instance.updateProps({ mode: 'tree' as Mode })
      callbacks.current.onModeChange?.('tree')
      // Chờ editor dựng xong chế độ cây rồi mới cuộn tới
      await new Promise(resolve => setTimeout(resolve, 50))
      instance.expand(path)
      await instance.scrollTo(path)
      instance.select(createValueSelection(path))
    },
  }), [])

  return <div ref={host} className={`dev-json-editor${dark ? ' jse-theme-dark' : ''}`} />
})

export default JsonEditorPane
