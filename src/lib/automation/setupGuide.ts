// The setup guide as plain data, so the page and other readers (the AI assistant) share one text.
// Facts come from native-widget/momo-perf (README and CLI). `Backticks` mark code; <…> marks what the reader replaces.
import type { Platform } from './client'
import { CLI, CLI_FILE, INSTALL_COMMAND, RESULT_FILE, measureCommand, uploadCommand } from './cli'

export interface GuideCommand { title: string, command: string }
export interface GuideLink { to: string, label: string }
/** The momo-perf package. `file` is the name used in the commands until the real one is known. */
export interface GuideDownload { file: string, label: string }
/** Fields that build the measure command. `idName`: what this platform calls the phone's id, `idCommand`: how to read it. */
export interface GuideMeasure { idName: string, idCommand: string }
export interface GuideStep {
  title: string
  /** What to do, one short paragraph each. */
  todo: string[]
  download?: GuideDownload
  /** The page shows the form in place of `commands`, which then holds the command with the default values. */
  measure?: GuideMeasure
  commands?: GuideCommand[]
  link?: GuideLink
  /** "Đúng khi": what the reader sees when the step worked. */
  ok: string
}
export interface GuideSection {
  /** Step numbers start with it: step 2 of section "3A" is 3A.2. */
  id: string
  title: string
  intro?: string
  level?: 'easy' | 'hard'
  steps: GuideStep[]
}
export interface GuideError { symptom: string, why: string, fix: string, commands?: GuideCommand[], link?: GuideLink }
/** `pkg`: the project it measures, as momo-perf names it. */
export interface GuideCase { id: string, pkg: string, measures: string, byHand: string, samples: number }

const UPLOAD_PAGE: GuideLink = { to: '/automation/upload', label: 'Mở trang Gửi kết quả' }

/** What each case measures and how to do it by hand with `record`. `samples`: how many the CLI asks for. */
export const guideCases: GuideCase[] = [
  { id: 'ph.home.first_content', pkg: 'promotion-hub', measures: 'Mở Promotion Hub tới khi có nội dung đầu tiên', byHand: 'Bấm tab Ưu đãi, chờ nội dung hiện ra, quay về Home. Lặp lại.', samples: 10 },
  { id: 'ph.home.full_content', pkg: 'promotion-hub', measures: 'Mở Promotion Hub tới khi đủ màn hình đầu', byHand: 'Bấm tab Ưu đãi, chờ mọi khối trên màn hình đầu có nội dung, quay về Home. Lặp lại.', samples: 10 },
  { id: 'ph.tab.switch', pkg: 'promotion-hub', measures: 'Chuyển giữa tab Săn quà và Tích Xu', byHand: 'Mở tab Ưu đãi, bấm lần lượt Tích Xu, Săn quà, Tích Xu. Mở lại từ đầu rồi lặp lại.', samples: 10 },
  { id: 'ph.block.render', pkg: 'promotion-hub', measures: 'Vẽ từng khối trong Promotion Hub', byHand: 'Mở tab Ưu đãi, cuộn chậm xuống cuối cả hai tab. Mở lại từ đầu rồi lặp lại.', samples: 30 },
  { id: 'cns.home.zone_first_draw', pkg: 'native-widget', measures: 'Vẽ lần đầu các vùng Cornerstone ở Home', byHand: 'Tắt hẳn app rồi mở lại, chờ mọi vùng Cornerstone ở Home hiện ra. Lặp lại.', samples: 10 },
  { id: 'cns.module.load', pkg: 'native-widget', measures: 'Tải và vẽ khối Cornerstone ở tab Tôi', byHand: 'Tắt hẳn app rồi mở lại, chờ Home, bấm tab Tôi, chờ khối Cornerstone hiện ra. Lặp lại.', samples: 10 },
]

/** The cases of one project; no project: an empty list, which momo-perf reads as every case. */
export const casesOf = (pkg: string) => (pkg ? guideCases.filter(item => item.pkg === pkg).map(item => item.id) : [])
/** What the form starts with: any phone, every Promotion Hub case, 5 rounds. */
export const DEFAULT_PKG = 'promotion-hub'
export const DEFAULT_REPEAT = 5
const defaultMeasure = { device: '', cases: casesOf(DEFAULT_PKG), repeat: DEFAULT_REPEAT }

const prepare: GuideSection = {
  id: '1',
  title: 'Chuẩn bị',
  intro: 'Làm một lần cho mỗi máy Mac. Các lệnh trong bài đều gõ ở Terminal, ứng dụng dòng lệnh có sẵn trên Mac, và chạy được từ thư mục nào cũng được.',
  steps: [
    {
      title: 'Cài công cụ trên Mac',
      todo: [
        'Cài Node.js bản 18 trở lên. Đây là chương trình để cài và chạy momo-perf.',
        'Cài Homebrew theo hướng dẫn ở brew.sh. Đây là công cụ cài phần mềm bằng lệnh `brew`.',
      ],
      commands: [{ title: 'Xem phiên bản Node.js và Homebrew', command: 'node -v\nbrew -v' }],
      ok: 'Lệnh đầu in `v18` hoặc số lớn hơn. Lệnh sau in `Homebrew` kèm số phiên bản.',
    },
    {
      title: 'Cài momo-perf',
      todo: [
        'Bấm nút Tải momo-perf để tải file cài. Tải xong, trang hiện lệnh cài kèm mã kiểm tra của file. Lệnh chỉ cài file đúng mã, kể cả khi trình duyệt thêm `(1)` vào tên.',
        'Dòng `FAILED` là file khác, được bỏ qua. Nếu không có dòng `OK` nào, hoặc Terminal báo `no matches found`, hãy chuyển file vừa tải vào thư mục Downloads rồi chạy lại.',
        'Khi có bản mới, tải file mới và chạy lại lệnh cài. Bản mới thay cho bản cũ.',
      ],
      download: { file: CLI_FILE, label: 'Tải momo-perf' },
      commands: [{ title: 'Cài momo-perf', command: INSTALL_COMMAND }, { title: 'Kiểm tra', command: `${CLI} --help` }],
      ok: 'Lệnh kiểm tra in danh sách lệnh, bắt đầu bằng `momo-perf <command>`.',
    },
    {
      title: 'Cài app MoMo bản UAT và đăng nhập',
      todo: [
        'UAT là bản app để kiểm thử, mã app là `vn.momo.platform.test`. momo-perf không cài app và không đăng nhập giúp bạn.',
        'Bản app phải bật MoMoPerf, phần ghi lại thời gian bên trong app. Chỉ bản development, UAT và staging được bật. Hãy hỏi người đưa bản app cho bạn xem bản đó đã bật chưa.',
      ],
      ok: 'App mở được, đã đăng nhập và vào tới màn hình Home.',
    },
  ],
}

const connectAndroid: GuideSection = {
  id: '2',
  title: 'Nối máy Android',
  steps: [
    {
      title: 'Cài adb',
      todo: ['adb là công cụ để máy Mac điều khiển máy Android qua cáp.'],
      commands: [{ title: 'Cài adb', command: 'brew install --cask android-platform-tools' }, { title: 'Kiểm tra', command: 'adb version' }],
      ok: 'Lệnh kiểm tra in `Android Debug Bridge version` kèm số phiên bản.',
    },
    {
      title: 'Bật gỡ lỗi USB trên điện thoại',
      todo: [
        'Vào Cài đặt > Giới thiệu điện thoại, bấm 7 lần vào Số bản dựng (Build number) để hiện mục Tùy chọn nhà phát triển. Tên mục có thể khác một chút tùy hãng.',
        'Mở Tùy chọn nhà phát triển và bật Gỡ lỗi USB (USB debugging). Mục này cho phép máy Mac gửi lệnh tới điện thoại.',
      ],
      ok: 'Công tắc Gỡ lỗi USB đang bật.',
    },
    {
      title: 'Cắm cáp và cho phép máy Mac',
      todo: [
        'Cắm điện thoại vào máy Mac, mở khóa màn hình rồi bấm Cho phép (Allow) khi điện thoại hỏi.',
        'Chạy lệnh dưới để lấy mã máy (serial). Nếu cắm nhiều máy, điền mã này vào ô Serial ở bước đo.',
      ],
      commands: [{ title: 'Xem máy đang nối', command: 'adb devices' }],
      ok: 'Có một dòng gồm mã máy và chữ `device`.',
    },
  ],
}

const measureAndroid: GuideSection = {
  id: '3',
  title: 'Đo trên Android',
  steps: [
    {
      title: 'Chạy một lần đo',
      todo: [
        'Điền các ô rồi copy lệnh. Case là một tình huống cần đo, ví dụ mở Promotion Hub. Xem từng case đo gì ở bảng cuối trang.',
        'momo-perf tự mở app và tự bấm. Đừng chạm vào điện thoại khi đang đo.',
        'File kết quả nằm trong thư mục Downloads (Tải về), cùng chỗ với file cài momo-perf. Mỗi lần đo hãy điền tên file mới. Dùng lại tên cũ thì kết quả bị ghi nối vào file cũ.',
      ],
      measure: { idName: 'Serial', idCommand: 'adb devices' },
      commands: [{ title: 'Lệnh đo', command: measureCommand(defaultMeasure) }],
      ok: 'Mỗi vòng xong có một dòng bắt đầu bằng `✓`. Dòng tổng kết cuối cùng có `0 failed`.',
    },
  ],
}

const connectIos: GuideSection = {
  id: '2',
  title: 'Nối iPhone',
  intro: 'Cần cho cả hai cách đo bên dưới.',
  steps: [
    {
      title: 'Cài libimobiledevice',
      todo: ['Đây là bộ công cụ để máy Mac nói chuyện với iPhone qua cáp. Nó có sẵn `idevice_id` (xem mã máy) và `iproxy` (nối cổng mạng của iPhone với máy Mac).'],
      commands: [{ title: 'Cài libimobiledevice', command: 'brew install libimobiledevice' }],
      ok: 'Lệnh chạy xong và không báo lỗi.',
    },
    {
      title: 'Cắm cáp và tin cậy máy Mac',
      todo: [
        'Cắm iPhone vào máy Mac, mở khóa màn hình, bấm Tin cậy (Trust) rồi nhập mật mã của iPhone.',
        'Chạy lệnh dưới để lấy UDID, mã riêng của iPhone. Mã này thay cho `<UDID>` ở các bước sau.',
      ],
      commands: [{ title: 'Xem UDID', command: 'idevice_id -l' }],
      ok: 'Terminal in một dòng là UDID của iPhone.',
    },
  ],
}

const recordIos: GuideSection = {
  id: '3A',
  title: 'Cách A: Tự thao tác',
  level: 'easy',
  intro: 'Bạn mở màn hình bằng tay, momo-perf ghi lại thời gian. Không cần Xcode hay WebDriverAgent.',
  steps: [
    {
      title: 'Bắt đầu ghi',
      todo: [
        'Thay `<UDID>` bằng mã iPhone của bạn, bỏ cả dấu `<` và `>`. momo-perf tự chạy `iproxy`, bạn không cần chạy riêng.',
        'File kết quả nằm trong thư mục Downloads (Tải về), cùng chỗ với file cài momo-perf. Mỗi lần đo hãy sửa tên file sau `--out`. Dùng lại tên cũ thì kết quả bị ghi nối vào file cũ.',
      ],
      commands: [{ title: 'Ghi kết quả vào file', command: `${CLI} record --device <UDID> --out ${RESULT_FILE}` }],
      ok: 'Terminal in gợi ý cho từng case. Khi app đang mở, có thêm dòng bắt đầu bằng `connected:`.',
    },
    {
      title: 'Mở màn hình cần đo bằng tay',
      todo: [
        'Ví dụ với case `ph.home.first_content`: bấm tab Ưu đãi, chờ nội dung hiện ra, quay về Home, rồi lặp lại.',
        'Cách làm của các case khác có ở bảng Các case đo được bên dưới.',
      ],
      ok: 'Số mẫu tăng sau mỗi lần mở, ví dụ `[ph.home.first_content] 3/10`. Đủ mẫu thì có dấu `✓`.',
    },
    {
      title: 'Dừng ghi',
      todo: ['Bấm Ctrl+C trong cửa sổ Terminal đang ghi.'],
      ok: 'Terminal in số sự kiện đã ghi, ví dụ `240 events written to`, kèm đường dẫn file kết quả.',
    },
  ],
}

const runIos: GuideSection = {
  id: '3B',
  title: 'Cách B: Tự động',
  level: 'hard',
  intro: 'momo-perf tự mở app và tự bấm, giống Android. Cần cài thêm Xcode và WebDriverAgent, một app nhỏ của Appium chạy trên iPhone để nhận lệnh bấm. Cách này đã mở app và bấm được trên iPhone thật (15/12), nhưng chưa có lần đo nào chạy trọn vẹn, nên nếu cần số liệu ngay, hãy dùng cách A.',
  steps: [
    {
      title: 'Cài Xcode',
      todo: [
        'Cài Xcode từ App Store và mở một lần để nó cài nốt phần còn thiếu. Xcode là công cụ của Apple để đưa app lên iPhone.',
        'Đăng nhập tài khoản Apple trong Xcode > Settings > Accounts.',
        'Chuẩn bị Team ID, mã của nhóm Apple Developer. Nếu không biết, hãy hỏi người quản lý tài khoản Apple Developer của team.',
      ],
      commands: [{ title: 'Kiểm tra Xcode', command: 'xcodebuild -version' }],
      ok: 'Lệnh in `Xcode` kèm số phiên bản.',
    },
    {
      title: 'Cài Appium và driver xcuitest',
      todo: ['Appium là công cụ điều khiển điện thoại tự động. Driver xcuitest là phần dành cho iPhone và có kèm WebDriverAgent.'],
      commands: [
        { title: 'Cài Appium và driver', command: 'npm install -g appium\nappium driver install xcuitest' },
        { title: 'Kiểm tra', command: 'appium driver list --installed' },
      ],
      ok: 'Danh sách có dòng `xcuitest` kèm chữ `installed`.',
    },
    {
      title: 'Bật WebDriverAgent trên iPhone',
      todo: [
        'Thay `<UDID>` và `<TEAM_ID>` bằng mã của bạn. Giữ cửa sổ Terminal này mở trong suốt lúc đo.',
        'iPhone chạy iOS 16 trở lên cần bật Chế độ nhà phát triển (Developer Mode) trong Cài đặt > Quyền riêng tư và bảo mật.',
        'Lần đầu, vào Cài đặt > Cài đặt chung > VPN và Quản lý thiết bị trên iPhone để tin cậy chứng chỉ, rồi chạy lại lệnh.',
        'Tài khoản Apple miễn phí: chữ ký hết hạn sau 7 ngày, khi đó hãy chạy lại lệnh này. Có thể phải thêm `PRODUCT_BUNDLE_IDENTIFIER=com.<tên-bạn>.WebDriverAgentRunner` vào trước chữ `test`.',
      ],
      commands: [{
        title: 'Chạy WebDriverAgent',
        command: [
          'cd ~/.appium/node_modules/appium-xcuitest-driver/node_modules/appium-webdriveragent',
          'xcodebuild -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \\',
          "  -destination 'id=<UDID>' -allowProvisioningUpdates DEVELOPMENT_TEAM=<TEAM_ID> test",
        ].join('\n'),
      }],
      ok: 'Lệnh vẫn chạy, không tự thoát và không báo lỗi. Bước sau mới kiểm tra chắc chắn.',
    },
    {
      title: 'Nối cổng 8100',
      todo: ['Mở cửa sổ Terminal thứ hai và giữ nó mở. Lệnh này nối cổng 8100 của iPhone, nơi WebDriverAgent chờ lệnh, với máy Mac.'],
      commands: [{ title: 'Nối cổng', command: 'iproxy 8100 8100 -u <UDID>' }],
      ok: 'Lệnh vẫn chạy và không báo lỗi.',
    },
    {
      title: 'Kiểm tra WebDriverAgent',
      todo: ['Mở cửa sổ Terminal thứ ba và gọi thử WebDriverAgent.'],
      commands: [{ title: 'Gọi thử', command: 'curl http://127.0.0.1:8100/status' }],
      ok: 'Kết quả có `"ready":true` (có thể có dấu cách ở giữa).',
    },
    {
      title: 'Chạy một lần đo',
      todo: [
        'Điền các ô, rồi chạy lệnh ở cửa sổ thứ ba. Xem từng case đo gì ở bảng cuối trang.',
        'Đừng chạm vào iPhone khi đang đo.',
        'File kết quả nằm trong thư mục Downloads (Tải về), cùng chỗ với file cài momo-perf. Mỗi lần đo hãy điền tên file mới. Dùng lại tên cũ thì kết quả bị ghi nối vào file cũ.',
      ],
      measure: { idName: 'UDID', idCommand: 'idevice_id -l' },
      commands: [{ title: 'Lệnh đo', command: measureCommand(defaultMeasure) }],
      ok: 'Mỗi vòng xong có một dòng bắt đầu bằng `✓`. Dòng tổng kết cuối cùng có `0 failed`.',
    },
  ],
}

const finish: GuideSection = {
  id: '4',
  title: 'Xem và gửi kết quả',
  steps: [
    {
      title: 'Xem số liệu trên máy Mac',
      todo: [
        'Các lệnh ở phần này dùng tên file bạn điền ở bước đo. Không cần nối điện thoại.',
        'P50: một nửa số lần nhanh hơn mức này. P90: 9 trên 10 lần nhanh hơn mức này.',
      ],
      commands: [{ title: 'Xem bảng số liệu', command: `${CLI} report ${RESULT_FILE}` }],
      ok: 'Terminal in bảng có cột `P50 ms` và `P90 ms`. Case vừa đo có số, không phải dấu gạch.',
    },
    {
      title: 'Gửi file lên App Hub',
      todo: [
        'Mở thư mục Downloads (Tải về), hoặc chạy lệnh dưới để Finder chỉ đúng file kết quả.',
        'Mở trang Gửi kết quả và thả file đó vào. Bạn cần quyền Chỉnh sửa ở mảng Automation.',
      ],
      commands: [{ title: 'Chỉ file kết quả trong Finder', command: `open -R ${RESULT_FILE}` }],
      link: UPLOAD_PAGE,
      ok: 'Trang báo Đã gửi và có link Xem kết quả.',
    },
    {
      title: 'Hoặc gửi bằng lệnh',
      todo: [
        'Token là chìa khóa để momo-perf gửi kết quả dưới tên bạn. Tạo token ở trang Gửi kết quả, rồi chạy lệnh đặt token và địa chỉ App Hub có sẵn ở đó.',
        'Sau đó chạy lệnh dưới trong cửa sổ Terminal vừa đặt token. Đổi chữ sau `--label` thành tên dễ nhớ cho lần đo này.',
      ],
      commands: [{ title: 'Gửi file đã ghi', command: uploadCommand() }],
      ok: 'Terminal in `Uploaded:` kèm số dòng đã gửi.',
    },
  ],
}

const listDevices: GuideCommand = { title: 'Xem mọi máy đang nối', command: `${CLI} devices` }
const portUsers: GuideCommand = { title: 'Tìm chương trình đang giữ cổng', command: 'lsof -nP -iTCP:38700 -iTCP:38701 -sTCP:LISTEN' }

const installDenied: GuideError = {
  symptom: 'EACCES: permission denied',
  why: 'Gặp khi chạy `npm install -g`. npm không có quyền ghi vào thư mục cài chung của máy Mac, thường là khi Node.js được cài từ trang nodejs.org.',
  fix: 'Chạy lệnh thứ nhất để npm cài vào một thư mục của riêng bạn, rồi cài lại. Cách này không cần mật khẩu máy Mac. Nếu lỗi xuất hiện khi cài Appium, chạy lệnh thứ nhất rồi cài lại Appium.',
  commands: [
    {
      title: 'Đổi nơi npm cài công cụ',
      command: [
        'mkdir -p ~/.npm-global/lib',
        'npm config set prefix ~/.npm-global',
        `echo 'export PATH="$HOME/.npm-global/bin:$PATH"' >> ~/.zshrc`,
        'source ~/.zshrc',
      ].join('\n'),
    },
    { title: 'Cài lại momo-perf', command: INSTALL_COMMAND },
  ],
}
const cliMissing: GuideError = {
  symptom: 'command not found: momo-perf',
  why: 'momo-perf chưa được cài, hoặc Terminal chưa biết thư mục npm đặt công cụ. Nếu bạn dùng nvm để đổi bản Node.js, mỗi bản cần cài momo-perf riêng.',
  fix: 'Chạy lệnh thứ nhất. Nếu kết quả là `(empty)`, hãy cài lại momo-perf ở phần Chuẩn bị. Nếu có dòng `momo-perf-cli`, hãy chạy lệnh thứ hai rồi thử lại.',
  commands: [
    { title: 'Xem momo-perf đã cài chưa', command: 'npm list -g momo-perf-cli' },
    { title: 'Chỉ cho Terminal chỗ npm đặt công cụ', command: `echo "export PATH=\\"$(npm prefix -g)/bin:\\$PATH\\"" >> ~/.zshrc\nsource ~/.zshrc` },
  ],
}
const manyDevices: GuideError = {
  symptom: 'more than one device; pass --device <id>',
  why: 'Máy Mac đang nối nhiều điện thoại, tính cả Android và iPhone.',
  fix: 'Thêm `--device` và mã máy vào lệnh, hoặc rút bớt điện thoại.',
  commands: [listDevices],
}
const unknownCase: GuideError = {
  symptom: 'unknown case ph.home.first_content',
  why: 'Tên case bị gõ sai, hoặc momo-perf trên máy là bản cũ chưa có case này. Cũng có thể Terminal đang ở thư mục code của một dự án, khi đó momo-perf dùng danh sách case của dự án đó.',
  fix: 'Copy tên case từ bảng Các case đo được. Nếu vẫn lỗi, chạy `cd ~` để về thư mục chính của bạn rồi đo lại, hoặc tải và cài bản momo-perf mới ở phần Chuẩn bị.',
}
const failedIteration: GuideError = {
  symptom: 'no PromotionHub:Home:FirstContent within 15000 ms',
  why: 'Vòng này hỏng vì màn hình không hiện kịp. Có thể app chưa đăng nhập, bị hộp thoại che, hoặc bản app chưa bật MoMoPerf.',
  fix: 'Mở ảnh `<tên file>-<case>-<số vòng>.png` nằm cạnh file kết quả để xem màn hình lúc lỗi. Xử lý xong thì đo lại.',
}
const badToken: GuideError = {
  symptom: 'hub 401',
  why: 'Token sai, đã hết hạn hoặc đã bị thu hồi.',
  fix: 'Tạo token mới ở trang Gửi kết quả và đặt lại bằng lệnh có sẵn ở đó.',
  link: UPLOAD_PAGE,
}
const noPermission: GuideError = {
  symptom: 'hub 403',
  why: 'Token còn dùng được nhưng bạn không có quyền Chỉnh sửa ở mảng Automation.',
  fix: 'Nhờ owner hoặc người quản lý mảng cấp quyền. Tạo token mới không sửa được lỗi này.',
}
const uploadFailed: GuideError = {
  symptom: 'UPLOAD FAILED',
  why: 'Mất mạng hoặc App Hub lỗi khi đang gửi. File trên máy Mac vẫn đủ, không cần đo lại.',
  fix: 'Trong cùng cửa sổ Terminal, chạy lệnh mà momo-perf in sau chữ `Retry:` hoặc lệnh dưới. Nếu cuối dòng có ghi chú trong ngoặc, đừng copy phần đó. App Hub tạo một lần chạy mới, lần gửi dở hiện là Dừng giữa chừng.',
  commands: [{ title: 'Gửi lại', command: uploadCommand() }],
}

export const setupGuide: Record<Platform, { sections: GuideSection[], errors: GuideError[] }> = {
  android: {
    sections: [prepare, connectAndroid, measureAndroid, finish],
    errors: [
      installDenied, cliMissing,
      {
        symptom: 'unauthorized',
        why: '`adb devices` in chữ này khi điện thoại chưa cho phép máy Mac.',
        fix: 'Mở khóa điện thoại và bấm Cho phép. Nếu không thấy hộp thoại, rút cáp rồi cắm lại.',
        commands: [{ title: 'Xem lại trạng thái', command: 'adb devices' }],
      },
      {
        symptom: 'no device connected',
        why: 'momo-perf không thấy máy nào ở trạng thái `device`. Máy `unauthorized` cũng bị tính là chưa nối.',
        fix: 'Kiểm tra Gỡ lỗi USB, đổi cáp có truyền dữ liệu, rồi chạy lại `adb devices`.',
      },
      manyDevices,
      {
        symptom: 'vn.momo.platform.test is not installed on the device',
        why: 'Điện thoại chưa có app MoMo bản UAT.',
        fix: 'Cài bản UAT, đăng nhập rồi chạy lại.',
      },
      {
        symptom: 'adb forward tcp:38700 failed',
        why: 'momo-perf nhận số liệu qua cổng 38700 (Cornerstone) và 38701 (Promotion Hub). Có thể chương trình khác đang giữ cổng trên máy Mac.',
        fix: 'Dừng momo-perf, chạy lệnh dưới, tắt chương trình hiện ra rồi đo lại.',
        commands: [portUsers],
      },
      {
        symptom: 'Không có dòng connected:',
        why: 'App chưa mở, hoặc bản app chưa bật MoMoPerf. momo-perf tự thử lại mỗi giây.',
        fix: 'Mở app. Nếu vẫn không có, hỏi người đưa bản app xem bản đó đã bật MoMoPerf chưa.',
      },
      failedIteration, unknownCase, badToken, noPermission, uploadFailed,
    ],
  },
  ios: {
    sections: [prepare, connectIos, recordIos, runIos, finish],
    errors: [
      installDenied, cliMissing,
      {
        symptom: 'no device connected',
        why: 'iPhone chưa tin cậy máy Mac, đang khóa, hoặc chưa cài libimobiledevice.',
        fix: 'Mở khóa iPhone, rút cáp rồi cắm lại, bấm Tin cậy, sau đó xem lại UDID.',
        commands: [{ title: 'Xem UDID', command: 'idevice_id -l' }],
      },
      manyDevices,
      {
        symptom: 'iproxy not found',
        why: 'Chưa cài libimobiledevice nên không nối được cổng của iPhone.',
        fix: 'Cài bằng lệnh dưới rồi chạy lại.',
        commands: [{ title: 'Cài libimobiledevice', command: 'brew install libimobiledevice' }],
      },
      {
        symptom: 'Không có dòng connected:',
        why: 'App chưa mở, bản app chưa bật MoMoPerf, hoặc chương trình khác đang giữ cổng 38700 (Cornerstone) hay 38701 (Promotion Hub) trên máy Mac. momo-perf không báo riêng khi cổng bị giữ.',
        fix: 'Mở app trước. Nếu vẫn không có, dừng momo-perf, chạy lệnh dưới, tắt chương trình hiện ra rồi thử lại.',
        commands: [portUsers],
      },
      {
        symptom: 'WebDriverAgent is not reachable on http://127.0.0.1:8100',
        why: 'Chỉ gặp ở cách B. WebDriverAgent đã dừng, cổng 8100 chưa nối, hoặc chữ ký 7 ngày của tài khoản miễn phí đã hết hạn.',
        fix: 'Chạy lại ba bước: bật WebDriverAgent, nối cổng 8100, rồi gọi thử.',
        commands: [{ title: 'Gọi thử', command: 'curl http://127.0.0.1:8100/status' }],
      },
      failedIteration, unknownCase, badToken, noPermission, uploadFailed,
    ],
  },
}


/** The platform named in ?plat=; anything else opens Android. */
export const guidePlatform = (value: string | null | undefined): Platform => (value === 'ios' ? 'ios' : 'android')

/** The guide, opened on the platform being filtered, if any. */
export const guideLink = (plat?: string) => `/automation/guide${plat ? `?plat=${guidePlatform(plat)}` : ''}`
