import { Suspense, lazy, useMemo, useState } from 'react'
import LiveRequest from './LiveRequest'
import SnapshotQr from './SnapshotQr'
import { PLATFORM_LABELS, emptyInspectInput, inspect, maskText } from '../../lib/devtools/inspector'
import type { InspectInput, InspectPlatform } from '../../lib/devtools/inspector'

// vanilla-jsoneditor nặng: chỉ tải khi mở tab Inspector
const JsonEditorPane = lazy(() => import('./JsonEditorPane'))

const PLATFORMS = Object.keys(PLATFORM_LABELS) as InspectPlatform[]

export default function Inspector() {
  const [input, setInput] = useState<InspectInput>(emptyInspectInput)
  const [editorKey, setEditorKey] = useState(0)
  const [snap, setSnap] = useState<{ env: 'staging' | 'dev'; appVersion: string }>({ env: 'staging', appVersion: '' })

  // Dữ liệu dán chỉ nằm trong state của trang này: không localStorage, không gọi mạng.
  const result = useMemo(() => inspect(input), [input])
  const patch = (change: Partial<InspectInput>) => setInput(prev => ({ ...prev, ...change }))

  const maskInEditor = () => {
    const masked = maskText(input.text)
    if (!masked) return
    patch({ text: masked.text })
    setEditorKey(k => k + 1)
  }

  const { verdict } = result
  const ios = input.platform === 'ios' || input.platform === 'kmm-ios'

  return (
    <div className="dev-split">
      <section className="dev-panel">
        <div className="dev-panel-head">
          <h2>Response</h2>
          <button className="dev-btn" onClick={() => { patch({ text: '' }); setEditorKey(k => k + 1) }}>Xóa</button>
        </div>
        <LiveRequest onResponse={(text, refId, meta) => { setInput(prev => ({ ...prev, text, refId: prev.refId || refId })); setEditorKey(k => k + 1); setSnap({ env: meta.env, appVersion: meta.appVersion }) }} />
        <SnapshotQr text={input.text} refId={input.refId} blockId={input.blockId} platform={input.platform} env={snap.env} appVersion={snap.appVersion} onMetaChange={change => setSnap(prev => ({ ...prev, ...change }))} />
        <p className="dev-muted">
          Hoặc dán JSON (dạng bọc <code>{'{success, data}'}</code> hoặc chỉ phần <code>data</code>) mà host trả cho <code>onRequestCornerStone</code>. Dữ liệu chỉ ở trong trình duyệt của bạn: không lưu (không localStorage), không gửi đi đâu, mất khi tải lại trang.
        </p>
        <div className="dev-grid">
          <label className="dev-field"><span>refId</span><input value={input.refId} onChange={e => patch({ refId: e.target.value })} spellCheck={false} /></label>
          <label className="dev-field"><span>blockId</span><input value={input.blockId} onChange={e => patch({ blockId: e.target.value })} spellCheck={false} /><small>Để trống = không truyền.</small></label>
          <label className="dev-field">
            <span>Nền tảng</span>
            <select value={input.platform} onChange={e => patch({ platform: e.target.value as InspectPlatform })}>
              {PLATFORMS.map(p => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
            </select>
          </label>
          <label className="dev-field">
            <span>type (param)</span>
            <input value={input.type} onChange={e => patch({ type: e.target.value })} placeholder="masthead_banner" spellCheck={false} />
          </label>
          <label className="dev-field"><span>defaultImage (param)</span><input value={input.defaultImage} onChange={e => patch({ defaultImage: e.target.value })} spellCheck={false} /></label>
        </div>
        <div className="dev-checks">
          <label className="dev-check"><input type="checkbox" checked={input.showFloatingIcon} onChange={e => patch({ showFloatingIcon: e.target.checked })} /> showFloatingIcon</label>
          {input.platform === 'ios' && (
            <label className="dev-check"><input type="checkbox" checked={input.passRefIdKey} onChange={e => patch({ passRefIdKey: e.target.checked })} /> Truyền thêm key ref_id (iOS)</label>
          )}
        </div>

        {result.maskedPaths.length > 0 && (
          <p className="dev-warning warn">
            Response có {result.maskedPaths.length} giá trị nhạy cảm ({result.maskedPaths.map(p => p.split('.').pop()).join(', ')}). Kết quả bên phải không hiển thị chúng.{' '}
            <button className="dev-btn" onClick={maskInEditor}>Che trong editor</button>
          </p>
        )}

        <Suspense fallback={<div className="docs-loading">Đang tải editor...</div>}>
          <JsonEditorPane key={editorKey} initialText={input.text} onTextChange={text => patch({ text })} />
        </Suspense>
      </section>

      <section className="dev-panel">
        {result.parseError ? (
          <p className="dev-warning info">{result.parseError}</p>
        ) : (
          <>
            <div className={`dev-verdict ${verdict.renders ? 'ok' : 'empty'}`}>
              <strong>{verdict.renders ? '✅' : '⚠️'} {verdict.headline}</strong>
              <ul>{verdict.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
              <small>{ios ? 'iOS' : 'Android'} callback: <code>{verdict.callback}</code></small>
            </div>

            {result.other && (
              <p className={`dev-warning ${result.other.differs ? 'warn' : 'info'}`}>
                {result.other.differs
                  ? <>Khác với {PLATFORM_LABELS[result.other.platform]}: <b>{result.other.verdict.headline}</b></>
                  : <>Cùng kết quả trên {PLATFORM_LABELS[result.other.platform]}.</>}
              </p>
            )}
            {result.notes.map((note, i) => <p key={i} className="dev-warning info">{note}</p>)}

            {result.targetBlockId !== null && (
              <p className="dev-muted">Block cần tìm: <code>{JSON.stringify(result.targetBlockId)}</code> ({result.targetNote})</p>
            )}
            {result.nearMatches.length > 0 && <p className="dev-warning warn">Không khớp tuyệt đối (phân biệt hoa thường). Gần giống: {result.nearMatches.map(id => <code key={id}>{id}</code>)}</p>}

            {result.blocks.length > 0 && (
              <>
                <h3>Block trong response</h3>
                <table className="dev-table">
                  <thead><tr><th>#</th><th>block_id</th><th>Số zone</th><th></th></tr></thead>
                  <tbody>
                    {result.blocks.map(block => (
                      <tr key={block.index} className={block.selected ? 'dev-row-selected' : undefined}>
                        <td>{block.index}</td>
                        <td><code>{block.blockId ?? '(thiếu)'}</code></td>
                        <td>{block.zoneCount ?? '—'}</td>
                        <td>{block.selected ? '← được chọn' : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {result.zones.length > 0 && (
              <>
                <h3>Zone → renderer</h3>
                <table className="dev-table">
                  <thead><tr><th>#</th><th>type</th><th>Renderer</th><th>Kết quả</th></tr></thead>
                  <tbody>
                    {result.zones.map(zone => (
                      <tr key={zone.index}>
                        <td>{zone.index}</td>
                        <td><code>{zone.type ?? '—'}</code>{zone.templateType && <div><code>{zone.templateType}</code></div>}</td>
                        <td>{zone.renderer ?? '—'}</td>
                        <td>
                          {zone.renders ? '✅' : '⛔'} {zone.note}
                          {zone.sdui && (zone.sdui.errors.length > 0 || zone.sdui.warnings.length > 0) && (
                            <ul className="dev-sdui-list">
                              {zone.sdui.errors.map((e, i) => <li key={`e${i}`} className="err">{e}</li>)}
                              {zone.sdui.warnings.map((w, i) => <li key={`w${i}`}>{w}</li>)}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="dev-muted">Quy tắc lấy từ code native-widget (v1.1.0-rc.3), chưa chạy trên thiết bị. Chưa kiểm tra nội dung data của từng renderer ngoài SDUI.</p>
          </>
        )}
      </section>
    </div>
  )
}
