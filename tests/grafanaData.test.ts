import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatValue, parseCnsKey, parseCsv, parseGrafanaCsv, parseGrafanaFile, parseGrafanaJson, parseLabels, parseTime, parseValue, seriesLabel, seriesStats, titleFromFileName,
} from '../src/lib/metrics/grafanaData'

// Same shape as a real export: Inspect → Data → Download CSV, "Formatted data" on, one series
const REAL = [
  '"Time","app_id: vn.momo.bus, sc: ref_OTAHome_block_OTAHome_block_8_pv_1.0.4-cns-rc.7"',
  '2026-12-08 18:01:45,650 ms',
  '2026-12-08 18:02:00,650 ms',
  '2026-12-08 18:06:30,967 ms',
  '2026-12-08 18:10:30,1.35 s',
  '2026-12-08 18:31:45,1.28 s',
].join('\n')
const FILE = 'All RefId P90 Duration E2E Screen-data-2026-12-08 18_32_02.csv'

test('CSV parser handles quotes, commas inside quotes, CRLF and BOM', () => {
  assert.deepEqual(parseCsv('﻿"a, b","c ""q"""\r\n1,2\r\n'), [['a, b', 'c "q"'], ['1', '2']])
  assert.deepEqual(parseCsv('x\n\n1\n'), [['x'], ['1']])
})

test('values: formatted durations become ms; other units kept', () => {
  assert.deepEqual(parseValue('650 ms'), { value: 650, unit: 'ms' })
  assert.deepEqual(parseValue('1.35 s'), { value: 1350, unit: 'ms' })
  assert.deepEqual(parseValue('2 min'), { value: 120000, unit: 'ms' })
  assert.deepEqual(parseValue('12.5%'), { value: 12.5, unit: '%' })
  assert.deepEqual(parseValue('3.2 K'), { value: 3200, unit: '' })
  assert.deepEqual(parseValue('1,350'), { value: 1350, unit: '' })
  assert.deepEqual(parseValue('5 MB'), { value: 5, unit: 'MB' })
  assert.deepEqual(parseValue(''), { value: null, unit: '' })
  assert.deepEqual(parseValue('null'), { value: null, unit: '' })
})

test('time: local datetime, ISO, epoch ms and seconds', () => {
  assert.equal(parseTime('2026-12-08 18:01:45'), new Date(2026, 11, 8, 18, 1, 45).getTime())
  assert.equal(parseTime('2026-12-08T11:01:45Z'), Date.UTC(2026, 11, 8, 11, 1, 45))
  assert.equal(parseTime('1765190505000'), 1765190505000)
  assert.equal(parseTime(1765190505), 1765190505000)
  assert.equal(parseTime('soon'), null)
})

test('labels and CNS key from the series name', () => {
  const labels = parseLabels('app_id: vn.momo.bus, sc: ref_OTAHome_block_OTAHome_block_8_pv_1.0.4-cns-rc.7')
  assert.deepEqual(labels, { app_id: 'vn.momo.bus', sc: 'ref_OTAHome_block_OTAHome_block_8_pv_1.0.4-cns-rc.7' })
  assert.deepEqual(parseLabels('{app_id="x", sc="ref_A_pv_1"}'), { app_id: 'x', sc: 'ref_A_pv_1' })
  assert.deepEqual(parseCnsKey(labels.sc), { refId: 'OTAHome', blockId: 'OTAHome_block_8', version: '1.0.4-cns-rc.7' })
  assert.deepEqual(parseCnsKey('ref_Home_pv_2.0.0'), { refId: 'Home', version: '2.0.0' })
  assert.equal(parseCnsKey('other'), undefined)
})

test('file name gives title and export time', () => {
  assert.deepEqual(titleFromFileName(FILE), { title: 'All RefId P90 Duration E2E Screen', exportedAt: '2026-12-08 18:32:02' })
  assert.deepEqual(titleFromFileName('x.csv'), { title: 'x' })
})

test('real export shape → one series in ms with CNS key, stats and a hint to export every series', () => {
  const d = parseGrafanaCsv(REAL, FILE)
  assert.equal(d.series.length, 1)
  const s = d.series[0]
  assert.equal(s.unit, 'ms')
  assert.deepEqual(s.points.map(p => p.v), [650, 650, 967, 1350, 1280])
  assert.equal(s.labels.app_id, 'vn.momo.bus')
  assert.equal(seriesLabel(s), 'OTAHome · block_8 · v1.0.4-cns-rc.7')
  const st = seriesStats(s)
  assert.equal(st.latest, 1280)
  assert.equal(st.max, 1350)
  assert.equal(st.min, 650)
  assert.equal(Math.round(st.avg!), 979)
  assert.ok(d.warnings.some(w => /Series joined by time/.test(w)))
})

test('joined CSV: several series, empty cells are gaps, mixed units are dropped with a warning', () => {
  const csv = 'Time,ref_A_pv_1,ref_B_pv_1,empty\n2026-12-08 18:00:00,100 ms,250 ms,\n2026-12-08 18:00:15,1 s,5 %,\n2026-12-08 18:00:30,200 ms,300 ms,'
  const d = parseGrafanaCsv(csv, 'x.csv')
  assert.equal(d.series.length, 2)
  assert.deepEqual(d.series[0].points.map(p => p.v), [100, 1000, 200])
  assert.deepEqual(d.series[1].points.map(p => p.v), [250, null, 300])
  assert.ok(d.warnings.some(w => /nhiều đơn vị/.test(w)))
  assert.ok(d.warnings.some(w => /empty/.test(w)))
  assert.throws(() => parseGrafanaCsv('a,b\n1,2', 'x.csv'), /Time/)
  assert.throws(() => parseGrafanaCsv('Time', 'x.csv'), /không có dữ liệu/)
})

test('JSON: /api/ds/query response and Panel data frames, units normalised', () => {
  const query = { results: { A: { frames: [{ schema: { name: 'p90', fields: [
    { name: 'Time', type: 'time' },
    { name: 'Value', type: 'number', labels: { app_id: 'vn.momo.bus', sc: 'ref_Home_block_Home_block_1_pv_1.0.0' }, config: { unit: 's' } },
  ] }, data: { values: [[1765190505000, 1765190520000], [0.65, null]] } }] } } }
  const d = parseGrafanaJson(JSON.stringify(query), 'q.json', 'api')
  assert.equal(d.source, 'api')
  assert.equal(d.series[0].unit, 'ms')
  assert.deepEqual(d.series[0].points.map(p => p.v), [650, null])
  assert.equal(d.series[0].cns?.refId, 'Home')
  const panel = { series: [{ fields: [{ name: 'time', type: 'time', values: [1, 2] }, { name: 'rate', type: 'number', config: { unit: 'percentunit' }, values: [0.1, 0.2] }] }] }
  const p = parseGrafanaFile(JSON.stringify(panel), 'panel.json')
  assert.equal(p.series[0].unit, '%')
  assert.deepEqual(p.series[0].points.map(x => Math.round(x.v! * 100) / 100), [10, 20])
  assert.throws(() => parseGrafanaJson('{"a":1}'), /data frame/)
  assert.throws(() => parseGrafanaJson('{'), /JSON không hợp lệ/)
})

test('formatValue', () => {
  assert.equal(formatValue(650, 'ms'), '650 ms')
  assert.equal(formatValue(1350, 'ms'), '1.35 s')
  assert.equal(formatValue(12500, 'ms'), '12.5 s')
  assert.equal(formatValue(null, 'ms'), '—')
  assert.equal(formatValue(12.345, '%'), '12,35%')
})

import { formatDuration, formatTick, medianStep, niceTicks, segments, spreadLabels, timeTicks } from '../src/lib/metrics/chartScale'

test('chart scale: nice ticks, local time ticks, gaps break the line, labels spread apart', () => {
  assert.deepEqual(niceTicks(0, 1350), [0, 500, 1000, 1500])
  assert.deepEqual(niceTicks(0, 0.9), [0, 0.2, 0.4, 0.6, 0.8, 1])
  const from = new Date(2026, 11, 8, 18, 1, 45).getTime()
  const to = new Date(2026, 11, 8, 18, 31, 45).getTime()
  const ticks = timeTicks(from, to)
  assert.equal(formatTick(ticks[0], to - from), '18:05')
  assert.ok(ticks.length >= 4 && ticks.length <= 7)
  const pts = [0, 15, 30, 45, 300, 315].map((s, i) => ({ t: s * 1000, v: i === 2 ? null : i }))
  assert.equal(medianStep(pts), 15000)
  assert.deepEqual(segments(pts).map(s => s.map(p => p.v)), [[0, 1], [3], [4, 5]])
  assert.deepEqual(spreadLabels([100, 102, 200], 14, 0, 300), [100, 114, 200])
  assert.deepEqual(spreadLabels([295, 296], 14, 0, 300), [286, 300])
  assert.equal(formatDuration(15000), '15 giây')
})
