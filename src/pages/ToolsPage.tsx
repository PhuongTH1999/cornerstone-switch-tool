import { request } from '../lib/http'

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import JSZip from 'jszip'
import '../styles/tools.scss'

type Flow = 'native' | 'rn'
type Filter = 'all' | Flow | 'ios' | 'android'
type Tab = 'rules' | 'json' | 'plugin'

const TABS: [Tab, string][] = [['rules', 'Switch rules'], ['json', 'JSON config'], ['plugin', 'Plugin config']]
const isTab = (value: string | null): value is Tab => TABS.some(([id]) => id === value)

interface FlowRule {
  id: string
  platform: '' | 'ios' | 'android'
  platformVersion: string
  packageVersion: string
  device: string
  refId: string
  blockId: string
  flow: Flow
  enabled: boolean
  note: string
}

const initialRules: FlowRule[] = [
  { id: 'r1', platform: 'android', platformVersion: '', packageVersion: '2.0.0-2.3.0', device: 'Pixel 6', refId: 'ref_checkout', blockId: 'block_002', flow: 'rn', enabled: true, note: 'Native crash on Pixel 6 - fallback RN' },
  { id: 'r2', platform: 'ios', platformVersion: '16.0-16.5', packageVersion: '', device: 'iPhone 12', refId: 'ref_profile', blockId: 'block_003', flow: 'rn', enabled: true, note: 'Native unstable on iOS 16.0-16.5' },
]

const emptyRule: Omit<FlowRule, 'id'> = {
  platform: '', platformVersion: '', packageVersion: '', device: '', refId: '', blockId: '', flow: 'rn', enabled: true, note: '',
}

interface SimulatorInput {
  platform: '' | 'ios' | 'android'
  platformVersion: string
  packageVersion: string
  device: string
  refId: string
  blockId: string
}

const emptySimulator: SimulatorInput = { platform: '', platformVersion: '', packageVersion: '', device: '', refId: '', blockId: '' }

function compareVersion(left: string, right: string) {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0)
  }
  return 0
}

function versionMatches(version: string, range: string) {
  if (!range || !version) return true
  if (range.startsWith('>=')) return compareVersion(version, range.slice(2).trim()) >= 0
  if (range.startsWith('<=')) return compareVersion(version, range.slice(2).trim()) <= 0
  if (range.includes('-')) {
    const [min, max] = range.split('-').map((value) => value.trim())
    return compareVersion(version, min) >= 0 && compareVersion(version, max) <= 0
  }
  return compareVersion(version, range) === 0
}

function ruleMatches(rule: FlowRule, input: SimulatorInput) {
  return (!rule.platform || !input.platform || rule.platform === input.platform) &&
    (!rule.device || !input.device || rule.device.toLowerCase() === input.device.toLowerCase()) &&
    (!rule.refId || !input.refId || rule.refId === input.refId) &&
    (!rule.blockId || !input.blockId || rule.blockId === input.blockId) &&
    versionMatches(input.platformVersion, rule.platformVersion) &&
    versionMatches(input.packageVersion, rule.packageVersion)
}

function downloadJson(data: object) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'cornerstone-flow-config.json'
  link.click()
  URL.revokeObjectURL(url)
}

export default function ToolsPage() {
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const activeTab: Tab = isTab(tabParam) ? tabParam : 'rules'
  const setActiveTab = (tab: Tab) => setParams(tab === 'rules' ? {} : { tab })
  const [globalFlow, setGlobalFlow] = useState<Flow>('native')
  const [rules, setRules] = useState<FlowRule[]>(initialRules)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [form, setForm] = useState(emptyRule)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [message, setMessage] = useState('')
  const [showSimulator, setShowSimulator] = useState(false)
  const [simulator, setSimulator] = useState(emptySimulator)
  const [simulatorResult, setSimulatorResult] = useState('')
  const [pluginFlavor, setPluginFlavor] = useState('marketing_sdui')
  const [pluginNotes, setPluginNotes] = useState('')
  const importInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('cornerstone-flow-state') || 'null')
      if (saved?.rules) setRules(saved.rules)
      if (saved?.globalDefaultFlow === 'native' || saved?.globalDefaultFlow === 'rn') setGlobalFlow(saved.globalDefaultFlow)
    } catch { /* Ignore malformed local state and use defaults. */ }
  }, [])

  // Status messages close by themselves after a few seconds.
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    localStorage.setItem('cornerstone-flow-state', JSON.stringify({ globalDefaultFlow: globalFlow, rules }))
  }, [globalFlow, rules])

  const config = useMemo(() => ({ version: '1.0', updatedAt: new Date().toISOString(), globalDefaultFlow: globalFlow, rules: rules.filter((rule) => rule.enabled).map(({ id, enabled, ...rule }) => rule) }), [globalFlow, rules])
  const visibleRules = rules.filter((rule) => {
    const matchesFilter = filter === 'all' || rule.flow === filter || rule.platform === filter
    const haystack = Object.values(rule).join(' ').toLowerCase()
    return matchesFilter && haystack.includes(query.toLowerCase())
  })

  const updateForm = (key: keyof typeof emptyRule, value: string) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const addRule = (event: FormEvent) => {
    event.preventDefault()
    const nextRule: FlowRule = { ...form, id: editingId || `r-${Date.now()}` }
    setRules((current) => editingId ? current.map((rule) => rule.id === editingId ? nextRule : rule) : [...current, nextRule])
    setForm(emptyRule)
    setEditingId(null)
    setShowForm(false)
    setMessage(editingId ? 'Rule updated successfully' : 'Rule added successfully')
  }

  const copyConfig = async () => {
    await navigator.clipboard?.writeText(JSON.stringify(config, null, 2))
    setMessage('JSON copied to clipboard')
  }

  const importConfig = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result))
        setGlobalFlow(imported.globalDefaultFlow === 'rn' ? 'rn' : 'native')
        setRules((imported.rules || []).map((rule: Partial<FlowRule>, index: number) => ({ ...emptyRule, ...rule, id: `import-${Date.now()}-${index}`, enabled: rule.enabled !== false })))
        setMessage('Config imported successfully')
      } catch { setMessage('Invalid JSON file') }
    }
    reader.readAsText(file)
    event.target.value = ''
  }

  const downloadConfig = () => downloadJson(config)
  const editRule = (rule: FlowRule) => { setForm(rule); setEditingId(rule.id); setShowForm(true) }
  const runSimulator = (event: FormEvent) => {
    event.preventDefault()
    const match = rules.find((rule) => rule.enabled && ruleMatches(rule, simulator))
    setSimulatorResult(match ? `${match.flow === 'rn' ? 'React Native' : 'Native'} via ${match.refId || 'matching rule'}` : `${globalFlow === 'rn' ? 'React Native' : 'Native'} via global default`)
  }

  const exportPlugin = async () => {
    try {
      const [manifestResponse, uiResponse, codeResponse] = await Promise.all([request('/manifest.json'), request('/ui.html'), request('/dist/code.js')])
      if (!manifestResponse.ok || !uiResponse.ok || !codeResponse.ok) throw new Error('Plugin source files are unavailable. Run the plugin build first.')
      const manifest = await manifestResponse.json()
      const ui = await uiResponse.text()
      const code = await codeResponse.blob()
      const configData = { flavor: pluginFlavor, settings: { notes: pluginNotes } }
      manifest.name = pluginFlavor === 'marketing_sdui' ? 'SDUI Extractor (Marketing)' : 'RN Extractor (Promotion)'
      manifest.id = `extr-${pluginFlavor.replace('_', '-')}`
      const injectedUi = ui.replace('</head>', `<script>window.PLUGIN_CONFIG = ${JSON.stringify(configData)};</script></head>`)
      const zip = new JSZip()
      zip.file('manifest.json', JSON.stringify(manifest, null, 2))
      zip.file('ui.html', injectedUi)
      zip.folder('dist')?.file('code.js', code)
      const content = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(content)
      const link = document.createElement('a')
      link.href = url
      link.download = `figma-plugin-${pluginFlavor.replace('_', '-')}.zip`
      link.click()
      URL.revokeObjectURL(url)
      setMessage(`Exported ${pluginFlavor} plugin ZIP`)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Plugin export failed') }
  }

  const countOf = (predicate: (rule: FlowRule) => boolean) => rules.filter(predicate).length
  const filterLabel: Record<Filter, string> = { all: 'All', rn: 'RN fallback', native: 'Native override', ios: 'iOS', android: 'Android' }

  return (
    <main className="page tools-page">
      <header className="page-header">
        <h1 className="page-title">Flow tools</h1>
        <p className="page-lead">Control native and React Native delivery rules in one place.</p>
      </header>

      <section className="panel flow-banner" aria-labelledby="global-flow-label">
        <div>
          <h2 id="global-flow-label" className="banner-label">Global default flow</h2>
          <p className="banner-hint">Used when no rule matches the request.</p>
        </div>
        <div className="segmented" role="group" aria-labelledby="global-flow-label">
          <button type="button" aria-pressed={globalFlow === 'native'} onClick={() => setGlobalFlow('native')}>Native</button>
          <button type="button" aria-pressed={globalFlow === 'rn'} onClick={() => setGlobalFlow('rn')}>React Native</button>
        </div>
      </section>

      <nav className="tabs" aria-label="Flow tools">
        {TABS.map(([id, label]) => <button key={id} type="button" className={activeTab === id ? 'active' : ''} aria-current={activeTab === id ? 'page' : undefined} onClick={() => setActiveTab(id)}>{label}</button>)}
      </nav>

      {activeTab === 'rules' && <section className="tools-section" aria-labelledby="rules-title">
        <div className="section-head">
          <div>
            <h2 id="rules-title" className="section-title">Switch rules</h2>
            <p className="rules-summary">
              {rules.length} rules · {countOf((rule) => rule.enabled && rule.flow === 'native')} native override · {countOf((rule) => rule.enabled && rule.flow === 'rn')} RN fallback · {countOf((rule) => !rule.enabled)} disabled
            </p>
          </div>
          <div className="panel-actions">
            <button type="button" className="btn btn-ghost" aria-expanded={showSimulator} onClick={() => setShowSimulator((current) => !current)}>Simulator</button>
            <button type="button" className="btn btn-ghost" onClick={() => importInput.current?.click()}>Import</button>
            <input ref={importInput} hidden type="file" accept=".json,application/json" onChange={importConfig} />
            <button type="button" className="btn btn-primary" aria-expanded={showForm} onClick={() => { setEditingId(null); setForm(emptyRule); setShowForm((current) => !current) }}>{showForm ? 'Close form' : 'Add rule'}</button>
          </div>
        </div>

        {showForm && <form className="panel rule-form" onSubmit={addRule}>
          <h3 className="form-title">{editingId ? 'Edit rule' : 'New rule'}</h3>
          <div className="form-grid">
            <label className="field"><span className="field-label">Platform</span><select value={form.platform} onChange={(event) => updateForm('platform', event.target.value)}><option value="">Any platform</option><option value="ios">iOS</option><option value="android">Android</option></select></label>
            <label className="field"><span className="field-label">Platform version</span><input value={form.platformVersion} onChange={(event) => updateForm('platformVersion', event.target.value)} placeholder=">= 17.0" /></label>
            <label className="field"><span className="field-label">Package version</span><input value={form.packageVersion} onChange={(event) => updateForm('packageVersion', event.target.value)} placeholder="2.0.0-2.5.0" /></label>
            <label className="field"><span className="field-label">Device model</span><input value={form.device} onChange={(event) => updateForm('device', event.target.value)} placeholder="iPhone 14, Pixel 7" /></label>
            <label className="field"><span className="field-label">refId</span><input value={form.refId} onChange={(event) => updateForm('refId', event.target.value)} placeholder="ref_checkout_v2" /></label>
            <label className="field"><span className="field-label">blockId</span><input value={form.blockId} onChange={(event) => updateForm('blockId', event.target.value)} placeholder="block_001" /></label>
          </div>
          <div className="form-footer">
            <div className="field">
              <span className="field-label" id="rule-flow-label">Flow</span>
              <div className="segmented" role="group" aria-labelledby="rule-flow-label">
                <button type="button" aria-pressed={form.flow === 'native'} onClick={() => updateForm('flow', 'native')}>Native</button>
                <button type="button" aria-pressed={form.flow === 'rn'} onClick={() => updateForm('flow', 'rn')}>React Native</button>
              </div>
            </div>
            <label className="field form-note"><span className="field-label">Note</span><input value={form.note} onChange={(event) => updateForm('note', event.target.value)} placeholder="Optional" /></label>
            <button className="btn btn-primary">Save rule</button>
          </div>
        </form>}

        {showSimulator && <form className="panel simulator" onSubmit={runSimulator}>
          <div>
            <h3 className="form-title">Simulate a request</h3>
            <p className="banner-hint">Find which flow a request with these values would get.</p>
          </div>
          <div className="form-grid">
            <label className="field"><span className="field-label">Platform</span><select value={simulator.platform} onChange={(event) => setSimulator({ ...simulator, platform: event.target.value as SimulatorInput['platform'] })}><option value="">Any</option><option value="ios">iOS</option><option value="android">Android</option></select></label>
            <label className="field"><span className="field-label">OS version</span><input value={simulator.platformVersion} onChange={(event) => setSimulator({ ...simulator, platformVersion: event.target.value })} placeholder="17.2" /></label>
            <label className="field"><span className="field-label">Package version</span><input value={simulator.packageVersion} onChange={(event) => setSimulator({ ...simulator, packageVersion: event.target.value })} placeholder="2.2.0" /></label>
            <label className="field"><span className="field-label">Device</span><input value={simulator.device} onChange={(event) => setSimulator({ ...simulator, device: event.target.value })} placeholder="Pixel 6" /></label>
            <label className="field"><span className="field-label">refId</span><input value={simulator.refId} onChange={(event) => setSimulator({ ...simulator, refId: event.target.value })} placeholder="ref_checkout" /></label>
            <label className="field"><span className="field-label">blockId</span><input value={simulator.blockId} onChange={(event) => setSimulator({ ...simulator, blockId: event.target.value })} placeholder="block_002" /></label>
          </div>
          <div className="simulator-footer">
            <button className="btn btn-primary">Run simulation</button>
            {simulatorResult && <p className="simulator-result" role="status">Result: <strong>{simulatorResult}</strong></p>}
          </div>
        </form>}

        <div className="rules-toolbar">
          <div className="filter-group" role="group" aria-label="Filter rules">
            {(['all', 'rn', 'native', 'ios', 'android'] as Filter[]).map((item) => <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>{filterLabel[item]}</button>)}
          </div>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search device, refId…" aria-label="Search rules" />
        </div>

        <div className="panel rules-list">
          {visibleRules.length === 0 ? <p className="empty-state">No rules match the current filters.</p> : visibleRules.map((rule) => (
            <article className={`rule-row ${rule.enabled ? '' : 'rule-disabled'}`} key={rule.id}>
              <div className="rule-main">
                <div className="rule-title">
                  <strong>{rule.refId || 'Global match'}</strong>
                  <span className={`tag ${rule.flow === 'rn' ? 'tag-warning' : 'tag-success'}`}>{rule.flow === 'rn' ? 'React Native' : 'Native'}</span>
                  {!rule.enabled && <span className="tag">Disabled</span>}
                </div>
                <p>{[rule.platform || 'Any platform', rule.device || 'Any device', rule.platformVersion && `OS ${rule.platformVersion}`, rule.packageVersion && `Package ${rule.packageVersion}`].filter(Boolean).join(' · ')} · <code>{rule.blockId || 'any block'}</code></p>
                {rule.note && <small>{rule.note}</small>}
              </div>
              <div className="rule-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRules((current) => current.map((item) => item.id === rule.id ? { ...item, enabled: !item.enabled } : item))}>{rule.enabled ? 'Disable' : 'Enable'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => editRule(rule)}>Edit</button>
                <button type="button" className="btn btn-ghost btn-sm rule-delete" aria-label={`Delete ${rule.refId || 'rule'}`} onClick={() => setRules((current) => current.filter((item) => item.id !== rule.id))}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      </section>}

      {activeTab === 'json' && <section className="tools-section" aria-labelledby="json-title">
        <div className="section-head">
          <div>
            <h2 id="json-title" className="section-title">JSON config</h2>
            <p className="rules-summary">Generated from the enabled rules and the global default flow.</p>
          </div>
          <div className="panel-actions">
            <button type="button" className="btn btn-outline" onClick={copyConfig}>Copy JSON</button>
            <button type="button" className="btn btn-primary" onClick={downloadConfig}>Download</button>
          </div>
        </div>
        <pre className="json-output">{JSON.stringify(config, null, 2)}</pre>
      </section>}

      {activeTab === 'plugin' && <section className="tools-section plugin-panel" aria-labelledby="plugin-title">
        <h2 id="plugin-title" className="section-title">Plugin config</h2>
        <p className="rules-summary">Package the manifest, plugin UI, compiled code and the selected flavor into a ZIP you can load in Figma.</p>
        <div className="panel form-stack plugin-form">
          <label className="field"><span className="field-label">Platform flavor</span><select value={pluginFlavor} onChange={(event) => setPluginFlavor(event.target.value)}><option value="marketing_sdui">Marketing Platform - SDUI Native</option><option value="promotion_rn">Promotion Hub - React Native</option></select></label>
          <label className="field"><span className="field-label">Notes</span><textarea value={pluginNotes} onChange={(event) => setPluginNotes(event.target.value)} placeholder="Campaign Spring 2026" rows={3} /></label>
          <div><button type="button" className="btn btn-primary" onClick={exportPlugin}>Download plugin ZIP</button></div>
        </div>
      </section>}
      {message && <div className="toast" role="status">{message}</div>}
    </main>
  )
}
