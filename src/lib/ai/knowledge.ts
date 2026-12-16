// What the AI can know about App Hub, and which part of it fits a question. Pure: the page text comes in through `Sources`.
// Descriptions come from the modules, the docs and the guides themselves; only pages without any text of their own have
// a few facts here.
import { HELPER_COMMAND, HELPER_SITE, REMOVE_COMMAND, SETUP_FEATURES, setupCommand } from '../helper/protocol'
import { MAX_MATERIAL_CHARS } from './reference'

/**
 * May the Cornerstone documents go to AIs of outside companies that the team has not cleared (MiniMax, Google)?
 * They then get the topic list, page facts and usage guides only. This is the one switch for it.
 */
export const CORNERSTONE_DOCS_FOR_ALL = false
const CLEARED = ['claude', 'claude_code', 'momo']
export const mayReadDocs = (provider: string): boolean => CORNERSTONE_DOCS_FOR_ALL || CLEARED.includes(provider)

export interface Section { title: string, text: string }
export interface Module { id: string, name: string, description: string, tabs: Array<{ to: string, label: string }> }
export interface Sources {
  /** The modules of App Hub with their pages (modules/registry). */
  modules: Module[]
  /** Names of the access levels and hub roles as the pages show them (hubApi). */
  levels: Record<'none' | 'view' | 'edit' | 'manage', string>
  roles: Record<'owner' | 'admin', string>
  /** A file under /docs; null when it cannot be read. */
  doc: (file: string) => Promise<string | null>
  /** lib/automation/setupGuide, when this build has it. */
  guide: () => Promise<unknown>
  /** README of App Hub Helper. */
  helper: () => Promise<string | null>
}

interface Topic {
  id: string
  title: string
  /** Page to send people to. */
  path: string
  /** Module whose access is needed; null: everyone signed in. */
  module: string | null
  /** Words people use for it, Vietnamese and English. Longer ones count more. */
  words: string[]
  /** A Cornerstone document: see CORNERSTONE_DOCS_FOR_ALL. */
  doc?: string
  facts?: string[] | ((s: Sources) => string[])
  more?: (s: Sources) => Promise<Section[]>
}

// ---------- Text of the sources ----------
/** Addresses inside the company are of no use in an answer and need not leave it. */
const INTERNAL_HOST = String.raw`https?:\/\/[^\s)\]"'<>]*(?:mservice\.(?:com\.vn|io)|momocdn\.net|on\.aws)[^\s)\]"'<>]*`
const withoutAddresses = (text: string): string => text
  .replace(new RegExp(String.raw`\[([^\]]*)\]\(${INTERNAL_HOST}\)`, 'gi'), '$1')
  .replace(new RegExp(INTERNAL_HOST, 'gi'), '(địa chỉ nội bộ, xem trong Docs)')

/** Sections of a document by its headings. Left out: the list of people to contact, and JSON only made to draw examples. */
export function docSections(markdown: string): Section[] {
  const sections: Section[] = []
  let title = ''
  let lines: string[] = []
  let fence = ''
  const end = () => {
    const text = lines.join('\n').trim()
    if (text && !/^liên hệ$/i.test(title)) sections.push({ title, text })
    lines = []
  }
  for (const line of withoutAddresses(markdown.replace(/```sdui[\s\S]*?```/g, '')).split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    if (mark) fence = fence ? (fence === mark ? '' : fence) : mark
    const heading = fence ? null : /^#{1,3} (.+)$/.exec(line)
    if (heading) { end(); title = heading[1].trim() } else if (line.trim() !== '---') lines.push(line)
  }
  end()
  // Links between documents are written for the old address
  return sections.map(s => ({ title: s.title, text: s.text.replace(/\]\(\/docs(?=[?)#])/g, '](/cornerstone/docs') }))
}

type Loose = Record<string, unknown>
const list = (v: unknown): Loose[] => (Array.isArray(v) ? v.filter((x): x is Loose => !!x && typeof x === 'object') : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const commandsOf = (v: unknown): string => list(v).map(c => `${str(c.title)}:\n\`\`\`\n${str(c.command)}\n\`\`\``).join('\n')

/** The measuring guide as text. Read loosely: the page may change its shape before this does. */
export function guideSections(module: unknown, platform: 'android' | 'ios'): Section[] {
  const m = (module ?? {}) as Loose
  const guide = ((m.setupGuide ?? {}) as Loose)[platform] as Loose | undefined
  const sections = list(guide?.sections).map(s => ({
    title: `${str(s.id)}. ${str(s.title)}`,
    text: [str(s.intro), ...list(s.steps).map((step, i) => [
      `${str(s.id)}.${i + 1} ${str(step.title)}`,
      ...(Array.isArray(step.todo) ? step.todo.map(t => `- ${str(t)}`) : []),
      commandsOf(step.commands), step.ok ? `Đúng khi: ${str(step.ok)}` : '',
    ].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n'),
  }))
  const cases = list(m.guideCases).map(c => `- ${str(c.id)}: ${str(c.measures)}. Cần ${String(c.samples)} mẫu. Tự thao tác: ${str(c.byHand)}`).join('\n')
  const errors = list(guide?.errors).map(e => [`- "${str(e.symptom)}": ${str(e.why)} Cách sửa: ${str(e.fix)}`, commandsOf(e.commands)].filter(Boolean).join('\n')).join('\n')
  return [...sections, { title: 'Các case đo được', text: cases }, { title: 'Lỗi hay gặp', text: errors }].filter(s => s.text)
}

// ---------- Topics ----------
const docPage = (name: string) => `/cornerstone/docs?doc=${name}`
const doc = (file: string) => async (s: Sources) => docSections(await s.doc(file) ?? '')
const guide = (platform: 'android' | 'ios') => async (s: Sources) => guideSections(await s.guide(), platform)
const MEASURE = ['profiling', 'đo', 'đo app', 'đo hiệu năng', 'đo performance', 'hiệu năng', 'performance', 'benchmark', 'momo-perf', 'tốc độ', 'thời gian mở màn hình']
const ANDROID = ['android', 'adb', 'gỡ lỗi usb', 'usb debugging', 'unauthorized']
const IPHONE = ['iphone', 'ios', 'xcode', 'appium', 'webdriveragent', 'libimobiledevice', 'udid', 'tin cậy']

const TOPICS: Topic[] = [
  {
    id: 'cornerstone', title: 'Cornerstone là gì', path: docPage('introduction'), module: 'cornerstone', doc: 'introduction.md',
    words: ['cornerstone', 'cornerstone là gì', 'cns', 'refid', 'ref id', 'ref_id', 'blockid', 'block id', 'block_id', 'định dạng', 'format', 'banner', 'widget', 'popup', 'floating icon', 'masthead', 'carousel', 'quy trình'],
  },
  {
    id: 'integration', title: 'Tổng quan tích hợp Cornerstone Native', path: docPage('integration-overview'), module: 'cornerstone', doc: 'integration-overview.md',
    words: ['tích hợp', 'tích hợp cornerstone', 'cornerstone native', 'integrate', 'integration', 'gắn cornerstone', 'chọn hướng', 'refid', 'blockid'],
  },
  {
    id: 'integration-rn', title: 'Tích hợp Cornerstone vào mini app (React Native)', path: docPage('INTEGRATION'), module: 'cornerstone', doc: 'INTEGRATION.md',
    words: ['react native', 'rn', 'vào mini app', 'vào miniapp', 'tích hợp vào rn', 'cornerstonewidget', 'cornerstone-native', 'templatewidgettype', 'onviewsuccess', 'onviewfailed', 'heightint', 'stylecontainer', 'props', 'callback', 'không hiện', 'không hiển thị', 'version app'],
  },
  {
    id: 'integration-native', title: 'Tích hợp Cornerstone vào native, KMM', path: docPage('native-kmm'), module: 'cornerstone', doc: 'native-kmm.md',
    words: ['compose', 'jetpack compose', 'swiftui', 'kmm', 'kmp', 'kotlin', 'multiplatform', 'native-widget', 'cornerstonemodule', 'cornerstoneprovider', 'cornerstoneproviders', 'cornerstoneparams', 'cornerstoneextra', 'cornerstoneviewdelegate', 'màn hình native', 'app native', 'handler'],
  },
  {
    id: 'sdui', title: 'SDUI là gì, cách làm template', path: docPage('sdui'), module: 'cornerstone', doc: 'sdui-intro.md',
    words: ['sdui', 'sdui là gì', 'server-driven', 'server driven', 'template', 'viết template', 'tạo template', 'athena', 'figma', 'dynamic field', 'nội dung động', 'component', 'mảnh ghép', 'pager', 'progressbar', 'spacer', 'container'],
  },
  {
    id: 'flow-tools', title: 'Flow Tools', path: '/cornerstone/tools', module: 'cornerstone',
    words: ['flow tools', 'flow tool', 'switch rules', 'rule', 'luồng native', 'native hay react native', 'json config', 'plugin config', 'figma plugin', 'đóng gói plugin'],
    facts: [
      'Chọn một yêu cầu được vẽ bằng native hay React Native, theo rule: nền tảng, version hệ điều hành, version package, đời máy, refId, blockId.',
      'Tab Switch rules: thêm, sửa rule, luồng mặc định, và ô thử xem một yêu cầu rơi vào luồng nào. Tab JSON config: sao chép hoặc tải cấu hình. Tab Plugin config: đóng gói Figma plugin thành file ZIP.',
      'Rule chỉ lưu trên trình duyệt đang dùng, chưa lưu lên server. Muốn chia sẻ thì dùng tab JSON config.',
    ],
  },
  {
    id: 'dev-tools', title: 'Dev Tools', path: '/cornerstone/dev-tools', module: 'cornerstone',
    words: ['dev tools', 'dev tool', 'devtools', 'inspector', 'kiểm tra layout', 'snippet', 'tạo code', 'xem json', 'grafana', 'widget không hiện', 'không hiện', 'không hiển thị', 'vì sao không hiện'],
    facts: [
      'Tạo code tích hợp ([mở](/cornerstone/dev-tools?tab=snippets)): chọn nơi tích hợp, điền tham số, copy đoạn code; cảnh báo tham số sai.',
      'Kiểm tra layout, còn gọi là Inspector ([mở](/cornerstone/dev-tools?tab=inspector)): gọi API layout hoặc dán response, xem widget có hiển thị không và vì sao.',
      'JSON ([mở](/cornerstone/dev-tools?tab=json)): xem, format, sắp xếp key, bỏ escape, truy vấn JSON. Số liệu ([mở](/cornerstone/dev-tools?tab=metrics)): vẽ biểu đồ từ file CSV hoặc JSON xuất ở Grafana. Dữ liệu không được lưu.',
    ],
  },
  {
    id: 'changelog', title: 'ChangeLog của Cornerstone', path: docPage('changelog'), module: 'cornerstone',
    words: ['changelog', 'change log', 'version mới', 'bản mới', 'có gì mới', 'thay đổi gì'],
    facts: ['Xem version mới của package Mini App (cornerstone-native) và Native / KMM (native-widget). Mỗi version có mục "Các team cần làm gì".', 'AI không có danh sách version; hãy mở trang này để xem bản mới nhất.'],
  },
  { id: 'measure-android', title: 'Profiling Android (đo hiệu năng app)', path: '/automation/guide?plat=android', module: 'automation', words: [...MEASURE, ...ANDROID, 'đo trên android'], more: guide('android') },
  { id: 'measure-ios', title: 'Profiling iOS (đo hiệu năng app trên iPhone)', path: '/automation/guide?plat=ios', module: 'automation', words: [...MEASURE, ...IPHONE, 'đo trên iphone', 'đo trên ios'], more: guide('ios') },
  {
    id: 'upload', title: 'Gửi kết quả đo', path: '/automation/upload', module: 'automation',
    words: ['gửi kết quả', 'gửi kết quả đo', 'kết quả đo', 'upload', 'jsonl', 'token', 'nộp kết quả'],
    facts: s => [
      'Cách 1: thả file .jsonl do momo-perf ghi ra vào trang này, tối đa khoảng 4 MB, xem lại rồi bấm Gửi lên App Hub. Nhãn không bắt buộc.',
      'Cách 2: để momo-perf tự gửi. Tạo token ở trang này (App Hub chỉ hiện token đầy đủ một lần), đặt token và địa chỉ App Hub bằng lệnh hiện trên trang, rồi chạy momo-perf với --upload hoặc momo-perf upload <file>.',
      `Cần quyền ${s.levels.edit} ở domain Automation để gửi và tạo token. Không dán token vào chat.`,
    ],
  },
  {
    id: 'runs', title: 'Xem kết quả đo', path: '/automation/runs', module: 'automation',
    words: ['lần chạy', 'xem kết quả', 'kết quả benchmark', 'xu hướng', 'so với lần trước', 'p50', 'p90'],
    facts: ['Trang Lần chạy liệt kê mọi lần đo đã gửi, mới nhất ở trên. Trang Tổng quan của Automation có xu hướng và số mới nhất theo marker.', 'P50: một nửa số lần nhanh hơn mức này. P90: 9 trên 10 lần nhanh hơn mức này.', 'AI không đọc được số liệu đo; hãy mở trang để xem.'],
  },
  {
    id: 'debug-log', title: 'Debug log của mini app', path: '/miniapp/debug', module: 'miniapp',
    words: ['debug log', 'debug', 'phiên debug', 'hubdebug', 'log trực tiếp', 'realtime', 'mã ghép nối', 'máy test'],
    facts: [
      'Xem gần như trực tiếp sự kiện từ mini app đang chạy trên máy test: điều hướng, bridge, API, Cornerstone, tracking, log và lỗi.',
      'Cách dùng: bấm Tạo phiên mới, copy đoạn code App Hub đưa ra, dán vào đầu file entry của mini app, chỉ trong bản dev, rồi mở app. Phiên tự hết hạn sau 4 giờ.',
      'API và lỗi chưa bắt được gửi tự động. Thêm sự kiện khác bằng HubDebug.nav, HubDebug.bridge, HubDebug.render, HubDebug.track.',
      'Token, OTP, số điện thoại được che trước khi gửi. Mã ghép nối của phiên là chìa khóa của phiên: không chia sẻ công khai. Xuất phiên (.json) để gửi người khác.',
    ],
  },
  {
    id: 'feedback', title: 'Log feedback', path: '/miniapp/feedback', module: 'miniapp',
    words: ['log feedback', 'feedback', 'góp ý', 'webadmin', 'file log', 'lỗi tự gửi', 'đọc log'],
    facts: [
      'Danh sách feedback người dùng gửi từ mini app, lấy qua Webadmin CLI trên máy của bạn. Mở một feedback để xem log, luồng màn hình và lỗi; phần Cornerstone cho biết refId, blockId nào được gắn và tải bao lâu.',
      'Cần Webadmin CLI đã đăng nhập: xem [Dev setup](/setup). Không có thì vẫn nạp được file log .yml từ máy. Thông tin nhạy cảm được che.',
    ],
  },
  {
    id: 'scan', title: 'Quét log', path: '/miniapp/scan', module: 'miniapp',
    words: ['quét log', 'scan', '2 refid', 'hai refid', 'trùng refid', 'nhiều refid'],
    facts: ['Tải log feedback của các mini app đã chọn, tìm màn hình hoặc lần bấm gắn block của từ 2 refID trở lên. Chọn mini app và khoảng ngày rồi bấm quét; dừng giữa chừng được.', 'Cần Webadmin CLI đã đăng nhập trên máy của bạn: xem [Dev setup](/setup).'],
  },
  {
    id: 'setup', title: 'Dev setup (thiết lập máy) và App Hub Helper', path: '/setup', module: null,
    words: ['dev setup', 'claude code cli', 'thiết lập máy', 'cài máy', 'gỡ cài đặt', 'gỡ helper', 'gỡ app hub', 'gỡ công cụ', 'xóa hết', 'xóa dữ liệu app hub', 'helper', 'app hub helper', 'cài gì', 'cần cài', 'cần cài những gì', 'chuẩn bị gì', 'mã 6 số', 'mã ghép nối', 'không thấy mã', 'ghép nối', 'kết nối máy', 'npx', 'terminal', 'claude code', 'webadmin cli', 'homebrew', 'node.js'],
    facts: [
      'Trang này xem máy Mac còn thiếu gì và đưa lệnh cài cho từng việc. Trang chỉ xem, không tự cài; lệnh do bạn chạy trong Terminal.',
      'Không thấy mã 6 số: kiểm tra cửa sổ Terminal chạy helper còn mở, bấm Enter trong đó để lấy mã mới, hoặc chạy lại lệnh. Mã hết hạn sau 5 phút.',
      // On yarn dev the command holds a path of this machine: that stays on the page
      ...(HELPER_COMMAND.includes(HELPER_SITE)
        ? [`Lệnh mở helper: ${HELPER_COMMAND}`, ...SETUP_FEATURES.map(f => `Lệnh cài cho ${f}: ${setupCommand(f)}`), `Lệnh gỡ: ${REMOVE_COMMAND}`]
        : ['Lệnh mở helper và lệnh cài: chép ở trang [Dev setup](/setup), đừng tự viết lệnh.']),
      'Trình duyệt hỏi quyền kết nối tới máy thì chọn Cho phép. Dùng tốt nhất trên Chrome hoặc Edge.',
    ],
    more: async s => docSections(await s.helper() ?? '').filter(x => !/^(App Hub Helper|Cho người phát triển|Tuỳ chọn)$/.test(x.title)),
  },
  {
    id: 'access', title: 'Quyền và thành viên', path: '/profile', module: null,
    words: ['quyền', 'manager', 'xin quyền', 'cấp quyền', 'mức quyền', 'các mức quyền', 'chưa có quyền', 'bị khóa', 'bị khoá', 'owner', 'admin', 'thành viên', 'thêm người', 'tài khoản'],
    facts: s => [
      `Quyền đặt theo từng domain, có các mức: ${s.levels.none}; ${s.levels.view}: đọc; ${s.levels.edit}: dùng và sửa; ${s.levels.manage}: thêm người vào domain. ${s.roles.owner} và ${s.roles.admin} có quyền ${s.levels.manage} ở mọi domain.`,
      `Lần đầu vào App Hub: ở màn hình đăng nhập, chọn domain cần dùng rồi Gửi yêu cầu, owner duyệt. Đã là thành viên mà thiếu một domain: nhờ owner hoặc ${s.levels.manage} của domain đó cấp.`,
      `Xem quyền của mình ở [Tài khoản và quyền](/profile). Người có quyền ${s.levels.manage} đổi quyền ở [Thành viên & quyền](/members).`,
    ],
  },
]

// ---------- Which topics fit a question ----------
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
/** Lower case, with one space around every word, so " đo " does not match inside "động". */
const spaced = (text: string): string => ` ${text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}._-]+/gu, ' ').replace(/[.-]+(?= |$)/g, '').trim()} `
const weight = (word: string): number => word.split(' ').length + (word.length > 5 ? 0.5 : 0)

interface Asked { exact: string, bare: string }
const asked = (text: string): Asked => { const exact = spaced(text); return { exact, bare: plain(exact) } }

/** Points for the words found. The longest phrase counts once: "tích hợp cornerstone" is not also "cornerstone". */
function score(q: Asked, words: string[]): number {
  let { exact, bare } = q
  let sum = 0
  for (const word of [...words].sort((a, b) => b.length - a.length)) {
    const w = spaced(word)
    const b = plain(w)
    if (exact.includes(w)) { sum += weight(word); exact = exact.split(w).join(' | '); bare = bare.split(b).join(' | ') }
    // Typed without accents. One short word is not enough then: "do" is also "đó", "độ", "đỏ"
    else if (b !== w && (word.includes(' ') || word.length > 5) && bare.includes(b)) { sum += weight(word) * 0.8; bare = bare.split(b).join(' | ') }
  }
  return sum
}

const HERE = /\b(trang|màn|mục|chỗ) này\b|\bở đây\b|\btrang đang mở\b/iu
const FOLLOW_UP = /^\s*(còn|thế|vậy|rồi|nếu|nó|cái đó|tiếp|and|what about)(?=\s|$)/iu
const under = (pathname: string, path: string): boolean => { const base = path.split('?')[0]; return pathname === base || pathname.startsWith(`${base}/`) }

export interface Question {
  question: string
  /** The person's question before this one. */
  previous?: string
  pathname: string
  can: (moduleId: string, level: 'view') => boolean
  /** The AI that will read it: claude_code, claude, gemini, minimax or momo. */
  provider: string
}

/** Topics whose page is in this build. */
function topicsOf(modules: Module[]): Topic[] {
  const paths = new Set(modules.flatMap(m => m.tabs.map(t => t.to.split('?')[0])))
  return TOPICS.filter(t => t.module === null || paths.has(t.path.split('?')[0]))
}

/** The best topics for a question, best first; none for small talk or a question about something else. */
export function pickTopics(q: Pick<Question, 'question' | 'previous' | 'pathname'>, modules: Module[]): string[] {
  const known = topicsOf(modules)
  // Long pasted logs are full of our words: what is asked stands at the start or the end
  const own = asked(q.question.length > 1200 ? `${q.question.slice(0, 700)} ${q.question.slice(-400)}` : q.question)
  const before = q.previous ? asked(q.previous.slice(0, 700)) : null
  const here = HERE.test(q.question)
  const best = Math.max(0, ...known.map(t => score(own, t.words)))
  const goesOn = before && (best === 0 || FOLLOW_UP.test(q.question))
  // Both guides measure; a question that names one kind of phone is about that one
  const android = score(own, ANDROID) > 0
  const iphone = score(own, IPHONE) > 0
  const other = android === iphone ? '' : android ? 'measure-ios' : 'measure-android'
  const scored = known.filter(t => t.id !== other).map(t => {
    const mine = score(own, t.words)
    const open = under(q.pathname, t.path)
    return { id: t.id, score: mine * (goesOn ? 2 : 1) + (goesOn ? score(before, t.words) * 0.7 : 0) + (open ? (here ? 4 : mine ? 0.5 : 0) : 0) }
  }).sort((a, b) => b.score - a.score)
  return scored.filter(t => t.score >= 1 && t.score >= scored[0].score * 0.25).slice(0, 3).map(t => t.id)
}

// ---------- The text to send ----------
/** Every module and page, one line each: always sent, so "App Hub có gì?" never depends on the matching. */
export function catalogue(can: Question['can'], modules: Module[]): string {
  const lines = ['App Hub: công cụ nội bộ của App Team. Các domain và trang:']
  for (const m of modules) {
    const locked = !can(m.id, 'view')
    const pages = m.tabs.map(t => `[${t.label}](${t.to})`).join(', ')
    lines.push(`- ${m.name}: ${m.description}${locked ? ' (người hỏi chưa có quyền vào domain này, hoặc domain chưa mở)' : pages ? ` Trang: ${pages}` : ''}`)
  }
  lines.push('- Trang chung: [Trang chủ](/), [Dev setup](/setup), [Tài khoản và quyền](/profile), [Thành viên & quyền](/members).')
  lines.push('Chủ đề có tài liệu:')
  for (const t of topicsOf(modules)) if (t.module === null || can(t.module, 'view')) lines.push(`- [${t.title}](${t.path})`)
  return lines.join('\n')
}

const STOP = new Set('là gì thế nào làm sao cho của và có không ở vào trên được tôi the a an to how what is in of for'.split(' '))
/** Sections that fit the question first; the one a document opens with is always useful. */
function rank(sections: Section[], q: Asked): Section[] {
  const words = [...new Set(q.exact.trim().split(' '))].filter(w => w.length > 1 && !STOP.has(w))
  const points = sections.map((s, i) => {
    const title = spaced(s.title)
    const text = spaced(s.text)
    return (i === 0 ? 1.5 : 0) + words.reduce((sum, w) => sum + (title.includes(` ${w} `) ? 3 : 0) + (text.includes(` ${w} `) ? 1 : 0), 0)
  })
  return sections.map((s, i) => ({ s, i })).sort((a, b) => points[b.i] - points[a.i] || a.i - b.i).map(x => x.s)
}

/** Kept below what the receiving side allows, so nothing is cut in the middle there. */
const BUDGET = Math.min(12_000, MAX_MATERIAL_CHARS - 1_000)
const SHARE = [0.65, 0.5, 1]

/** The text that goes with a question. Never more than the person may see, or the AI may be given. */
export async function buildMaterial(q: Question, sources: Sources): Promise<string> {
  const parts = [catalogue(q.can, sources.modules)]
  let left = BUDGET - parts[0].length
  const words = asked(`${q.question.slice(0, 700)} ${FOLLOW_UP.test(q.question) ? q.previous?.slice(0, 300) ?? '' : ''}`)
  const topics = pickTopics(q, sources.modules).map(id => TOPICS.find(t => t.id === id)!)
  for (const [i, t] of topics.entries()) {
    const head = `\n## ${t.title}\nTrang: ${t.path}`
    if (t.module !== null && !q.can(t.module, 'view')) {
      parts.push(`${head}\nNgười hỏi chưa có quyền vào domain này nên không có nội dung. Nhờ owner hoặc ${sources.levels.manage} của domain cấp quyền.`)
      continue
    }
    if (t.doc && !mayReadDocs(q.provider)) {
      parts.push(`${head}\nNội dung tài liệu này không được gửi cho AI đang dùng. Nói rõ như vậy, đưa link trang để người hỏi tự đọc, và gợi ý hỏi bằng Claude Code hoặc LLM nội bộ MoMo.`)
      continue
    }
    const load = t.doc ? doc(t.doc) : t.more
    const sections = load ? await load(sources).catch(() => []) : []
    const facts = (typeof t.facts === 'function' ? t.facts(sources) : t.facts ?? []).map(f => `- ${f}`).join('\n')
    let room = Math.floor(left * (i === topics.length - 1 ? 1 : SHARE[i])) - head.length - facts.length
    const taken = new Set<Section>()
    for (const s of rank(sections, words)) {
      const size = s.title.length + s.text.length + 8
      if (size > room) continue
      taken.add(s)
      room -= size
    }
    const text = [head, facts, ...sections.filter(s => taken.has(s)).map(s => `### ${s.title}\n${s.text}`)].filter(Boolean).join('\n')
      + (taken.size < sections.length ? '\n(Còn phần khác của tài liệu không nằm ở đây: nếu thiếu thì nói người hỏi mở trang.)' : '')
      + (!facts && !sections.length ? '\nKhông tải được nội dung lúc này. Đưa link trang.' : '')
    parts.push(text)
    left -= text.length
  }
  return parts.join('\n')
}
