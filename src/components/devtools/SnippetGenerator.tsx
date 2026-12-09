import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  STYLE_EDGE_KEYS, TEMPLATE_WIDGET_TYPES, emptyInput, exampleInput, generateSnippets, getWarnings,
} from '../../lib/devtools/snippets'
import type { Platform, SnippetInput, StyleKey, TemplateWidgetTypeKey } from '../../lib/devtools/snippets'

const PLATFORMS: { id: Platform; title: string; api: string; lang: string }[] = [
  { id: 'rn', title: 'Mini App (React Native)', api: 'CornerStoneWidget', lang: 'TSX' },
  { id: 'android', title: 'Android native (Compose)', api: 'CornerStoneModule', lang: 'Kotlin' },
  { id: 'ios', title: 'iOS native (SwiftUI)', api: 'CornerStoneModule', lang: 'Swift' },
  { id: 'kmm', title: 'KMM', api: 'providerCornerStoneView', lang: 'Kotlin' },
]

/** Bảng styleContainer: hàng margin / padding, mỗi cột một cạnh */
const EDGES = ['Top', 'Bottom', 'Left', 'Right', 'Horizontal', 'Vertical'] as const
const EDGE_LABELS: Record<typeof EDGES[number], string> = { Top: 'Trên', Bottom: 'Dưới', Left: 'Trái', Right: 'Phải', Horizontal: 'Ngang', Vertical: 'Dọc' }

const HEX = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const toNumber = (value: string) => (value.trim() === '' || Number.isNaN(Number(value)) ? undefined : Number(value))
const isSet = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

function Field({ label, code, required, hint, children, wide }: { label: string; code?: string; required?: boolean; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`dev-field${wide ? ' span-2' : ''}`}>
      <span className="dev-label">{label}{required && <span className="dev-required" aria-hidden="true">*</span>}{code && <code>{code}</code>}</span>
      {children}
      {hint && <span className="dev-hint">{hint}</span>}
    </label>
  )
}

function Toggle({ checked, onChange, title, code, note, danger }: { checked: boolean; onChange: (v: boolean) => void; title: string; code: string; note?: string; danger?: boolean }) {
  return (
    <label className={`dev-toggle${danger ? ' is-danger' : ''}`}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="dev-toggle-title">{title}</span>
      <span className="dev-toggle-sub"><code>{code}</code>{note && <> · {note}</>}</span>
    </label>
  )
}

export default function SnippetGenerator() {
  const [input, setInput] = useState<SnippetInput>(exampleInput)
  const [platform, setPlatform] = useState<Platform>('rn')
  const [copied, setCopied] = useState(false)

  const snippets = useMemo(() => generateSnippets(input), [input])
  const warnings = useMemo(() => getWarnings(input).filter(w => w.platforms.includes(platform)), [input, platform])
  const issues = warnings.filter(w => w.level !== 'info')
  const notes = warnings.filter(w => w.level === 'info')
  const current = PLATFORMS.find(p => p.id === platform) ?? PLATFORMS[0]

  const on = (...platforms: Platform[]) => platforms.includes(platform)
  const patch = (change: Partial<SnippetInput>) => setInput(prev => ({ ...prev, ...change }))
  const patchUI = (change: Partial<SnippetInput['nativeUIConfig']>) => setInput(prev => ({ ...prev, nativeUIConfig: { ...prev.nativeUIConfig, ...change } }))

  const styleCount = STYLE_EDGE_KEYS.filter(k => isSet(input.styleContainer[k])).length
  const advancedCount = [
    on('android', 'ios') && input.fromMiniApp, on('ios') && input.fromTabMe, on('ios', 'kmm') && input.useMockData,
    on('ios', 'kmm') && isSet(input.itemSpacing), input.extParamsJson.trim() !== '',
    on('kmm') && input.shouldKeepCacheForSession, on('kmm') && input.backgroundColor.trim() !== '',
  ].filter(Boolean).length
  const background = input.nativeUIConfig.widgetUIBackground.trim()
  const showDefaultImage = input.type === 'MASTHEAD_BANNER' || input.defaultImage.trim() !== ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[platform])
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard bị chặn: người dùng vẫn chọn và copy tay được */ }
  }

  return (
    <div className="dev-workspace">
      <div className="dev-form">
        <section className="dev-step" aria-labelledby="snip-platform">
          <div className="dev-step-head">
            <h2 id="snip-platform"><span className="dev-step-num">1</span>Bạn tích hợp ở đâu?</h2>
          </div>
          <div className="dev-choice-grid" role="radiogroup" aria-labelledby="snip-platform">
            {PLATFORMS.map(p => (
              <button key={p.id} type="button" role="radio" aria-checked={p.id === platform} className="dev-choice" onClick={() => setPlatform(p.id)}>
                <span className="dev-choice-title">{p.title}</span>
                <span className="dev-choice-sub">{p.api}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="dev-step" aria-labelledby="snip-widget">
          <div className="dev-step-head">
            <h2 id="snip-widget"><span className="dev-step-num">2</span>Widget cần hiển thị</h2>
            <div className="dev-step-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInput(exampleInput())}>Điền ví dụ</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInput(emptyInput())}>Xoá hết</button>
            </div>
          </div>

          <div className="dev-grid">
            <Field label="Vị trí" code="refId" required hint="Màn hình hoặc vùng cần lấy nội dung.">
              <input value={input.refId} onChange={e => patch({ refId: e.target.value })} spellCheck={false} placeholder="AllServiceScreen" />
            </Field>
            <Field label="Khối" code="blockId" hint="Nên luôn truyền. Không để chuỗi rỗng.">
              <input value={input.blockId} onChange={e => patch({ blockId: e.target.value })} spellCheck={false} placeholder="AllServiceScreen_Default_block_1" />
            </Field>
            {on('rn', 'android', 'ios') && (
              <Field label="Định dạng" code="type">
                <select value={input.type} onChange={e => patch({ type: e.target.value as '' | TemplateWidgetTypeKey })}>
                  <option value="">Không đặt (mặc định)</option>
                  {TEMPLATE_WIDGET_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
            )}
            <Field label="Service" code="serviceId" hint="Tuỳ chọn.">
              <input value={input.serviceId} onChange={e => patch({ serviceId: e.target.value })} spellCheck={false} />
            </Field>
            {on('rn', 'android', 'ios') && showDefaultImage && (
              <Field label="Ảnh khi không có dữ liệu" code="defaultImage" hint="Masthead banner: hiện ảnh này khi dữ liệu rỗng." wide>
                <input value={input.defaultImage} onChange={e => patch({ defaultImage: e.target.value })} spellCheck={false} placeholder="https://…" />
              </Field>
            )}
            {on('rn') && (
              <Field label="Chiều cao tối thiểu" code="heightInt">
                <input inputMode="numeric" value={input.heightInt ?? ''} onChange={e => patch({ heightInt: toNumber(e.target.value) })} />
              </Field>
            )}
          </div>

          {on('rn', 'android', 'ios') && (
            <div className="dev-toggles">
              <Toggle checked={input.isShowSkeleton} onChange={v => patch({ isShowSkeleton: v })} title="Hiện khung chờ (skeleton) khi đang tải" code="isShowSkeleton" />
              <Toggle checked={input.showFloatingIcon} onChange={v => patch({ showFloatingIcon: v })} title="Chỉ lấy floating icon" code="showFloatingIcon" note="khối nội dung sẽ không hiện" />
              {on('rn') && <Toggle checked={input.isReload} onChange={v => patch({ isReload: v })} title="Tải lại khi quay lại màn hình" code="isReload" />}
            </div>
          )}
        </section>

        {on('rn', 'android', 'ios') && (
          <section className="dev-step" aria-labelledby="snip-ui">
            <div className="dev-step-head">
              <div>
                <h2 id="snip-ui"><span className="dev-step-num">3</span>Giao diện</h2>
                <p><code>nativeUIConfig</code> · để trống để dùng mặc định</p>
              </div>
            </div>
            <div className="dev-grid">
              <Field label="Bo góc" code="cornerRadius">
                <input inputMode="numeric" value={input.nativeUIConfig.cornerRadius ?? ''} onChange={e => patchUI({ cornerRadius: toNumber(e.target.value) })} />
              </Field>
              <Field label="Khoảng cách giữa item" code="spacing">
                <input inputMode="numeric" value={input.nativeUIConfig.spacing ?? ''} onChange={e => patchUI({ spacing: toNumber(e.target.value) })} />
              </Field>
              <Field label="Màu nền" code="widgetUIBackground" hint="Mã hex, ví dụ #FFFFFF.">
                <span className="dev-color-input">
                  <span className="dev-swatch" style={HEX.test(background) ? { background } : undefined} aria-hidden="true" />
                  <input value={input.nativeUIConfig.widgetUIBackground} placeholder="#FFFFFF" onChange={e => patchUI({ widgetUIBackground: e.target.value })} spellCheck={false} />
                </span>
              </Field>
            </div>
          </section>
        )}

        {on('rn') && (
          <details className="dev-step dev-disclosure" open={styleCount > 0}>
            <summary>
              <span>
                <span className="dev-disclosure-title">Khoảng cách quanh widget</span>
                <span className="dev-disclosure-sub"><code>styleContainer</code> · {styleCount ? `đã đặt ${styleCount} giá trị` : 'mặc định 12 mỗi cạnh'}</span>
              </span>
            </summary>
            <div className="dev-disclosure-body">
              <table className="dev-edge-table">
                <thead>
                  <tr><td />{EDGES.map(edge => <th key={edge} scope="col">{EDGE_LABELS[edge]}</th>)}</tr>
                </thead>
                <tbody>
                  {(['margin', 'padding'] as const).map(kind => (
                    <tr key={kind}>
                      <th scope="row">{kind}</th>
                      {EDGES.map(edge => {
                        const key = `${kind}${edge}` as StyleKey
                        return (
                          <td key={key}>
                            <input inputMode="numeric" aria-label={key} title={key} value={input.styleContainer[key] ?? ''} onChange={e => patch({ styleContainer: { ...input.styleContainer, [key]: toNumber(e.target.value) } })} />
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="dev-muted">Từ app build 50900: chỉ cần đặt một giá trị là mất mặc định 12 ở mọi cạnh. Cạnh không đặt sẽ bằng 0.</p>
            </div>
          </details>
        )}

        {on('android', 'ios', 'kmm') && (
          <details className="dev-step dev-disclosure" open={advancedCount > 0}>
            <summary>
              <span>
                <span className="dev-disclosure-title">Tuỳ chọn nâng cao</span>
                <span className="dev-disclosure-sub">{advancedCount ? `Đang dùng ${advancedCount} tuỳ chọn` : 'Chỉ dùng khi cần'}</span>
              </span>
            </summary>
            <div className="dev-disclosure-body">
              <div className="dev-grid">
                {on('ios', 'kmm') && (
                  <Field label="Khoảng cách giữa item" code="itemSpacing">
                    <input inputMode="numeric" value={input.itemSpacing ?? ''} onChange={e => patch({ itemSpacing: toNumber(e.target.value) })} />
                  </Field>
                )}
                {on('kmm') && (
                  <Field label="Màu nền" code="backgroundColor" hint="#RRGGBB hoặc #AARRGGBB">
                    <input value={input.backgroundColor} onChange={e => patch({ backgroundColor: e.target.value })} spellCheck={false} />
                  </Field>
                )}
                <Field label="Tham số thêm cho host" code="extParams" hint='Object JSON, ví dụ {"tid":"123"}' wide>
                  <input value={input.extParamsJson} onChange={e => patch({ extParamsJson: e.target.value })} spellCheck={false} />
                </Field>
              </div>
              <div className="dev-toggles">
                {on('android', 'ios') && <Toggle checked={input.fromMiniApp} onChange={v => patch({ fromMiniApp: v })} title="Gọi từ Mini App" code="fromMiniApp" note="native thêm padding 12 mỗi cạnh" />}
                {on('ios') && <Toggle checked={input.fromTabMe} onChange={v => patch({ fromTabMe: v })} title="Màn hình Tab Me" code="fromTabMe" />}
                {on('kmm') && <Toggle checked={input.shouldKeepCacheForSession} onChange={v => patch({ shouldKeepCacheForSession: v })} title="Giữ cache trong phiên" code="shouldKeepCacheForSession" note="chỉ iOS" />}
                {on('ios', 'kmm') && <Toggle checked={input.useMockData} onChange={v => patch({ useMockData: v })} title="Dùng dữ liệu mẫu (chỉ để test)" code="useMockData" note="tắt trước khi release" danger />}
              </div>
            </div>
          </details>
        )}
      </div>

      <aside className="dev-output" aria-label="Code tích hợp">
        <div className="dev-output-head">
          <div>
            <h2>{current.title}</h2>
            <span className="dev-output-meta">{current.lang} · {current.api}</span>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={copy}>{copied ? 'Đã copy' : 'Copy code'}</button>
        </div>
        <div className="dev-output-body">
          {issues.length > 0 && (
            <ul className="dev-messages">
              {issues.map((w, i) => (
                <li key={i} className={`dev-msg ${w.level}`}><b>{w.level === 'error' ? 'Lỗi' : 'Cảnh báo'}:</b> {w.text}</li>
              ))}
            </ul>
          )}
          <pre className="dev-code"><code>{snippets[platform]}</code></pre>
          {notes.length > 0 && (
            <details className="dev-notes">
              <summary>Ghi chú cho {current.title} ({notes.length})</summary>
              <ul>{notes.map((w, i) => <li key={i}>{w.text}</li>)}</ul>
            </details>
          )}
        </div>
      </aside>
    </div>
  )
}
