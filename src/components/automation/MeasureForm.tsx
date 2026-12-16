import { useId, useState } from 'react'
import { MAX_REPEAT, isDeviceId, isRepeat, measureCommand, parseResultName, withResultName } from '../../lib/automation/cli'
import { pkgLabel } from '../../lib/automation/format'
import { DEFAULT_PKG, DEFAULT_REPEAT, casesOf, guideCases, type GuideMeasure } from '../../lib/automation/setupGuide'
import { CommandBlock } from './parts'

const PKGS = [...new Set(guideCases.map(item => item.pkg))]

/**
 * Builds the measure command as the fields change. A field that is not valid yet keeps its default in the command.
 * The page keeps the file name: the later steps read that same file.
 */
export default function MeasureForm({ measure, fileName, resultName, onFileName }: {
  measure: GuideMeasure, fileName: string, resultName: string, onFileName: (value: string) => void
}) {
  const [device, setDevice] = useState('')
  const [pkg, setPkg] = useState(DEFAULT_PKG)
  const [caseId, setCaseId] = useState('')
  const [repeat, setRepeat] = useState(String(DEFAULT_REPEAT))
  const hintId = useId()

  const id = device.trim()
  const isIdValid = !id || isDeviceId(id)
  const rounds = isRepeat(Number(repeat)) ? Number(repeat) : DEFAULT_REPEAT
  const errors = [
    !isIdValid && `${measure.idName} chỉ gồm chữ, số và các dấu . _ : -`,
    !isRepeat(Number(repeat)) && `Số vòng là số nguyên từ 1 đến ${MAX_REPEAT}. Lệnh đang dùng ${DEFAULT_REPEAT}.`,
    !parseResultName(fileName) && `Tên file chỉ gồm chữ không dấu, số và các dấu . _ -, không có dấu cách. Lệnh đang dùng ${resultName}.`,
  ].filter(Boolean)

  const options = guideCases.filter(item => !pkg || item.pkg === pkg)
  const count = caseId ? 1 : options.length
  const title = count > 1 ? `${count} case × ${rounds} vòng = ${count * rounds} vòng` : `Đo ${rounds} vòng`
  const command = measureCommand({ device: isIdValid ? id : '', cases: caseId ? [caseId] : casesOf(pkg), repeat: rounds })

  return (
    <div className="au-stack">
      <div className="au-filters au-measure" role="group" aria-label="Cấu hình lệnh đo">
        {/* The cases belong to one project, so a new project clears the case */}
        <label>Dự án
          <select value={pkg} onChange={event => { setPkg(event.target.value); setCaseId('') }}>
            <option value="">Tất cả</option>
            {PKGS.map(name => <option key={name} value={name}>{pkgLabel(name)}</option>)}
          </select>
        </label>
        <label>Case
          <select value={caseId} onChange={event => setCaseId(event.target.value)}>
            <option value="">Tất cả ({options.length} case)</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
          </select>
        </label>
        <label className="is-short">Số vòng
          <input type="number" min={1} max={MAX_REPEAT} step={1} value={repeat} onChange={event => setRepeat(event.target.value)} aria-invalid={!isRepeat(Number(repeat))} aria-describedby={hintId} />
        </label>
        <label>{measure.idName} của máy
          <input value={device} onChange={event => setDevice(event.target.value)} placeholder="Tự nhận nếu chỉ cắm 1 máy" spellCheck={false} autoComplete="off" autoCapitalize="off" aria-invalid={!isIdValid} aria-describedby={hintId} />
        </label>
        <label>Tên file kết quả
          <input value={fileName} onChange={event => onFileName(event.target.value)} spellCheck={false} autoComplete="off" autoCapitalize="off" aria-invalid={!parseResultName(fileName)} aria-describedby={hintId} />
        </label>
      </div>
      <div className="au-measure-hint" id={hintId} aria-live="polite">
        {errors.map(text => <p key={String(text)} className="is-error">{text}</p>)}
        {!errors.length && <p>Cắm nhiều máy thì phải điền {measure.idName}, xem bằng lệnh <code>{measure.idCommand}</code>.{rounds < 10 && ' Từ 10 vòng trở lên thì P90 mới đáng tin.'}</p>}
      </div>
      <CommandBlock title={title} command={withResultName(command, resultName)} />
    </div>
  )
}
