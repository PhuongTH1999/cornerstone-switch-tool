import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { setAiFlags } from '../../lib/ai/panel'
import { helperState } from '../../lib/helper/link'
import { FEATURE_NOTE, SETUP_PATH, canSetUp, featureView, foldSetupRow, homeView, recheckSetup, stateLine } from '../../lib/helper/setup'
import { SETUP_FEATURES, SETUP_FEATURE_NAME } from '../../lib/helper/protocol'
import { useHelper } from '../../lib/helper/useHelper'
import { useSetup } from '../../lib/helper/useSetup'
import FeatureStatus from './FeatureStatus'
import '../../styles/setup.scss'

/** "Dev setup" on Home: what this machine can do, each tile opens its card on the setup page. */
export default function SetupRow() {
  const mac = canSetUp()
  const { link } = useHelper()
  const setup = useSetup(mac)
  const navigate = useNavigate()
  const view = homeView(mac, link, setup)
  /** Nothing to do now, or nothing the last time: folded by itself, and opened for this visit only. */
  const settled = view !== 'row'
  const [opened, setOpened] = useState(false)
  const folded = settled ? !opened : setup.folded
  const [rechecking, setRechecking] = useState(false)
  const here = useRef(true)

  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  useEffect(() => { if (!settled) setOpened(false) }, [settled])
  useEffect(() => {
    setAiFlags({ setupShown: view === 'row' && !folded })
    return () => setAiFlags({ setupShown: false })
  }, [view, folded])

  if (view === 'nothing') return null
  const done = view === 'ready'
  const checking = rechecking || setup.checking
  // Without the helper nothing can be checked: the setup page has the command and the code
  const recheck = async () => {
    if (link === 'none') return navigate(SETUP_PATH)
    setRechecking(true)
    await recheckSetup().finally(() => setRechecking(false))
    if (here.current && helperState().link !== 'ready') navigate(SETUP_PATH)
  }
  return (
    <section className="hub-container setup-home" aria-labelledby="setup-home-title">
      <div className={`setup-top${folded ? ' is-folded' : ''}`}>
        <h2 id="setup-home-title">{done && folded ? <><span aria-hidden="true">✅ </span>Dev setup hoàn tất</> : 'Dev setup'}</h2>
        {!(done && folded) && <span id="setup-home-state" className="setup-state">· {stateLine(link, setup)}</span>}
        <div className="setup-acts">
          {!folded && !done && <Link to={`${SETUP_PATH}#setup-all`}>Cài phần còn thiếu</Link>}
          {!folded && <button type="button" className="btn btn-ghost btn-sm" disabled={checking} onClick={() => void recheck()}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}</button>}
          <button type="button" className="btn btn-ghost btn-sm setup-fold" onClick={() => (settled ? setOpened(folded) : foldSetupRow(!folded))} aria-expanded={!folded}
            aria-label={`${folded ? 'Mở rộng' : 'Thu gọn'} Dev setup`} aria-describedby={folded && !done ? 'setup-home-state' : undefined}>{folded ? 'Mở rộng' : 'Thu gọn'}</button>
        </div>
      </div>
      {!folded && <>
        <p className="setup-lead">Kiểm tra các tool cần cho Claude Code, đọc log và profiling app trên máy bạn.</p>
        <ul className="setup-tiles">
          {SETUP_FEATURES.map(id => (
            <li key={id}><Link to={`${SETUP_PATH}#setup-${id}`}><b>{SETUP_FEATURE_NAME[id]}</b><small>{FEATURE_NOTE[id]}</small><FeatureStatus view={featureView(id, link, setup)} /></Link></li>
          ))}
        </ul>
      </>}
    </section>
  )
}
