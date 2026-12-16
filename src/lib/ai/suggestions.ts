/**
 * Three questions to start with, about the page that is open.
 * Only things the AI in use can answer for this person, so each question says what it needs.
 */
export interface Reads {
  /** Webadmin is ready and this AI can use it. */
  webadmin: boolean
  /** The person lets the AI read what users wrote. */
  userText: boolean
  /** This AI may be given the Cornerstone documents. */
  docs: boolean
  can: (moduleId: string) => boolean
}
interface Question { text: string, module?: string, needs?: 'webadmin' | 'userText' | 'docs' }

const TOOLS: Question = { text: 'App Hub có những công cụ gì?' }
const ASK_ACCESS: Question = { text: 'Xin quyền vào một domain thế nào?' }
const HELPER: Question = { text: 'App Hub Helper làm gì trên máy tôi?' }
const MEASURE: Question = { text: 'Đo hiệu năng app trên Android thế nào?', module: 'automation' }
const DEBUG: Question = { text: 'Xem Debug log của mini app thế nào?', module: 'miniapp' }
const TOP_ERRORS: Question = { text: 'Hôm nay team của tôi có lỗi gì nhiều nhất?', module: 'miniapp', needs: 'webadmin' }

const HOME: Question[] = [TOOLS, { text: 'Tích hợp Cornerstone Native bắt đầu từ đâu?', module: 'cornerstone', needs: 'docs' }, TOP_ERRORS, MEASURE, DEBUG, HELPER, ASK_ACCESS]
const ACCESS: Question[] = [ASK_ACCESS, { text: 'Các mức quyền khác nhau thế nào?' }, TOOLS]
/** Best first; what cannot be answered is skipped, and Home's questions fill the rest. */
const PAGES: Array<[path: string, questions: Question[]]> = [
  ['/cornerstone', [
    { text: 'Tích hợp Cornerstone Native vào mini app thế nào?', module: 'cornerstone', needs: 'docs' },
    { text: 'refId và blockId khác nhau thế nào?', module: 'cornerstone', needs: 'docs' },
    { text: 'SDUI là gì, khi nào nên dùng?', module: 'cornerstone', needs: 'docs' },
    { text: 'Flow Tools dùng để làm gì?', module: 'cornerstone' },
    { text: 'Widget không hiện thì kiểm tra ở đâu?', module: 'cornerstone' },
    { text: 'Xem version mới của Cornerstone ở đâu?', module: 'cornerstone' },
  ]],
  ['/automation', [MEASURE, { text: 'Đo trên iPhone cần chuẩn bị gì?', module: 'automation' }, { text: 'Gửi kết quả đo lên App Hub thế nào?', module: 'automation' }]],
  ['/miniapp', [
    TOP_ERRORS,
    { text: 'Tóm tắt feedback người dùng viết hôm nay của app platform', module: 'miniapp', needs: 'userText' },
    { text: 'travel 7 ngày qua có màn nào gắn block của 2 refID?', module: 'miniapp', needs: 'webadmin' },
    { text: 'App platform hôm nay có bao nhiêu feedback?', module: 'miniapp', needs: 'webadmin' },
    { text: 'Giải thích đoạn log lỗi tôi dán vào' },
    DEBUG,
    { text: 'Viết giúp tôi mô tả lỗi để gửi team phụ trách' },
  ]],
  ['/setup', [HELPER, { text: 'Đo app trên iPhone cần cài những gì?', module: 'automation' }, { text: 'Không thấy mã 6 số thì làm sao?' }]],
  ['/members', ACCESS],
  ['/profile', ACCESS],
]

export const isUnder = (pathname: string, base: string): boolean => pathname === base || pathname.startsWith(`${base}/`)

export function suggestions(pathname: string, reads: Reads): string[] {
  const possible = ({ module, needs }: Question): boolean =>
    (!module || reads.can(module)) && (needs === 'userText' ? reads.webadmin && reads.userText : !needs || reads[needs])
  const page = PAGES.find(([base]) => isUnder(pathname, base))?.[1] ?? []
  return [...new Set([...page, ...HOME].filter(possible).map(q => q.text))].slice(0, 3)
}
