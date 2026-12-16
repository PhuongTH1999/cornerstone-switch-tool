import { useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import CommandLine from '../components/ai/CommandLine'
import { ConnectProblem, LinkTrouble } from '../components/ai/HelperCards'
import FeatureStatus from '../components/setup/FeatureStatus'
import PairBox from '../components/setup/PairBox'
import PerfDownload, { usePerfDownload, type PerfLoad } from '../components/setup/PerfDownload'
import { DoneIcon, RefreshIcon } from '../components/setup/SetupIcons'
import { setAiFlags } from '../lib/ai/panel'
import type { HelperLink } from '../lib/helper/link'
import { HELPER_PROBLEM, REMOVE_COMMAND, REMOVE_NOTE, SETUP_FEATURES, SETUP_FEATURE_NAME, setupCommand, type SetupFeature } from '../lib/helper/protocol'
import { allReady, canSetUp, featureView, hasXcode, missingNotes, needsPerf, phoneView, recheckSetup, type SetupState } from '../lib/helper/setup'
import { linkText } from '../lib/helper/text'
import { useHelper } from '../lib/helper/useHelper'
import { useSetup } from '../lib/helper/useSetup'
import '../styles/setup.scss'

const PARTS: Record<SetupFeature, string> = {
  claude: 'Claude Code, đăng nhập Claude',
  feedback: 'Webadmin CLI, đăng nhập Webadmin',
  android: 'adb, momo-perf',
  iphone: 'libimobiledevice, momo-perf, Appium',
}
const PHONE_KIND: Partial<Record<SetupFeature, 'android' | 'iphone'>> = { android: 'android', iphone: 'iphone' }

/** What only the person can do. Without Xcode an iPhone can still be measured by hand. */
function ByHand({ id, ready, xcode }: { id: SetupFeature, ready: boolean, xcode: boolean }) {
  if (id === 'android') return ready ? null : <p className="setup-by">Tự cài app MoMo bản UAT trên điện thoại.</p>
  if (id !== 'iphone') return null
  return (
    <p className="setup-by">
      {!ready && 'Tự cài app MoMo bản UAT. '}
      {xcode ? 'App tự bấm: đã có Xcode.' : 'Muốn app tự bấm: tự tải Xcode từ App Store.'} <span className="tag tag-info">Thử nghiệm</span>
    </p>
  )
}

function Phones({ kind, status }: { kind: 'android' | 'iphone', status: SetupState['status'] }) {
  const phones = status?.phones.filter(phone => phone.kind === kind).map(phoneView) ?? []
  if (kind === 'android' && status?.adbStopped) return <p className="setup-phones">Chưa xem được điện thoại: adb chưa chạy. Chạy <code>adb devices</code> trong Terminal, rồi bấm Kiểm tra lại.</p>
  if (!phones.length) return <p className="setup-phones">Chưa cắm điện thoại nào.</p>
  return (
    <ul className="setup-phones" aria-label="Điện thoại đang cắm">
      {phones.map((phone, index) => <li key={index}><b>{phone.name}</b>: {phone.text}{phone.warn && <em>{phone.warn}</em>} {phone.fix}</li>)}
    </ul>
  )
}

function Card({ id, title, parts, className = '', status, children }: { id: string, title: string, parts?: ReactNode, className?: string, status?: ReactNode, children?: ReactNode }) {
  const { hash } = useLocation()
  return (
    <li id={`setup-${id}`} className={`setup-card ${className}`} tabIndex={hash === `#setup-${id}` ? -1 : undefined}>
      <div className="setup-name"><h2>{title}</h2>{parts}</div>
      {status}
      {children}
    </li>
  )
}

function FeatureCard({ id, link, setup, perf }: { id: SetupFeature, link: HelperLink, setup: SetupState, perf: PerfLoad }) {
  const view = featureView(id, link, setup)
  const ready = view.tone === 'ok'
  const phone = PHONE_KIND[id]
  return (
    <Card id={id} title={SETUP_FEATURE_NAME[id]} className={view.tone === 'half' ? 'is-half' : ''} status={<FeatureStatus view={view} />}
      parts={<>{view.tone === 'none' && <p>Gồm: {PARTS[id]}</p>}{phone && view.tone === 'half' && missingNotes(id, setup.status).map(note => <p key={note} className="setup-by">{note}.</p>)}<ByHand id={id} ready={ready} xcode={hasXcode(setup.status)} /></>}>
      {!ready ? !HELPER_PROBLEM && <CommandLine command={setupCommand(id)} /> : phone && <Phones kind={phone} status={setup.status} />}
      {link === 'ready' && !HELPER_PROBLEM && needsPerf(id, setup.status, perf.card === id) && <PerfDownload card={id} load={perf} />}
    </Card>
  )
}

/** Waiting for the code: never paired, or the helper does not know this browser any more. */
const needsCode = (link: HelperLink) => link === 'none' || link === 'code' || link === 'revoked'

export default function SetupPage() {
  const mac = canSetUp()
  const { hash } = useLocation()
  const { link } = useHelper()
  const setup = useSetup(mac)
  const [notFound, setNotFound] = useState<HelperLink | null>(null)
  const [rechecking, setRechecking] = useState(false)
  const perf = usePerfDownload()

  // The page says what is missing, so the AI button does not ask too
  useEffect(() => { setAiFlags({ setupShown: mac }); return () => setAiFlags({ setupShown: false }) }, [mac])
  useEffect(() => {
    const card = hash && document.getElementById(hash.slice(1))
    if (!card) return
    card.scrollIntoView({ block: 'nearest' })
    card.focus({ preventScroll: true })
  }, [hash])

  if (!mac) {
    return (
      <main className="page setup-page">
        <h1 className="page-title">Dev setup</h1>
        <p>Hiện chỉ dùng được trên máy Mac.</p>
      </main>
    )
  }

  const done = link === 'ready' && allReady(setup.status)
  const recheck = () => { setRechecking(true); void recheckSetup().finally(() => setRechecking(false)) }
  const checking = rechecking || setup.checking
  // The card below already says why there is no command
  const lost = !needsCode(link) && link !== 'ready' && link !== 'unknown'

  return (
    <main className="page setup-page">
      <header className="setup-head">
        <div>
          <h1 className="page-title">Dev setup</h1>
          {!(HELPER_PROBLEM && lost) && <p>{done ? 'Dev setup hoàn tất.' : HELPER_PROBLEM || 'Chép lệnh của việc bạn cần, dán vào Terminal. Phần đã có sẽ được bỏ qua.'}</p>}
          {link !== 'ready' && !HELPER_PROBLEM && <p>Máy chưa có Node.js thì <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer">cài Node.js</a> trước.{setupCommand('all').includes('npx') && ' Nếu Terminal hỏi “Ok to proceed?”, gõ y.'}</p>}
        </div>
        {needsCode(link) && <PairBox onProblem={setNotFound} />}
        {link === 'ready' && (
          <div className="setup-linked">
            <div>
              <span className="setup-status is-ok"><DoneIcon />Máy đã kết nối</span>
              {setup.status?.node && <small className={setup.status.node.ok ? '' : 'is-old'}>Node.js {setup.status.node.version.replace(/^v/, '')}{!setup.status.node.ok && `: ${setup.status.node.note ?? 'bản quá cũ'}`}</small>}
            </div>
            <button type="button" className="btn btn-outline" disabled={checking} onClick={recheck}><RefreshIcon />{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>
          </div>
        )}
      </header>

      {needsCode(link) && notFound && <ConnectProblem link={notFound} />}
      {link === 'revoked' && !notFound && <p className="notice setup-note" role="status">{linkText(link).short}</p>}
      {lost && <div className="setup-note"><LinkTrouble link={link} from="page" /></div>}
      {link === 'ready' && setup.problem === 'old_helper' && <div className="setup-note"><LinkTrouble link="old_helper" from="page" onRetry={recheckSetup} /></div>}
      {link === 'ready' && setup.problem === 'failed' && <p className="notice setup-note" role="alert">Chưa kiểm tra được máy này. Bấm Kiểm tra lại.</p>}

      <ul className="setup-list">
        {!done && !HELPER_PROBLEM && (
          <Card id="all" title="Cài phần còn thiếu" className="is-all" parts={<p>Gồm: mọi phần chưa sẵn sàng bên dưới</p>}>
            <CommandLine command={setupCommand('all')} />
            {link === 'ready' && SETUP_FEATURES.some(id => needsPerf(id, setup.status, perf.card === 'all')) && <PerfDownload card="all" load={perf} />}
          </Card>
        )}
        {SETUP_FEATURES.map(id => <FeatureCard key={id} id={id} link={link} setup={setup} perf={perf} />)}
      </ul>

      {REMOVE_COMMAND && (
        <details className="setup-remove">
          <summary>Muốn gỡ khỏi máy?</summary>
          <p>{REMOVE_NOTE}</p>
          <p>Tắt helper bằng Ctrl+C trước, rồi chạy lệnh này.</p>
          <CommandLine command={REMOVE_COMMAND} />
        </details>
      )}
    </main>
  )
}
