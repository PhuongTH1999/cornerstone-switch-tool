import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import Icon from '../Icon'
import { useAuth } from '../../context/AuthContext'
import { AI_PROVIDERS, KEY_PROVIDERS, PROVIDER_INFO, SETUP_SENTENCE, WEBADMIN_SIMS, providerLogo, providerName, simStart, type AiProvider, type ChatEvent, type KeyProvider, type SimState, type WebadminSim } from '../../lib/ai/aiRules'
import { CLAUDE_INSTALL_URL, CLAUDE_LOGIN_COMMAND } from '../../lib/ai/claudeCode'
import {
  AiError, answerPermission, deleteApiKey, fetchAiStatus, fetchTeamStatus, resetChat, saveApiKey, saveProvider, saveShareUserText, saveSource, saveTeamProvider, savedProvider, savedShareUserText, savedSource, savedTeamProvider,
  streamChat, streamTeamChat, type AiSource, type AiStatus, type TeamStatus,
} from '../../lib/ai/client'
import { TEAM_PROVIDER_NAME, TEAM_PROVIDER_NOTE, type TeamProvider, type TeamTurn } from '../../lib/ai/teamRules'
import { fetchStatus } from '../../lib/webadmin/client'
import type { CliStatus } from '../../lib/webadmin/feedbackProxy'
import { closeAiPanel, closeHelperDialog, pageLabel, setAiFlags, toggleAiPanel, useAiPanel } from '../../lib/ai/panel'
import { isLinkCode, unpairHelper } from '../../lib/helper/link'
import { mayReadDocs } from '../../lib/ai/knowledge'
import { findMaterial } from '../../lib/ai/material'
import { isUnder, suggestions } from '../../lib/ai/suggestions'
import { linkText } from '../../lib/helper/text'
import { useHelper } from '../../lib/helper/useHelper'
import { ClaudeTrouble, HelperConnected, HelperInvite, LinkTrouble } from './HelperCards'
import HelperDialog from './HelperDialog'
import { memory, newTalk, type ChatAi, type Item } from '../../lib/ai/chatMemory'
import { pickAi, sameAi } from '../../lib/ai/pickAi'
import { appPages } from '../../lib/ai/appLinks'
import { MODULE_DEFS, findModuleDef } from '../../modules/registry'
import AiMarkdown, { AppPages } from './AiMarkdown'
import { AskCard, settleAsk } from './AskCard'
import AiOff from './AiOff'
import '../../styles/miniapp.scss'
import '../../styles/ai-panel.scss'

/** One tool step: plain title + what it was asked; the raw call shows on click. */
function ToolStep({ item }: { item: Extract<Item, { kind: 'tool' }> }) {
  const [raw, setRaw] = useState(false)
  return (
    <div className={`ai-tool is-${item.state}`}>
      <span className="ai-tool-mark" aria-hidden="true">{item.state === 'run' ? '' : item.state === 'ok' ? '✓' : '✕'}</span>
      <button type="button" className="ai-tool-text" aria-expanded={raw} onClick={() => setRaw(r => !r)}>
        <b>{item.title}</b>{item.brief && <span className="fl-muted"> · {item.brief}</span>}
        {item.state === 'run' && item.progress && <span className="ai-tool-progress"> · {item.progress}</span>}
        {item.summary && <span className={item.state === 'fail' ? 'ai-tool-fail' : 'fl-muted'}> → {item.summary}</span>}
      </button>
      {raw && <code className="ai-tool-raw">{item.label}</code>}
    </div>
  )
}

/** A title for what the AI is doing, from its reasoning summary: the last **bold heading**, else a plain phrase. */
function thoughtTitle(text: string): string {
  const heads = [...text.matchAll(/\*\*([^*\n]{3,90})\*\*/g)].map(m => m[1].trim().replace(/[:：.]+$/, ''))
  return heads[heads.length - 1] ?? 'Đang suy nghĩ'
}

/** The tool steps of one answer, folded into one line; open it to see each step. */
function StepGroup({ steps, live }: { steps: Array<Extract<Item, { kind: 'tool' }>>, live: boolean }) {
  const [open, setOpen] = useState(false)
  const failed = steps.filter(st => st.state === 'fail').length
  // While they run, the status line under the chat says what is happening; the group appears once done
  if (live) return null
  return (
    <div className={`ai-steps-group${open ? ' is-open' : ''}`}>
      <button type="button" className="ai-think-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        Đã làm {steps.length} bước{failed ? ` · ${failed} lỗi` : ''}
        <Icon name="chevron" size={12} />
      </button>
      {open && steps.map(st => <ToolStep key={st.id} item={st} />)}
    </div>
  )
}

/** On a phone the panel covers the page that a link in an answer just opened. */
const showPage = (e: React.MouseEvent) => {
  if ((e.target as Element).closest('.ai-app-link') && window.matchMedia('(max-width: 640px)').matches) closeAiPanel()
}

const PAGES = appPages(MODULE_DEFS)

/** One answer. Memoised: while the last answer streams, earlier ones are not parsed again. */
const AiText = memo(function AiText({ text, live }: { text: string, live: boolean }) {
  return <div className={`ai-msg-ai${live ? ' is-live' : ''}`} onClick={showPage}><AppPages.Provider value={PAGES}><AiMarkdown text={text} /></AppPages.Provider></div>
})

/** Characters to show this frame: drains any backlog in about 18 frames (~0.3 s), never slower than 2 per frame. */
function takeChunk(pending: string): string {
  let n = Math.max(2, Math.ceil(pending.length / 18))
  // Do not cut an emoji (a surrogate pair) in half
  if (n < pending.length && /[\uD800-\uDBFF]/.test(pending[n - 1])) n++
  return pending.slice(0, n)
}

type StatusState = { kind: 'checking' } | { kind: 'unavailable', message: string } | { kind: 'ok', status: AiStatus }
/** The deployed site has no local proxy: it uses the team AI on the server instead (idle = not needed, a local proxy answered). */
type TeamState = { kind: 'idle' } | { kind: 'checking' } | { kind: 'error', message: string } | { kind: 'ok', status: TeamStatus }

const TEAM_LOGO: Record<TeamProvider, string> = { minimax: 'M', gemini: 'G', momo: 'Mo' }
const TeamLogo = ({ p }: { p: TeamProvider }) => <span className={`ai-logo ai-logo-${p}`} aria-hidden="true">{TEAM_LOGO[p]}</span>

const Logo = ({ p }: { p: AiProvider }) => <span className={`ai-logo ai-logo-${p}`} aria-hidden="true">{providerLogo(p)}</span>

/** Chọn AI: each one connects with a personal key; ChatGPT is not built yet. */
function AiMenu({ status, onPick, label }: { status: AiStatus | null, onPick: (p: KeyProvider) => void, label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="ai-menu-wrap">
      <button type="button" className="btn btn-primary btn-sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {label} <Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="ai-menu" role="menu">
          {KEY_PROVIDERS.map(p => (
            <button key={p} type="button" role="menuitem" className="ai-menu-item" onClick={() => { setOpen(false); onPick(p) }}>
              <Logo p={p} />
              <span><b>{PROVIDER_INFO[p].name}</b><small>{status?.[p].connected ? `Đã kết nối · key …${status[p].keyTail}` : `Kết nối bằng API key ${PROVIDER_INFO[p].keysSite}`}</small></span>
            </button>
          ))}
          <button type="button" role="menuitem" className="ai-menu-item" disabled><span className="ai-logo ai-logo-gpt" aria-hidden="true">G</span><span><b>ChatGPT</b><small>Sắp có</small></span></button>
        </div>
      )}
    </div>
  )
}

/** Claude Code on this machine: no key, the person's own account. Says what is missing when it is not ready. */
function ClaudeCodeCard({ status, active, onUse, onRecheck }: { status: AiStatus, active: boolean, onUse: () => void, onRecheck: () => Promise<void> }) {
  const [checking, setChecking] = useState(false)
  const [copied, setCopied] = useState(false)
  const cc = status.claudeCode
  const today = status.claude_code
  const ready = cc.installed && cc.loggedIn
  const recheck = () => { setChecking(true); onRecheck().finally(() => setChecking(false)) }
  const copy = () => { navigator.clipboard?.writeText(CLAUDE_LOGIN_COMMAND).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => undefined) }
  return (
    <section className={`panel ai-card${active ? ' ai-card-focus' : ''}`}>
      <div className="ai-card-head">
        <Logo p="claude_code" />
        <div><b>Claude Code (CLI) · trên máy bạn</b>
          <div className="fl-muted">{ready ? `Dùng tài khoản Claude đã đăng nhập, không cần key${cc.plan ? ` · gói ${cc.plan}` : ''}` : cc.installed ? 'Đã cài, chưa đăng nhập' : 'Chưa cài trên máy này'}</div></div>
        {ready && <span className="ai-chip ai-chip-ok">{active ? 'đang dùng' : 'sẵn sàng'}</span>}
      </div>
      {ready && active && (
        <dl className="ai-stats">
          <div><dt>Hôm nay</dt><dd>{today.todayTurns} lượt hỏi · {today.todayTokens.toLocaleString('vi-VN')} token</dd></div>
          <div><dt>Model</dt><dd>{today.model}</dd></div>
        </dl>
      )}
      {ready && !active && <div className="ai-actions"><button type="button" className="btn btn-outline btn-sm" onClick={onUse}>Dùng Claude Code</button></div>}
      {ready && <p className="fl-muted ai-note">App Hub mở Claude Code trên máy và chỉ đưa cho nó các công cụ Webadmin của App Hub: không chạy lệnh tuỳ ý, không đọc file. Tính vào hạn mức tài khoản Claude của bạn.</p>}
      {!ready && (
        <>
          {cc.installed && <pre className="ai-sentence">{CLAUDE_LOGIN_COMMAND}</pre>}
          <div className="ai-actions">
            {cc.installed
              ? <button type="button" className="btn btn-outline btn-sm" onClick={copy}>{copied ? 'Đã chép' : 'Chép lệnh'}</button>
              : <a className="btn btn-outline btn-sm" href={CLAUDE_INSTALL_URL} target="_blank" rel="noopener noreferrer">Cách cài <Icon name="external" size={13} /></a>}
            <button type="button" className="btn btn-ghost btn-sm" disabled={checking} onClick={recheck}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>
          </div>
          {cc.installed && <p className="fl-muted ai-note">Chạy lệnh này trong Terminal rồi đăng nhập ở trang của Claude. App Hub không thấy và không giữ phiên đăng nhập.</p>}
        </>
      )}
    </section>
  )
}

const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`


// Width: wide by default so tables fit; drag the left edge (or arrow keys on it) to change, remembered on this machine
const WIDTH_KEY = 'appHub.aiPanel.width'
const MIN_W = 380
const maxWidth = () => Math.max(MIN_W, Math.min(1200, Math.round(window.innerWidth * 0.85)))
const clampWidth = (w: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_W, w)))
/** About 38% of the screen: 560px on a laptop, up to 860px on a big monitor. */
const defaultWidth = () => clampWidth(Math.min(860, Math.max(560, window.innerWidth * 0.38)))
function savedWidth(): number {
  try { const n = Number(localStorage.getItem(WIDTH_KEY)); return n ? clampWidth(n) : defaultWidth() } catch { return defaultWidth() }
}
function saveWidth(w: number) {
  try { localStorage.setItem(WIDTH_KEY, String(w)) } catch { /* private mode: width just isn't remembered */ }
}

/** Trợ lý AI: one panel for all of App Hub, opened from the top bar; it slides in from the right and keeps the chat while you move between pages. */
export default function AiPanel() {
  // Another account: everything in the panel starts again
  return <Panel key={useAuth().user?.email} />
}

function Panel() {
  const [state, setState] = useState<StatusState>({ kind: 'checking' })
  const [cli, setCli] = useState<CliStatus | null | undefined>(undefined)
  const [connecting, setConnecting] = useState<KeyProvider | null>(null)
  const [chosen, setChosen] = useState<AiProvider | null>(savedProvider)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [share, setShare] = useState(savedShareUserText)
  const [items, setItems] = useState<Item[]>(memory.items)
  const [busy, setBusy] = useState(false)
  const panel = useAiPanel()
  const { pathname } = useLocation()
  const { can } = useAuth()
  const where = pageLabel(pathname)
  const [draft, setDraft] = useState('')
  const [settings, setSettings] = useState(false)
  const [width, setWidth] = useState(savedWidth)
  const input = useRef<HTMLTextAreaElement>(null)
  const aside = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState(false)
  const [phase, setPhase] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [simMode, setSimMode] = useState<WebadminSim | null>(memory.sim)
  const [sim, setSim] = useState<SimState | null>(memory.sim ? simStart(memory.sim) : null)
  const abort = useRef<AbortController | null>(null)
  // Text from the server arrives in uneven bursts: it waits here and is shown a few characters per frame
  const typer = useRef({ pending: '', frame: 0 })
  const body = useRef<HTMLDivElement>(null)
  // Follow new text only while the person is at the bottom; scrolling up to read stops it
  const stick = useRef(true)

  const [team, setTeam] = useState<TeamState>({ kind: 'idle' })
  const [teamChoice, setTeamChoice] = useState<TeamProvider | null>(savedTeamProvider)
  // On a machine with the local proxy (yarn dev): the team AI comes first, like the web; the personal key stays one click away
  const [source, setSource] = useState<AiSource>(savedSource)
  const helper = useHelper()
  // On the web the person's own AI is always Claude Code, through the helper. Once picked it stays picked when the
  // helper goes away: the team AI only takes over when they choose it
  const web = helper.web
  const all = state.kind === 'ok' ? state.status : null
  const teamStatus = team.kind === 'ok' ? team.status : null
  const teamProviders = teamStatus?.allowed ? teamStatus.providers : []
  const picked = pickAi({
    web, source, chosen, teamChoice, talk: items.length ? memory.ai : null, localDown: state.kind === 'unavailable',
    team: teamStatus ? teamProviders.map(p => p.id) : null, connected: all && AI_PROVIDERS.filter(p => all[p].connected),
  })
  const teamMode = picked.side === 'team'
  const claudeSide = web && !teamMode

  // Only the newest check counts: an older one that answers late must not overwrite it
  const checkSeq = useRef(0)
  const refresh = useCallback(() => {
    const seq = ++checkSeq.current
    const checkTeam = () => {
      setTeam(t => (t.kind === 'ok' ? t : { kind: 'checking' }))
      fetchTeamStatus().then(status => { if (seq === checkSeq.current) setTeam({ kind: 'ok', status }) }, (err: unknown) => { if (seq === checkSeq.current) setTeam(t => t.kind === 'ok' ? t : { kind: 'error', message: err instanceof Error ? err.message : 'Không gọi được AI của team.' }) })
    }
    // The team AI is asked for everywhere: the web has nothing else, and yarn dev shows it first when it is on
    checkTeam()
    const local = fetchAiStatus().then(status => { if (seq === checkSeq.current) setState({ kind: 'ok', status }) }, (e: unknown) => {
      if (seq !== checkSeq.current) return
      setState({ kind: 'unavailable', message: e instanceof Error ? e.message : 'Không gọi được proxy AI.' })
    })
    fetchStatus().then(setCli, () => setCli(null))
    return local
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  // Opened from a "Tích hợp AI" hint: the setup sentence waits in the box, ready to send
  useEffect(() => {
    if (!panel.draft || !panel.nonce) return
    // Only an AI on this machine can set up Webadmin
    if (web && helper.link === 'ready' && panel.draft === SETUP_SENTENCE) switchSide('claude')
    setDraft(panel.draft); setSettings(false)
  }, [panel.draft, panel.nonce])
  // Connected, connected again or disconnected: look at the machine again
  useEffect(() => {
    if (!helper.epoch) return
    setState(st => (st.kind === 'ok' ? st : { kind: 'checking' }))
    void refresh()
  }, [helper.epoch, refresh])
  useEffect(() => {
    if (!panel.open) return
    void refresh()
    const t = setTimeout(() => (input.current ?? aside.current)?.focus(), 200)
    return () => clearTimeout(t)
  }, [panel.open, refresh])
  // A click outside the panel closes it. The chat stays, and an answer being written keeps going.
  // Not counted as outside: the AI button (it toggles by itself) and anything that opens the panel (the Tích hợp AI hint).
  useEffect(() => {
    if (!panel.open) return
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const target = e.target as Element | null
      if (!target || aside.current?.contains(target) || target.closest('.navbar-ai-btn, .ai-hint-go, .ai-dialog')) return
      closeAiPanel()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [panel.open])
  // ⌘J / Ctrl+J opens and closes the panel from any page
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); toggleAiPanel() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => { memory.items = items }, [items])
  useEffect(() => () => abort.current?.abort(), [])
  // Seconds since the question was sent, so a long step does not look stuck
  useEffect(() => {
    if (!busy) return
    setSeconds(0)
    const started = Date.now()
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [busy])

  const patch = (fn: (list: Item[]) => Item[]) => setItems(list => fn(list))

  /** again: the same question after an error; its bubble is already there and the error line goes away. */
  const appendText = (txt: string) => patch(list => {
    const last = list[list.length - 1]
    return last?.kind === 'ai' ? [...list.slice(0, -1), { ...last, text: last.text + txt }] : [...list, { kind: 'ai', text: txt }]
  })
  const pump = () => {
    const tw = typer.current
    tw.frame = 0
    if (!tw.pending) return
    const chunk = takeChunk(tw.pending)
    tw.pending = tw.pending.slice(chunk.length)
    appendText(chunk)
    if (tw.pending) tw.frame = requestAnimationFrame(pump)
  }
  /** Show everything still waiting at once: before a tool step or an error, so the order stays right. */
  const flushText = () => {
    const tw = typer.current
    if (tw.frame) cancelAnimationFrame(tw.frame)
    tw.frame = 0
    if (tw.pending) { appendText(tw.pending); tw.pending = '' }
  }
  useEffect(() => () => cancelAnimationFrame(typer.current.frame), [])

  useLayoutEffect(() => {
    const el = body.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items, busy])

  const send = async (text: string, again = false) => {
    const t = text.trim()
    if (!t || busy || trouble || (teamMode && !teamActive)) return
    const ai: ChatAi = teamMode && teamActive ? `team:${teamActive}` : `own:${active}`
    let before = items
    if (items.length && !sameAi(memory.ai, ai)) {
      newChat()
      before = [{ kind: 'note', text: `Cuộc trò chuyện mới với ${name}. Nội dung cũ không gửi sang đây.` }]
      setItems(before)
      again = false
    }
    memory.ai = ai
    if (!again) setDraft('')
    setBusy(true)
    stick.current = true
    patch(list => (again ? list.filter(i => !(i.kind === 'error' && i.retry === t)) : [...list, { kind: 'me', text: t }]))
    const controller = new AbortController()
    abort.current = controller
    let thought = ''
    let failed = false
    const onEvent = (e: ChatEvent) => {
      if (e.type === 'text') {
        setPhase('Đang viết câu trả lời')
        typer.current.pending += e.text
        if (!typer.current.frame) typer.current.frame = requestAnimationFrame(pump)
        return
      }
      if (e.type !== 'thinking' && e.type !== 'status' && e.type !== 'sim' && e.type !== 'done') flushText()
      if (e.type === 'thinking') {
        // Only a short title shows; the reasoning itself stays out of the chat
        thought += e.text
        setPhase(thoughtTitle(thought))
      }
      else if (e.type === 'status') { thought = ''; setPhase(e.text) }
      else if (e.type === 'sim') setSim(e.state)
      else if (e.type === 'tool') patch(list => [...list, { kind: 'tool', id: e.id, label: e.label, title: e.title, brief: e.brief, progress: '', state: 'run', summary: '' }])
      else if (e.type === 'tool_progress') patch(list => list.map(i => (i.kind === 'tool' && i.id === e.id ? { ...i, progress: e.text } : i)))
      else if (e.type === 'tool_done') patch(list => list.map(i => (i.kind === 'tool' && i.id === e.id ? { ...i, state: e.ok ? 'ok' : 'fail', summary: e.summary } : i)))
      else if (e.type === 'permission') patch(list => [...list, { kind: 'ask', id: e.id, title: e.title, detail: e.detail, state: 'open' }])
      else if (e.type === 'permission_terminal') patch(list => list.map(i => (i.kind === 'ask' && i.id === e.id ? { ...i, state: 'terminal', command: e.command } : i)))
      else if (e.type === 'permission_done') patch(list => list.map(i => (i.kind === 'ask' && i.id === e.id ? { ...i, state: e.allowed ? 'allowed' : 'denied', refusal: e.terminal } : i)))
      else if (e.type === 'error') patch(list => [...list, { kind: 'error', text: e.message, ...(e.retry ? { retry: t } : {}) }])
      else if (e.type === 'done') setState(s => (s.kind === 'ok' ? { kind: 'ok', status: { ...s.status, [active]: { ...s.status[active], todayUsd: e.todayUsd, todayTurns: e.todayTurns, todayTokens: e.todayTokens } } } : s))
    }
    try {
      // App Hub's own text for this question: it goes along once, and is not part of the conversation
      setPhase('Đang tìm tài liệu')
      const provider = teamMode && teamActive ? teamActive : active
      const asked = before.filter((i): i is Extract<Item, { kind: 'me' }> => i.kind === 'me')
      const material = await findMaterial({ question: t, previous: (again ? asked.slice(0, -1) : asked).pop()?.text, pathname, can, provider })
      if (controller.signal.aborted) return
      setPhase('')
      if (teamMode && teamActive) {
        // The server keeps nothing: send the conversation so far (text only), with this question last
        // Questions that got no answer (an error) are left out, so a retried question is not sent twice
        const said = before.filter((i): i is Extract<Item, { kind: 'me' | 'ai' }> => i.kind === 'me' || i.kind === 'ai')
        const history: TeamTurn[] = said.filter((i, n) => i.kind === 'ai' || said[n + 1]?.kind === 'ai')
          .map(i => ({ role: i.kind === 'me' ? 'user' : 'assistant', text: i.text }))
        await streamTeamChat(teamActive, [...history, { role: 'user', text: t }], where, onEvent, controller.signal, material)
      }
      else await streamChat(active, memory.chatId, t, share, simMode, where, onEvent, controller.signal, material)
    } catch (e) {
      failed = true
      flushText()
      // The connection card under the chat says what is wrong; here only that this question has no full answer
      const cut = web && e instanceof AiError && isLinkCode(e.code)
      if (!controller.signal.aborted) {
        patch(list => [
          ...(cut ? list.map((i): Item => (i.kind === 'tool' && i.state === 'run' ? { ...i, state: 'fail', summary: 'Bị ngắt' } : settleAsk(i, 'cut'))) : list),
          { kind: 'error', text: cut ? 'Câu này chưa trả lời xong: mất kết nối với máy của bạn.' : e instanceof Error ? e.message : 'Lỗi khung chat.', retry: t },
        ])
      }
    } finally {
      flushText()
      // Stopped before an answer to a question about the machine: it can no longer be answered
      patch(list => (list.some(i => settleAsk(i, 'stopped') !== i) ? list.map(i => settleAsk(i, 'stopped')) : list))
      setBusy(false)
      setPhase('')
      abort.current = null
      // Claude Code: also its model and sign-in, which a turn can change. Failed: the AI may have been switched off
      if (failed || (!teamMode && active === 'claude_code')) void refresh()
      else fetchStatus().then(setCli, () => undefined)
    }
  }

  const answer = (id: string, allow: boolean) => {
    // Allowed only once the machine says so: through the helper the Terminal asks too
    patch(list => list.map(i => (i.kind === 'ask' && i.id === id && i.state === 'open' ? { ...i, state: allow ? 'sent' : 'denied' } : i)))
    answerPermission(id, allow).catch(e => patch(list => [...list, { kind: 'error', text: e instanceof AiError && isLinkCode(e.code) ? e.message : 'Yêu cầu đã hết hạn.' }]))
  }

  const newChat = () => {
    abort.current?.abort()
    cancelAnimationFrame(typer.current.frame)
    typer.current = { pending: '', frame: 0 }
    if (!web || claudeSide) resetChat(memory.chatId).catch(() => undefined)
    Object.assign(memory, newTalk())
    setItems([])
  }

  /** Web: to the team AI or to Claude Code. Each keeps its own conversation; nothing goes from one to the other. */
  const switchSide = (to: 'team' | 'claude') => {
    if ((to === 'claude') === claudeSide) return
    abort.current?.abort()
    cancelAnimationFrame(typer.current.frame)
    typer.current = { pending: '', frame: 0 }
    const next = memory.parked ?? newTalk()
    memory.parked = { chatId: memory.chatId, items: items.map(i => settleAsk(i, 'stopped')), ai: memory.ai }
    memory.chatId = next.chatId
    memory.ai = next.ai
    setItems(next.items)
    const local = to === 'claude'
    setSource(local ? 'local' : 'team'); saveSource(local ? 'local' : 'team')
    if (local) { setChosen('claude_code'); saveProvider('claude_code') }
  }

  const disconnect = async () => {
    if (active === 'claude_code') return
    await deleteApiKey(active).catch(() => undefined)
    setConfirmDelete(false)
    newChat()
    refresh()
  }

  const copySentence = () => {
    navigator.clipboard?.writeText(SETUP_SENTENCE).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => undefined)
  }

  const active = picked.own
  const status = all ? all[active] : null
  const progress = busy ? [...items].reverse().find((i): i is Extract<Item, { kind: 'tool' }> => i.kind === 'tool' && i.state === 'run')?.progress ?? '' : ''
  // yarn dev with both: the gear can switch between the team AI and the personal key
  const canSwitch = !web && state.kind === 'ok' && teamProviders.length > 0
  const teamActive = picked.team
  const linked = web && helper.link === 'ready'
  const toTeam = teamActive ? () => { switchSide('team'); setSettings(false) } : undefined
  // What stops Claude Code from answering on the web; the conversation stays on screen above it
  const others = [
    ...teamProviders.filter(p => !teamMode || p.id !== teamActive).map(p => ({ name: p.name, use: () => pickTeam(p.id) })),
    ...(canSwitch && teamMode ? [{ name: 'AI của riêng bạn', use: () => useOwnKey() }] : []),
  ]
  const off = teamMode ? picked.off : null
  const trouble = off && teamStatus?.allowed && teamProviders.length
    ? <AiOff title={`${TEAM_PROVIDER_NAME[off]} không còn bật cho team`} text="Chọn AI khác để hỏi tiếp." keptChat={items.length > 0} others={others} onRetry={refresh} />
    : !web && !teamMode && state.kind === 'unavailable' ? <AiOff title={`Chưa gọi được ${providerName(active)}`} text={state.message} keptChat={items.length > 0} others={others} onRetry={refresh} />
    : !claudeSide || state.kind === 'checking' ? null
    : !linked ? <LinkTrouble link={helper.link} from="panel" keptChat={items.length > 0} onTeam={toTeam} />
      : !all ? <p className="notice notice-warning hp-text" role="alert">{state.kind === 'unavailable' ? state.message : ''} <button type="button" className="btn btn-outline btn-sm" onClick={() => void refresh()}>Thử lại</button></p>
        : !status?.connected ? <ClaudeTrouble installed={all.claudeCode.installed} onRetry={refresh} onTeam={toTeam} /> : null
  const name = teamMode ? (teamActive ?? off ? TEAM_PROVIDER_NAME[(teamActive ?? off)!] : 'AI') : providerName(active)
  // In debug mode the card follows the pretend state, not the real CLI
  const shown = sim ?? cli
  const cliReady = !!shown?.installed && shown.loggedIn && !shown.expired

  // The top-bar button: a dot when an AI is connected, a glow when Webadmin still needs setting up (real CLI, not the pretend one)
  const realReady = !!cli?.installed && cli.loggedIn && !cli.expired
  useEffect(() => {
    setAiFlags({ connected: claudeSide ? linked && !!status?.connected : !!status?.connected || !!teamActive, needsSetup: state.kind === 'ok' && cli !== undefined && !realReady && (!web || (claudeSide && linked)) })
  }, [status?.connected, teamActive, state.kind, cli, realReady, web, claudeSide, linked])

  const pickTeam = (p: TeamProvider) => {
    if (claudeSide) {
      // Back to the team AI's own conversation; another team AI than last time starts a new one
      if (memory.parked && !sameAi(memory.parked.ai, `team:${p}`)) memory.parked = null
      switchSide('team'); setTeamChoice(p); saveTeamProvider(p); setSettings(false)
      return
    }
    if (p !== teamActive || !teamMode) { newChat(); setTeamChoice(p); saveTeamProvider(p) }
    if (!teamMode) { setSource('team'); saveSource('team') }
    setSettings(false)
  }
  const useOwnKey = () => {
    newChat(); setSource('local'); saveSource('local')
    if (chosen === 'claude_code') { setChosen(null); saveProvider(null) }
  }
  const useClaudeCode = () => {
    newChat()
    setSource('local'); saveSource('local')
    setChosen('claude_code'); saveProvider('claude_code')
    setSettings(false)
  }

  /** Web, from the connected card: ask Claude Code to set up Webadmin. */
  const askWebadmin = () => {
    setSettings(false)
    if (claudeSide) { void send(SETUP_SENTENCE); return }
    switchSide('claude'); setDraft(SETUP_SENTENCE)
  }
  const unpair = () => {
    // Their own click: without the helper only the team AI is left
    switchSide('team')
    void unpairHelper()
  }
  const onPaired = () => {
    if (panel.helperDialog !== 'panel') return
    // A chat that waited for the connection goes on; otherwise show what the machine has
    setSettings(!(claudeSide && items.length))
    switchSide('claude')
    setTimeout(() => aside.current?.focus(), 0)
  }

  const changeSim = (mode: WebadminSim | null) => {
    newChat()
    memory.sim = mode
    setSimMode(mode)
    setSim(mode ? simStart(mode) : null)
  }

  const pick = (p: KeyProvider) => {
    if (!all?.[p].connected) { setConnecting(p); return }
    if (p !== active || teamMode) { newChat(); setChosen(p); saveProvider(p) }
    setSource('local'); saveSource('local')
  }

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => setWidth(clampWidth(window.innerWidth - ev.clientX))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      setWidth(w => { saveWidth(w); return w })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const nudgeWidth = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? 40 : e.key === 'ArrowRight' ? -40 : 0
    if (!step) return
    e.preventDefault()
    setWidth(w => { const next = clampWidth(w + step); saveWidth(next); return next })
  }

  const chatReady = (claudeSide ? state.kind !== 'checking' || items.length > 0 : teamMode ? !!teamActive || !!trouble : !!status?.connected || !!trouble) && !settings

  const invite = linked
    ? <HelperConnected status={all} cli={cli} inUse={claudeSide} busy={busy} onChat={() => { switchSide('claude'); setSettings(false) }} onWebadmin={askWebadmin} onRecheck={refresh} onUnpair={unpair} />
    : helper.link === 'none' || helper.link === 'code' || helper.link === 'unknown' ? <HelperInvite /> : <LinkTrouble link={helper.link} from="panel" />

  return (
    <>
    <aside id="ai-panel" ref={aside} tabIndex={-1} className={`ai-panel${panel.open ? ' is-open' : ''}`} style={{ '--ai-panel-w': `${width}px` } as React.CSSProperties}
      aria-label="Trợ lý AI" aria-hidden={!panel.open} onKeyDown={e => { if (e.key === 'Escape' && !connecting) closeAiPanel() }}>
      <div className="ai-panel-resize" role="separator" aria-orientation="vertical" aria-label="Kéo để đổi độ rộng khung AI" aria-valuenow={width} aria-valuemin={MIN_W} aria-valuemax={maxWidth()}
        tabIndex={0} onPointerDown={startResize} onKeyDown={nudgeWidth} onDoubleClick={() => { setWidth(defaultWidth()); try { localStorage.removeItem(WIDTH_KEY) } catch { /* nothing saved */ } }} title="Kéo để đổi độ rộng · bấm đúp để về mặc định" />

      <header className="ai-panel-head">
        {teamMode && teamActive ? <TeamLogo p={teamActive} /> : claudeSide || (!teamMode && status?.connected) ? <Logo p={active} /> : <span className="ai-logo ai-logo-off" aria-hidden="true"><Icon name="sparkle" size={15} /></span>}
        <b className="ai-grow">Trợ lý AI</b>
        {claudeSide && trouble ? <span className="ai-chip ai-chip-warn">{linked ? 'Chưa sẵn sàng' : linkText(helper.link).chip}</span>
          : teamMode ? teamActive && <span className="ai-chip ai-chip-ok">{name} · team cấp</span> : status?.connected && <span className="ai-chip ai-chip-ok">{name} · {active === 'claude_code' ? 'máy của bạn' : 'key của bạn'}</span>}
        {(web || !teamMode || teamProviders.length > 1 || canSwitch) && <button type="button" className={`ai-icon-btn${settings ? ' is-on' : ''}`} aria-pressed={settings} aria-label="Cài đặt AI" title="Cài đặt AI" onClick={() => setSettings(v => !v)}><Icon name="settings" size={16} /></button>}
        <button type="button" className="ai-icon-btn" aria-label="Đóng khung AI" title="Đóng (Esc)" onClick={closeAiPanel}><Icon name="close" size={16} /></button>
      </header>

      {chatReady && (
        <div className="ai-panel-ctx">
          <Icon name="sparkle" size={13} />
          <span className="ai-grow">Đang ở: {where}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={newChat} disabled={!items.length && !busy}>Cuộc trò chuyện mới</button>
        </div>
      )}

      {state.kind === 'checking' && !settings && !chatReady && !(web && teamMode) && <p className="fl-muted ai-panel-pad">Đang kiểm tra…</p>}
      {state.kind === 'unavailable' && !teamMode && !web && settings && <p className="notice notice-warning ai-panel-pad" role="alert">{state.message}</p>}

      {web && settings && (
        <div className="ai-panel-scroll ai-settings">
          {teamProviders.length > 0 && <b className="ai-settings-title">Cài đặt AI</b>}
          {teamProviders.map(p => {
            const on = teamMode && p.id === teamActive
            return (
              <button key={p.id} type="button" className={`panel ai-card ai-team-pick${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => pickTeam(p.id)}>
                <span className="ai-card-head"><TeamLogo p={p.id} /><span><b>AI của team · {p.name}</b><span className="fl-muted hp-sub">{on ? 'Đang dùng, không cần cài gì' : 'Không cần cài gì'}</span></span></span>
              </button>
            )
          })}
          {invite}
          {linked && (
            <section className="panel ai-card">
              <label className="ai-toggle">
                <input type="checkbox" checked={share} onChange={e => { setShare(e.target.checked); saveShareUserText(e.target.checked) }} />
                <span><b>Cho Claude Code đọc nội dung người dùng viết</b><small className="fl-muted">Đã che số điện thoại, token… Tắt thì AI chỉ thấy con số, mã lỗi, luồng màn hình. Ảnh chụp và file log thô không bao giờ gửi.</small></span>
              </label>
            </section>
          )}
          {teamProviders.length > 0 && <p className="fl-muted ai-note">Mỗi bên có cuộc trò chuyện riêng: đổi AI không gửi nội dung sang bên kia.</p>}
        </div>
      )}

      {teamMode && !settings && team.kind === 'checking' && <p className="fl-muted ai-panel-pad">Đang kiểm tra quyền dùng AI…</p>}
      {teamMode && !(web && settings) && team.kind === 'error' && <p className="notice notice-warning ai-panel-pad" role="alert">{team.message}</p>}
      {web && teamMode && !settings && team.kind === 'error' && <div className="ai-panel-scroll ai-settings">{invite}</div>}
      {teamMode && !(web && settings) && teamStatus && !teamStatus.allowed && (
        <section className="ai-empty ai-panel-scroll">
          <span className="ai-logo ai-logo-off ai-logo-big" aria-hidden="true"><Icon name="lock" size={22} /></span>
          <h2>{teamStatus.reason === 'not_signed_in' ? 'Phiên đăng nhập đã hết' : 'Chưa có AI nào được bật cho bạn'}</h2>
          <p className="fl-muted">{teamStatus.reason === 'not_signed_in'
            ? 'Tải lại trang để đăng nhập App Hub, rồi mở lại Trợ lý AI.'
            : 'AI của team chỉ dành cho người có quyền Manager ở Miniapp. Nhờ owner hoặc admin App Hub cấp quyền ở trang Thành viên & quyền.'}</p>
          {web && teamStatus.reason !== 'not_signed_in' && <><p className="fl-muted ai-note">hoặc dùng AI của riêng bạn</p><div className="ai-empty-card hp-stack">{invite}</div></>}
        </section>
      )}
      {teamMode && !(web && settings) && teamStatus?.allowed && !teamProviders.length && (
        <section className="ai-empty ai-panel-scroll">
          <Icon name="bot" size={28} />
          <h2>Chưa bật AI nào</h2>
          <p className="fl-muted">Server chưa có key AI của team. Người quản lý App Hub thêm key trong Vercel (biến môi trường), rồi deploy lại.</p>
          {web && <><p className="fl-muted ai-note">hoặc dùng AI của riêng bạn</p><div className="ai-empty-card hp-stack">{invite}</div></>}
        </section>
      )}
      {!web && teamMode && settings && (teamProviders.length > 1 || canSwitch) && (
        <div className="ai-panel-scroll ai-settings">
          <b className="ai-settings-title">Chọn AI của team</b>
          {teamProviders.map(p => (
            <button key={p.id} type="button" className={`panel ai-card ai-team-pick${p.id === teamActive ? ' is-on' : ''}`} aria-pressed={p.id === teamActive} onClick={() => pickTeam(p.id)}>
              <span className="ai-card-head"><TeamLogo p={p.id} /><span><b>{p.name}</b><span className="fl-muted"> · {p.model}</span></span></span>
            </button>
          ))}
          {canSwitch && (
            <button type="button" className="panel ai-card ai-team-pick" onClick={useOwnKey}>
              <span className="ai-card-head"><span className="ai-logo ai-logo-off" aria-hidden="true"><Icon name="settings" size={15} /></span><span><b>Key cá nhân trên máy</b><span className="fl-muted"> · đọc được Webadmin</span></span></span>
            </button>
          )}
          {all && <ClaudeCodeCard status={all} active={false} onUse={useClaudeCode} onRecheck={refresh} />}
          <p className="fl-muted ai-note">Đổi AI sẽ bắt đầu cuộc trò chuyện mới.</p>
        </div>
      )}

      {all && !web && !teamMode && !status?.connected && !settings && (
        <section className="ai-empty ai-panel-scroll">
          <Icon name="bot" size={28} />
          <h2>{chosen && chosen !== 'claude_code' ? `Chưa kết nối ${providerName(chosen)}` : 'Chưa kết nối AI nào'}</h2>
          <p className="fl-muted">Kết nối một AI bằng API key của bạn để hỏi về App Hub, Cornerstone, đo hiệu năng, feedback ngay tại đây.</p>
          <AiMenu status={all} onPick={pick} label="Chọn AI" />
          <p className="fl-muted ai-note">hoặc</p>
          <div className="ai-empty-card"><ClaudeCodeCard status={all} active={false} onUse={useClaudeCode} onRecheck={refresh} /></div>
          {draft && <p className="fl-muted ai-note">Kết nối xong, câu "{draft}" đã chờ sẵn trong ô chat.</p>}
        </section>
      )}

      {all && !web && settings && !teamMode && (
        <div className="ai-panel-scroll ai-settings">
          <b className="ai-settings-title">Cài đặt AI</b>
          {canSwitch && teamActive && (
            <button type="button" className="panel ai-card ai-team-pick" onClick={() => pickTeam(teamActive)}>
              <span className="ai-card-head"><TeamLogo p={teamActive} /><span><b>Dùng AI của team</b><span className="fl-muted"> · {TEAM_PROVIDER_NAME[teamActive]}, không cần key riêng</span></span></span>
            </button>
          )}
          {status?.connected && active !== 'claude_code' ? (
            <section className="panel ai-card">
              <div className="ai-card-head">
                <Logo p={active} />
                <div><b>{name} · API key của bạn</b><div className="fl-muted">Key …{status.keyTail} · {status.model}</div></div>
                <AiMenu status={all} onPick={pick} label="Đổi AI" />
              </div>
              <dl className="ai-stats">
                <div><dt>Hôm nay</dt><dd>{status.todayTurns} lượt hỏi</dd></div>
                {PROVIDER_INFO[active].showsCost
                  ? <div><dt>Ước tính chi phí</dt><dd>≈ {usd(status.todayUsd)}</dd></div>
                  : <div><dt>Token đã dùng</dt><dd>{status.todayTokens.toLocaleString('vi-VN')}</dd></div>}
              </dl>
              <div className="ai-actions">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setConnecting(active)}>Đổi key</button>
                <a className="btn btn-outline btn-sm" href={PROVIDER_INFO[active].usageUrl} target="_blank" rel="noopener noreferrer">{PROVIDER_INFO[active].usageLabel} <Icon name="external" size={13} /></a>
                {!confirmDelete
                  ? <button type="button" className="btn btn-ghost btn-sm ai-danger" onClick={() => setConfirmDelete(true)}>Ngắt và xoá key</button>
                  : <span className="ai-confirm">Xoá key khỏi máy này? <button type="button" className="btn btn-sm ai-danger-solid" onClick={disconnect}>Xoá</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>Huỷ</button></span>}
              </div>
              <p className="fl-muted ai-note">{PROVIDER_INFO[active].cardNote}</p>
            </section>
          ) : (
            <section className="panel ai-card">
              <div className="ai-card-head"><span className="ai-logo ai-logo-off" aria-hidden="true"><Icon name="sparkle" size={15} /></span><div><b>{active === 'claude_code' ? 'Dùng API key của bạn' : 'Chưa kết nối AI nào'}</b></div><AiMenu status={all} onPick={pick} label="Chọn AI" /></div>
            </section>
          )}
          <ClaudeCodeCard status={all} active={active === 'claude_code' && !!status?.connected} onUse={useClaudeCode} onRecheck={refresh} />

          <section className={`panel ai-card${cliReady ? '' : ' ai-card-focus'}`}>
            <div className="ai-card-head">
              <span className={`ai-dot${cliReady ? ' is-ok' : ''}`} aria-hidden="true">{cliReady ? '✓' : '!'}</span>
              <div><b>{cliReady ? 'Webadmin đã tích hợp' : 'Tích hợp Webadmin: chỉ cần 1 câu'}</b>
                <div className="fl-muted">{sim && '(giả lập) '}{shown === undefined ? 'Đang kiểm tra…' : !shown?.installed ? 'Chưa cài Webadmin CLI' : !shown.loggedIn ? 'Chưa đăng nhập Webadmin' : shown.expired ? 'Phiên Webadmin đã hết hạn' : `Đã đăng nhập · ${shown.env ?? ''}`}</div></div>
            </div>
            {!cliReady && (
              <>
                <pre className="ai-sentence">{SETUP_SENTENCE}</pre>
                <div className="ai-actions">
                  <button type="button" className="btn btn-outline btn-sm" onClick={copySentence}>{copied ? 'Đã chép' : 'Chép'}</button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy || !status?.connected} onClick={() => { setSettings(false); send(SETUP_SENTENCE) }}>Gửi vào chat →</button>
                </div>
                <p className="fl-muted ai-note">AI tự kiểm tra, cài CLI, mở trang đăng nhập SSO. Việc nào chạy lệnh trên máy, AI hỏi bạn Cho phép trước.</p>
              </>
            )}
            {import.meta.env.DEV && (
              <label className="ai-sim">
                <span>Debug · giả lập</span>
                <select value={simMode ?? ''} onChange={e => changeSim((e.target.value || null) as WebadminSim | null)} disabled={busy}>
                  <option value="">Tắt (dùng Webadmin thật)</option>
                  {WEBADMIN_SIMS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
            )}
            {sim && <p className="fl-muted ai-note">Đang giả lập: AI thấy Webadmin như chưa thiết lập. Bấm Cho phép cũng không chạy lệnh thật. Xong bước thiết lập, AI đọc dữ liệu thật.</p>}
          </section>

          <section className="panel ai-card">
            <label className="ai-toggle">
              <input type="checkbox" checked={share} onChange={e => { setShare(e.target.checked); saveShareUserText(e.target.checked) }} />
              <span><b>Cho AI đọc nội dung người dùng viết</b><small className="fl-muted">Đã che số điện thoại, token… Tắt thì AI chỉ thấy con số, mã lỗi, luồng màn hình. Ảnh chụp và file log thô không bao giờ gửi.</small></span>
            </label>
          </section>
          {status?.connected && <button type="button" className="btn btn-outline btn-sm ai-settings-back" onClick={() => setSettings(false)}>← Quay lại chat</button>}
        </div>
      )}

      {chatReady && (
        <>
          <div className="ai-chat-body ai-panel-scroll" aria-live="polite" ref={body}
            onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
            {!items.length && !trouble && (teamMode || shown !== undefined) && (
              <div className="ai-chat-empty">
                {teamMode && isUnder(pathname, '/miniapp') && <p className="fl-muted ai-note">AI của team chưa đọc được dữ liệu Webadmin (feedback, log). Dán nội dung vào chat để AI phân tích.</p>}
                <p className="fl-muted">Thử hỏi:</p>
                {suggestions(pathname, { webadmin: !teamMode && cliReady, userText: share, docs: mayReadDocs(teamMode && teamActive ? teamActive : active), can: id => !!findModuleDef(id)?.basePath && can(id, 'view') }).map(q => (
                  <button key={q} type="button" className="ai-suggest" onClick={() => send(q)} disabled={busy}>{q}</button>
                ))}
              </div>
            )}
            {items.map((item, i) => {
              if (item.kind === 'tool') {
                // One line per run of steps: drawn at its first step, skipped for the rest
                if (items[i - 1]?.kind === 'tool') return null
                let end = i
                while (items[end + 1]?.kind === 'tool') end++
                const steps = items.slice(i, end + 1) as Array<Extract<Item, { kind: 'tool' }>>
                return <StepGroup key={i} steps={steps} live={busy && end === items.length - 1} />
              }
              if (item.kind === 'note') return <p key={i} className="fl-muted ai-note">{item.text}</p>
              if (item.kind === 'me') return <div key={i} className="ai-msg-me">{item.text}</div>
              if (item.kind === 'ai') return <AiText key={i} text={item.text} live={busy && i === items.length - 1} />
              if (item.kind === 'error') return (
                <div key={i} className="ai-msg-error" role="alert">
                  <span>{item.text}</span>
                  {item.retry && i === items.length - 1 && !trouble && <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => send(item.retry!, true)}>Thử lại</button>}
                </div>
              )
              return <AskCard key={i} item={item} onAnswer={allow => answer(item.id, allow)} />
            })}
            {busy && <p className="ai-thinking" role="status"><span className="ai-pulse" aria-hidden="true" />{name} · {phase || 'Đang bắt đầu'}{progress ? ` · ${progress}` : ''}… <span className="fl-muted">{seconds}s</span></p>}
            {!busy && trouble}
          </div>
          {!teamMode && !trouble && !cliReady && !busy && !items.length && draft !== SETUP_SENTENCE && (
            <button type="button" className="ai-panel-setup" onClick={() => setDraft(SETUP_SENTENCE)}>
              <Icon name="sparkle" size={16} /><span><b>Webadmin chưa tích hợp</b><small>Bấm để điền câu thiết lập, rồi Gửi: AI làm giúp bạn.</small></span>
            </button>
          )}
          <form className="ai-chat-foot" onSubmit={e => { e.preventDefault(); send(draft) }}>
            <textarea ref={input} value={draft} rows={2} placeholder={teamMode ? `Hỏi ${name} về App Hub, hoặc dán đoạn log, mô tả lỗi…` : `Hỏi ${name} về App Hub, Cornerstone, feedback…`} aria-label={`Tin nhắn cho ${name}`} disabled={busy || !!trouble}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft) } }} />
            {busy
              ? <button type="button" className="btn btn-outline" onClick={() => abort.current?.abort()}>Dừng</button>
              : <button type="submit" className="btn btn-primary" disabled={!draft.trim() || !!trouble}>Gửi</button>}
          </form>
          {teamMode && teamActive && <p className="fl-muted ai-panel-note">{TEAM_PROVIDER_NOTE[teamActive]}</p>}
        </>
      )}

      {connecting && <ConnectDialog provider={connecting} onClose={() => setConnecting(null)} onConnected={() => { newChat(); setSource('local'); saveSource('local'); setChosen(connecting); saveProvider(connecting); setConnecting(null); setSettings(false); refresh() }} />}
    </aside>
    {/* Outside the panel: pages open it too, while the panel is closed */}
    {panel.helperDialog && <HelperDialog title={panel.helperDialog === 'panel' ? 'Bật Claude Code' : 'Kết nối máy của bạn'} onClose={closeHelperDialog} onPaired={onPaired} />}
    </>
  )
}

function ConnectDialog({ provider, onClose, onConnected }: { provider: KeyProvider, onClose: () => void, onConnected: () => void }) {
  const info = PROVIDER_INFO[provider]
  const ref = useRef<HTMLDialogElement>(null)
  const [opened, setOpened] = useState(false)
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { ref.current?.showModal() }, [])

  const openConsole = () => {
    window.open(info.keysUrl, '_blank', 'noopener,noreferrer')
    setOpened(true)
  }
  const paste = () => {
    navigator.clipboard?.readText().then(t => setKey(t.trim()), () => setError('Trình duyệt không cho đọc clipboard: bấm vào ô rồi Cmd+V.'))
  }
  const save = async () => {
    setSaving(true)
    setError('')
    try {
      await saveApiKey(provider, key)
      setKey('')
      onConnected()
    } catch (e) {
      setError(e instanceof AiError || e instanceof Error ? e.message : 'Không lưu được key.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog ref={ref} className="ai-dialog" aria-labelledby="ai-dialog-title" onClose={onClose} onCancel={onClose}>
      <div className="ai-dialog-head">
        <Logo p={provider} />
        <h2 id="ai-dialog-title">Kết nối {info.name}</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Đóng">✕</button>
      </div>
      <ol className="ai-steps">
        <li className={opened ? 'is-done' : ''}>
          <b>Tạo API key trên {info.keysSite}</b>
          <span className="fl-muted">{info.keyHelp}</span>
          <button type="button" className={`btn btn-sm ${opened ? 'btn-outline' : 'btn-primary'}`} onClick={openConsole}>Mở {info.keysSite} <Icon name="external" size={13} /></button>
        </li>
        <li>
          <b>Quay lại đây, dán key</b>
          <div className="ai-key-row">
            <input type="password" value={key} onChange={e => setKey(e.target.value)} placeholder={info.placeholder} aria-label="API key" autoComplete="off" spellCheck={false} />
            <button type="button" className="btn btn-outline btn-sm" onClick={paste}>Dán</button>
          </div>
          <span className="fl-muted">App Hub thử key ngay, rồi lưu trong Keychain của máy này. Không gửi lên server, không hiện lại.</span>
        </li>
      </ol>
      {error && <p className="ai-msg-error" role="alert">{error}</p>}
      <p className={info.dialogNoteWarn ? 'notice notice-warning ai-note' : 'fl-muted ai-note'}>{info.dialogNote}</p>
      <div className="ai-dialog-foot">
        <button type="button" className="btn btn-ghost" onClick={onClose}>Huỷ</button>
        <button type="button" className="btn btn-primary" disabled={!key.trim() || saving} onClick={save}>{saving ? 'Đang thử key…' : 'Kết nối'}</button>
      </div>
    </dialog>
  )
}
