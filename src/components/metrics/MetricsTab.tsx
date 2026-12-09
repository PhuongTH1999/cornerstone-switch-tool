import { useMemo, useRef, useState, type DragEvent } from 'react'
import LineChart, { seriesColor, type ChartSeries } from './LineChart'
import {
  formatValue, parseGrafanaFile, seriesLabel, seriesStats,
  type MetricDataset, type MetricSeries, type SeriesStats,
} from '../../lib/metrics/grafanaData'
import { formatDuration, formatTime, medianStep } from '../../lib/metrics/chartScale'
import '../../styles/metrics.scss'

/** Số màu có sẵn. Series thứ 9 không được thêm màu mới. */
const MAX_SELECTED = 8
const DEFAULT_SELECTED = 5
const TABLE_ROW_LIMIT = 500

interface Row {
  series: MetricSeries
  dataset: MetricDataset
  stats: SeriesStats
  label: string
}

type SortKey = 'label' | 'latest' | 'avg' | 'min' | 'max'

const unitName = (u: string) => (u === 'ms' ? 'Thời gian' : u === '%' ? 'Phần trăm' : u || 'Số đếm')

/** Phần tên series sau refId: "block_8 · v1.0.4" */
const subLabel = (s: MetricSeries) => {
  if (!s.cns) return ''
  const { refId, blockId, version } = s.cns
  const block = blockId?.startsWith(`${refId}_`) ? blockId.slice(refId.length + 1) : blockId
  return [block, version && `v${version}`].filter(Boolean).join(' · ')
}

/** Cấp màu: giữ màu cũ của series đang chọn, series mới lấy ô màu trống nhỏ nhất */
function assignSlots(current: Record<string, number>, add: string[]): Record<string, number> {
  const next = { ...current }
  const used = new Set(Object.values(next))
  for (const id of add) {
    if (id in next) continue
    let slot = 0
    while (used.has(slot)) slot++
    if (slot >= MAX_SELECTED) break
    next[id] = slot
    used.add(slot)
  }
  return next
}

const topByLatest = (rows: Row[], n: number) =>
  [...rows].filter(r => r.stats.latest !== null).sort((a, b) => b.stats.latest! - a.stats.latest!).slice(0, n).map(r => r.series.id)

export default function MetricsTab() {
  const [datasets, setDatasets] = useState<MetricDataset[]>([])
  const [slots, setSlots] = useState<Record<string, number>>({})
  const [unit, setUnit] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'latest', desc: true })
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const [errors, setErrors] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [limitHit, setLimitHit] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const rows = useMemo<Row[]>(() => datasets.flatMap(dataset => dataset.series.map(series => ({
    series, dataset, stats: seriesStats(series), label: seriesLabel(series),
  }))), [datasets])

  const units = useMemo(() => {
    const count = new Map<string, number>()
    for (const r of rows) count.set(r.series.unit, (count.get(r.series.unit) ?? 0) + 1)
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([u]) => u)
  }, [rows])
  const activeUnit = unit !== null && units.includes(unit) ? unit : units[0] ?? ''

  const inUnit = useMemo(() => rows.filter(r => r.series.unit === activeUnit), [rows, activeUnit])
  const selected = inUnit.filter(r => r.series.id in slots)
  // Giữ cùng một mảng khi chỉ gõ tìm kiếm hay đổi sắp xếp, để biểu đồ không vẽ lại
  const chartSeries = useMemo<ChartSeries[]>(() => inUnit
    .filter(r => r.series.id in slots)
    .sort((a, b) => slots[a.series.id] - slots[b.series.id])
    .map(r => ({ id: r.series.id, label: r.label, slot: slots[r.series.id], points: r.series.points }))
    .map((c, _, all) => {
      // Nhãn cuối đường: bỏ version nếu tên vẫn không trùng với đường khác
      const short = c.label.replace(/ · v[^·]+$/, '')
      return all.filter(o => o.label.replace(/ · v[^·]+$/, '') === short).length > 1 ? c : { ...c, short }
    }), [inUnit, slots])

  const q = query.trim().toLowerCase()
  const visible = inUnit
    .filter(r => !q || `${r.label} ${r.series.name} ${Object.values(r.series.labels).join(' ')}`.toLowerCase().includes(q))
    .sort((a, b) => {
      const dir = sort.desc ? -1 : 1
      if (sort.key === 'label') return a.label.localeCompare(b.label) * dir
      const av = a.stats[sort.key], bv = b.stats[sort.key]
      if (av === null) return 1
      if (bv === null) return -1
      return (av - bv) * dir
    })

  async function loadFiles(files: FileList | File[]) {
    const added: MetricDataset[] = []
    const failed: string[] = []
    for (const file of Array.from(files)) {
      try {
        added.push(parseGrafanaFile(await file.text(), file.name))
      } catch (e) {
        failed.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    setErrors(failed)
    if (!added.length) return
    setDatasets(prev => [...prev, ...added])
    // Lần đầu nạp: tự chọn 5 series có giá trị mới nhất cao nhất, cùng đơn vị phổ biến nhất
    const newRows: Row[] = added.flatMap(dataset => dataset.series.map(series => ({ series, dataset, stats: seriesStats(series), label: '' })))
    const target = activeUnit || mostCommonUnit(newRows)
    const free = MAX_SELECTED - Object.keys(slots).length
    const pick = topByLatest(newRows.filter(r => r.series.unit === target), Math.min(DEFAULT_SELECTED, free))
    if (!activeUnit) setUnit(target)
    setSlots(s => assignSlots(s, pick))
  }

  function toggle(id: string) {
    if (id in slots) {
      setSlots(({ [id]: _removed, ...rest }) => rest)
      setLimitHit(false)
    } else if (Object.keys(slots).length >= MAX_SELECTED) {
      setLimitHit(true)
    } else {
      setSlots(s => assignSlots(s, [id]))
    }
  }

  function removeDataset(id: string) {
    const gone = new Set(datasets.find(d => d.id === id)?.series.map(s => s.id))
    setDatasets(prev => prev.filter(d => d.id !== id))
    setSlots(s => Object.fromEntries(Object.entries(s).filter(([k]) => !gone.has(k))))
    setLimitHit(false)
  }

  function switchUnit(u: string) {
    setUnit(u)
    // Màu chỉ dành cho series đang vẽ: đổi đơn vị thì chọn lại từ đầu
    setSlots(assignSlots({}, topByLatest(rows.filter(r => r.series.unit === u), DEFAULT_SELECTED)))
    setLimitHit(false)
  }

  function sortBy(key: SortKey) {
    setSort(s => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'label' }))
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files)
  }

  const picker = (
    <input ref={fileInput} type="file" accept=".csv,.json,.txt,text/csv,application/json" multiple hidden
      onChange={e => { if (e.target.files) loadFiles(e.target.files); e.target.value = '' }} />
  )

  const errorBox = errors.length > 0 && (
    <div className="notice notice-danger metrics-notice" role="alert">
      <strong>Không đọc được file</strong>
      <ul>{errors.map(e => <li key={e}>{e}</li>)}</ul>
    </div>
  )

  if (!datasets.length) {
    return (
      <div className="metrics">
        {picker}
        {errorBox}
        <div
          className={`metrics-drop${dragging ? ' is-dragging' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <p className="metrics-drop-title">Kéo file CSV hoặc JSON xuất từ Grafana vào đây</p>
          <p className="metrics-drop-sub">Có thể chọn nhiều file cùng lúc. Dữ liệu chỉ nằm trong trình duyệt và mất khi tải lại trang.</p>
          <button type="button" className="btn btn-primary" onClick={() => fileInput.current?.click()}>Chọn file</button>
        </div>
        <section className="metrics-guide" aria-labelledby="metrics-guide-title">
          <h2 id="metrics-guide-title">Cách lấy file từ Grafana</h2>
          <ol>
            <li>Mở dashboard, rê chuột vào panel, bấm menu <kbd>⋮</kbd> → <strong>Inspect</strong> → <strong>Data</strong> (phím tắt: <kbd>i</kbd>).</li>
            <li>Mở <strong>Data options</strong>, chọn <strong>Series joined by time</strong>. Nếu bỏ qua bước này, Grafana chỉ xuất 1 series.</li>
            <li>Bấm <strong>Download CSV</strong>, rồi kéo file vào ô phía trên.</li>
          </ol>
          <p className="metrics-guide-note">Cũng đọc được JSON: tab <strong>JSON</strong> trong Inspect, chọn <strong>DataFrame JSON</strong> hoặc <strong>Panel data</strong>.</p>
        </section>
        <ApiNote />
      </div>
    )
  }

  const allPoints = chartSeries.flatMap(s => s.points.filter(p => p.v !== null))
  const from = allPoints.length ? Math.min(...allPoints.map(p => p.t)) : null
  const to = allPoints.length ? Math.max(...allPoints.map(p => p.t)) : null
  const step = chartSeries.length ? medianStep(chartSeries[0].points) : 0
  const title = datasets.length === 1 ? datasets[0].title : `${datasets.length} file đã nạp`
  const warnings = datasets.flatMap(d => d.warnings.map(w => ({ key: `${d.id}-${w}`, text: datasets.length > 1 ? `${d.title}: ${w}` : w })))

  return (
    <div
      className={`metrics${dragging ? ' is-dragging' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={onDrop}
    >
      {picker}
      <div className="metrics-sources">
        <ul className="metrics-files" aria-label="File đã nạp">
          {datasets.map(d => (
            <li key={d.id} className="metrics-file">
              <span className="metrics-file-name">{d.title}</span>
              <span className="metrics-file-meta">{d.series.length} series{d.exportedAt ? ` · xuất ${d.exportedAt.slice(5, 16)}` : ''}</span>
              <button type="button" className="metrics-file-remove" aria-label={`Bỏ file ${d.title}`} onClick={() => removeDataset(d.id)}>×</button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => fileInput.current?.click()}>Thêm file</button>
      </div>

      {errorBox}
      {warnings.length > 0 && (
        <div className="notice metrics-notice">
          {warnings.map(w => <p key={w.key}>{w.text}</p>)}
        </div>
      )}

      <section className="metrics-card" aria-labelledby="metrics-chart-title">
        <header className="metrics-card-head">
          <div>
            <h2 id="metrics-chart-title">{title}</h2>
            <p className="metrics-meta">
              {chartSeries.length
                ? <>{chartSeries.length} series · {from !== null && to !== null ? `${formatTime(from)} → ${formatTime(to)}` : ''}{step ? ` · mỗi ${formatDuration(step)}` : ''}</>
                : 'Chưa chọn series nào. Tích chọn trong bảng bên dưới.'}
            </p>
          </div>
          <div className="metrics-card-actions">
            {units.length > 1 && (
              <div className="segmented" role="group" aria-label="Đơn vị">
                {units.map(u => (
                  <button key={u} type="button" aria-pressed={u === activeUnit} onClick={() => switchUnit(u)}>{unitName(u)}</button>
                ))}
              </div>
            )}
            <div className="segmented" role="group" aria-label="Kiểu xem">
              <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>Biểu đồ</button>
              <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>Bảng</button>
            </div>
          </div>
        </header>
        {chartSeries.length === 0
          ? <div className="metrics-chart-empty">Chọn ít nhất 1 series để vẽ.</div>
          : view === 'chart'
            ? <LineChart series={chartSeries} unit={activeUnit} ariaLabel={`Biểu đồ ${title}`} />
            : <PointsTable series={chartSeries} unit={activeUnit} />}
      </section>

      <section className="metrics-card" aria-labelledby="metrics-series-title">
        <header className="metrics-card-head">
          <div>
            <h2 id="metrics-series-title">Series</h2>
            <p className="metrics-meta">
              Đã chọn {selected.length}/{Math.min(MAX_SELECTED, inUnit.length)}. Bấm vào dòng để thêm hoặc bỏ khỏi biểu đồ.
              {limitHit && <span className="metrics-limit"> Tối đa {MAX_SELECTED} đường cùng lúc, hãy bỏ bớt một đường.</span>}
            </p>
          </div>
          <div className="metrics-card-actions">
            <input className="metrics-search" type="search" placeholder="Tìm refId, block, app_id…" aria-label="Tìm series" value={query} onChange={e => setQuery(e.target.value)} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSlots(assignSlots({}, topByLatest(inUnit, DEFAULT_SELECTED))); setLimitHit(false) }}>Top {DEFAULT_SELECTED}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!selected.length} onClick={() => { setSlots({}); setLimitHit(false) }}>Bỏ chọn</button>
          </div>
        </header>
        <div className="metrics-table-wrap">
          <table className="metrics-table">
            <thead>
              <tr>
                <th scope="col" className="metrics-col-check"><span className="sr-only">Chọn</span></th>
                <SortHeader label="Series" k="label" sort={sort} onSort={sortBy} />
                <th scope="col">app_id</th>
                <SortHeader label="Mới nhất" k="latest" sort={sort} onSort={sortBy} num />
                <SortHeader label="Trung bình" k="avg" sort={sort} onSort={sortBy} num />
                <SortHeader label="Thấp nhất" k="min" sort={sort} onSort={sortBy} num />
                <SortHeader label="Cao nhất" k="max" sort={sort} onSort={sortBy} num />
              </tr>
            </thead>
            <tbody>
              {visible.map(r => {
                const on = r.series.id in slots
                return (
                  <tr key={r.series.id} className={on ? 'is-on' : ''} onClick={() => toggle(r.series.id)}>
                    <td className="metrics-col-check">
                      <input type="checkbox" checked={on} aria-label={`Vẽ ${r.label}`} onClick={e => e.stopPropagation()} onChange={() => toggle(r.series.id)} />
                      <span className="metrics-swatch" style={{ background: on ? seriesColor(slots[r.series.id]) : 'transparent' }} aria-hidden="true" />
                    </td>
                    <td>
                      <div className="metrics-series-name" title={r.series.name}>{r.series.cns?.refId ?? r.label}</div>
                      {subLabel(r.series) && <div className="metrics-series-sub">{subLabel(r.series)}</div>}
                    </td>
                    <td className="metrics-muted">{r.series.labels.app_id ?? '—'}</td>
                    <td className="num"><strong>{formatValue(r.stats.latest, r.series.unit)}</strong></td>
                    <td className="num">{formatValue(r.stats.avg, r.series.unit)}</td>
                    <td className="num">{formatValue(r.stats.min, r.series.unit)}</td>
                    <td className="num">{formatValue(r.stats.max, r.series.unit)}</td>
                  </tr>
                )
              })}
              {!visible.length && (
                <tr><td colSpan={7} className="metrics-muted metrics-none">Không có series nào khớp “{query}”.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <ApiNote />
      {dragging && <div className="metrics-drop-overlay" aria-hidden="true">Thả file để thêm</div>}
    </div>
  )
}

function mostCommonUnit(rows: Row[]): string {
  const count = new Map<string, number>()
  for (const r of rows) count.set(r.series.unit, (count.get(r.series.unit) ?? 0) + 1)
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

function SortHeader({ label, k, sort, onSort, num }: { label: string; k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void; num?: boolean }) {
  const active = sort.key === k
  return (
    <th scope="col" className={num ? 'num' : undefined} aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className="metrics-sort" onClick={() => onSort(k)}>
        {label}<span aria-hidden="true">{active ? (sort.desc ? ' ↓' : ' ↑') : ''}</span>
      </button>
    </th>
  )
}

/** Bảng giá trị theo thời gian của các series đang vẽ (thay cho biểu đồ khi cần đọc số chính xác) */
function PointsTable({ series, unit }: { series: ChartSeries[]; unit: string }) {
  const times = [...new Set(series.flatMap(s => s.points.map(p => p.t)))].sort((a, b) => b - a)
  const maps = series.map(s => new Map(s.points.map(p => [p.t, p.v])))
  return (
    <div className="metrics-table-wrap is-points">
      <table className="metrics-table">
        <thead>
          <tr>
            <th scope="col">Thời điểm</th>
            {series.map(s => (
              <th key={s.id} scope="col" className="num"><span className="metrics-swatch" style={{ background: seriesColor(s.slot) }} aria-hidden="true" /> {s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times.slice(0, TABLE_ROW_LIMIT).map(t => (
            <tr key={t}>
              <td className="metrics-muted">{formatTime(t)}</td>
              {maps.map((m, i) => <td key={series[i].id} className="num">{formatValue(m.get(t) ?? null, unit)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {times.length > TABLE_ROW_LIMIT && <p className="metrics-muted metrics-none">Hiện {TABLE_ROW_LIMIT} thời điểm mới nhất trên tổng {times.length}.</p>}
    </div>
  )
}

function ApiNote() {
  return (
    <p className="metrics-api-note">
      <span className="tag">Sắp có</span> Lấy số liệu thẳng từ Grafana, không cần xuất file. Đang chờ cấp token Viewer.
    </p>
  )
}
