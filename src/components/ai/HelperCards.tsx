import { useState, type ReactNode } from 'react'
import Icon from '../Icon'
import CommandLine from './CommandLine'
import { CLAUDE_INSTALL_URL, CLAUDE_LOGIN_COMMAND } from '../../lib/ai/claudeCode'
import type { AiStatus } from '../../lib/ai/client'
import { openHelperDialog } from '../../lib/ai/panel'
import { checkHelper, type HelperLink } from '../../lib/helper/link'
import { PAIR_CODE_LENGTH } from '../../lib/helper/protocol'
import { linkText } from '../../lib/helper/text'
import type { CliStatus } from '../../lib/webadmin/feedbackProxy'

const ClaudeLogo = () => <span className="ai-logo ai-logo-claude_code" aria-hidden="true">C</span>

/** Claude Code on the web before this browser is connected to the person's machine. */
export function HelperInvite() {
  return (
    <section className="panel ai-card ai-card-focus">
      <div className="ai-card-head">
        <ClaudeLogo />
        <div><b>Claude Code của bạn</b><div className="fl-muted">Tài khoản Claude của bạn, đọc thêm được feedback và log</div></div>
      </div>
      <p className="hp-text">Cần chạy App Hub Helper trên máy bạn để web kết nối được.</p>
      <div className="ai-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openHelperDialog('panel')}>Bật Claude Code</button>
        <span className="fl-muted ai-note">khoảng 1 phút</span>
      </div>
    </section>
  )
}

/** One problem and its fix. onTeam: offered in the chat only; nothing moves to the team AI by itself. */
function Trouble({ title, text, command, extra, button, onFix, onTeam }: { title: string, text: ReactNode, command?: string, extra?: ReactNode, button: string, onFix: () => unknown, onTeam?: () => void }) {
  const [busy, setBusy] = useState(false)
  const fix = async () => { setBusy(true); try { await onFix() } finally { setBusy(false) } }
  return (
    <section className="panel ai-card hp-trouble" role="group" aria-label={title}>
      <div className="hp-trouble-head" role="alert"><span className="hp-mark is-warn" aria-hidden="true">!</span><b>{title}</b></div>
      {text && <p className="hp-text">{text}</p>}
      {command !== undefined && <CommandLine command={command} />}
      <div className="ai-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void fix()}>{busy ? 'Đang kiểm tra…' : button}</button>
        {extra}
        {onTeam && <button type="button" className="btn btn-outline btn-sm" onClick={onTeam}>Dùng AI của team</button>}
      </div>
      {onTeam && <p className="fl-muted ai-note">AI của team mở cuộc trò chuyện riêng: nội dung ở đây không gửi sang đó.</p>}
    </section>
  )
}

/** Pairing did not get as far as the code. */
export function ConnectProblem({ link }: { link: HelperLink }) {
  const say = linkText(link)
  return (
    <div className="hp-problem" role="alert">
      <b>{link === 'off' ? 'Chưa thấy helper trên máy này' : say.title}</b>
      <span>{link === 'off' ? `Chạy lệnh trong Terminal, đợi hiện mã ${PAIR_CODE_LENGTH} số, rồi bấm Kết nối.` : say.text.replace('Thử lại', 'Kết nối')}</span>
      {link === 'old_helper' && say.command !== undefined && <CommandLine command={say.command} />}
    </div>
  )
}

/** Why the page cannot reach the helper, and what to do. onRetry: instead of only asking the helper again. */
export function LinkTrouble({ link, from, keptChat, onTeam, onRetry }: { link: HelperLink, from: 'panel' | 'page', keptChat?: boolean, onTeam?: () => void, onRetry?: () => unknown }) {
  const say = linkText(link)
  const fix = () => {
    if (say.action === 'reload') return window.location.reload()
    if (say.action === 'pair') return openHelperDialog(from)
    return onRetry ? onRetry() : checkHelper({ click: true })
  }
  // Nothing to run in this App Hub: the reason stands where the command would be
  const text = say.command === '' && link !== 'off_or_blocked' ? '' : say.text
  return <Trouble title={say.title} text={keptChat ? `Cuộc trò chuyện vẫn còn. ${text}` : text} command={say.command} button={say.button} onFix={fix} onTeam={onTeam} />
}

/** The helper answers, but Claude Code on the machine is not ready. */
export function ClaudeTrouble({ installed, onRetry, onTeam }: { installed: boolean, onRetry: () => Promise<unknown>, onTeam?: () => void }) {
  return installed
    ? <Trouble title="Claude Code chưa đăng nhập" text="Chạy lệnh này trong Terminal, đăng nhập ở trang của Claude, rồi bấm Thử lại. App Hub không thấy và không giữ phiên đăng nhập." command={CLAUDE_LOGIN_COMMAND} button="Thử lại" onFix={onRetry} onTeam={onTeam} />
    : <Trouble title="Chưa cài Claude Code" text="Cài Claude Code trên máy này và đăng nhập, rồi bấm Thử lại." button="Thử lại" onFix={onRetry} onTeam={onTeam}
        extra={<a className="btn btn-outline btn-sm" href={CLAUDE_INSTALL_URL} target="_blank" rel="noopener noreferrer">Cách cài <Icon name="external" size={13} /></a>} />
}

function Row({ ok, name, text, children }: { ok: boolean | null, name: string, text: string, children?: ReactNode }) {
  return (
    <li>
      <span className={`hp-mark${ok ? ' is-ok' : ok === false ? ' is-warn' : ''}`} aria-hidden="true">{ok ? '✓' : ok === false ? '!' : '…'}</span>
      <div><b>{name}</b><span className="fl-muted">{text}</span></div>
      {children}
    </li>
  )
}

/** Connected: what works on the machine and what is still missing. */
export function HelperConnected({ status, cli, inUse, busy, onChat, onWebadmin, onRecheck, onUnpair }: {
  status: AiStatus | null, cli: CliStatus | null | undefined, inUse: boolean, busy: boolean
  onChat: () => void, onWebadmin: () => void, onRecheck: () => Promise<unknown>, onUnpair: () => void
}) {
  const [checking, setChecking] = useState(false)
  const cc = status?.claudeCode
  const ready = !!cc?.installed && cc.loggedIn
  const turns = status?.claude_code.todayTurns ?? 0
  const recheck = () => { setChecking(true); void onRecheck().finally(() => setChecking(false)) }
  const webadmin = cli === undefined ? { ok: null, text: 'Đang kiểm tra…' }
    : cli === null ? { ok: false, text: 'Chưa kiểm tra được' }
      : !cli.installed ? { ok: false, text: 'Chưa cài Webadmin CLI', ask: 'Nhờ AI cài' }
        : !cli.loggedIn ? { ok: false, text: 'Chưa đăng nhập', ask: 'Nhờ AI đăng nhập' }
          : cli.expired ? { ok: false, text: 'Phiên đã hết hạn', ask: 'Nhờ AI đăng nhập' }
            : { ok: true, text: `Đã đăng nhập${cli.env ? ` · ${cli.env}` : ''}` }
  return (
    <>
      <b className="ai-settings-title">Đã kết nối với máy của bạn</b>
      <section className="panel ai-card">
        <ul className="hp-rows">
          <Row ok name="App Hub Helper" text="Đang chạy trên máy này" />
          <Row ok={cc ? ready : null} name="Claude Code" text={!cc ? 'Đang kiểm tra…' : ready ? `Đã đăng nhập${cc.plan ? ` · gói ${cc.plan}` : ''}${turns ? ` · hôm nay ${turns} lượt hỏi` : ''}` : cc.installed ? 'Chưa đăng nhập' : 'Chưa cài trên máy này'}>
            {cc && !cc.installed && <a className="btn btn-outline btn-sm" href={CLAUDE_INSTALL_URL} target="_blank" rel="noopener noreferrer">Cách cài <Icon name="external" size={13} /></a>}
          </Row>
          <Row ok={webadmin.ok} name="Webadmin" text={webadmin.text}>
            {webadmin.ask && ready && <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={onWebadmin}>{webadmin.ask}</button>}
          </Row>
        </ul>
        {cc?.installed && !cc.loggedIn && <><p className="hp-text">Chạy lệnh này trong Terminal để đăng nhập Claude Code:</p><CommandLine command={CLAUDE_LOGIN_COMMAND} /></>}
      </section>
      <div className="ai-actions">
        {ready && <button type="button" className="btn btn-primary btn-sm" onClick={onChat}>{inUse ? 'Bắt đầu chat' : 'Dùng Claude Code'}</button>}
        {(!ready || !webadmin.ok) && <button type="button" className="btn btn-outline btn-sm" disabled={checking} onClick={recheck}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onUnpair}>Ngắt kết nối</button>
      </div>
      <p className="fl-muted ai-note">Lần sau chỉ cần chạy lại lệnh. Trình duyệt này đã ghép nối nên không phải nhập mã.</p>
      <p className="fl-muted ai-note">App Hub chỉ đưa cho Claude Code các công cụ Webadmin của App Hub: không chạy lệnh tuỳ ý, không đọc file. Tính vào hạn mức tài khoản Claude của bạn.</p>
    </>
  )
}
