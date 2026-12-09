import { useEffect, useRef, useState } from 'react'
import { Editor, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, rootCtx } from '@milkdown/core'
import {
  createCodeBlockCommand,
  insertHrCommand,
  liftListItemCommand,
  sinkListItemCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  updateCodeBlockLanguageCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/preset-commonmark'
import { addColAfterCommand, addRowAfterCommand, insertTableCommand, toggleStrikethroughCommand } from '@milkdown/preset-gfm'
import { history, redoCommand, undoCommand } from '@milkdown/plugin-history'
import { listener, listenerCtx } from '@milkdown/plugin-listener'
import { trailing } from '@milkdown/plugin-trailing'
import type { Ctx } from '@milkdown/ctx'
import { $prose, callCommand, getMarkdown } from '@milkdown/utils'
import { Plugin, TextSelection } from '@milkdown/prose/state'
import type { EditorState } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import type { EditorView } from '@milkdown/prose/view'
import { deleteColumn, deleteRow, deleteTable } from '@milkdown/prose/tables'
import { createHighlightPlugin } from 'prosemirror-highlight'
import { createParser } from 'prosemirror-highlight/lowlight'
import { createLowlight } from 'lowlight'
import { CODE_LANGUAGE_OPTIONS, HIGHLIGHT_ALIASES, HIGHLIGHT_LANGUAGES } from '../../lib/codeHighlight'
import { configureReleaseMarkdown, isSafeLinkHref, releaseMarkdownPlugins } from '../../lib/richEditor'

const lowlight = createLowlight(HIGHLIGHT_LANGUAGES)
lowlight.registerAlias(HIGHLIGHT_ALIASES)

const lowlightParser = createParser(lowlight)

/** Tô màu code block bằng cùng bộ ngôn ngữ với trang đọc; không ghi hoặc ngôn ngữ lạ thì để nguyên, không đoán */
const highlightPlugin = $prose(() => createHighlightPlugin({
  nodeTypes: ['code_block'],
  languageExtractor: node => node.attrs.language || undefined,
  parser: options => (options.language && lowlight.registered(options.language) ? lowlightParser(options) : []),
}))

const placeholderPlugin = (text: string) => $prose(() => new Plugin({
  props: {
    decorations(state) {
      const { doc } = state
      const first = doc.firstChild
      if (doc.childCount !== 1 || !first || first.type.name !== 'paragraph' || first.content.size > 0) return null
      return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'is-empty', 'data-placeholder': text })])
    },
  },
}))

/** Bấm vào ô checkbox (vẽ bằng CSS ở lề trái mục checklist) để đánh dấu hoặc bỏ đánh dấu */
const taskClickPlugin = $prose(() => new Plugin({
  props: {
    handleDOMEvents: {
      mousedown(view, event) {
        const target = event.target as HTMLElement | null
        const item = target?.closest?.('li[data-item-type="task"]')
        if (!item || !view.dom.contains(item)) return false
        const content = item.firstElementChild
        if (content && event.clientX >= content.getBoundingClientRect().left) return false
        const $pos = view.state.doc.resolve(view.posAtDOM(item, 0))
        for (let depth = $pos.depth; depth > 0; depth--) {
          const node = $pos.node(depth)
          if (node.type.name !== 'list_item' || node.attrs.checked == null) continue
          event.preventDefault()
          view.dispatch(view.state.tr.setNodeMarkup($pos.before(depth), undefined, { ...node.attrs, checked: !node.attrs.checked }))
          return true
        }
        return false
      },
    },
  },
}))

/** Biến các mục danh sách đang chọn thành checklist (`- [ ]`), hoặc trả về danh sách thường nếu đã là checklist */
function toggleTaskItems(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection
  const items: { pos: number; attrs: Record<string, unknown> }[] = []
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'list_item') items.push({ pos, attrs: node.attrs })
  })
  if (!items.length) return
  const allTasks = items.every(item => item.attrs.checked != null)
  const tr = state.tr
  for (const item of items) {
    if (allTasks) tr.setNodeMarkup(item.pos, undefined, { ...item.attrs, checked: null })
    else if (item.attrs.checked == null) tr.setNodeMarkup(item.pos, undefined, { ...item.attrs, checked: false })
  }
  view.dispatch(tr)
}

type BlockType = 'paragraph' | 'h1' | 'h2' | 'h3' | 'h4' | 'code' | 'other'

interface ToolbarState {
  block: BlockType
  marks: { strong: boolean; emphasis: boolean; inline_code: boolean; strike_through: boolean; link: boolean }
  inList: boolean
  inTask: boolean
  inTable: boolean
  inHeaderRow: boolean
  codeBlock: { pos: number; language: string } | null
}

const EMPTY_STATE: ToolbarState = {
  block: 'paragraph',
  marks: { strong: false, emphasis: false, inline_code: false, strike_through: false, link: false },
  inList: false,
  inTask: false,
  inTable: false,
  inHeaderRow: false,
  codeBlock: null,
}

function readToolbarState(state: EditorState): ToolbarState {
  const { $from, from, to, empty } = state.selection
  const markActive = (name: string) => {
    const type = state.schema.marks[name]
    if (!type) return false
    return empty ? Boolean(type.isInSet(state.storedMarks || $from.marks())) : state.doc.rangeHasMark(from, to, type)
  }
  const result: ToolbarState = {
    ...EMPTY_STATE,
    marks: {
      strong: markActive('strong'),
      emphasis: markActive('emphasis'),
      inline_code: markActive('inline_code'),
      strike_through: markActive('strike_through'),
      link: markActive('link'),
    },
  }
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    const name = node.type.name
    if (name === 'code_block' && !result.codeBlock) result.codeBlock = { pos: $from.before(depth), language: node.attrs.language || '' }
    if (name === 'list_item') {
      result.inList = true
      if (node.attrs.checked != null) result.inTask = true
    }
    if (name === 'table') result.inTable = true
    if (name === 'table_header_row') result.inHeaderRow = true
  }
  const parent = $from.parent
  if (parent.type.name === 'heading') {
    const level = parent.attrs.level
    result.block = level >= 1 && level <= 4 ? `h${level}` as BlockType : 'other'
  } else if (parent.type.name === 'code_block') {
    result.block = 'code'
  } else if (parent.type.name !== 'paragraph') {
    result.block = 'other'
  }
  return result
}

/** Khoảng chứa link quanh con trỏ (khi không bôi đen) để sửa hoặc gỡ cả link */
function linkRange(state: EditorState): { from: number; to: number; href: string } | null {
  const linkType = state.schema.marks.link
  const { $from, from, to, empty } = state.selection
  if (!linkType) return null
  if (!empty) {
    let href = ''
    state.doc.nodesBetween(from, to, node => {
      const mark = linkType.isInSet(node.marks)
      if (mark && !href) href = mark.attrs.href
    })
    return { from, to, href }
  }
  const parent = $from.parent
  const start = $from.start()
  let found: { from: number; to: number; href: string } | null = null
  let runStart = -1
  let runHref = ''
  parent.forEach((child, offset) => {
    const mark = linkType.isInSet(child.marks)
    const childFrom = start + offset
    const childTo = childFrom + child.nodeSize
    if (mark && (runStart < 0 || mark.attrs.href !== runHref)) {
      runStart = childFrom
      runHref = mark.attrs.href
    }
    if (!mark) runStart = -1
    if (mark && from >= runStart && from <= childTo && !found) found = { from: runStart, to: childTo, href: runHref }
    else if (mark && found && found.to === childFrom && found.href === runHref) found = { ...found, to: childTo }
  })
  return found
}

interface Props {
  /** Markdown ban đầu; đổi nội dung từ ngoài thì remount bằng `key` */
  value: string
  onChange: (markdown: string) => void
  placeholder: string
  /** Nhãn cho trình đọc màn hình */
  label: string
}

/**
 * Trình soạn thảo WYSIWYG (Milkdown/ProseMirror) đọc và ghi GFM.
 * Có chế độ Markdown để dán hoặc sửa thô; dữ liệu lưu vẫn là markdown.
 */
export default function RichMarkdownEditor({ value, onChange, placeholder, label }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const onChangeRef = useRef(onChange)
  const latestRef = useRef(value)
  /** Markdown mà Milkdown tự chuẩn hoá từ nội dung ban đầu: chưa sửa gì thì vẫn báo lại đúng nội dung gốc */
  const normalizedRef = useRef<string | null>(null)
  const initialRef = useRef(value)
  const [mode, setMode] = useState<'rich' | 'source'>('rich')
  const [source, setSource] = useState(value)
  const [richKey, setRichKey] = useState(0)
  const [toolbar, setToolbar] = useState<ToolbarState>(EMPTY_STATE)
  const [ready, setReady] = useState(false)
  const [linkDraft, setLinkDraft] = useState<{ href: string; error: string } | null>(null)

  onChangeRef.current = onChange

  useEffect(() => {
    if (mode !== 'rich' || !rootRef.current) return
    const root = rootRef.current
    let disposed = false
    let created: Editor | null = null
    const initial = latestRef.current
    initialRef.current = initial
    normalizedRef.current = null
    setReady(false)

    /** Listener có thể chạy khi nạp nội dung ban đầu, trước khi view được gắn vào ctx */
    const syncToolbar = (editorCtx: Ctx) => {
      if (!editorCtx.isInjected(editorViewCtx)) return
      const view = editorCtx.get(editorViewCtx)
      if (view?.state) setToolbar(readToolbarState(view.state))
    }

    Editor.make()
      .config(ctx => {
        ctx.set(rootCtx, root)
        ctx.set(defaultValueCtx, latestRef.current)
        configureReleaseMarkdown(ctx)
        ctx.update(editorViewOptionsCtx, prev => ({
          ...prev,
          attributes: { class: 'rich-editor-content markdown-body changelog-md is-document', 'aria-label': label, role: 'textbox', 'aria-multiline': 'true' },
        }))
        ctx.get(listenerCtx)
          .markdownUpdated((_, markdown) => {
            const next = normalizedRef.current !== null && markdown === normalizedRef.current ? initialRef.current : markdown
            latestRef.current = next
            onChangeRef.current(next)
          })
          .updated(syncToolbar)
          .selectionUpdated(syncToolbar)
      })
      .use(releaseMarkdownPlugins)
      .use(history)
      .use(listener)
      .use(trailing)
      .use(highlightPlugin)
      .use(taskClickPlugin)
      .use(placeholderPlugin(placeholder))
      .create()
      .then(editor => {
        if (disposed) {
          editor.destroy()
          return
        }
        created = editor
        editorRef.current = editor
        normalizedRef.current = editor.action(getMarkdown())
        if (latestRef.current === normalizedRef.current && latestRef.current !== initial) {
          latestRef.current = initial
          onChangeRef.current(initial)
        }
        setReady(true)
        editor.action(syncToolbar)
      })
      .catch(error => console.error('Không khởi tạo được trình soạn thảo', error))

    return () => {
      disposed = true
      editorRef.current = null
      created?.destroy()
      root.innerHTML = ''
    }
  }, [mode, richKey, label, placeholder])

  const withView = (fn: (view: EditorView) => void) => {
    const editor = editorRef.current
    if (!editor) return
    editor.action(ctx => {
      const view = ctx.get(editorViewCtx)
      fn(view)
      view.focus()
    })
  }

  const run = (command: ReturnType<typeof callCommand>) => {
    const editor = editorRef.current
    if (!editor) return
    editor.action(command)
    withView(() => {})
  }

  const prose = (command: (state: EditorState, dispatch?: EditorView['dispatch']) => boolean) =>
    withView(view => { command(view.state, view.dispatch) })

  const setBlock = (block: string) => {
    if (block === 'paragraph') run(callCommand(turnIntoTextCommand.key))
    else if (block === 'code') run(callCommand(createCodeBlockCommand.key, 'kotlin'))
    else if (block.startsWith('h')) run(callCommand(wrapInHeadingCommand.key, Number(block.slice(1))))
  }

  const openLink = () => {
    let href = ''
    withView(view => { href = linkRange(view.state)?.href ?? '' })
    setLinkDraft({ href, error: '' })
  }

  const applyLink = (remove = false) => {
    if (!linkDraft) return
    const href = linkDraft.href.trim()
    if (!remove && !isSafeLinkHref(href)) {
      setLinkDraft({ ...linkDraft, error: 'Link phải bắt đầu bằng http://, https://, mailto: hoặc là đường dẫn trong tool (/…, #…).' })
      return
    }
    withView(view => {
      const linkType = view.state.schema.marks.link
      const range = linkRange(view.state)
      const { tr, selection } = view.state
      if (remove) {
        if (range) view.dispatch(tr.removeMark(range.from, range.to, linkType))
        return
      }
      const mark = linkType.create({ href })
      if (range && range.from !== range.to) {
        view.dispatch(tr.removeMark(range.from, range.to, linkType).addMark(range.from, range.to, mark))
      } else if (selection.empty) {
        const from = selection.from
        const next = tr.insertText(href, from).addMark(from, from + href.length, mark)
        view.dispatch(next.setSelection(TextSelection.create(next.doc, from + href.length)).removeStoredMark(linkType))
      }
    })
    setLinkDraft(null)
  }

  const switchMode = (next: 'rich' | 'source') => {
    if (next === mode) return
    setLinkDraft(null)
    if (next === 'rich') setRichKey(key => key + 1)
    else setSource(latestRef.current)
    setToolbar(EMPTY_STATE)
    setMode(next)
  }

  const disabled = mode !== 'rich' || !ready
  const button = (labelText: string, title: string, onClick: () => void, active = false, enabled = !disabled) => (
    <button
      type="button"
      className={`rich-editor-btn ${active ? 'active' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={!enabled}
      onMouseDown={event => event.preventDefault()}
      onClick={onClick}
    >
      {labelText}
    </button>
  )

  return (
    <div className={`rich-editor ${mode === 'source' ? 'is-source' : ''}`}>
      <div className="rich-editor-toolbar" role="toolbar" aria-label={`Định dạng: ${label}`}>
        <select
          className="rich-editor-select"
          aria-label="Kiểu đoạn"
          value={toolbar.block === 'other' ? '' : toolbar.block}
          disabled={disabled}
          onChange={event => setBlock(event.target.value)}
        >
          {toolbar.block === 'other' && <option value="">Kiểu đoạn</option>}
          <option value="paragraph">Đoạn văn</option>
          <option value="h1">Tiêu đề tài liệu</option>
          <option value="h2">Tiêu đề mục</option>
          <option value="h3">Tiêu đề con</option>
          <option value="h4">Tiêu đề nhỏ</option>
          <option value="code">Khối code</option>
        </select>
        <span className="rich-editor-sep" />
        {button('B', 'In đậm (Ctrl/⌘+B)', () => run(callCommand(toggleStrongCommand.key)), toolbar.marks.strong)}
        {button('I', 'In nghiêng (Ctrl/⌘+I)', () => run(callCommand(toggleEmphasisCommand.key)), toolbar.marks.emphasis)}
        {button('S', 'Gạch ngang', () => run(callCommand(toggleStrikethroughCommand.key)), toolbar.marks.strike_through)}
        {button('</>', 'Code trong dòng (Ctrl/⌘+E)', () => run(callCommand(toggleInlineCodeCommand.key)), toolbar.marks.inline_code)}
        {button('Link', 'Chèn hoặc sửa link', openLink, toolbar.marks.link)}
        <span className="rich-editor-sep" />
        {button('• Danh sách', 'Danh sách gạch đầu dòng', () => run(callCommand(wrapInBulletListCommand.key)))}
        {button('1. Danh sách', 'Danh sách đánh số', () => run(callCommand(wrapInOrderedListCommand.key)))}
        {button('☑ Checklist', 'Checklist (- [ ]): bấm ô vuông để đánh dấu', () => {
          if (!toolbar.inList) run(callCommand(wrapInBulletListCommand.key))
          withView(toggleTaskItems)
        }, toolbar.inTask)}
        {toolbar.inList && button('⇤', 'Lùi mục ra ngoài (Shift+Tab)', () => run(callCommand(liftListItemCommand.key)))}
        {toolbar.inList && button('⇥', 'Thụt mục vào trong (Tab)', () => run(callCommand(sinkListItemCommand.key)))}
        {button('❝', 'Trích dẫn / ghi chú', () => run(callCommand(wrapInBlockquoteCommand.key)))}
        {button('{ }', 'Khối code', () => run(callCommand(createCodeBlockCommand.key, 'kotlin')), toolbar.block === 'code')}
        {button('▦ Bảng', 'Chèn bảng 3×3', () => run(callCommand(insertTableCommand.key, { row: 3, col: 3 })), false, !disabled && !toolbar.inTable && !toolbar.codeBlock)}
        {button('—', 'Đường kẻ ngang', () => run(callCommand(insertHrCommand.key)))}
        <span className="rich-editor-sep" />
        {button('↶', 'Hoàn tác (Ctrl/⌘+Z)', () => run(callCommand(undoCommand.key)))}
        {button('↷', 'Làm lại (Ctrl/⌘+Shift+Z)', () => run(callCommand(redoCommand.key)))}
        <div className="rich-editor-modes" role="tablist" aria-label="Chế độ soạn thảo">
          <button type="button" role="tab" aria-selected={mode === 'rich'} className={mode === 'rich' ? 'active' : ''} onClick={() => switchMode('rich')}>Soạn thảo</button>
          <button type="button" role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'active' : ''} onClick={() => switchMode('source')}>Markdown</button>
        </div>
      </div>

      {mode === 'rich' && toolbar.codeBlock && (
        <div className="rich-editor-context">
          <label>
            Ngôn ngữ code
            <select
              className="rich-editor-select"
              value={toolbar.codeBlock.language}
              onChange={event => {
                const pos = toolbar.codeBlock?.pos ?? -1
                run(callCommand(updateCodeBlockLanguageCommand.key, { pos, language: event.target.value }))
              }}
            >
              {!CODE_LANGUAGE_OPTIONS.some(option => option.value === toolbar.codeBlock?.language) && (
                <option value={toolbar.codeBlock.language}>{toolbar.codeBlock.language}</option>
              )}
              {CODE_LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <span className="rich-editor-hint">⌘/Ctrl+Enter để thoát khỏi khối code</span>
        </div>
      )}

      {mode === 'rich' && toolbar.inTable && (
        <div className="rich-editor-context">
          <span>Bảng:</span>
          {button('+ Hàng', 'Thêm hàng bên dưới', () => run(callCommand(addRowAfterCommand.key)))}
          {button('+ Cột', 'Thêm cột bên phải', () => run(callCommand(addColAfterCommand.key)))}
          {button('− Hàng', 'Xoá hàng hiện tại', () => prose(deleteRow), false, !disabled && !toolbar.inHeaderRow)}
          {button('− Cột', 'Xoá cột hiện tại', () => prose(deleteColumn))}
          {button('Xoá bảng', 'Xoá cả bảng', () => prose(deleteTable))}
          <span className="rich-editor-hint">Tab / Shift+Tab để chuyển ô</span>
        </div>
      )}

      {mode === 'rich' && linkDraft && (
        <form
          className="rich-editor-context rich-editor-link"
          onSubmit={event => { event.preventDefault(); applyLink() }}
        >
          <label>
            Link
            <input
              autoFocus
              type="text"
              value={linkDraft.href}
              placeholder="https://…"
              onChange={event => setLinkDraft({ href: event.target.value, error: '' })}
              onKeyDown={event => { if (event.key === 'Escape') setLinkDraft(null) }}
            />
          </label>
          <button type="submit" className="rich-editor-btn">Áp dụng</button>
          {toolbar.marks.link && <button type="button" className="rich-editor-btn" onClick={() => applyLink(true)}>Gỡ link</button>}
          <button type="button" className="rich-editor-btn" onClick={() => setLinkDraft(null)}>Huỷ</button>
          {linkDraft.error && <span className="rich-editor-error" role="alert">{linkDraft.error}</span>}
        </form>
      )}

      {mode === 'rich' ? (
        <div ref={rootRef} className="rich-editor-surface" key={richKey} />
      ) : (
        <textarea
          className="rich-editor-source"
          aria-label={`${label} (markdown)`}
          value={source}
          spellCheck={false}
          onChange={event => {
            latestRef.current = event.target.value
            setSource(event.target.value)
            onChangeRef.current(event.target.value)
          }}
        />
      )}
    </div>
  )
}
