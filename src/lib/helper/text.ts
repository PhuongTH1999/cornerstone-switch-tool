// What the page says for each state of the connection to App Hub Helper: one cause, one fix.
// When the browser does not tell two causes apart, both are named.
import { HELPER_COMMAND, HELPER_PORT, HELPER_UPDATE_COMMAND, PAIR_TOKEN_TTL_MS } from './protocol'
import type { HelperLink } from './link'

const PAIR_DAYS = Math.round(PAIR_TOKEN_TTL_MS / 864e5)

export interface LinkText {
  /** The state in two or three words, for the panel header */
  chip: string
  title: string
  text: string
  /** One line for an error message */
  short: string
  command?: string
  /** retry: ask the helper again; pair: open the pairing dialog; reload: load the new App Hub */
  action: 'retry' | 'pair' | 'reload'
  button: string
}

export function linkText(link: HelperLink): LinkText {
  switch (link) {
    case 'off': return {
      chip: 'Mất kết nối', title: 'Helper đã tắt', text: 'Chạy lại lệnh rồi bấm Thử lại.', command: HELPER_COMMAND,
      short: 'App Hub Helper đã tắt. Chạy lại lệnh trong Terminal rồi thử lại.', action: 'retry', button: 'Thử lại',
    }
    case 'off_or_blocked': return {
      chip: 'Mất kết nối', title: 'Chưa kết nối được với máy của bạn', command: HELPER_COMMAND,
      text: 'Có 2 khả năng: helper chưa chạy, hoặc trình duyệt chưa cho phép. Chạy lệnh, bấm Thử lại, rồi chọn Cho phép nếu trình duyệt hỏi.',
      short: 'Chưa kết nối được với máy của bạn: helper chưa chạy, hoặc trình duyệt chưa cho phép.', action: 'retry', button: 'Thử lại',
    }
    case 'blocked': return {
      chip: 'Bị chặn', title: 'Trình duyệt đang chặn',
      text: 'Quyền kết nối tới máy bạn đang bị chặn. Bấm biểu tượng bên trái thanh địa chỉ, mở Cài đặt trang web, bật lại quyền kết nối tới thiết bị.',
      short: 'Trình duyệt đang chặn kết nối tới máy bạn. Bật lại trong Cài đặt trang web.', action: 'retry', button: 'Thử lại',
    }
    case 'refused': return {
      chip: 'Mất kết nối', title: 'Không nhận ra helper của bạn', command: HELPER_COMMAND,
      text: `Cổng ${HELPER_PORT} có trả lời, nhưng không phải helper trang này cần. Có thể là helper bản khác, hoặc chương trình khác đang dùng cổng đó. Tắt nó, chạy lại lệnh rồi bấm Thử lại.`,
      short: `Cổng ${HELPER_PORT} trên máy bạn không phải helper trang này cần: helper bản khác, hoặc chương trình khác đang dùng cổng.`, action: 'retry', button: 'Thử lại',
    }
    case 'old_helper': return {
      chip: 'Cần cập nhật', title: 'Helper cần cập nhật', text: 'Trong Terminal, bấm Ctrl+C, chạy lệnh này để lấy bản mới, rồi bấm Thử lại.', command: HELPER_UPDATE_COMMAND,
      short: 'App Hub Helper trên máy bạn là bản cũ. Tắt rồi chạy lại bản mới.', action: 'retry', button: 'Thử lại',
    }
    case 'old_page': return {
      chip: 'Cần tải lại', title: 'App Hub cần tải lại', text: 'Helper trên máy bạn mới hơn trang này. Tải lại trang để dùng bản App Hub mới.',
      short: 'Helper mới hơn trang App Hub này. Tải lại trang.', action: 'reload', button: 'Tải lại trang',
    }
    case 'revoked': return {
      chip: 'Cần ghép nối lại', title: 'Helper không nhận ra trình duyệt này', text: `Ghép nối đã bị huỷ, đã quá ${PAIR_DAYS} ngày, hoặc chương trình khác đang dùng cổng ${HELPER_PORT}. Xem helper có đang chạy trong Terminal của bạn không, rồi ghép nối lại bằng mã ở đó.`,
      short: 'Helper trên máy này không nhận ra trình duyệt của bạn. Ghép nối lại bằng mã trong Terminal.', action: 'pair', button: 'Ghép nối lại',
    }
    case 'ask': return {
      chip: 'Chưa kết nối', title: 'Trình duyệt cần hỏi quyền', text: 'Bấm Kết nối, rồi chọn Cho phép khi trình duyệt hỏi.',
      short: 'Trình duyệt cần bạn cho phép kết nối tới máy này.', action: 'retry', button: 'Kết nối',
    }
    default: return {
      chip: 'Chưa kết nối', title: 'Chưa kết nối với máy của bạn', text: 'Cần chạy App Hub Helper trên máy bạn để web kết nối được.',
      short: 'Chưa kết nối với máy của bạn. Cần App Hub Helper.', action: 'pair', button: 'Kết nối máy của bạn',
    }
  }
}
