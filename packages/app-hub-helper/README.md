# App Hub Helper

Cầu nối chạy trên máy bạn, để App Hub trên web dùng **Claude Code** và **Webadmin CLI** của chính bạn. Không cần `yarn dev`.

## Cách dùng

1. Mở Terminal, chạy:

   ```bash
   npx @momo-platform/app-hub-helper
   ```

2. Trên App Hub, mở khung chat AI, chọn Claude Code rồi nhập mã 6 số đang hiện trong Terminal.
3. Giữ cửa sổ Terminal mở trong lúc dùng. Bấm Ctrl+C để tắt.

Mỗi trình duyệt chỉ ghép nối một lần, dùng được 30 ngày. Lần sau chỉ cần chạy lại lệnh.

Cần có: Node.js 18.11 trở lên và [Claude Code](https://code.claude.com/docs/en/setup) đã đăng nhập (`claude auth login`). Webadmin CLI có thể cài và đăng nhập sau, ngay trong chat. Đã thử trên macOS.

Nếu `npx` báo không tìm thấy gói: máy chưa trỏ `@momo-platform` về kho Nexus của MoMo.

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
- Ghép nối lưu ở `~/.app-hub/helper.json`, chỉ có bản băm (hash), không có token. Muốn huỷ mọi ghép nối: tắt helper, xoá file này.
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
