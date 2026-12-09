# API lấy layout (Get App Layout)

API này trả về nội dung Cornerstone (layout) của một vị trí `ref_id`, theo người dùng và thiết bị gửi lên.

Không muốn gọi API bằng tay? **Dev Tools → Inspector** gọi API này và cho biết từng khối có được vẽ không, vì sao.

---

## Endpoint

Môi trường **dev**:

```
POST https://m.dev.mservice.io/cornerstone-portal-app/internal/v1/app
```

Tài liệu này mới ghi endpoint dev. Endpoint staging và production: hỏi App Team (xem mục Liên hệ trong [Giới thiệu](/docs?doc=introduction)).

## Request mẫu

Các giá trị trong `<...>` là chỗ cần thay bằng dữ liệu của bạn. **Không dán số điện thoại hay session thật vào tài liệu, ticket hay chat.**

```bash
curl --location 'https://m.dev.mservice.io/cornerstone-portal-app/internal/v1/app' \
--header 'Content-Type: application/json' \
--data '{
    "userID": "<số điện thoại test>",
    "agent_id": <agent id>,
    "ref_id": "HomeExpense_Utilities",
    "service_id": "",
    "devicePerformance": "high-end",
    "app_version": 41092,
    "app_code": "4.1.9",
    "version": "0.1.14-rc-55.2",
    "device_os": "IOS",
    "lang": "vi",
    "session": "<session token>"
}'
```

## Tham số request

| Trường | Kiểu | Mô tả |
|--------|------|-------|
| `ref_id` | string | Vị trí cần lấy nội dung, ví dụ `HomeExpense_Utilities`. |
| `userID` | string | ID người dùng. |
| `agent_id` | number | Agent ID của người dùng. |
| `session` | string | Session token của phiên đăng nhập. |
| `device_os` | string | `IOS` hoặc `ANDROID`. |
| `app_version` | number | Build number của app MoMo, ví dụ `41092`. |
| `app_code` | string | Version app dạng `x.y.z`, ví dụ `4.1.9`. |
| `version` | string | Version package/SDK đang dùng. |
| `devicePerformance` | string | Hiệu năng thiết bị: `high-end` hoặc `low-end`. |
| `lang` | string | Ngôn ngữ: `vi` hoặc `en`. |
| `service_id` | string | Service ID, có thể để rỗng. |

## Response

Phần `data` của response có dạng `{ first_loads, lazy_loads, ... }`. Mỗi phần tử là một khối nội dung, có `block_id` để widget chọn đúng khối theo `blockId`. Đây cũng là dữ liệu app đưa cho widget native.

## Khi widget không hiện

So `block_id` trong response với `blockId` bạn truyền cho widget. Hai giá trị phải khớp chính xác, kể cả chữ hoa và chữ thường. Không khớp khối nào thì widget không hiện gì.
