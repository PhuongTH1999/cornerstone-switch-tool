# Cornerstone — Design system

Hệ thống design cho tool nội bộ Cornerstone. Dựa trên hướng dẫn https://impeccable.style/designing/.
Token nằm trong `src/styles/main.scss`. Mọi style mới phải dùng token ở đây, không tự đặt màu, font, bo góc hay cỡ chữ mới.

SDUI Builder đã chuyển sang [Athena](https://athena-uat.mservice.io/sdui/templates). Tool này chỉ giữ renderer SDUI (`src/renderers/sdui`) cho preview trong Docs (`src/styles/sdui-preview.scss`) và Dev Tools → Inspector.

## Mục đích

Tool cho dev, QC và PO của MoMo. Hai kiểu trang:

| Kiểu | Trang | Ưu tiên |
| --- | --- | --- |
| Operate | Flow Tools, Dev Tools, Admin, Profile | Thao tác hay dùng dễ thấy, mật độ vừa phải, trạng thái rõ |
| Persuade + điều hướng | Trang chủ (gộp Giới thiệu và Dashboard) | Thương hiệu rõ, ảnh widget thật, lối vào nhanh tới mọi công cụ |
| Read | Docs, ChangeLog | Cấu trúc rõ, chữ dễ đọc, dòng không quá dài (~70 ký tự) |

## Màu

- **Brand:** `--primary` `#a50064` (MoMo). Dùng cho hành động chính, mục đang chọn, link, nền icon nhạt (`--primary-soft`).
- **Gradient thương hiệu** `--brand-gradient`: chỉ cho bề mặt thương hiệu lớn (hero trang chủ). Không dùng cho chữ, nút hay card.
- **Neutral:** xám trung tính, không pha hồng. Nền `--bg`, bề mặt `--surface`, viền `--border` / `--border-strong`.
- **Chữ:** `--text` (chính), `--text-secondary`, `--text-muted` (phụ, vẫn đạt AA 4.5:1), `--text-dim` (chỉ cho placeholder, disabled).
- **Trạng thái:** `--success`, `--warning`, `--danger`, `--info`, mỗi màu có bản `-soft` làm nền. Luôn đi kèm chữ, không dùng màu đơn độc.
- Có theme sáng và tối. Theme tối không dùng màu neon hay hiệu ứng phát sáng.

## Chữ

| Vai trò | Font | Cỡ |
| --- | --- | --- |
| Tiêu đề (`h1`–`h3`) | Bricolage Grotesque 600 | 40 / 32 / 24 / 20 / 17 |
| Nội dung, UI | Be Vietnam Pro 400–600 | 15 (đọc), 14 (UI), 13 (phụ) |
| Code, ID, version | JetBrains Mono | 13 / 12 |

- Cỡ nhỏ nhất là **12px**. Không có chữ 9–11px.
- Không viết hoa toàn bộ + giãn chữ cho nhãn. Nhãn dùng chữ thường, đậm 500–600.
- Văn bản dài: `line-height` 1.6–1.7, `max-width` khoảng 68ch.

## Khoảng cách

Thang 4px: `4 · 8 · 12 · 16 · 24 · 32 · 48 · 64` (`--space-1` … `--space-8`).
Khoảng trong nhóm nhỏ (nhãn ↔ ô nhập: 6–8px), khoảng giữa các nhóm lớn hơn rõ rệt (24–32px), giữa các section 56–64px.

## Hình khối

- Bo góc: 6 (nhỏ), 8 (nút, ô nhập), 12 (panel). Pill chỉ cho tag trạng thái.
- Dùng viền 1px và khoảng trắng để nhóm. Không lồng card trong card.
- Bóng đổ cho lớp nổi (menu, dialog, toast) và khi hover card bấm được.
- Không: glassmorphism, quầng sáng radial, viền nhấn một bên, nhãn số 01/02/03, emoji, chip "eyebrow" trên tiêu đề, dãy thống kê cỡ lớn.
- Icon dạng nét (`src/components/Icon.tsx`) đặt **bên cạnh** tiêu đề trong card điều hướng, không xếp chồng phía trên.
- Ưu tiên hình ảnh thật (ảnh widget trong `public/assets`) hơn mô tả bằng chữ.

## Chuyển động

- 120ms (hover, màu) và 180ms (menu, dialog), easing `cubic-bezier(0.2, 0, 0, 1)`.
- Không bounce, không nhấc card lên khi hover, không chấm nhấp nháy.
- Tôn trọng `prefers-reduced-motion`.

## Tương tác

- Focus bàn phím luôn thấy được: outline 2px màu `--primary-text`.
- Phần tử bấm được phải là `<a>` hoặc `<button>`, không gắn `onClick` vào `div`.
- Nút không có hành động thì không hiển thị.
- Dialog đóng được bằng Esc, có nút đóng có `aria-label`.

## Câu chữ

- Không dùng emoji trong giao diện (menu, nút, tiêu đề).
- Không dùng câu quảng cáo chung chung. Nói cụ thể việc người dùng làm được.
- Mỗi trang chỉ một nhóm nút hành động chính, không lặp lại cùng nút ở cuối trang.

## Component dùng chung (`main.scss`)

`Icon` (component), `.page`, `.page-header`, `.page-title`, `.page-lead`, `.section`, `.panel`, `.btn` (`-primary`, `-outline`, `-ghost`, `-danger`, `-sm`, `-lg`), `.form-group` / `.field`, `.data-list`, `.link-list`, `.badge`, `.tag` (`-success`, `-warning`, `-danger`, `-info`), `.notice`, `.toast`, `.dialog`.
