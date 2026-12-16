# App Hub Helper

Cầu nối chạy trên máy bạn, để App Hub trên web dùng **Claude Code** và **Webadmin CLI** của chính bạn. Không cần `yarn dev`.

## Cách dùng

1. Trên App Hub, mở trang **Dev setup**, sao chép lệnh rồi chạy trong Terminal. Lệnh có dạng `npx https://momo-app-hub.vercel.app/app-hub-helper-….tgz`.
2. Nhập mã 6 số đang hiện trong Terminal vào App Hub.
3. Giữ cửa sổ Terminal mở trong lúc dùng. Bấm Ctrl+C để tắt.

Mỗi trình duyệt chỉ ghép nối một lần, dùng được 30 ngày. Lần sau chỉ cần chạy lại lệnh.

Cần có: Node.js 18.11 trở lên. Đã thử trên macOS.

## Cài phần còn thiếu (macOS)

Thêm `setup <tính năng>` vào cuối lệnh:

| Lệnh | Tính năng | Gồm |
| :- | :- | :- |
| `setup all` | Tất cả | Cả 4 tính năng bên dưới |
| `setup claude` | Claude Code CLI | Claude Code, đăng nhập Claude |
| `setup feedback` | Log & feedback | Webadmin CLI, đăng nhập Webadmin |
| `setup android` | Profiling Android | adb, momo-perf |
| `setup iphone` | Profiling iOS | libimobiledevice, momo-perf, Appium |

- Phần đã có được bỏ qua, chạy lại nhiều lần không sao. Một phần lỗi không làm dừng phần khác.
- Lệnh cài hiện ra trước khi chạy. Không dùng `sudo`, không đổi cấu hình npm, không thay bạn đồng ý điều khoản.
- adb và libimobiledevice cài qua [Homebrew](https://brew.sh). Máy chưa có Homebrew thì bạn tự cài trước.
- momo-perf: trên trang Dev setup, bấm Tải momo-perf rồi Chép mã kiểm tra, và dán mã SHA-256 vào Terminal. Helper chỉ cài file trong Downloads có nội dung khớp mã đó.
- Xcode không bao giờ được tải hay mở: muốn app tự bấm trên iPhone, tự tải Xcode từ App Store.
- Trang web chỉ xem được máy còn thiếu gì, không bắt máy cài được.

## Gỡ khỏi máy

Tắt helper bằng Ctrl+C, rồi chạy lại lệnh với `remove` ở cuối. Lệnh hỏi trước từng bước, chỉ bấm Enter là không xoá:

1. Dữ liệu App Hub trong `~/.app-hub`: ghép nối, mã cuộc trò chuyện, số lượt hỏi trong ngày. File khác trong thư mục này được giữ lại.
2. Công cụ do `setup` đã cài. Công cụ bạn có từ trước không bao giờ nằm trong danh sách. Bản helper cũ chưa ghi lại danh sách này, nên công cụ cài từ bản cũ được giữ nguyên.

Không xoá: Homebrew, Node.js, đăng nhập Claude và Webadmin, lịch sử chat của Claude Code trong `~/.claude`. Muốn đăng xuất: `claude auth logout`, `webadmin logout`.

## Tuỳ chọn

| Tuỳ chọn | Ý nghĩa |
| :- | :- |
| `--origin <url>` | Cho thêm một trang được kết nối, để thử. Dùng được nhiều lần. |
| `--version` | Hiện phiên bản |
| `--help` | Hiện hướng dẫn |

## An toàn

- Chỉ nghe ở `127.0.0.1:47615`, máy khác trong mạng không gọi vào được.
- Chỉ nhận `https://momo-app-hub.vercel.app` và `https://cornerstone-switch-tool.vercel.app`.
- Mã dùng 1 lần, hết hạn sau 5 phút, sai 5 lần thì đổi mã, sai 15 lần thì phải chạy lại helper.
- Ghép nối lưu ở `~/.app-hub/helper.json`, chỉ có bản băm (hash), không có token. Muốn huỷ mọi ghép nối: tắt helper, chạy lệnh `remove`.
- Cài Webadmin CLI, đăng nhập Webadmin hay đổi môi trường: ngoài nút Cho phép trên web, bạn phải gõ `y` trong Terminal. Terminal hiện đúng lệnh sắp chạy.
- Số điện thoại, token và thông tin nhạy cảm nhận ra được trong feedback và log đã được che trước khi gửi lên trang web.
- Câu hỏi không đính kèm được file trên máy bạn, kể cả khi có `@đường-dẫn`.
- Không đọc, không giữ đăng nhập Claude của bạn. Không dùng API key.
- Không ghi lại câu hỏi hay nội dung feedback. Để chat tiếp được sau khi chạy lại, `~/.app-hub/helper-chats.json` chỉ giữ mã của cuộc trò chuyện; nội dung do Claude Code tự lưu.

## Cho người phát triển

Mã nguồn dùng chung với `yarn dev` (`server/`, `src/lib/`). Ở thư mục gốc của repo:

```bash
npm run helper:build
node packages/app-hub-helper/dist/app-hub-helper.cjs --origin http://localhost:5199
```
