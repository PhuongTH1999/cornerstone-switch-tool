# Tổng quan tích hợp Cornerstone Native

Cornerstone Native (CNS) render nội dung do server điều khiển bằng **Compose (Android)** và **SwiftUI (iOS)**. Mỗi loại ứng dụng gọi vào CNS bằng một API riêng:

```text
 Mini App (React Native)  ──  CornerStoneWidget
                                  @momo-platform/cornerstone-native      ──┐
 App native               ──  CornerStoneModule                            ├──▶  CNS native view
                                  @momo-platform/native-widget           ──┤     (cùng nội dung, cùng blockId)
 Module KMM               ──  CornerStoneProviders.providerCornerStoneView ┘
                                  @momo-platform/native-widget
```

| Bạn đang viết | Gọi | Package | Đọc |
|---------------|-----|---------|-----|
| **Mini App** (React Native) | `CornerStoneWidget` | `@momo-platform/cornerstone-native` | [Mini App (RN)](/docs?doc=INTEGRATION) |
| **App native** (Android Compose / iOS SwiftUI) | `CornerStoneModule` | `@momo-platform/native-widget` | [Native / KMM](/docs?doc=native-kmm) |
| **Module KMM** (Kotlin Multiplatform) | `CornerStoneProviders.providerCornerStoneView` | `@momo-platform/native-widget` | [Native / KMM](/docs?doc=native-kmm) |

Cùng `refId` + `blockId` cho ra cùng nội dung ở mọi hướng tích hợp.

## Chọn hướng nào?

1. Code của bạn là **Mini App chạy trong MoMo**? → **Mini App (RN)**.
2. Code của bạn là **màn hình native** trong app (Home, Tab Me…)? → **Native / KMM**, phần Native → Native.
3. Code của bạn là **module KMM** nhúng vào app? → **Native / KMM**, phần KMM.

Mỗi trang cho biết cách tích hợp, tham số bắt buộc và tùy chọn, và ý nghĩa từng tham số.

Cần gọi thẳng API để xem server trả gì (backend, kiểm thử): xem [API lấy layout](/docs?doc=api). Muốn xem bằng giao diện: **Dev Tools → Inspector**. Muốn có sẵn đoạn code theo tham số: **Dev Tools → Snippet**.

## Trước khi tích hợp

- Điền kế hoạch vào bảng **Cornerstone – Features** để team Cornerstone sắp xếp người hỗ trợ.
- Chuẩn bị `refId` và `blockId` của vị trí cần hiển thị. Chưa có thì hỏi người phụ trách.
- Người phụ trách: xem mục Liên hệ trong [Giới thiệu](/docs?doc=introduction).

## Khái niệm chung

| Thuật ngữ | Ý nghĩa |
|-----------|---------|
| `refId` | Reference ID của CNS, định danh nơi hiển thị (vd. một màn hình). |
| `blockId` | Chọn một block trong dữ liệu của `refId`. Không khớp thì không có nội dung. |
| `type` | Dạng UI (banner, widget, floating icon…). |
| SDUI | Server-driven UI: giao diện mô tả bằng JSON. Xem [SDUI là gì?](/docs?doc=sdui). |

## Theo dõi thay đổi

[ChangeLog](/docs?doc=changelog) có hai package: *Mini App (cornerstone-native)* và *Native / KMM (native-widget)*. Mỗi version có mục "Các team cần làm gì" để biết có cần sửa code không.
