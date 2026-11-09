# 📱 Tích hợp Cornerstone Native vào Mini App (React Native)

> Cùng một component và cùng bộ props cho Android và iOS; package tự xử lý khác biệt giữa hai nền tảng.
> Dành cho Mini App RN dùng package `@momo-platform/cornerstone-native` và component `CornerStoneWidget`.
> Tích hợp từ code native (Android Compose, iOS SwiftUI) hoặc KMM: xem trang **Native / KMM**. Chưa chắc chọn hướng nào: xem **Tổng quan tích hợp**.

---

## I. Thông tin chung

Native view hỗ trợ các **format CNS build** (banner & widget):

- **Widget** (trừ Decentralized widget)
- **Carousel banner**
- **Half banner**
- **Masthead banner**
- **Thin banner**
- **Floating icon**
- **POPUP**

> ⚠️ **Không hỗ trợ** các format do bên thứ 3 tự build (vd: promotion widget, QLCT widget cũ).
> Danh sách `TemplateWidgetType` trong code còn có thêm vài giá trị (xem mục III.3); format nào được hỗ trợ chính thức thì hỏi PO trước khi dùng.

**Mục đích chuyển sang native:**

- Tăng performance
- Truy cập trực tiếp API hệ thống
- Ổn định và ít crash hơn
- Giảm thời gian load và size bundle JS

**PIC hỗ trợ:**

| Vai trò | Người phụ trách |
|---------|-----------------|
| App | `tuan.pham1`, `phuong.tran18` |
| PO | `hien.nguyen14`, `linh.vu1` |
| PCS | `huong.vu4`, `phuong.do2` |

> 📝 Các team vui lòng điền kế hoạch tích hợp vào **Cornerstone – Features** trước khi tích hợp để team Cornerstone sắp xếp resource support theo phase.

---

## II. Cài đặt & yêu cầu version

### Cài package

Cài theo **dist-tag**, không dùng `latest`:

```json
"@momo-platform/cornerstone-native": "cns"
```

| Tag | Ý nghĩa |
|-----|---------|
| `cns` | Bản ổn định (release từ nhánh master) |
| `cns-test` | Bản test |
| `cns-draft` | Bản build từ nhánh khác, chỉ để thử |

Peer dependency: `@momo-platform/api`, `momo-core`, `@momo-kits/foundation`, `react`, `react-native` (và `momo-container`, `@momo-platform/widget` là optional). Version hiện tại xem tab **ChangeLog** → *Mini App*.

### Yêu cầu version app MoMo

Component tự chọn cách render theo **build number** của app (lấy từ `MaxApi.getDeviceInfo().buildVersion`):

| Nền tảng | Build | Cách render |
|----------|-------|-------------|
| Android | ≥ 50600 | **V5**: render native |
| iOS | ≥ 50103 | **V5**: render native |
| Android | < 50600 | **V4**: fallback sang `@momo-platform/widget` (legacy) |
| iOS | < 50103 | **V4**: như trên |

- Nếu không đọc được build number, component **không render gì** (trả `null`).
- V4 cần cài `@momo-platform/widget` và truyền thêm `index` (+ `featureCode`/`tag`), nếu không sẽ trả `null` kèm warning. Mini App chỉ nhắm V5 thì dùng `CornerstoneNative` (không có fallback V4).

---

## III. Sử dụng component

```tsx
import { CornerStoneWidget, TemplateWidgetType } from '@momo-platform/cornerstone-native';
```

`CornerStoneWidget` là bản có kiểm tra version (V4/V5). Export khác: `CornerstoneNative` (chỉ V5; chú ý chữ **s** thường), `TemplateWidgetType`, `MastheadHeaderBanner`.

### 1. Props — `CornerStoneNativeProps`

Mọi cấu hình nằm trong `params`; chỉ `styleContainer` và 2 callback là prop cấp ngoài.

| Prop | Kiểu | Bắt buộc | Mô tả |
|------|------|:--------:|-------|
| `params` | `ParamsTypes` | ✅ | Cấu hình (bảng bên dưới). |
| `styleContainer` | `StyleProp<ViewStyle>` | — | **Prop cấp ngoài, không đặt trong `params`.** Từ app build ≥ 50900, mọi margin/padding trong đây được cộng lại thành padding native (xem mục III.6). |
| `onViewSuccess` | `(res?: DataSuccess) => void` | — | Gọi khi tải & hiển thị thành công. |
| `onViewFailed` | `(err?: DataError) => void` | — | Gọi khi lỗi hoặc không có dữ liệu. |

### 2. `ParamsTypes`

| Trường | Kiểu | Mô tả |
|--------|------|-------|
| `refId` | `string` | Reference ID của CNS, là khóa gọi API. Mặc định `''` ở V5. |
| `blockId` | `string` | Lọc block trong response. Không khớp block nào → `onViewFailed` với `empty_data`. Chỉ dùng Floating Icon thì không cần. |
| `type` | `string` \| `TemplateWidgetType` | Loại UI. Nên dùng `TemplateWidgetType`. Mặc định `'dynamic'`. |
| `serviceId` | `string` | Tùy chọn, mặc định `''`. |
| `heightInt` | `number` | Chiều cao tối thiểu. |
| `nativeUIConfig` | `{ cornerRadius?, widgetUIBackground?, spacing? }` | Tùy biến UI: bo góc, màu nền (hex), khoảng cách dọc giữa item. `padding` do component tự tính từ `styleContainer`, không truyền tay. |
| `isShowSkeleton` | `boolean` | Hiện skeleton khi chờ tải. Mặc định `false`. |
| `showFloatingIcon` | `boolean` | Mặc định `false`. Khi `true`, **chỉ** render floating icon, block nội dung không render. |
| `isReload` | `boolean` | Tải lại khi màn hình focus lại. |
| `defaultImage` | `string` | Masthead banner: ảnh mặc định khi data rỗng (tính là thành công). |
| `useMockData`, `showDebugE2E` | `boolean` | Chỉ để debug. `showDebugE2E` đã deprecated ở nhánh mới (xem mục V). |
| `tagObserver`, `styles`, `featureCode`, `index`, `tag` | — | **Chỉ V4.** |

### 3. `TemplateWidgetType`

`FLOATING_ICON`, `THIN_BANNER`, `HALF_BANNER`, `ACTIVATION_WIDGET`, `IMAGE_WIDGET`, `RATING_WIDGET`, `MASTHEAD_BANNER`, `DYNAMIC_WIDGET`, `CAROUSEL_BANNER`, `POPUP`, `ENGAGE_WIDGET`, `PROGRESS_WIDGET`. Giá trị chuỗi là tên viết thường (vd. `floating_icon`).

### 4. Callback

```ts
DataSuccess = { status: 'success', blockId, type?, requestId?, durationMs?, version?, payload?, index? }
DataError   = { status, blockId, type?, requestId?, code?, message? }
```

| `status` | Khi nào |
|----------|---------|
| `success` | Native báo load có ít nhất 1 item (hoặc masthead có `defaultImage`). |
| `empty_data` | Block không có item, hoặc `blockId` không khớp. **Không phải thành công rỗng.** |
| `error` | Lỗi parse dữ liệu. |
| `error_not_found`, `error_block_id` | Không tìm thấy / `blockId` sai. |

Mã lỗi: `200`, `4000`, `404`, `4001` (rỗng), `4002` (blockId sai).
Chỉ **lần `onLoaded` đầu tiên** được xử lý; các lần sau bị bỏ qua.

### 5. Ví dụ

Tham khảo `src/screens/DebugScreen.tsx` trong repo miniapp.

```tsx
<CornerStoneWidget
  params={{
    refId: 'promotion_hub_2',
    blockId: 'promotion_hub_2_block_3',
    type: TemplateWidgetType.DYNAMIC_WIDGET,
    isShowSkeleton: true,
    nativeUIConfig: {
      widgetUIBackground: '#ffff00', // mã Hex
      cornerRadius: 12,
      spacing: 12,
    },
  }}
  styleContainer={{
    marginHorizontal: 12, // nên dùng margin cho native
    marginVertical: 12,
  }}
  onViewSuccess={res => console.log('CNS loaded', res?.blockId, res?.durationMs)}
  onViewFailed={err => console.log('CNS failed', err?.status, err?.message)}
/>
```

> ⚠️ Đừng đặt `styleContainer` bên trong `params` (có ví dụ sai kiểu này ở `HeaderScreenBanner.tsx`).
> `nativeUIConfig` (`cornerRadius`, `widgetUIBackground`, `spacing`) luôn được gửi sang native, JS không chặn theo version. Bản app cũ có áp dụng hay không là việc của native-widget; tài liệu cũ ghi "5.8+" nhưng chưa có nguồn xác nhận.

### 6. Khoảng cách / `styleContainer`

- Mặc định, khi không truyền `styleContainer`: native tự đặt padding **12 ở cả bốn cạnh** khi `fromMiniApp = true` (riêng `masthead_banner`, và `thin_banner` có nhiều hơn một item, là 0).
- Từ app **build ≥ 50900** (khoảng 5.9): margin và padding trong `styleContainer` được cộng theo từng cạnh và truyền sang native thành `nativeUIConfig.padding`, **thay thế** mặc định 12; cạnh không khai báo thành 0. Ví dụ `{ marginTop: 100 }` cho top = 100, ba cạnh còn lại = **0** (không còn 12). ⚠️ Chỉ cần một key margin/padding là mất mặc định 12; muốn giữ khoảng cách ở các cạnh khác thì khai báo đủ. Margin và padding được tính như nhau, tổng khoảng cách là tổng của hai loại.
- Dưới build 50900: `styleContainer` chỉ là style RN thông thường của view bọc ngoài, cộng dồn lên mặc định 12 của native.
- iOS: `thin_banner` được thêm `marginVertical: -4`.
- `styleContainer` chỉ áp dụng sau khi native báo chiều cao > 0. `heightInt` là chiều cao tối thiểu.
- Khoảng cách dọc giữa các item: `nativeUIConfig.spacing` (iOS mặc định 8 nếu không truyền).

> ⚠️ Ngưỡng 5.9 là suy ra từ số build (50900), chưa có tài liệu chính thức. Số build là nguồn đúng. "5.8+" trong tài liệu cũ cho `nativeUIConfig` **cần product xác nhận**, đừng coi là chắc chắn.

### 7. Masthead banner trong header JS

Dùng `MastheadHeaderBanner` khi banner nằm dưới header JS trong suốt, vì native view sẽ chặn chạm vào header:

```tsx
<MastheadHeaderBanner
  headerHeight={headerHeight}
  params={{ refId, blockId, type: TemplateWidgetType.MASTHEAD_BANNER, index: 0 }}
  onViewSuccess={...}
  onViewFailed={...}
/>
```

---

## IV. Monitoring & Metrics

- Khi mount, component ghi log `package_version_metric` gồm `refId`, `packageVersion`, `variant` (V4/V5), `blockId`.
- **Grafana — Cornerstone Key Metrics (E2E services):**
  https://app-graf.mservice.io/d/ff33e19b-572b-49bf-8b16-7c9f93acd844/corner-stone-key-metrics?orgId=1
- **Grafana — Time to load** CNS native & CNS widget.

> 📊 Lịch sử version xem ở tab **ChangeLog** trong Cornerstone tool.

---

## V. Sắp có (nhánh `master_cns_fabric`, chưa phát hành lên `cns`)

Các thay đổi dưới đây nằm ở bản preview `1.0.4-cns-rc.fabric.x`, **chưa dùng được từ tag `cns`**:

- `nativeAutoLayout?: boolean`: bật khi native widget tự cập nhật kích thước (Fabric).
- `timeout?: number` (ms): hạn chờ tải dữ liệu native. Hết hạn thì widget bị gỡ, dữ liệu về muộn bị bỏ qua và `onViewFailed` nhận `status: 'error'` (mã `4003`). Giá trị mặc định trong code là 4500 ms.
- Công cụ đo thời gian load: `createCornerstoneLoadGroup` + `CornerstoneDebugProvider` (thay cho `showDebugE2E`).

---

## VI. Troubleshooting

### Widget không hiển thị
- `blockId` có khớp với response không? Không khớp sẽ ra `onViewFailed(empty_data)`.
- `type` có lấy từ `TemplateWidgetType` không?
- App có đạt build tối thiểu không (mục II)? Không đọc được build number thì component không render gì.
- Dưới ngưỡng V5 mà thiếu `@momo-platform/widget` hoặc `index` thì V4 trả `null`.
- `showFloatingIcon: true` chỉ render floating icon.
- Xem console log để biết lỗi cụ thể.

### Callback không như kỳ vọng
- Chỉ lần load đầu được tính. Muốn tải lại khi quay về màn hình, bật `isReload`.
- Block rỗng là `onViewFailed`, không phải `onViewSuccess` rỗng.

### Hiệu năng
- Bật `isShowSkeleton` để có trạng thái loading.
- Theo dõi Grafana (mục IV).

### Version
- Cài theo tag `cns`, không dùng `@latest`.
- Điều kiện chạy native là build number của app (mục II), không phải version package.
