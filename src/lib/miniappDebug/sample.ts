import type { DebugEvent, DebugSession } from './api'

// Made-up session to try the Debug log screen without a device. Shown with a "Dữ liệu mẫu" banner.
const t0 = Date.parse('2026-12-11T03:42:00.000Z')
const at = (ms: number) => new Date(t0 + ms).toISOString()
let id = 0
const ev = (ms: number, type: DebugEvent['type'], name: string, status: string | null, duration: number | null, data: unknown): DebugEvent =>
  ({ id: ++id, at: at(ms), type, name, status, duration_ms: duration, data })

export const SAMPLE_SESSION: DebugSession = {
  code: 'MAU-001',
  label: 'Dữ liệu mẫu',
  client: { appId: 'vn.momo.billelectric', appName: 'Hóa đơn điện', appVersion: '2.4.1', env: 'uat', platform: 'android', osVersion: 14, device: 'Google Pixel 7' },
  event_count: 13,
  created_at: at(0),
  expires_at: at(4 * 3600_000),
}

export const SAMPLE_EVENTS: DebugEvent[] = [
  ev(0, 'hello', 'vn.momo.billelectric', null, null, SAMPLE_SESSION.client),
  ev(4, 'nav', 'Mở mini app → BillHome', null, null, { from: null, to: 'BillHome', params: { source: 'home_shortcut', campaign: null } }),
  ev(120, 'bridge', 'getUserInfo', 'ok', 18, { method: 'getUserInfo', args: {}, result: { userId: '•••', phone: '•••', kycLevel: 2 } }),
  ev(310, 'api', 'GET /bill/v1/providers', '200', 241, { request: { method: 'GET', url: 'https://api.momo.vn/bill/v1/providers?type=electric' }, response: { status: 200, body: { resultCode: 0, items: [{ id: 'EVN_HN', name: 'Điện lực Hà Nội' }, { id: 'EVN_HCM', name: 'Điện lực TP.HCM' }] } } }),
  ev(655, 'render', 'home_banner · 2 widget', null, 96, { refId: 'bill_home_cs', blockId: 'bill_home_cs_block_1', packageVersion: '1.0.4-cns.rc.16.1', widgets: ['banner_carousel', 'promo_strip'] }),
  ev(1020, 'track', 'screen_view', 'sent', null, { event: 'screen_view', props: { screen: 'bill_home', provider_count: 2 } }),
  ev(3441, 'nav', 'BillHome → BillDetail', null, null, { from: 'BillHome', to: 'BillDetail', params: { customerCode: ' PE0123456789 ' } }),
  ev(3512, 'api', 'POST /bill/v1/query', '200', 812, { request: { method: 'POST', url: 'https://api.momo.vn/bill/v1/query', body: { provider: 'EVN_HN', customerCode: ' PE0123456789 ' } }, response: { status: 200, body: { resultCode: 0, bill: { amount: 412000, period: '11/2026', dueDate: '2026-12-15' } } } }),
  ev(4330, 'log', 'customerCode có khoảng trắng ở đầu/cuối', 'warn', null, { level: 'warn', args: ['customerCode có khoảng trắng ở đầu/cuối', ' PE0123456789 '] }),
  ev(6118, 'bridge', 'requestPayment', 'ok', 120, { method: 'requestPayment', args: { amount: 412000, billId: 'PE0123456789' }, result: { confirmed: true } }),
  ev(6240, 'api', 'POST /payment/v2/confirm', '500', 1204, { request: { method: 'POST', url: 'https://api.momo.vn/payment/v2/confirm', body: { billId: 'PE0123456789', amount: 412000, method: 'wallet' } }, response: { status: 500, body: { resultCode: 1006, message: 'Giao dịch đang xử lý, vui lòng thử lại', data: null } } }),
  ev(7446, 'error', "TypeError: Cannot read properties of null (reading 'transId')", 'error', null, { name: 'TypeError', message: "Cannot read properties of null (reading 'transId')", stack: 'at onConfirmSuccess (PaymentScreen.js:88:31)\nat tryCallOne (core.js:37:12)' }),
  ev(7450, 'track', 'payment_failed', 'sent', null, { event: 'payment_failed', props: { resultCode: 1006 } }),
]
