import type { MarkerStats, PerfEvent, Platform, RunSummary } from './client'

/** Linear interpolation between closest ranks, the same as `momo-perf report`. */
export function percentile(sorted: number[], p: number): number {
  const pos = (sorted.length - 1) * (p / 100)
  const lo = Math.floor(pos), hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}
const round1 = (n: number) => Math.round(n * 10) / 10

export interface TypeStats { name: string, type: string, n: number, p50: number, p90: number }

/**
 * Durations with the event that opened them: an `end` by its own id, a `mark` by `attrs.begin`, which may name a
 * `begin` or another `mark`. Same rules as the server's stats: only the first mark per start and name counts.
 */
export function samples(events: PerfEvent[]): { pkg: string, name: string, ms: number, begin?: PerfEvent, event: PerfEvent }[] {
  const key = (event: PerfEvent, id: unknown) => `${event.pkg}|${event.run ?? ''}|${id}`
  const starts = new Map<string, PerfEvent>()
  for (const event of events) {
    if ((event.ev === 'begin' || event.ev === 'mark') && event.id != null && !starts.has(key(event, event.id))) starts.set(key(event, event.id), event)
  }
  const marked = new Set<string>()

  const out: ReturnType<typeof samples> = []
  for (const event of events) {
    if (!event.name) continue
    if (event.ev === 'end' && typeof event.ms === 'number') {
      out.push({ pkg: event.pkg, name: event.name, ms: event.ms, begin: event.id == null ? undefined : starts.get(key(event, event.id)), event })
    } else if (event.ev === 'mark' && typeof event.attrs?.begin === 'number') {
      const start = key(event, event.attrs.begin)
      const begin = starts.get(start)
      if (begin?.t == null || event.t == null || marked.has(`${start}|${event.name}`)) continue
      marked.add(`${start}|${event.name}`)
      const ms = (Number(event.t) - Number(begin.t)) / 1e6
      if (Number.isFinite(ms) && ms >= 0) out.push({ pkg: event.pkg, name: event.name, ms, begin, event })
    }
  }
  return out
}

/** P50/P90 per marker and block type, slowest P50 first. `attrs.type` is usually only on the `begin` event. */
export function statsByType(events: PerfEvent[]): TypeStats[] {
  const groups = new Map<string, { name: string, type: string, values: number[] }>()
  for (const { name, ms, begin, event } of samples(events)) {
    const type = event.attrs?.type ?? begin?.attrs?.type
    if (typeof type !== 'string' || !type) continue
    const key = `${name}|${type}`
    const group = groups.get(key) ?? { name, type, values: [] }
    group.values.push(ms)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map(({ name, type, values }) => {
      const sorted = values.sort((a, b) => a - b)
      return { name, type, n: sorted.length, p50: round1(percentile(sorted, 50)), p90: round1(percentile(sorted, 90)) }
    })
    .sort((a, b) => b.p50 - a.p50)
}

export const runTime = (run: RunSummary) => Date.parse(run.startedAt ?? run.createdAt)

export interface LatestRow { key: string, pkg: string, name: string, plat: Platform | null, stats: MarkerStats, run: RunSummary, previous?: MarkerStats }

/** Newest numbers of every marker on each platform, with the run before it for comparison. */
export function latestByMarker(runs: RunSummary[], pkg = ''): LatestRow[] {
  const rows = new Map<string, LatestRow>()
  for (const run of [...runs].sort((a, b) => runTime(b) - runTime(a))) {
    for (const stat of run.stats ?? []) {
      if (pkg && stat.pkg !== pkg) continue
      const key = `${stat.pkg}|${stat.name}|${run.plat ?? ''}`
      const row = rows.get(key)
      if (!row) rows.set(key, { key, pkg: stat.pkg, name: stat.name, plat: run.plat, stats: stat, run })
      else row.previous ??= stat
    }
  }
  return [...rows.values()].sort((a, b) => a.pkg.localeCompare(b.pkg) || a.name.localeCompare(b.name) || (a.plat ?? '').localeCompare(b.plat ?? ''))
}

/** The marker people ask about first: time to first content, else the first one. */
export function defaultMarker(names: string[]): string {
  return names.find(name => /:First(Content|Draw)$/.test(name)) ?? names[0] ?? ''
}

export interface TrendLine { plat: Platform | null, stat: 'p50' | 'p90', points: { t: number, v: number }[] }

/** One P50 and one P90 line per platform: Android and iOS numbers are never joined into one line. */
export function trendLines(runs: RunSummary[], name: string, pkg = ''): TrendLine[] {
  const lines = new Map<string, TrendLine>()
  for (const run of [...runs].sort((a, b) => runTime(a) - runTime(b))) {
    const stat = run.stats?.find(item => item.name === name && (!pkg || item.pkg === pkg))
    if (!stat) continue
    for (const kind of ['p50', 'p90'] as const) {
      const key = `${run.plat ?? ''}|${kind}`
      const line = lines.get(key) ?? { plat: run.plat, stat: kind, points: [] }
      line.points.push({ t: runTime(run), v: stat[kind] })
      lines.set(key, line)
    }
  }
  return [...lines.values()].sort((a, b) => (a.plat ?? '').localeCompare(b.plat ?? '') || a.stat.localeCompare(b.stat))
}
