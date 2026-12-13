import { useId } from 'react'
import { MAX_RANGE_DAYS, RANGE_PRESETS, addDays, rangeProblem, type RangeChoice, type RangePreset } from '../../lib/webadmin/client'

interface Props {
  value: RangeChoice
  onChange: (value: RangeChoice) => void
  today: string
  disabled?: boolean
  /** Visible label above (forms); without it the label is for screen readers only */
  label?: string
}

/**
 * Hôm nay / Hôm qua / 7 ngày qua / Tự chọn ngày. "Tự chọn ngày" shows two date fields (Vietnam days,
 * at most MAX_RANGE_DAYS); the caller should not load while rangeProblem() returns a message.
 */
export default function RangePicker({ value, onChange, today, disabled, label }: Props) {
  const id = useId()
  const problem = rangeProblem(value, today)
  const pick = (preset: RangePreset) => onChange(preset === 'custom' && value.preset !== 'custom'
    // Start from the last 7 days: easy to widen or narrow
    ? { preset, fromDay: addDays(today, -6), toDay: today }
    : { ...value, preset })
  return (
    <div className={`rp${label ? ' rp-labelled' : ''}`}>
      <div className="rp-field">
        <label htmlFor={`${id}-preset`} className={label ? 'rp-label' : 'sr-only'}>{label ?? 'Thời gian'}</label>
        <select id={`${id}-preset`} value={value.preset} onChange={e => pick(e.target.value as RangePreset)} disabled={disabled}>
          {RANGE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>
      {value.preset === 'custom' && (
        <>
          <div className="rp-field">
            <label htmlFor={`${id}-from`} className={label ? 'rp-label' : 'sr-only'}>Từ ngày</label>
            <input id={`${id}-from`} type="date" value={value.fromDay} max={today} disabled={disabled} aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-problem` : undefined} onChange={e => onChange({ ...value, fromDay: e.target.value })} />
          </div>
          <span className="rp-dash" aria-hidden="true">–</span>
          <div className="rp-field">
            <label htmlFor={`${id}-to`} className={label ? 'rp-label' : 'sr-only'}>Đến ngày</label>
            <input id={`${id}-to`} type="date" value={value.toDay} max={today} disabled={disabled} aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-problem` : undefined} onChange={e => onChange({ ...value, toDay: e.target.value })} />
          </div>
          {problem && <p id={`${id}-problem`} className="rp-problem" role="alert">{problem}</p>}
          {!problem && !label && <span className="sr-only">Tối đa {MAX_RANGE_DAYS} ngày.</span>}
        </>
      )}
    </div>
  )
}
