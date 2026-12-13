// "Quét log": which mini apps mount blocks of 2+ refIDs in one go (one screen or one tap), across many feedback logs.
// Pure: the proxy reduces each log to ScanLogResult on the server; the page adds results up with aggregateScan.
import type { CnsMountState, CnsReport, CnsTrigger } from './cornerstone'

export interface ScanBlock { refId: string, blockId: string, state: CnsMountState }
/** One mount group of the log with 2+ refIDs: no user text, only ids */
export interface ScanGroup {
  appId: string
  refIds: string[]
  blocks: ScanBlock[]
  trigger: { kind: CnsTrigger['kind'], label: string } | null
  packages: string[]
}
export interface ScanLogResult {
  autoId: string
  /** mini_app_id of the feedback */
  feedbackApp: string
  /** Mount groups in the whole log (0 = no package_version_metric lines: nothing to judge) */
  mounts: number
  groups: ScanGroup[]
}

/** Mount groups with 2+ different refIDs, reduced to ids. */
export function multiRefGroups(cns: CnsReport): ScanGroup[] {
  return cns.mounts
    .filter(g => new Set(g.refIds).size >= 2)
    .map(g => ({
      appId: g.appId,
      refIds: [...new Set(g.refIds)],
      blocks: g.mounts.map(m => ({ refId: m.refId, blockId: m.blockId, state: m.state })),
      trigger: g.trigger ? { kind: g.trigger.kind, label: g.trigger.label } : null,
      packages: [...new Set(g.mounts.map(m => m.packageVersion).filter(Boolean))],
    }))
}

/** "vn.momo.travel" and "travel" are the same app in Webadmin data */
export const scanAppKey = (appId: string): string => appId.trim().toLowerCase().replace(/^vn\.momo\./, '')

export const triggerText = (t: ScanGroup['trigger']): string =>
  !t ? 'Không rõ lần bấm' : `${t.kind === 'click' ? 'Bấm' : t.kind === 'open' ? 'Mở' : 'Vào'} ${t.label}`

export interface RefSetRow {
  /** Sorted refIDs: the key of the row */
  refIds: string[]
  count: number
  /** autoIds of the logs it was seen in, newest scanned first */
  logs: string[]
  /** Most common triggers first (no trigger counted as "Không rõ lần bấm") */
  triggers: Array<{ text: string, count: number }>
  /** Per refID, how its block usually loaded data */
  states: Array<{ refId: string, state: CnsMountState }>
}

export interface AppScan {
  appKey: string
  count: number
  logs: string[]
  packages: string[]
  sets: RefSetRow[]
}

const STATE_ORDER: CnsMountState[] = ['request', 'response', 'none']

/** Adds results up per mini app, then per set of refIDs; most mounts first. */
export function aggregateScan(results: ScanLogResult[]): AppScan[] {
  const apps = new Map<string, { count: number, logs: Set<string>, packages: Set<string>, sets: Map<string, {
    refIds: string[], count: number, logs: Set<string>, triggers: Map<string, number>, states: Map<string, Map<CnsMountState, number>>
  }> }>()
  for (const r of results) {
    for (const g of r.groups) {
      const key = scanAppKey(g.appId)
      const app = apps.get(key) ?? { count: 0, logs: new Set(), packages: new Set(), sets: new Map() }
      apps.set(key, app)
      app.count++
      app.logs.add(r.autoId)
      g.packages.forEach(p => app.packages.add(p))
      const refIds = [...new Set(g.refIds)].sort()
      const setKey = refIds.join('+')
      const set = app.sets.get(setKey) ?? { refIds, count: 0, logs: new Set(), triggers: new Map(), states: new Map() }
      app.sets.set(setKey, set)
      set.count++
      set.logs.add(r.autoId)
      const text = triggerText(g.trigger)
      set.triggers.set(text, (set.triggers.get(text) ?? 0) + 1)
      for (const b of g.blocks) {
        const m = set.states.get(b.refId) ?? new Map<CnsMountState, number>()
        set.states.set(b.refId, m)
        m.set(b.state, (m.get(b.state) ?? 0) + 1)
      }
    }
  }
  return [...apps.entries()]
    .map(([appKey, a]) => ({
      appKey,
      count: a.count,
      logs: [...a.logs],
      packages: [...a.packages].sort(),
      sets: [...a.sets.values()]
        .map(s => ({
          refIds: s.refIds,
          count: s.count,
          logs: [...s.logs],
          triggers: [...s.triggers.entries()].map(([text, count]) => ({ text, count })).sort((x, y) => y.count - x.count),
          states: s.refIds.map(refId => {
            const m = s.states.get(refId) ?? new Map()
            const state = [...m.entries()].sort((x, y) => y[1] - x[1] || STATE_ORDER.indexOf(x[0]) - STATE_ORDER.indexOf(y[0]))[0]?.[0] ?? 'none'
            return { refId, state }
          }),
        }))
        .sort((x, y) => y.count - x.count || x.refIds.join().localeCompare(y.refIds.join())),
    }))
    .sort((x, y) => y.count - x.count || x.appKey.localeCompare(y.appKey))
}
