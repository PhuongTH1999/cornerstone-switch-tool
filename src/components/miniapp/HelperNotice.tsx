import { LinkTrouble } from '../ai/HelperCards'
import Icon from '../Icon'
import { openHelperDialog } from '../../lib/ai/panel'
import { useHelper } from '../../lib/helper/useHelper'

/** On the web: the page needs the person's machine (Webadmin runs there) and is not connected to it. */
export default function HelperNotice({ what }: { what: string }) {
  const { link } = useHelper()
  if (link !== 'none' && link !== 'code' && link !== 'unknown') return <div className="hp-page"><LinkTrouble link={link} from="page" /></div>
  return (
    <div className="ai-hint">
      <span className="ai-hint-icon" aria-hidden="true"><Icon name="bolt" size={22} /></span>
      <div className="ai-hint-text">
        <b>Kết nối máy của bạn để {what}</b>
        <span>Chạy 1 lệnh trong Terminal, nhập mã 1 lần. Dữ liệu lấy qua Webadmin CLI, bằng phiên đăng nhập SSO của riêng bạn.</span>
      </div>
      <button type="button" className="ai-hint-go" onClick={() => openHelperDialog('page')}>Kết nối máy <Icon name="arrow" size={15} /></button>
    </div>
  )
}

/** Above a page that was working, when the connection goes away: what is on screen stays. */
export function HelperLost() {
  const { web, link } = useHelper()
  return web && link !== 'ready' ? <HelperNotice what="làm tiếp" /> : null
}
