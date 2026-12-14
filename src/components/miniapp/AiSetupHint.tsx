import Icon from '../Icon'
import { openAiPanel } from '../../lib/ai/panel'
import { SETUP_SENTENCE } from '../../lib/ai/aiRules'

/**
 * Shown wherever a page needs Webadmin and it is not ready: the AI can install the CLI and open the SSO login,
 * so the shortest way is one sentence to the AI. Made to stand out: it is the next step for the person.
 * web: the deployed site, where the AI cannot set up Webadmin: the hint is hidden there.
 */
export default function AiSetupHint({ web = false }: { web?: boolean }) {
  // On the deployed site the AI cannot install anything on the person's machine: nothing to offer here
  if (web) return null
  return (
    <div className="ai-hint">
      <span className="ai-hint-icon" aria-hidden="true"><Icon name="sparkle" size={22} /></span>
      <div className="ai-hint-text">
        <b>Để AI thiết lập Webadmin giúp bạn</b>
        <span>Chỉ 1 bước: mở Trợ lý AI, câu thiết lập đã điền sẵn, bấm Gửi. Việc nào chạy lệnh trên máy, AI hỏi bạn trước.</span>
      </div>
      <button type="button" className="ai-hint-go" onClick={() => openAiPanel({ draft: SETUP_SENTENCE })}>Tích hợp AI <Icon name="arrow" size={15} /></button>
    </div>
  )
}
