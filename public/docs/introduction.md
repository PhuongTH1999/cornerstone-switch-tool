# Giới thiệu Cornerstone

Trang này giải thích Cornerstone là gì, công cụ này giúp bạn làm được gì và cần liên hệ ai.

## Cornerstone là gì?

**Cornerstone (CNS)** là hệ thống quyết định **nội dung nào hiển thị ở vị trí nào** trong app MoMo: banner, widget, popup, floating icon…

- **Server** quyết định nội dung. Muốn đổi banner hay widget thì đổi cấu hình trên server, **không cần phát hành app mới**.
- **App** chỉ nhận nội dung và vẽ ra màn hình.

**Cornerstone Native** là cách app vẽ nội dung đó bằng công nghệ gốc của điện thoại (Android Compose, iOS SwiftUI) thay vì React Native. Lợi ích:

- Tải nhanh hơn, hiển thị mượt hơn.
- Ổn định hơn, ít crash hơn.
- Mini App nhẹ hơn, vì phần vẽ giao diện chuyển sang app.

## Ba khái niệm cần biết

| Khái niệm | Nghĩa dễ hiểu | Ví dụ |
|---|---|---|
| `refId` | **Vị trí** trong app, thường là một màn hình hoặc một vùng của màn hình. | `AllServiceScreen` |
| `blockId` | **Một khối nội dung** trong vị trí đó. Một vị trí có thể có nhiều khối. | `AllServiceScreen_Default_block_1` |
| Định dạng (format) | **Dạng hiển thị** của khối: banner, widget, popup… | Carousel banner |

Khi báo lỗi "widget không hiện", hãy gửi kèm `refId` và `blockId`. Đó là hai thông tin đầu tiên team cần.

## Định dạng được hỗ trợ

Cornerstone Native vẽ được các định dạng do team Cornerstone build:

| Định dạng | Mô tả |
|---|---|
| Widget | Khối nội dung trên màn hình, nhiều kiểu (trừ Decentralized widget) |
| Carousel banner | Nhiều banner vuốt ngang |
| Half banner | Banner rộng một nửa màn hình |
| Masthead banner | Banner lớn tràn chiều ngang ở đầu màn hình |
| Thin banner | Banner mỏng, chiều cao thấp |
| Floating icon | Icon nổi ở vị trí cố định |
| Popup | Hộp thoại hiện đè lên màn hình |
| SDUI | Giao diện tự thiết kế, ghép từ các mảnh có sẵn. Xem [SDUI là gì?](/docs?doc=sdui) |

Xem hình minh hoạ từng loại ở **Trang chủ → Định dạng được hỗ trợ**.

**Không hỗ trợ:** định dạng do team khác tự build, ví dụ promotion widget, widget Quản lý chi tiêu (QLCT) cũ. Chưa chắc định dạng của bạn có được hỗ trợ không: hỏi Product Owner ở mục [Liên hệ](#liên-hệ).

## Công cụ này giúp bạn làm gì?

| Bạn cần | Vào đâu | Thường dành cho |
|---|---|---|
| Hiểu SDUI và cách thiết kế cho SDUI | [SDUI là gì?](/docs?doc=sdui) | PO, designer, marketing |
| Tạo hoặc sửa template SDUI | [Athena](https://athena-uat.mservice.io/sdui/templates) (công cụ khác) | Designer, PO |
| Tìm vì sao một widget không hiện | **Dev Tools → Inspector**: dán response hoặc gọi API, xem từng khối có được vẽ không và vì sao | QA, dev |
| Chọn vẽ bằng native hay React Native cho từng trường hợp | **Flow Tools → Switch rules**, có ô thử để kiểm tra kết quả | PO, dev |
| Biết version mới thay đổi gì, team mình cần làm gì | [ChangeLog](/docs?doc=changelog) | Mọi team dùng Cornerstone |
| Gắn Cornerstone vào màn hình của team mình | [Tổng quan tích hợp](/docs?doc=integration-overview) | Dev |
| Đóng gói Figma plugin | **Flow Tools → Plugin config** | Designer |

**Lưu ý về Flow Tools:** rule hiện chỉ lưu trên trình duyệt bạn đang dùng, chưa lưu lên server. Muốn chia sẻ, dùng tab **JSON config** để sao chép hoặc tải file cấu hình.

## Quy trình khi team bạn muốn dùng Cornerstone

1. **Lên kế hoạch:** điền nhu cầu vào bảng **Cornerstone – Features**: màn hình nào, định dạng gì, dự kiến khi nào.
2. **Xếp lịch:** team Cornerstone xem kế hoạch và sắp xếp người hỗ trợ theo từng giai đoạn.
3. **Tích hợp:** dev của team bạn làm theo [Tổng quan tích hợp](/docs?doc=integration-overview).
4. **Kiểm tra:** QA kiểm tra trên máy thật, cả Android và iOS. Widget không hiện thì dùng Dev Tools → Inspector.
5. **Theo dõi version:** mỗi khi có version mới, đọc mục "Các team cần làm gì" trong [ChangeLog](/docs?doc=changelog).

## Liên hệ

| Vai trò | Người phụ trách |
|---|---|
| App Team: tích hợp, lỗi hiển thị trên app | `tuan.pham1`, `phuong.tran18` |
| Product Owner: định dạng, kế hoạch, ưu tiên | `hien.nguyen14`, `linh.vu1` |
| Platform Support (PCS) | `huong.vu4`, `phuong.do2` |
