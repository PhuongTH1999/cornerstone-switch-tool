import Icon from '../Icon'
import { openAiPanel } from '../../lib/ai/panel'
import { SETUP_SENTENCE } from '../../lib/ai/aiRules'

/**
 * Shown wherever a page needs Webadmin and it is not ready: the AI can install the CLI and open the SSO login,
 * so the shortest way is one sentence to the AI. Made to stand out: it is the next step for the person.
 * web: the hosted site, where only a local run works.
 */
export default function AiSetupHint({ web = false }: { web?: boolean }) {
  return (
    <div className="ai-hint">
      <span className="ai-hint-icon" aria-hidden="true"><Icon name="sparkle" size={22} /></span>
      <div className="ai-hint-text">
        <b>Để AI thiết lập Webadmin giúp bạn</b>
        <span>{web
          ? 'Mở App Hub trên máy bạn (yarn dev), bấm Tích hợp AI rồi Gửi: AI tự cài Webadmin CLI và mở trang đăng nhập SSO.'
          : 'Chỉ 1 bước: mở Trợ lý AI, câu thiết lập đã điền sẵn, bấm Gửi. Việc nào chạy lệnh trên máy, AI hỏi bạn trước.'}</span>
      </div>
      <button type="button" className="ai-hint-go" onClick={() => openAiPanel({ draft: SETUP_SENTENCE })}>Tích hợp AI <Icon name="arrow" size={15} /></button>
    </div>
  )
}
