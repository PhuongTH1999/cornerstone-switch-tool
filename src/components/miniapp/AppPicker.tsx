import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { AppEntry, CellTeam } from '../../lib/webadmin/feedbackProxy'
import Icon from '../Icon'
import { TeamIcon } from './TeamPicker'

export interface AppCatalog { teams: CellTeam[], apps: AppEntry[] }

interface Group { key: string, name: string, icon: string, mine: boolean, apps: AppEntry[] }

/** merchant_miniapp → Merchant Miniapp (teams the user is not in have no saved name) */
const teamName = (key: string) => key.split(/[_-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

function AppIcon({ app }: { app: AppEntry }) {
  const [failed, setFailed] = useState(false)
  if (!app.icon || failed) return <span className="tp-icon tp-icon-letter ap-icon" aria-hidden="true">{(app.name || app.key).charAt(0).toUpperCase()}</span>
  return <img className="tp-icon ap-icon" src={app.icon} alt="" width={20} height={20} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

interface Props {
  catalog: AppCatalog | null
  /** Chosen app keys (appId without vn.momo.) */
  value: string[]
  onChange: (keys: string[]) => void
  max: number
  disabled?: boolean
  /** Filters: nothing ticked means every mini app (the scan needs at least one) */
  emptyMeansAll?: boolean
}

/**
 * Mini apps as checkboxes, grouped by cell team: the user's own teams first (with their Webadmin icon,
 * open), then every other team of MoMo Super App (closed until searched). A team's box picks all its apps.
 */
export default function AppPicker({ catalog, value, onChange, max, disabled, emptyMeansAll = false }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** Groups opened or closed by hand; otherwise own teams start open, the rest closed */
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() } }
    const onClick = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick) }
  }, [open])

  const groups = useMemo<Group[]>(() => {
    if (!catalog) return []
    const mine = new Map(catalog.teams.map(t => [t.key, t]))
    const byTeam = new Map<string, AppEntry[]>()
    for (const app of catalog.apps) byTeam.set(app.team, [...(byTeam.get(app.team) ?? []), app])
    const list = [...byTeam.entries()].map(([key, apps]) => {
      const t = mine.get(key)
      return { key, name: t?.name ?? (key ? teamName(key) : 'Chưa gán team'), icon: t?.icon ?? '', mine: !!t, apps }
    })
    // Own teams in the order Webadmin gives them, then the rest by size; "no team" last
    const order = catalog.teams.map(t => t.key)
    return list.sort((a, b) => (a.mine !== b.mine ? (a.mine ? -1 : 1)
      : a.mine ? order.indexOf(a.key) - order.indexOf(b.key)
        : !a.key ? 1 : !b.key ? -1 : b.apps.length - a.apps.length || a.name.localeCompare(b.name)))
  }, [catalog])

  const q = query.trim().toLowerCase()
  const shown = useMemo(() => groups
    .map(g => ({ ...g, apps: q ? g.apps.filter(a => a.key.includes(q) || a.name.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)) : g.apps }))
    .filter(g => g.apps.length), [groups, q])

  const chosen = new Set(value)
  const byKey = useMemo(() => new Map(catalog?.apps.map(a => [a.key, a]) ?? []), [catalog])
  const unknown = value.filter(k => !byKey.has(k))
  const room = max - value.length
  const set = (keys: string[]) => onChange(keys.slice(0, max))
  const toggleApp = (key: string) => set(chosen.has(key) ? value.filter(k => k !== key) : [...value, key])
  const toggleGroup = (g: Group) => {
    const keys = g.apps.map(a => a.key)
    const all = keys.every(k => chosen.has(k))
    set(all ? value.filter(k => !keys.includes(k)) : [...value, ...keys.filter(k => !chosen.has(k))])
  }
  const isOpen = (g: Group) => !!q || (toggled[g.key] ?? g.mine)
  const flip = (g: Group) => setToggled(t => ({ ...t, [g.key]: !(t[g.key] ?? g.mine) }))
  const anyOpen = !q && groups.some(g => toggled[g.key] ?? g.mine)
  const collapseAll = () => setToggled(Object.fromEntries(groups.map(g => [g.key, false])))

  // Whole teams read as "Team DLS OTA"; single apps by key; the rest as "+N"
  const summary = useMemo(() => {
    if (!value.length) return emptyMeansAll ? 'Tất cả mini app' : 'Chọn mini app'
    const picked = new Set(value)
    const full = groups.filter(g => g.key && g.apps.length > 1 && g.apps.every(a => picked.has(a.key)))
    full.forEach(g => g.apps.forEach(a => picked.delete(a.key)))
    const parts = [...full.map(g => `Team ${g.name}`), ...picked]
    return parts.length > 2 ? `${parts.slice(0, 2).join(', ')} +${parts.length - 2}` : parts.join(', ')
  }, [value, groups, emptyMeansAll])

  return (
    <div className="tp ap" ref={rootRef}>
      <span id={`${panelId}-label`} className="tp-label">Mini app</span>
      <button ref={buttonRef} type="button" className="tp-button ap-button" aria-haspopup="true" aria-expanded={open} aria-controls={panelId}
        aria-labelledby={`${panelId}-label ${panelId}-summary`} disabled={disabled || !catalog} onClick={() => setOpen(o => !o)}>
        {value.length > 0 && <span className="tp-stack" aria-hidden="true">{value.slice(0, 3).map(k => byKey.get(k)).filter((a): a is AppEntry => !!a).map(a => <AppIcon key={a.key} app={a} />)}</span>}
        <span id={`${panelId}-summary`} className="tp-summary">{catalog ? `${summary}${value.length > 1 ? ` · ${value.length} app` : ''}` : 'Đang tải danh sách app…'}</span>
        <Icon name="chevron" size={14} className="tp-chevron" />
      </button>

      {open && catalog && (
        <div className="tp-panel ap-panel" id={panelId} role="group" aria-labelledby={`${panelId}-label`}>
          <input ref={searchRef} type="search" className="ap-search" placeholder={`Tìm trong ${catalog.apps.length} mini app: tên, appId, team…`}
            value={query} onChange={e => setQuery(e.target.value)} aria-label="Tìm mini app" />
          <div className="tp-head">
            <span>{value.length ? `Đã chọn ${value.length}` : 'Chưa chọn app nào'}{room <= 0 ? ` · tối đa ${max}` : ''}</span>
            <span className="ap-head-actions">
              {anyOpen && <button type="button" className="tp-clear" onClick={collapseAll}>Thu gọn các team</button>}
              {value.length > 0 && <button type="button" className="tp-clear" onClick={() => onChange([])}>Bỏ chọn hết</button>}
            </span>
          </div>
          <div className="ap-list">
            {unknown.length > 0 && (
              <section className="ap-group">
                <div className="ap-group-head"><span className="ap-group-name">Đã chọn, không có trong danh sách</span></div>
                <ul className="tp-list">
                  {unknown.map(k => (
                    <li key={k}><label className="tp-item is-on"><input type="checkbox" checked onChange={() => toggleApp(k)} /><span className="tp-name"><code>{k}</code></span></label></li>
                  ))}
                </ul>
              </section>
            )}
            {shown.map(g => {
              const keys = g.apps.map(a => a.key)
              const count = keys.filter(k => chosen.has(k)).length
              const tooMany = count < keys.length && keys.length - count > room
              return (
                <section key={g.key || '-'} className={`ap-group${g.mine ? ' is-mine' : ''}`} aria-label={`Team ${g.name}`}>
                  <div className="ap-group-head">
                    <label className="ap-team-check" title={tooMany ? `Team có ${keys.length} app, chỉ còn chọn được ${room}` : `Chọn cả team ${g.name}`}>
                      <input type="checkbox" checked={count === keys.length} disabled={tooMany}
                        ref={el => { if (el) el.indeterminate = count > 0 && count < keys.length }} onChange={() => toggleGroup(g)}
                        aria-label={`Chọn cả team ${g.name} (${keys.length} app)`} />
                    </label>
                    <TeamIcon team={{ name: g.name, icon: g.icon }} size={22} />
                    <button type="button" className="ap-group-toggle" onClick={() => flip(g)} aria-expanded={isOpen(g)} disabled={!!q}>
                      <span className="ap-group-name">{g.name}</span>
                      <span className="ap-group-count">{count ? `${count}/` : ''}{g.apps.length} app{g.mine ? ' · team của bạn' : ''}</span>
                      {!q && <Icon name="chevron" size={14} className="tp-chevron" />}
                    </button>
                  </div>
                  {isOpen(g) && (
                    <ul className="tp-list">
                      {g.apps.map(a => (
                        <li key={a.key}>
                          <label className={`tp-item${chosen.has(a.key) ? ' is-on' : ''}`}>
                            <input type="checkbox" checked={chosen.has(a.key)} disabled={!chosen.has(a.key) && room <= 0} onChange={() => toggleApp(a.key)} />
                            <AppIcon app={a} />
                            <span className="tp-name">{a.name || a.key}</span>
                            <code className="ap-key">{a.key}</code>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
            {!shown.length && <p className="tp-empty">Không thấy app nào khớp "{query}".</p>}
          </div>
          <p className="tp-foot">Bấm tên team để mở hoặc thu gọn. Ô bên trái tên team chọn cả team.{emptyMeansAll ? ' Không chọn app nào = mọi mini app.' : ''}</p>
        </div>
      )}
    </div>
  )
}
