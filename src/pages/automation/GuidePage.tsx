import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import MeasureForm from '../../components/automation/MeasureForm'
import { BackToModule, CommandBlock, ErrorNotice } from '../../components/automation/parts'
import { useRunFilters } from '../../components/automation/useRunFilters'
import Icon from '../../components/Icon'
import { RESULT_NAME, parseResultName, withCliHash, withResultName } from '../../lib/automation/cli'
import { cliFileBytes, type Platform } from '../../lib/automation/client'
import { PLAT_LABEL } from '../../lib/automation/format'
import { guideCases, guidePlatform, setupGuide, type GuideCommand, type GuideDownload, type GuideError, type GuideLink, type GuideSection } from '../../lib/automation/setupGuide'
import { automationApi } from '../../lib/automationApi'
import '../../styles/metrics.scss'
import '../../styles/automation.scss'

const LEVEL = { easy: { text: 'Nên thử trước', tag: 'tag-success' }, hard: { text: 'Khó hơn', tag: 'tag-warning' } }

export default function GuidePage() {
  const { values, set } = useRunFilters()
  const plat = guidePlatform(values.plat)
  const { sections, errors } = setupGuide[plat]
  /** The momo-perf file once downloaded: the install commands show up with its SHA-256. */
  const [cliFile, setCliFile] = useState<CliFile>()
  /** As typed in the measure step; every command that reads the result uses it once it is a valid name. */
  const [fileName, setFileName] = useState(RESULT_NAME)
  const resultName = parseResultName(fileName) || RESULT_NAME
  const names: FileNames = { cliFile, fileName, resultName, onFileName: setFileName }
  return (
    <main className="page au-page metrics">
      <BackToModule />
      <header className="au-head">
        <div>
          <h1 className="page-title">Hướng dẫn</h1>
          <p className="page-lead">Nối điện thoại với máy Mac, đo tốc độ màn hình bằng momo-perf rồi gửi kết quả lên App Hub. momo-perf là công cụ dòng lệnh của MoMo. Bạn không cần tải code của dự án nào.</p>
        </div>
        <div className="segmented" role="group" aria-label="Nền tảng">
          {(Object.keys(setupGuide) as Platform[]).map(key => (
            <button key={key} type="button" aria-pressed={plat === key} onClick={() => set({ plat: key })}>{PLAT_LABEL[key]}</button>
          ))}
        </div>
      </header>
      {sections.map(section => <Section key={`${plat}-${section.id}`} section={section} names={names} onDownloaded={setCliFile} />)}
      <Cases />
      <Errors errors={errors} plat={plat} names={names} />
    </main>
  )
}

interface CliFile { name: string, sha256: string }
interface FileNames { cliFile?: CliFile, fileName: string, resultName: string, onFileName: (value: string) => void }

function Section({ section, names, onDownloaded }: { section: GuideSection, names: FileNames, onDownloaded: (file: CliFile) => void }) {
  const level = section.level && LEVEL[section.level]
  const titleId = `au-guide-${section.id}`
  return (
    <section className="metrics-card" aria-labelledby={titleId}>
      <div className="metrics-card-head">
        <div>
          <h2 id={titleId}>{section.id.length === 1 && `${section.id}. `}{section.title}</h2>
          {section.intro && <p className="metrics-meta au-guide-text"><Rich text={section.intro} /></p>}
        </div>
        {level && <span className={`tag ${level.tag}`}>{level.text}</span>}
      </div>
      <ol className="au-guide">
        {section.steps.map((step, index) => (
          <li key={step.title}>
            <div className="au-guide-text">
              <h3><span className="au-guide-no">{section.id}.{index + 1}</span>{step.title}</h3>
              {step.todo.map(text => <p key={text}><Rich text={text} /></p>)}
            </div>
            <div className="au-stack">
              {step.download && <Download download={step.download} done={names.cliFile?.name} onDone={onDownloaded} />}
              {step.measure && <MeasureForm measure={step.measure} fileName={names.fileName} resultName={names.resultName} onFileName={names.onFileName} />}
              <Actions commands={step.measure ? [] : step.commands} link={step.link} names={names} />
              <p className="au-guide-ok"><Icon name="check" size={16} /><span><strong>Đúng khi:</strong> <Rich text={step.ok} /></span></p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Cases() {
  return (
    <section className="metrics-card" aria-labelledby="au-guide-cases">
      <div className="metrics-card-head"><div><h2 id="au-guide-cases">Các case đo được</h2><p className="metrics-meta au-guide-text">Chọn case ở bước đo bên trên. Khi tự thao tác, làm theo cột cuối.</p></div></div>
      <div className="metrics-table-wrap">
        <table className="metrics-table au-guide-cases">
          <thead><tr><th>Case</th><th>Đo gì</th><th className="num">Số mẫu cần</th><th>Tự thao tác thế nào</th></tr></thead>
          <tbody>
            {guideCases.map(item => <tr key={item.id}><td><code>{item.id}</code></td><td>{item.measures}</td><td className="num">{item.samples}</td><td>{item.byHand}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Errors({ errors, plat, names }: { errors: GuideError[], plat: Platform, names: FileNames }) {
  return (
    <section className="metrics-card" aria-labelledby="au-guide-errors">
      <div className="metrics-card-head"><div><h2 id="au-guide-errors">Lỗi hay gặp trên {PLAT_LABEL[plat]}</h2><p className="metrics-meta">Tìm dòng chữ giống với dòng bạn thấy trong Terminal.</p></div></div>
      <ul className="au-guide">
        {errors.map(error => (
          <li key={error.symptom}>
            <div className="au-guide-text">
              <h3><code>{error.symptom}</code></h3>
              <p><Rich text={error.why} /></p>
            </div>
            <div className="au-stack">
              <p className="au-guide-text"><strong>Cách sửa:</strong> <Rich text={error.fix} /></p>
              <Actions commands={error.commands} link={error.link} names={names} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Download({ download, done, onDone }: { download: GuideDownload, done?: string, onDone: (file: CliFile) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async () => {
    setBusy(true); setError('')
    try {
      const pack = await automationApi.cli()
      const url = URL.createObjectURL(new Blob([await cliFileBytes(pack)], { type: 'application/gzip' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = pack.name
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      onDone(pack)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <div className="au-download">
      <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={busy}>{busy ? 'Đang tải…' : download.label}</button>
      {done && !error && <span role="status">Đã tải <code>{done}</code></span>}
    </div>
    {error && <ErrorNotice message={error} />}
  </>
}

function Actions({ commands = [], link, names }: { commands?: GuideCommand[], link?: GuideLink, names: FileNames }) {
  return <>
    {commands.map(item => {
      const command = withCliHash(item.command, names.cliFile?.sha256)
      return command ? <CommandBlock key={item.title} title={item.title} command={withResultName(command, names.resultName)} />
        : <p key={item.title} className="au-muted">{item.title}: bấm Tải momo-perf ở phần Chuẩn bị để hiện lệnh.</p>
    })}
    {link && <Link to={link.to} className="btn btn-outline btn-sm au-guide-link">{link.label}</Link>}
  </>
}

/** `Backticks` in the guide data become code. */
function Rich({ text }: { text: string }) {
  return <>{text.split('`').map((part, index) => <Fragment key={index}>{index % 2 ? <code>{part}</code> : part}</Fragment>)}</>
}
