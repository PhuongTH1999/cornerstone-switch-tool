import { useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { PLAT_LABEL, STATUS_TAG, STATUS_TEXT, pkgLabel } from '../../lib/automation/format'
import type { RunStatus } from '../../lib/automation/client'
import { copyText } from '../../lib/clipboard'
import { findModuleDef } from '../../modules/registry'
import type { EntryState } from '../ModuleEntryLink'
import Icon from '../Icon'

/** "← Quay lại Cornerstone", only when the page was opened from another module's tab. */
export function BackToModule() {
  const from = (useLocation().state as EntryState | null)?.fromModule
  const module = from ? findModuleDef(from) : undefined
  if (!module) return null
  return <Link to={module.basePath ?? '/'} className="au-back"><Icon name="arrow" size={14} />Quay lại {module.name}</Link>
}

export function StatusTag({ status }: { status: RunStatus }) {
  return <span className={`tag ${STATUS_TAG[status]}`}>{STATUS_TEXT[status]}</span>
}

export function ErrorNotice({ message, onRetry }: { message: string, onRetry?: () => void }) {
  return (
    <div className="notice notice-danger au-notice" role="alert">
      <span>{message}</span>
      {onRetry && <button type="button" className="btn btn-outline btn-sm" onClick={onRetry}>Thử lại</button>}
    </div>
  )
}

export function CopyButton({ value, label = 'Copy', primary }: { value: string, label?: string, primary?: boolean }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const copy = async () => {
    try { await copyText(value); setState('done') } catch { setState('failed') }
    window.setTimeout(() => setState('idle'), 1500)
  }
  return (
    <button type="button" className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-outline'}`} onClick={() => void copy()} aria-live="polite">
      {state === 'done' ? 'Đã copy' : state === 'failed' ? 'Không copy được' : label}
    </button>
  )
}

export function CommandBlock({ title, command }: { title: string, command: string }) {
  return (
    <div className="au-command">
      <div className="au-command-head"><span>{title}</span><CopyButton value={command} /></div>
      <pre tabIndex={0}>{command}</pre>
    </div>
  )
}

export interface FilterValues { pkg: string, plat: string, case: string }

const KNOWN_PKGS = ['promotion-hub', 'native-widget']

export function RunFilters({ values, pkgs, cases, onChange }: {
  values: FilterValues, pkgs: string[], cases: string[], onChange: (patch: Partial<FilterValues>) => void
}) {
  const pkgOptions = [...new Set([...KNOWN_PKGS, ...pkgs, values.pkg].filter(Boolean))]
  // Choosing a case narrows the runs, so keep the cases already seen for this package in the list
  const seen = useRef({ pkg: values.pkg, cases: new Set<string>() })
  if (seen.current.pkg !== values.pkg) seen.current = { pkg: values.pkg, cases: new Set() }
  for (const name of [...cases, values.case]) if (name) seen.current.cases.add(name)
  const caseOptions = [...seen.current.cases].sort()
  return (
    <div className="au-filters" role="group" aria-label="Bộ lọc">
      {/* The cases belong to one package, so a new package clears the case */}
      <label>Package
        <select value={values.pkg} onChange={event => onChange({ pkg: event.target.value, case: '' })}>
          <option value="">Tất cả</option>
          {pkgOptions.map(pkg => <option key={pkg} value={pkg}>{pkgLabel(pkg)}</option>)}
        </select>
      </label>
      <label>Nền tảng
        <select value={values.plat} onChange={event => onChange({ plat: event.target.value })}>
          <option value="">Tất cả</option>
          {Object.entries(PLAT_LABEL).map(([plat, label]) => <option key={plat} value={plat}>{label}</option>)}
        </select>
      </label>
      <label>Case
        <select value={values.case} onChange={event => onChange({ case: event.target.value })}>
          <option value="">Tất cả</option>
          {caseOptions.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
    </div>
  )
}
