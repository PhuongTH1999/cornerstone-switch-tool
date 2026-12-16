import { useEffect, useRef } from 'react'
import { LEVELS, LEVEL_LABEL, type HubModule, type HubRole, type Level, type Member } from '../../lib/hubApi'

// Client-side copy of the server rules (be-platform hub-access/src/access.js), used only to
// disable controls. The server checks again on every write.

export interface Actor { id: string, hub_role: HubRole, managed: string[] }

export const isHubAdmin = (role: HubRole) => role === 'owner' || role === 'admin'

/** Levels the actor may pick for this cell; empty = read-only. */
export function levelChoices(actor: Actor, target: Pick<Member, 'id' | 'hub_role'>, moduleId: string, current: Level): Level[] {
  if (target.hub_role !== 'member') return []
  if (isHubAdmin(actor.hub_role)) return LEVELS
  if (target.id === actor.id || !actor.managed.includes(moduleId) || current === 'manage') return []
  return LEVELS.filter(level => level !== 'manage')
}

export const canManageMember = (actor: Actor, target: Member) =>
  target.id !== actor.id && target.hub_role !== 'owner' && (target.hub_role === 'admin' ? actor.hub_role === 'owner' : isHubAdmin(actor.hub_role))

export const memberName = (member: { name: string | null, email: string }) => member.name || member.email.split('@')[0]

export function Avatar({ member, size = 32 }: { member: { name: string | null, email: string, picture: string | null }, size?: number }) {
  if (member.picture) return <img className="member-avatar" src={member.picture} alt="" width={size} height={size} referrerPolicy="no-referrer" />
  return <span className="member-avatar" style={{ width: size, height: size }} aria-hidden="true">{memberName(member).charAt(0).toUpperCase()}</span>
}

export function LevelSelect({ value, choices, label, onChange, disabled }: { value: Level, choices: Level[], label: string, onChange: (level: Level) => void, disabled?: boolean }) {
  const readOnly = choices.length === 0
  return (
    <select
      className={`level-select level-${value}`}
      value={value}
      aria-label={label}
      disabled={disabled || readOnly}
      title={readOnly ? 'Bạn không đổi được ô này' : undefined}
      onChange={event => onChange(event.target.value as Level)}
    >
      {(readOnly ? [value] : choices).map(level => <option key={level} value={level}>{LEVEL_LABEL[level]}</option>)}
    </select>
  )
}

export function Dialog({ title, lead, onClose, children, footer }: { title: string, lead?: string, onClose: () => void, children: React.ReactNode, footer: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.icon-btn)')?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div ref={box} className="dialog members-dialog" role="dialog" aria-modal="true" aria-labelledby="members-dialog-title" onClick={event => event.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h2 id="members-dialog-title">{title}</h2>
            {lead && <p>{lead}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">×</button>
        </div>
        {children}
        <div className="members-dialog-foot">{footer}</div>
      </div>
    </div>
  )
}

/** Date input value (yyyy-mm-dd) → end of that local day as ISO, or null. */
export const expiryFromDate = (value: string) => value ? new Date(`${value}T23:59:59`).toISOString() : null
export const dateInputValue = (iso: string | null) => {
  if (!iso) return ''
  const date = new Date(iso)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export const todayInput = () => dateInputValue(new Date(Date.now() + 86_400_000).toISOString())
export const formatDateTime = (iso: string) => new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

export function ModuleLevels({ modules, actor, value, onChange }: { modules: HubModule[], actor: Actor, value: Record<string, Level>, onChange: (next: Record<string, Level>) => void }) {
  return (
    <div className="module-levels">
      {modules.map(module => {
        const current = value[module.id] ?? 'none'
        const choices = levelChoices(actor, { id: '', hub_role: 'member' }, module.id, 'none')
        return (
          <div key={module.id} className="module-levels-row">
            <span>{module.name}{module.status === 'planned' && <span className="text-muted"> · Sắp ra mắt</span>}</span>
            <LevelSelect value={current} choices={choices} label={`Quyền ở ${module.name}`} onChange={level => onChange({ ...value, [module.id]: level })} />
          </div>
        )
      })}
    </div>
  )
}
