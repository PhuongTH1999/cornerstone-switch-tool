import { Suspense, forwardRef, lazy, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { escapeJson, formatBytes, formatJson, jsonStats, minifyJson, sortKeysJson, unescapeJson } from '../../lib/devtools/jsonTools'
import type { JsonPath, ToolResult } from '../../lib/devtools/jsonTools'
import type { EditorMode, JsonEditorHandle } from './JsonEditorPane'

// vanilla-jsoneditor nặng: chỉ tải khi cần
const JsonEditorPane = lazy(() => import('./JsonEditorPane'))

export interface JsonWorkbenchHandle {
  reveal: (path: JsonPath) => Promise<void>
}

interface Props {
  text: string
  onTextChange: (text: string) => void
  title: string
  /** Đổi số này để nạp lại editor từ `text` (khi text đổi từ bên ngoài, ví dụ sau khi gọi API) */
  editorKey?: number
  /** Tên file khi tải xuống */
  fileName?: string
  /** Thông báo hiện trên editor, ví dụ có dữ liệu nhạy cảm */
  notice?: ReactNode
  initialMode?: EditorMode
}

const KIND_LABEL: Record<string, string> = { object: 'object', array: 'mảng', string: 'chuỗi', number: 'số', boolean: 'boolean', null: 'null' }

/** Editor JSON kèm thanh công cụ: format, thu gọn, sắp xếp key, escape, copy, tải, mở file, toàn màn hình. */
const JsonWorkbench = forwardRef<JsonWorkbenchHandle, Props>(function JsonWorkbench({ text, onTextChange, title, editorKey = 0, fileName = 'data.json', notice, initialMode = 'text' }, ref) {
  const editor = useRef<JsonEditorHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<EditorMode>(initialMode)
  const [full, setFull] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const stats = useMemo(() => jsonStats(text), [text])

  useImperativeHandle(ref, () => ({ reveal: async path => { await editor.current?.reveal(path) } }), [])

  // Thông báo tự tắt sau vài giây
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 3500)
    return () => clearTimeout(timer)
  }, [message])

  // Toàn màn hình: Esc để thoát, khoá cuộn trang phía sau
  useEffect(() => {
    if (!full) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setFull(false) }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow }
  }, [full])

  const apply = (next: string, done?: string) => {
    onTextChange(next)
    editor.current?.setText(next)
    if (done) setMessage({ kind: 'ok', text: done })
  }
  const run = (result: ToolResult, done: string) => {
    if (result.ok) apply(result.text, done)
    else setMessage({ kind: 'error', text: result.error })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setMessage({ kind: 'ok', text: 'Đã copy.' })
    } catch { setMessage({ kind: 'error', text: 'Trình duyệt chặn clipboard. Chọn nội dung rồi copy tay.' }) }
  }
  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip.trim() === '') { setMessage({ kind: 'error', text: 'Clipboard đang trống.' }); return }
      const formatted = formatJson(clip)
      apply(formatted.ok ? formatted.text : clip, formatted.ok ? 'Đã dán và format.' : 'Đã dán (chưa phải JSON hợp lệ).')
    } catch { setMessage({ kind: 'error', text: 'Trình duyệt chặn đọc clipboard. Bấm vào editor rồi dùng Ctrl/Cmd + V.' }) }
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    link.click()
    URL.revokeObjectURL(url)
  }
  const openFile = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const content = String(reader.result ?? '')
      const formatted = formatJson(content)
      apply(formatted.ok ? formatted.text : content, `Đã mở ${file.name}.`)
    }
    reader.onerror = () => setMessage({ kind: 'error', text: `Không đọc được ${file.name}.` })
    reader.readAsText(file)
    if (fileInput.current) fileInput.current.value = ''
  }

  const empty = text.trim() === ''

  return (
    <>
      {full && <div className="json-bench-backdrop" onClick={() => setFull(false)} />}
      <section className={`json-bench${full ? ' is-full' : ''}`} aria-label={title} role={full ? 'dialog' : undefined} aria-modal={full || undefined}>
        <div className="json-bench-head">
          <div className="json-bench-title">
            <strong>{title}</strong>
            <span className="json-bench-stats" aria-live="polite">
              {empty ? 'Trống'
                : stats.valid ? <><span className="tag tag-success">Hợp lệ</span> {KIND_LABEL[stats.kind ?? ''] ?? stats.kind}{stats.size !== undefined && ` · ${stats.size} ${stats.kind === 'array' ? 'phần tử' : 'key'}`} · {formatBytes(stats.bytes)}</>
                : <><span className="tag tag-danger">Lỗi</span> {stats.error}</>}
            </span>
          </div>
          <div className="json-bench-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={paste} title="Dán từ clipboard và format">Dán</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileInput.current?.click()}>Mở file</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy} disabled={empty}>Copy</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={download} disabled={empty}>Tải xuống</button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setFull(v => !v)} aria-pressed={full} title={full ? 'Thoát (Esc)' : 'Mở toàn màn hình'}>{full ? 'Thu nhỏ' : 'Toàn màn hình'}</button>
          </div>
        </div>

        <div className="json-bench-tools" role="toolbar" aria-label="Biến đổi JSON">
          <div className="segmented" role="group" aria-label="Chế độ xem">
            {(['text', 'tree', 'table'] as const).map(m => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => editor.current?.setMode(m)}>{m === 'text' ? 'Văn bản' : m === 'tree' ? 'Cây' : 'Bảng'}</button>
            ))}
          </div>
          <span className="json-bench-sep" aria-hidden="true" />
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => run(formatJson(text), 'Đã format.')}>Format</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => run(minifyJson(text), 'Đã thu gọn về một dòng.')}>Thu gọn</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => run(sortKeysJson(text), 'Đã sắp xếp key theo bảng chữ cái.')}>Sắp xếp key</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => run(unescapeJson(text), 'Đã bỏ escape.')} title='Biến chuỗi "{\"a\":1}" thành JSON thường'>Bỏ escape</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={empty} onClick={() => run(escapeJson(text), 'Đã escape thành chuỗi.')} title="Biến JSON thành một chuỗi để nhúng vào JSON khác hoặc code">Escape</button>
          <span className="json-bench-sep" aria-hidden="true" />
          <button type="button" className="btn btn-ghost btn-sm" disabled={!stats.valid} onClick={() => editor.current?.transform()} title="Lọc, sắp xếp, chọn trường bằng truy vấn (JSONQuery, JMESPath, JavaScript…)">Truy vấn</button>
          {mode === 'tree' && <>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!stats.valid} onClick={() => editor.current?.expandAll()}>Mở hết</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!stats.valid} onClick={() => editor.current?.collapseAll()}>Đóng hết</button>
          </>}
          {!empty && <button type="button" className="btn btn-ghost btn-sm json-bench-clear" onClick={() => apply('', 'Đã xoá.')}>Xoá</button>}
        </div>

        {(notice || message) && (
          <div className="json-bench-notices">
            {notice}
            {message && <p className={`dev-msg ${message.kind === 'ok' ? 'ok' : 'error'}`} role="status">{message.text}</p>}
          </div>
        )}

        <div className="json-bench-editor">
          <Suspense fallback={<div className="dev-editor-empty">Đang tải editor…</div>}>
            <JsonEditorPane key={editorKey} ref={editor} initialText={text} initialMode={mode} onTextChange={onTextChange} onModeChange={setMode} />
          </Suspense>
        </div>
        <p className="json-bench-foot">Tìm: Ctrl/Cmd + F · Hoàn tác: Ctrl/Cmd + Z · Dữ liệu chỉ nằm trong trang này, không lưu và không gửi đi.</p>
        <input ref={fileInput} type="file" accept=".json,application/json,text/plain" hidden onChange={e => openFile(e.target.files?.[0])} />
      </section>
    </>
  )
})

export default JsonWorkbench
