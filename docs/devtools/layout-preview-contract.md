# Preview layout trên mini app: hợp đồng giữa các team

Các team liên quan: **be-platform** (snapshot API), **miniapp** (màn hình preview), **momo-app** (host), **native-widget** và **cornerstone-tool**.

**Trạng thái:** giai đoạn 1 đã có trong tool (**Dev Tools → Inspector → Tạo QR**): tạo snapshot và mã QR. Giai đoạn 2 (tài liệu này) là màn hình preview trên mini app và nhánh preview ở host, **chưa triển khai** ở mini app và momo-app. Vì vậy hiện tại quét QR **chưa xem được** layout trên điện thoại.

## 1. Luồng tổng quát

```text
Inspector (tool) ──POST layout──▶ be-platform ──▶ snapshotId (24h)
      │
      └─ QR / deep link chỉ chứa {"snapshotId": "<id>"}
                │ quét
                ▼
Mini app preview ──GET /layout-snapshots/<id>/json──▶ layout
      │
      └─ <CornerStoneWidget params={{ refId: 'preview_<id>', blockId, layoutPayload }} />
                │ native hỏi dữ liệu qua onRequestCornerStone
                ▼
momo-app host: thấy params.layoutPayload (chỉ non-production) → callback(layoutPayload), bỏ qua API thật
```

Quy tắc bất biến: **QR và deep link chỉ mang `snapshotId`**. Layout, `session`, `userID`, `agent_id`, số điện thoại không bao giờ nằm trong QR hay link.

## 2. Deep link

Dựng bằng `buildMiniAppUrl(baseUrl, snapshotId, 'snapshotId')` (`src/lib/miniAppUrl.ts` của tool). Với link dạng `momo://action=...`, tham số khởi chạy nằm trong `params`:

```text
momo://action=marketing&refId=<..>&featureCode=<..>&params=%7B%22snapshotId%22%3A%22<uuid>%22%7D
```

`params` (sau khi decode) là `{"snapshotId": "<uuid v4>"}` và **không có trường nào khác**. Link mini app preview đích **là placeholder, cấu hình được trong tool** (mặc định `DEFAULT_MINI_APP_URL`, đang trỏ tới mini app SDUI); team miniapp cung cấp link thật khi màn hình preview sẵn sàng. Dùng `{snapshotId}` trong link nếu cần đặt id vào một vị trí cụ thể.

## 3. Snapshot API (be-platform)

Tài liệu đầy đủ do be-platform giữ (nhóm `cornerstone-package/layout-snapshots`). Tóm tắt phần tool và mini app dùng:

| Thao tác | Request | Response |
|----------|---------|----------|
| Tạo | `POST /api/cornerstone-package/layout-snapshots` body `{ layout, meta: { refId, blockId, platform, env, appVersion } }` (meta toàn string) | `201 { success, id, expiresAt }` |
| Đọc layout | `GET /api/cornerstone-package/layout-snapshots/:id/json` | `200` layout trần `{ first_loads, lazy_loads, ... }`, `Cache-Control: no-store` |
| Đọc thông tin | `GET /api/cornerstone-package/layout-snapshots/:id` | `200 { success, snapshot: { id, meta, createdAt, expiresAt, sizeBytes } }` |

- Hết hạn sau **24 giờ**; tối đa **256 KB**; lỗi: `400` (sai dữ liệu / uuid), `404` (không có), `410` (hết hạn), `413` (quá lớn), `429` (giới hạn tần suất).
- Server và tool đều che `session`, `userID`, `user_id`, `agent_id`, `phone` (không phân biệt hoa thường, mọi độ sâu).
- **API không có xác thực** (theo tài liệu be-platform): ai biết `id` đều đọc được. `id` là uuid v4 và là bí mật duy nhất, nên mini app và host không cần token; đừng lưu gì không thể chia sẻ.
- `layout` bắt buộc có mảng `lazy_loads` (có thể rỗng); `meta` chỉ giữ `refId`, `blockId`, `platform`, `env`, `appVersion`, mỗi giá trị ≤ 100 ký tự.
- `503` nghĩa là kho snapshot chưa được khởi tạo (chưa chạy migration `003_create_layout_snapshots.sql`).

## 4. Màn hình preview của mini app (team miniapp)

1. Đọc `snapshotId` từ launch params; thiếu hoặc không phải uuid thì hiện lỗi, không gọi API.
2. `GET .../layout-snapshots/<snapshotId>/json`. Xử lý `404` (không có), `410` (hết hạn, bảo người dùng tạo lại QR), lỗi mạng.
3. Render:

```tsx
<CornerStoneWidget
  key={snapshotId}
  params={{
    refId: 'preview_' + snapshotId,
    blockId,          // lấy từ snapshot meta.blockId; bỏ trống thì không truyền
    layoutPayload,    // layout vừa tải về
  }}
/>
```

- **`refId` phải duy nhất cho mỗi snapshot** (`preview_<snapshotId>`): Android cache theo `refId` và không gọi lại `onRequestCornerStone`, nên dùng lại `refId` sẽ hiện layout cũ.
- Có `key={snapshotId}` để buộc dựng lại khi đổi snapshot.
- **Không đặt `fromTabMe`** (nhánh đó giữ cache theo `refId`).
- Có thể đọc `meta` (platform, env, appVersion) từ `GET /:id` để hiển thị cho người xem.

## 5. Host momo-app

Trong handler `onRequestCornerStone` (Android `CornerStoneViewModel.kt:205-213`, iOS `CornerStoneViewModel.swift:43`):

- Nếu `params.layoutPayload` **có mặt** và build/env **không phải production**: gọi `callback(layoutPayload)` ngay. Bỏ qua `GetCornerstoneUseCase`, popup và tracking.
- **Production phải bỏ qua `layoutPayload`** và chạy luồng bình thường. Đây là rào chắn bảo mật: không cho phép đưa layout tùy ý vào app thật.
- `layoutPayload` là phần `data` của response layout API (dạng `{ first_loads, lazy_loads, ... }`), đúng dạng host vẫn đưa cho native-widget.

## 6. Ràng buộc và lưu ý

- Dựa vào việc `@momo-platform/cornerstone-native` chuyển tiếp các key lạ trong `params` xuống native (`...params`). Nếu package thay đổi hành vi này, nhánh preview sẽ ngừng hoạt động: team miniapp cần giữ hoặc kiểm tra bằng test.
- Không hỗ trợ build V4 (dưới 50600 trên Android, 50103 trên iOS): component rơi về `@momo-platform/widget`, không có `layoutPayload`.
- Trên Android, handler được đăng ký trong `HomeFragment`, nên preview chỉ chạy khi mini app được mở **trên nền Home**.
- Preview chỉ dành cho staging/dev; tool chặn production khi gọi API layout và khi tạo snapshot (`env` phải là `staging` hoặc `dev`).
- Snapshot chỉ phản ánh layout tại thời điểm tạo, không cập nhật theo server.
