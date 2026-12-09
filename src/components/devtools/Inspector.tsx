import { useMemo, useRef, useState } from 'react'
import LiveRequest from './LiveRequest'
import SnapshotQr from './SnapshotQr'
import JsonWorkbench from './JsonWorkbench'
import type { JsonWorkbenchHandle } from './JsonWorkbench'
import { PLATFORM_LABELS, emptyInspectInput, inspect, maskText } from '../../lib/devtools/inspector'
import type { InspectInput, InspectPlatform } from '../../lib/devtools/inspector'
import { formatBytes, layoutPath } from '../../lib/devtools/jsonTools'

const PLATFORMS = Object.keys(PLATFORM_LABELS) as InspectPlatform[]
const SOURCE_KEY = 'cornerstone-devtools-source'
type Source = 'api' | 'paste'
type View = 'result' | 'json'

function loadSource(): Source {
  try { return localStorage.getItem(SOURCE_KEY) === 'paste' ? 'paste' : 'api' } catch { return 'api' }
}

/** Sau khi gọi API, đưa nền tảng phân tích về cùng hệ điều hành đã gọi (giữ native hay KMM như đang chọn) */
function platformFor(current: InspectPlatform, deviceOs: 'IOS' | 'ANDROID'): InspectPlatform {
  const kmm = current.startsWith('kmm')
  if (deviceOs === 'IOS') return kmm ? 'kmm-ios' : 'ios'
  return kmm ? 'kmm-android' : 'android'
}

export default function Inspector() {
  const [input, setInput] = useState<InspectInput>(emptyInspectInput)
  const [editorKey, setEditorKey] = useState(0)
  const [source, setSource] = useState<Source>(loadSource)
  const [view, setView] = useState<View>(() => (loadSource() === 'paste' ? 'json' : 'result'))
  const bench = useRef<JsonWorkbenchHandle>(null)
  const output = useRef<HTMLElement>(null)
  const [snap, setSnap] = useState<{ env: 'staging' | 'dev'; appVersion: string }>({ env: 'staging', appVersion: '' })

  // Dữ liệu dán chỉ nằm trong state của trang này: không localStorage, không gọi mạng.
  const result = useMemo(() => inspect(input), [input])
  const patch = (change: Partial<InspectInput>) => setInput(prev => ({ ...prev, ...change }))
  const hasText = input.text.trim() !== ''

  const chooseSource = (value: Source) => {
    setSource(value)
    if (value === 'paste') setView('json')
    try { localStorage.setItem(SOURCE_KEY, value) } catch { /* không nhớ được: không sao */ }
  }

  const maskInEditor = () => {
    const masked = maskText(input.text)
    if (!masked) return
    patch({ text: masked.text })
    setEditorKey(k => k + 1)
  }

  const clearResponse = () => { patch({ text: '' }); setEditorKey(k => k + 1) }

  /** Mở tab Response JSON và cuộn tới block / zone tương ứng */
  const showInJson = async (target: Parameters<typeof layoutPath>[1]) => {
    const path = layoutPath(input.text, target)
    setView('json')
    if (!path) return
    // Đợi tab JSON hiện ra, đưa cả khung JSON vào màn hình rồi mới cuộn trong editor
    await new Promise(resolve => requestAnimationFrame(resolve))
    output.current?.scrollIntoView({ block: 'start' })
    await bench.current?.reveal(path)
  }
  const selectedBlock = result.blocks.find(b => b.selected)?.index

  const { verdict } = result
  const ios = input.platform === 'ios' || input.platform === 'kmm-ios'

  return (
    <div className="dev-workspace">
      <div className="dev-form">
        <section className="dev-step" aria-labelledby="insp-source">
          <div className="dev-step-head">
            <h2 id="insp-source"><span className="dev-step-num">1</span>Lấy response</h2>
            <div className="segmented" role="group" aria-label="Cách lấy response">
              <button type="button" aria-pressed={source === 'api'} onClick={() => chooseSource('api')}>Gọi API</button>
              <button type="button" aria-pressed={source === 'paste'} onClick={() => chooseSource('paste')}>Dán JSON</button>
            </div>
          </div>

          {/* Giữ LiveRequest trong DOM khi ẩn để không mất các trường đang nhập */}
          <div hidden={source !== 'api'}>
            <LiveRequest onResponse={(text, refId, meta) => {
              setInput(prev => ({ ...prev, text, refId: refId || prev.refId, platform: platformFor(prev.platform, meta.deviceOs) }))
              setEditorKey(k => k + 1)
              setView('result')
              setSnap({ env: meta.env, appVersion: meta.appVersion })
            }} />
          </div>

          {source === 'paste' && (
            <p className="dev-muted">
              Dán JSON mà host trả cho <code>onRequestCornerStone</code> vào tab <b>Response JSON</b> ở cột bên phải: dạng <code>{'{success, data}'}</code> hoặc chỉ phần <code>data</code>. Dữ liệu chỉ nằm trong trang này, không lưu và không gửi đi đâu.
            </p>
          )}

          {hasText ? (
            <div className="dev-response-summary">
              <span className={`tag ${result.parseError ? 'tag-danger' : 'tag-success'}`}>{result.parseError ? 'JSON lỗi' : 'Đã có response'}</span>
              <span className="dev-hint">{formatBytes(new TextEncoder().encode(input.text).length)}{result.blocks.length > 0 && ` · ${result.blocks.length} block`}</span>
              <span className="dev-response-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView('json')}>Xem JSON</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearResponse}>Xoá</button>
              </span>
            </div>
          ) : source === 'paste' && (
            <div className="dev-form-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setView('json')}>Mở Response JSON</button>
            </div>
          )}
        </section>

        <section className="dev-step" aria-labelledby="insp-params">
          <div className="dev-step-head">
            <div>
              <h2 id="insp-params"><span className="dev-step-num">2</span>Widget gọi với tham số nào?</h2>
              <p>Giống tham số trong code của màn hình đang lỗi.</p>
            </div>
          </div>
          <div className="dev-grid">
            <label className="dev-field">
              <span className="dev-label">Nền tảng</span>
              <select value={input.platform} onChange={e => patch({ platform: e.target.value as InspectPlatform })}>
                {PLATFORMS.map(p => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
              </select>
            </label>
            <label className="dev-field">
              <span className="dev-label">refId</span>
              <input value={input.refId} onChange={e => patch({ refId: e.target.value })} spellCheck={false} />
            </label>
            <label className="dev-field span-2">
              <span className="dev-label">blockId</span>
              <input value={input.blockId} onChange={e => patch({ blockId: e.target.value })} spellCheck={false} placeholder="Để trống nếu code không truyền blockId" />
            </label>
          </div>
          <details className="dev-inline-disclosure" open={input.type !== '' || input.defaultImage !== '' || input.showFloatingIcon}>
            <summary>Tham số khác</summary>
            <div className="dev-inline-body">
              <div className="dev-grid">
                <label className="dev-field">
                  <span className="dev-label">type</span>
                  <input value={input.type} onChange={e => patch({ type: e.target.value })} placeholder="masthead_banner" spellCheck={false} />
                  <span className="dev-hint">Chỉ masthead_banner ảnh hưởng kết quả.</span>
                </label>
                <label className="dev-field">
                  <span className="dev-label">defaultImage</span>
                  <input value={input.defaultImage} onChange={e => patch({ defaultImage: e.target.value })} spellCheck={false} />
                </label>
              </div>
              <div className="dev-toggles">
                <label className="dev-toggle">
                  <input type="checkbox" checked={input.showFloatingIcon} onChange={e => patch({ showFloatingIcon: e.target.checked })} />
                  <span className="dev-toggle-title">Chỉ lấy floating icon</span>
                  <span className="dev-toggle-sub"><code>showFloatingIcon</code></span>
                </label>
                {input.platform === 'ios' && (
                  <label className="dev-toggle">
                    <input type="checkbox" checked={input.passRefIdKey} onChange={e => patch({ passRefIdKey: e.target.checked })} />
                    <span className="dev-toggle-title">Code có truyền thêm key ref_id</span>
                    <span className="dev-toggle-sub">Chỉ iOS native</span>
                  </label>
                )}
              </div>
            </div>
          </details>
        </section>

        <SnapshotQr text={input.text} refId={input.refId} blockId={input.blockId} platform={input.platform} env={snap.env} appVersion={snap.appVersion} onMetaChange={change => setSnap(prev => ({ ...prev, ...change }))} />
      </div>

      <aside ref={output} className={`dev-output${view === 'json' ? ' is-tall' : ''}`} aria-label="Kết quả kiểm tra">
        <div className="dev-output-tabs">
          <div className="tabs" role="tablist" aria-label="Kết quả và response">
            <button type="button" role="tab" aria-selected={view === 'result'} onClick={() => setView('result')}>Kết quả</button>
            <button type="button" role="tab" aria-selected={view === 'json'} onClick={() => setView('json')}>Response JSON{hasText && ` · ${formatBytes(new TextEncoder().encode(input.text).length)}`}</button>
          </div>
          {view === 'result' && <span className="dev-output-meta">{PLATFORM_LABELS[input.platform]}</span>}
        </div>
        <div hidden={view !== 'json'} className="dev-output-json">
          <JsonWorkbench
            ref={bench}
            text={input.text}
            onTextChange={text => patch({ text })}
            editorKey={editorKey}
            title="Response JSON"
            fileName={`cns-${input.refId || 'response'}.json`}
            initialMode={source === 'api' ? 'tree' : 'text'}
            notice={result.maskedPaths.length > 0 && (
              <p className="dev-msg warn">
                Có {result.maskedPaths.length} giá trị nhạy cảm ({result.maskedPaths.map(p => p.split('.').pop()).join(', ')}). Kết quả không hiển thị chúng.
                <button type="button" className="btn btn-outline btn-sm" onClick={maskInEditor}>Che trong editor</button>
              </p>
            )}
          />
        </div>
        <div className="dev-output-body" aria-live="polite" hidden={view !== 'result'}>
          {!hasText ? (
            <div className="dev-empty">
              <h3>Chưa có response để kiểm tra</h3>
              <ol>
                <li>{source === 'api' ? 'Điền ref_id, app_version và tài khoản test, rồi bấm Gọi API.' : 'Dán response vào tab Response JSON.'}</li>
                <li>Nhập blockId và nền tảng giống code của màn hình.</li>
                <li>Kết quả hiện ở đây: widget có hiển thị không, khối nào được chọn, zone nào bị bỏ qua.</li>
              </ol>
            </div>
          ) : result.parseError ? (
            <p className="dev-msg error"><b>Không đọc được JSON:</b> {result.parseError}</p>
          ) : (
            <>
              <div className={`dev-verdict ${verdict.renders ? 'ok' : 'empty'}`}>
                <span className={`tag ${verdict.renders ? 'tag-success' : 'tag-warning'}`}>{verdict.renders ? 'Hiển thị' : 'Không hiển thị'}</span>
                <p className="dev-verdict-headline">{verdict.headline}</p>
                {verdict.reasons.length > 0 && <ul>{verdict.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>}
                {verdict.callback && <p className="dev-verdict-callback">Callback {ios ? 'iOS' : 'Android'}: <code>{verdict.callback}</code></p>}
              </div>

              {result.other && (
                <p className={`dev-msg ${result.other.differs ? 'warn' : 'info'}`}>
                  {result.other.differs
                    ? <>Trên {PLATFORM_LABELS[result.other.platform]} kết quả khác: <b>{result.other.verdict.headline}</b></>
                    : <>Trên {PLATFORM_LABELS[result.other.platform]} cho cùng kết quả.</>}
                </p>
              )}
              {result.nearMatches.length > 0 && (
                <p className="dev-msg warn">Không có block_id khớp chính xác (phân biệt hoa thường). Gần giống: {result.nearMatches.map(id => <code key={id}>{id} </code>)}</p>
              )}
              {result.notes.map((note, i) => <p key={i} className="dev-msg info">{note}</p>)}

              {result.blocks.length > 0 && (
                <>
                  <h3>Block trong response</h3>
                  {result.targetBlockId !== null && (
                    <p className="dev-muted">Đang tìm <code>{JSON.stringify(result.targetBlockId)}</code> ({result.targetNote})</p>
                  )}
                  <div className="dev-table-wrap">
                    <table className="dev-table">
                      <thead><tr><th>#</th><th>block_id</th><th>Số zone</th><th /></tr></thead>
                      <tbody>
                        {result.blocks.map(block => (
                          <tr key={block.index} className={block.selected ? 'dev-row-selected' : undefined}>
                            <td>{block.index}</td>
                            <td><code>{block.blockId ?? '(thiếu)'}</code></td>
                            <td>{block.zoneCount ?? '—'}</td>
                            <td>
                              {block.selected && <span className="tag tag-info">Được chọn</span>}{' '}
                              <button type="button" className="dev-link-btn" onClick={() => showInJson({ block: block.index })}>Xem JSON</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {result.zones.length > 0 && (
                <>
                  <h3>Zone của block được chọn</h3>
                  <div className="dev-table-wrap">
                    <table className="dev-table">
                      <thead><tr><th>#</th><th>type</th><th>Renderer</th><th>Kết quả</th></tr></thead>
                      <tbody>
                        {result.zones.map(zone => (
                          <tr key={zone.index}>
                            <td>
                              {zone.index}
                              <div><button type="button" className="dev-link-btn" onClick={() => showInJson(input.showFloatingIcon ? { zone: zone.index, floating: true } : { block: selectedBlock, zone: zone.index })}>JSON</button></div>
                            </td>
                            <td><code>{zone.type ?? '—'}</code>{zone.templateType && <div><code>{zone.templateType}</code></div>}</td>
                            <td>{zone.renderer ?? '—'}</td>
                            <td>
                              <span className={`tag ${zone.renders ? 'tag-success' : 'tag-danger'}`}>{zone.renders ? 'Vẽ' : 'Bỏ qua'}</span> {zone.note}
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
                  </div>
                </>
              )}
              <p className="dev-footnote">Quy tắc lấy từ code native-widget v1.1.0-rc.3, chưa chạy trên thiết bị thật. Ngoài SDUI, tool chưa kiểm tra nội dung data của từng renderer.</p>
            </>
          )}
        </div>
      </aside>
    </div>
  )
}
