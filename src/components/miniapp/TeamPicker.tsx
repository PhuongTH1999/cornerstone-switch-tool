import { useEffect, useId, useRef, useState } from 'react'
import type { CellTeam } from '../../lib/webadmin/feedbackProxy'
import Icon from '../Icon'

const ROLE_LABEL: Record<string, string> = { admin: 'Admin', developer: 'Developer', viewer: 'Viewer' }

/** Team icon from Webadmin; the first letter when there is none or it fails to load */
export function TeamIcon({ team, size = 20 }: { team: Pick<CellTeam, 'name' | 'icon'>, size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!team.icon || failed) return <span className="tp-icon tp-icon-letter" style={{ width: size, height: size }} aria-hidden="true">{team.name.charAt(0)}</span>
  return <img className="tp-icon" src={team.icon} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

interface Props {
  teams: CellTeam[] | null
  /** Chosen keys; [] = every mini app */
  value: string[]
  onChange: (teams: string[]) => void
  disabled?: boolean
  /** Visible label above the button (Log feedback form); without it the label is for screen readers only */
  label?: string
}

/**
 * Cell teams as checkboxes with their Webadmin icon. Nothing ticked = every mini app.
 * Changes apply at once; Escape or a click outside closes it.
 */
export default function TeamPicker({ teams, value, onChange, disabled, label }: Props) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const labelId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() }
    }
    const onClick = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [open])

  const chosen = (teams ?? []).filter(t => value.includes(t.key))
  // A key saved earlier that is not in the list any more still shows, so it can be unticked
  const unknown = value.filter(k => !(teams ?? []).some(t => t.key === k))
  const summary = value.length === 0 ? 'Tất cả team'
    : value.length === 1 ? (chosen[0]?.name ?? value[0])
      : `${chosen[0]?.name ?? value[0]} +${value.length - 1}`
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter(k => k !== key) : [...value, key])

  return (
    <div className="tp" ref={rootRef}>
      {label ? <span id={labelId} className="tp-label">{label}</span> : <span id={labelId} className="sr-only">Cell team</span>}
      <button
        ref={buttonRef}
        type="button"
        className="tp-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={panelId}
        aria-labelledby={`${labelId} ${panelId}-summary`}
        disabled={disabled || teams === null}
        onClick={() => setOpen(o => !o)}
      >
        {chosen.length > 0 && (
          <span className="tp-stack" aria-hidden="true">{chosen.slice(0, 3).map(t => <TeamIcon key={t.key} team={t} size={18} />)}</span>
        )}
        <span id={`${panelId}-summary`} className="tp-summary">{teams === null ? 'Đang tải team…' : summary}</span>
        <Icon name="chevron" size={14} className="tp-chevron" />
      </button>

      {open && teams && (
        <div className="tp-panel" id={panelId} role="group" aria-labelledby={labelId}>
          <div className="tp-head">
            <span>Chọn team để lọc mini app</span>
            {value.length > 0 && <button type="button" className="tp-clear" onClick={() => onChange([])}>Bỏ chọn hết</button>}
          </div>
          {teams.length === 0 && unknown.length === 0 && <p className="tp-empty">Tài khoản chưa thuộc team nào.</p>}
          <ul className="tp-list">
            {teams.map(t => (
              <li key={t.key}>
                <label className={`tp-item${value.includes(t.key) ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={value.includes(t.key)} onChange={() => toggle(t.key)} />
                  <TeamIcon team={t} size={24} />
                  <span className="tp-name">{t.name}</span>
                  <span className="tp-role">{ROLE_LABEL[t.role] ?? t.role}</span>
                </label>
              </li>
            ))}
            {unknown.map(k => (
              <li key={k}>
                <label className="tp-item is-on">
                  <input type="checkbox" checked onChange={() => toggle(k)} />
                  <span className="tp-icon tp-icon-letter" style={{ width: 24, height: 24 }} aria-hidden="true">?</span>
                  <span className="tp-name">{k}</span>
                  <span className="tp-role">không còn trong tài khoản</span>
                </label>
              </li>
            ))}
          </ul>
          <p className="tp-foot">Không chọn team nào = xem tất cả mini app.</p>
        </div>
      )}
    </div>
  )
}
