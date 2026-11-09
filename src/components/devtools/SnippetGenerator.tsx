import { useMemo, useState } from 'react'
import {
  STYLE_EDGE_KEYS, TEMPLATE_WIDGET_TYPES, emptyInput, exampleInput, generateSnippets, getWarnings,
} from '../../lib/devtools/snippets'
import type { Platform, SnippetInput, StyleKey, TemplateWidgetTypeKey } from '../../lib/devtools/snippets'

const PLATFORMS: { id: Platform; label: string; lang: string }[] = [
  { id: 'rn', label: 'RN · CornerStoneWidget', lang: 'tsx' },
  { id: 'android', label: 'Android · CornerStoneModule', lang: 'kotlin' },
  { id: 'ios', label: 'iOS · CornerStoneModule', lang: 'swift' },
  { id: 'kmm', label: 'KMM · providerCornerStoneView', lang: 'kotlin' },
]

const toNumber = (value: string) => (value.trim() === '' || Number.isNaN(Number(value)) ? undefined : Number(value))

export default function SnippetGenerator() {
  const [input, setInput] = useState<SnippetInput>(exampleInput)
  const [platform, setPlatform] = useState<Platform>('rn')
  const [copied, setCopied] = useState(false)

  const snippets = useMemo(() => generateSnippets(input), [input])
  const warnings = useMemo(() => getWarnings(input).filter(w => w.platforms.includes(platform)), [input, platform])

  const patch = (change: Partial<SnippetInput>) => setInput(prev => ({ ...prev, ...change }))
  const text = (key: 'refId' | 'blockId' | 'serviceId' | 'defaultImage' | 'extParamsJson' | 'backgroundColor', label: string, hint?: string) => (
    <label className="dev-field">
      <span>{label}</span>
      <input value={input[key]} onChange={e => patch({ [key]: e.target.value })} spellCheck={false} />
      {hint && <small>{hint}</small>}
    </label>
  )
  const check = (key: 'isShowSkeleton' | 'showFloatingIcon' | 'isReload' | 'fromMiniApp' | 'fromTabMe' | 'useMockData' | 'shouldKeepCacheForSession', label: string) => (
    <label className="dev-check">
      <input type="checkbox" checked={input[key]} onChange={e => patch({ [key]: e.target.checked })} /> {label}
    </label>
  )

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippets[platform])
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard bị chặn: người dùng vẫn chọn và copy tay được */ }
  }

  return (
    <div className="dev-split">
      <section className="dev-panel">
        <div className="dev-panel-head">
          <h2>Tham số</h2>
          <div className="dev-actions">
            <button className="dev-btn" onClick={() => setInput(exampleInput())}>Ví dụ</button>
            <button className="dev-btn" onClick={() => setInput(emptyInput())}>Xóa hết</button>
          </div>
        </div>

        <div className="dev-grid">
          {text('refId', 'refId *')}
          {text('blockId', 'blockId', 'Nên truyền; không để chuỗi rỗng.')}
          {text('serviceId', 'serviceId')}
          <label className="dev-field">
            <span>type (TemplateWidgetType)</span>
            <select value={input.type} onChange={e => patch({ type: e.target.value as '' | TemplateWidgetTypeKey })}>
              <option value="">(không đặt)</option>
              {TEMPLATE_WIDGET_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          {text('defaultImage', 'defaultImage (URL)', 'Masthead: ảnh khi dữ liệu rỗng.')}
          <label className="dev-field">
            <span>heightInt</span>
            <input inputMode="numeric" value={input.heightInt ?? ''} onChange={e => patch({ heightInt: toNumber(e.target.value) })} />
            <small>Chỉ RN: chiều cao tối thiểu.</small>
          </label>
        </div>

        <div className="dev-checks">
          {check('isShowSkeleton', 'isShowSkeleton')}
          {check('showFloatingIcon', 'showFloatingIcon')}
          {check('isReload', 'isReload (RN)')}
        </div>

        <h3>nativeUIConfig</h3>
        <div className="dev-grid">
          <label className="dev-field">
            <span>cornerRadius</span>
            <input inputMode="numeric" value={input.nativeUIConfig.cornerRadius ?? ''} onChange={e => patch({ nativeUIConfig: { ...input.nativeUIConfig, cornerRadius: toNumber(e.target.value) } })} />
          </label>
          <label className="dev-field">
            <span>widgetUIBackground</span>
            <input value={input.nativeUIConfig.widgetUIBackground} placeholder="#FFFF00" onChange={e => patch({ nativeUIConfig: { ...input.nativeUIConfig, widgetUIBackground: e.target.value } })} spellCheck={false} />
          </label>
          <label className="dev-field">
            <span>spacing</span>
            <input inputMode="numeric" value={input.nativeUIConfig.spacing ?? ''} onChange={e => patch({ nativeUIConfig: { ...input.nativeUIConfig, spacing: toNumber(e.target.value) } })} />
          </label>
        </div>

        <h3>styleContainer (RN)</h3>
        <div className="dev-grid dev-grid-tight">
          {STYLE_EDGE_KEYS.map((key: StyleKey) => (
            <label className="dev-field" key={key}>
              <span>{key}</span>
              <input inputMode="numeric" value={input.styleContainer[key] ?? ''} onChange={e => patch({ styleContainer: { ...input.styleContainer, [key]: toNumber(e.target.value) } })} />
            </label>
          ))}
        </div>

        <h3>Native (Android / iOS)</h3>
        <div className="dev-checks">
          {check('fromMiniApp', 'fromMiniApp')}
          {check('fromTabMe', 'fromTabMe (iOS)')}
          {check('useMockData', 'useMockData (iOS / KMM) — CHỈ TEST')}
        </div>
        <div className="dev-grid">
          <label className="dev-field">
            <span>itemSpacing</span>
            <input inputMode="numeric" value={input.itemSpacing ?? ''} onChange={e => patch({ itemSpacing: toNumber(e.target.value) })} />
            <small>iOS và KMM.</small>
          </label>
        </div>

        <h3>KMM · CornerStoneExtra</h3>
        <div className="dev-checks">{check('shouldKeepCacheForSession', 'shouldKeepCacheForSession (iOS)')}</div>
        <div className="dev-grid">
          {text('extParamsJson', 'extParams (JSON object)', 'Ví dụ {"tid":"123"}')}
          {text('backgroundColor', 'backgroundColor', '#RRGGBB hoặc #AARRGGBB')}
        </div>
      </section>

      <section className="dev-panel">
        <div className="dev-tabs" role="tablist">
          {PLATFORMS.map(p => (
            <button key={p.id} role="tab" aria-selected={p.id === platform} className={`dev-tab${p.id === platform ? ' active' : ''}`} onClick={() => setPlatform(p.id)}>{p.label}</button>
          ))}
        </div>

        {warnings.length > 0 && (
          <ul className="dev-warnings">
            {warnings.map((w, i) => (
              <li key={i} className={`dev-warning ${w.level}`}>
                <b>{w.level === 'error' ? 'Lỗi' : w.level === 'warn' ? 'Cảnh báo' : 'Gợi ý'}:</b> {w.text}
              </li>
            ))}
          </ul>
        )}

        <div className="dev-code-head">
          <span>{PLATFORMS.find(p => p.id === platform)?.lang}</span>
          <button className="dev-btn" onClick={copy}>{copied ? 'Đã copy' : 'Copy'}</button>
        </div>
        <pre className="dev-code"><code>{snippets[platform]}</code></pre>
      </section>
    </div>
  )
}
