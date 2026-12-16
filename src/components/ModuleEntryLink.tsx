import { Link } from 'react-router-dom'
import { STATUS_LABEL, useHubModules, type ModuleAvailability, type ModuleTab } from '../modules/registry'
import Icon from './Icon'

/**
 * What an entry does for each access state of the module it opens. Without view access it stays visible with a
 * lock and leads to that module's no-access page, which says who can grant access. Change the rule here only.
 */
const ENTRY: Record<ModuleAvailability, { link: boolean, locked: boolean, hint: string }> = {
  open: { link: true, locked: false, hint: 'Mở ở domain' },
  locked: { link: true, locked: true, hint: 'Cần quyền xem ở domain' },
  soon: { link: false, locked: true, hint: `${STATUS_LABEL.planned} ở domain` },
}

export interface EntryState { fromModule?: string }

/** A tab that opens a page of another module, such as "Benchmark ↗" in Cornerstone. */
export default function ModuleEntryLink({ tab, from, className = '', labelClassName, showIcon }: {
  tab: ModuleTab, from: string, className?: string, labelClassName?: string, showIcon?: boolean
}) {
  const target = useHubModules().find(module => module.id === tab.opensModule)
  if (!target) return null
  const entry = ENTRY[target.availability]
  const hint = `${entry.hint} ${target.name}`
  const classes = `module-entry ${className}`.trim()
  const body = <>
    {showIcon && <Icon name={tab.icon} className="navbar-icon" />}
    <span className={labelClassName}>{tab.label}<span className="sr-only"> ({hint})</span></span>
    <Icon name={entry.locked ? 'lock' : 'external'} size={12} className="module-entry-mark" />
  </>
  return entry.link
    ? <Link to={tab.to} state={{ fromModule: from } satisfies EntryState} className={classes} title={hint}>{body}</Link>
    : <span className={classes} aria-disabled="true" title={hint}>{body}</span>
}
