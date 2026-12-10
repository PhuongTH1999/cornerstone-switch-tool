import { useState } from 'react'
import { copyText } from '../../lib/clipboard'
import { MaskedText } from './LogImport'

type Path = Array<string | number>

const pathText = (path: Path) => path.reduce<string>((acc, key) => (typeof key === 'number' ? `${acc}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? (acc ? `${acc}.${key}` : key) : `${acc}["${key}"]`), '')

interface Props {
  value: unknown
  /** Objects deeper than this start collapsed. */
  openDepth?: number
}

/**
 * Read-only JSON tree: collapse any object or array, click a key to copy its path.
 * Masked values are highlighted.
 */
export default function JsonTree({ value, openDepth = 3 }: Props) {
  const [copied, setCopied] = useState('')
  const copyPath = async (path: Path) => {
    const text = pathText(path)
    if (!text) return
    await copyText(text)
    setCopied(text)
    window.setTimeout(() => setCopied(current => (current === text ? '' : current)), 1500)
  }
  return (
    <div className="json-tree" role="tree">
      <Node value={value} path={[]} depth={0} openDepth={openDepth} last onKey={copyPath} />
      <p className="json-tree-status" aria-live="polite">{copied ? `Đã copy đường dẫn ${copied}` : 'Bấm vào tên trường để copy đường dẫn.'}</p>
    </div>
  )
}

interface NodeProps {
  name?: string | number
  value: unknown
  path: Path
  depth: number
  openDepth: number
  last: boolean
  onKey: (path: Path) => void
}

function Key({ name, path, onKey }: { name?: string | number, path: Path, onKey: (path: Path) => void }) {
  if (name === undefined) return null
  if (typeof name === 'number') return <span className="jt-index">{name}: </span>
  return <><button type="button" className="jt-key" onClick={() => onKey(path)} title="Copy đường dẫn">"{name}"</button>: </>
}

function Node({ name, value, path, depth, openDepth, last, onKey }: NodeProps) {
  const [open, setOpen] = useState(depth < openDepth)
  const comma = last ? '' : ','
  const indent = { paddingLeft: depth * 16 }

  if (value !== null && typeof value === 'object') {
    const isArray = Array.isArray(value)
    const entries: Array<[string | number, unknown]> = isArray ? (value as unknown[]).map((v, i) => [i, v]) : Object.entries(value as Record<string, unknown>)
    const [lb, rb] = isArray ? ['[', ']'] : ['{', '}']
    if (!entries.length) return <div className="jt-row" style={indent}><Key name={name} path={path} onKey={onKey} /><span className="jt-punct">{lb}{rb}{comma}</span></div>
    return (
      <div role="treeitem" aria-expanded={open}>
        <div className="jt-row" style={indent}>
          <button type="button" className="jt-toggle" onClick={() => setOpen(!open)} aria-label={open ? 'Thu gọn' : 'Mở rộng'}>{open ? '▾' : '▸'}</button>
          <Key name={name} path={path} onKey={onKey} />
          <span className="jt-punct">{lb}</span>
          {!open && <button type="button" className="jt-more" onClick={() => setOpen(true)}>{entries.length} {isArray ? 'phần tử' : 'trường'}</button>}
          {!open && <span className="jt-punct">{rb}{comma}</span>}
        </div>
        {open && (
          <div role="group">
            {entries.map(([k, v], i) => <Node key={k} name={k} value={v} path={[...path, k]} depth={depth + 1} openDepth={openDepth} last={i === entries.length - 1} onKey={onKey} />)}
            <div className="jt-row" style={indent}><span className="jt-punct">{rb}{comma}</span></div>
          </div>
        )}
      </div>
    )
  }

  const kind = value === null ? 'null' : typeof value
  const text = typeof value === 'string' ? `"${value}"` : String(value)
  return (
    <div className="jt-row" style={indent} role="treeitem">
      <Key name={name} path={path} onKey={onKey} />
      <span className={`jt-${kind}`}><MaskedText text={text} /></span>
      <span className="jt-punct">{comma}</span>
    </div>
  )
}
