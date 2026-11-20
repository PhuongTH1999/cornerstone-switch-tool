# Cornerstone SDK 1.0.4-cns.rc.16.1 — Có gì mới & các team cần làm gì

## Tóm tắt

Version này sửa lỗi floating icon không hiện trên app 5.18.x khi nhiều widget dùng chung một `refId`. API và props không đổi, nên các team chỉ cần nâng version rồi test lại.

- **Ai bị ảnh hưởng:** các Mini App có floating icon Cornerstone trên app 5.18.x.
- **Cần làm:** nâng lên `1.0.4-cns.rc.16.1`, chạy `yarn install`, test lại floating icon.
- **App ngoài 5.18.x:** hoạt động như cũ.

## Thay đổi gì

| Hạng mục | Thay đổi |
| --- | --- |
| Floating icon | Không còn bị ẩn khi hai widget dùng chung `refId` |
| Code nội bộ | Tách `WidgetLoadTracker` khỏi luồng render |
| Build | `yarn all` build đủ cả Android và iOS |
| CI | Thêm bước kiểm tra version trước khi publish |

Xem diff đầy đủ: [rc.16 → rc.16.1](https://git.example.com/cornerstone-native/-/compare/1.0.4-cns-rc.16...1.0.4-cns.rc.16.1)
