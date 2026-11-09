# Hướng dẫn tích hợp Cornerstone Native

Tài liệu dành cho **team tích hợp**: gọi widget thế nào, tham số nào bắt buộc / tuỳ chọn, mỗi tham số nghĩa là gì, và
nhận kết quả về đâu. Không nói về cấu trúc nội bộ của thư viện.

> Cập nhật lần cuối: 2026-11-06 (`@momo-platform/native-widget` 1.1.0-rc.3).

## Chọn cách tích hợp

| Màn hình của bạn | Dùng | Mục |
|---|---|---|
| Android Compose / iOS SwiftUI (native thuần) | `CornerStoneModule(params, onLoaded, onHeightChange)` | [1](#1-native--native) |
| Kotlin Multiplatform / Compose Multiplatform | `CornerStoneProviders.providerCornerStoneView(...)` | [2](#2-kmm--compose-multiplatform) |
| Mini app React Native | `<CornerStoneWidget params={...} />` | [3](#3-mini-app-react-native) |

Cả ba cách đều cho cùng một kết quả: widget lấy dữ liệu theo `refId` + `blockId`, rồi tự render các block tương ứng.
Thư viện **không tự gọi network**: dữ liệu, điều hướng và tracking đều do app host cung cấp qua handler (xem [1.5](#15-handler-host-đăng-ký)).
Với KMM và mini app, host MoMo đã đăng ký sẵn các handler này.

---

## 1. Native → Native

Dùng khi màn hình native của bạn nhúng trực tiếp widget. Host app cần đăng ký handler **một lần, trước khi widget xuất hiện**
(xem [1.5](#15-handler-host-đăng-ký)).

### 1.1 Android (Jetpack Compose)

```kotlin
import com.momoplatform.nativewidget.CornerStoneModule

CornerStoneModule(
    modifier = Modifier.fillMaxWidth(),
    params = mapOf(
        "ref_id" to "AllServiceScreen",
        "blockId" to "AllServiceScreen_Default_block_1",
    ),
    onLoaded = { result: Map<String, Any>? ->
        // null = không có block phù hợp; có "errorCode" = lỗi; còn lại = block đã chọn
    },
    onHeightChange = { heightDp: Int ->
        // tuỳ chọn: chiều cao nội dung (dp)
    },
)
```

Widget tự co giãn theo nội dung (`wrapContentHeight`), không cần set chiều cao.

### 1.2 iOS (SwiftUI, iOS 14+)

```swift
import NativeWidget

CornerStoneModule(
    params: [
        "refId": "AllServiceScreen",
        "blockId": "AllServiceScreen_Default_block_1",
    ],
    onLoaded: { data in
        // nil = không có block; có "errorCode" = lỗi; còn lại = {blockId: blockData}
    },
    onHeightChange: { data in
        let height = data?["height"] as? CGFloat ?? 0   // tuỳ chọn
    }
)
```

Host UIKit bọc bằng `UIHostingController(rootView: CornerStoneModule(...))`.

### 1.3 Tham số `params`

Kiểu dữ liệu là map / dictionary `String → Any`. **Android và iOS khác nhau ở tên key của Ref ID** — chỉ bắt buộc đúng key
của nền tảng bạn đang build:

| Tham số | Kiểu | Bắt buộc | Mặc định | Ý nghĩa |
|---|---|---|---|---|
| `ref_id` (Android) / `refId` (iOS) | String | **Bắt buộc** | Android: `""` (rỗng, không lấy được dữ liệu); iOS: `"promotion_hub_2"` | Mã màn hình / vị trí cornerstone cần lấy dữ liệu. |
| `blockId` | String | **Nên luôn truyền** | Android: `ref_id`; iOS: `ref_id` nếu bạn truyền cả key đó, nếu không thì `"HomeScreen_HomeNative_block_0"` | Chọn block trong dữ liệu trả về (khớp **chính xác** `block_id`, phân biệt hoa thường). **Không truyền chuỗi rỗng** — nếu không có thì bỏ hẳn key. Không khớp block nào thì widget rỗng. |
| `isShowSkeleton` | Boolean | Tuỳ chọn | `false` | `true`: hiện skeleton trong lúc đang tải. |
| `showFloatingIcon` | Boolean | Tuỳ chọn | `false` | `true`: render floating icon thay vì block thường (cùng `refId` nhưng là một request riêng). |
| `type` | String | Tuỳ chọn | — | Loại block mong đợi, hiện chỉ dùng cho masthead (`"masthead_banner"`) khi dữ liệu rỗng. |
| `defaultImage` | String (URL) | Tuỳ chọn | — | Masthead: ảnh mặc định, vẫn hiện khi không có dữ liệu. |
| `fromMiniApp` | Boolean | Tuỳ chọn | `false` | `true`: áp padding mặc định 12 mỗi cạnh (trừ masthead và thin banner nhiều item), hoặc `nativeUIConfig.padding`. `false`: không padding. |
| `nativeUIConfig` | Map | Tuỳ chọn | — | Tuỳ chỉnh giao diện: `padding {top,left,right,bottom}` (chỉ có tác dụng khi `fromMiniApp = true`), `cornerRadius`, `widgetUIBackground` (màu hex, mặc định trắng), `spacing` (khoảng cách giữa các item). **iOS:** `cornerRadius` và `spacing` phải là `CGFloat`, xem lưu ý bên dưới bảng. |
| `itemSpacing` | Number (iOS: `CGFloat`) | Tuỳ chọn | `8` | Khoảng cách giữa các item. **Chỉ iOS** (Android dùng `nativeUIConfig.spacing`). |
| `fromTabMe` | Boolean | Tuỳ chọn | `false` | **Chỉ iOS.** `true`: giữ cache dữ liệu của `refId` khi view biến mất, dùng cho màn hình vào / ra nhiều lần. |
| `useMockData` | Boolean | Tuỳ chọn | `false` | **Chỉ iOS.** Dùng dữ liệu mẫu để test giao diện. |
| key khác (`service_id`, `extParams`, `userID`...) | Any | Tuỳ chọn | — | Không dùng bởi widget, được chuyển nguyên cho handler `onRequestCornerStone` để host tự dùng khi gọi API. |

> **iOS: kiểu số phải là `CGFloat`.** `itemSpacing`, `nativeUIConfig.cornerRadius` và `nativeUIConfig.spacing` chỉ được đọc khi giá trị
> là `CGFloat` (hoặc `NSNumber`). Số nguyên (`8`) và `Double` (`8.0`) trong dictionary Swift **bị bỏ qua âm thầm** và widget dùng giá trị mặc định,
> không báo lỗi. Viết `"itemSpacing": CGFloat(8)`, `"nativeUIConfig": ["cornerRadius": CGFloat(12), "spacing": CGFloat(8)]`.
> Các giá trị `padding` (`top/left/right/bottom`) nhận cả số nguyên. Android nhận mọi kiểu số (Int/Double).

### 1.4 Kết quả trả về

**`onLoaded`** — gọi khi widget có kết quả. Cấu trúc khác nhau giữa 2 nền tảng nên chỉ dùng như **tín hiệu**,
không nên phụ thuộc vào cấu trúc bên trong.

| Trường hợp | Android | iOS |
|---|---|---|
| Có dữ liệu | `Map` của block đã chọn | `{blockId: blockData}` |
| Lỗi | `{errorCode, errorMessage}` | `{errorCode, errorMessage}` |
| Không có block phù hợp | `null` | `nil` |

iOS có thể gọi `onLoaded` **nhiều lần** (mỗi lần view dựng lại); xử lý phải idempotent.

Mã lỗi (`errorCode`): `204` rỗng · `408` timeout (30 giây) · `500` lỗi server · `520` không xác định (gồm cả chưa đăng ký handler) · `599` lỗi mạng.
Masthead có `defaultImage` mà dữ liệu rỗng thì **không báo lỗi**, vẫn hiện ảnh mặc định.

**`onHeightChange`** — chiều cao nội dung: Android `Int` (dp), iOS dictionary có key `height`. `0` nghĩa là rỗng hoặc lỗi.
Dùng khi bạn muốn ẩn tiêu đề / khoảng trống quanh widget lúc widget rỗng.

### 1.5 Handler host đăng ký

Đăng ký một lần khi khởi tạo màn hình, **trước khi** `CornerStoneModule` xuất hiện:

```kotlin
// Android
import com.momoplatform.nativewidget.model.CornerstoneStore

CornerstoneStore.setHandlers(
    onPress = { item -> /* điều hướng */ },
    onTrackEvent = { item -> /* tracking */ },
    onTrackEventThirdParty = { urls -> /* bắn pixel bên thứ ba */ },
    onSubmit = { params, callback -> /* gọi API cho CTA */ callback(null) },
    onRequestCornerStone = { params, callback -> /* lấy dữ liệu */ callback(response) },
)
```

```swift
// iOS
CornerstoneStore.shared.setHandlers(
    onPress: { item in },
    onTrackEvent: { item in },
    onTrackEventThirdParty: { urls in },
    onSubmit: { params, callback in callback(nil) },
    onRequestCornerStone: { params, callback in callback(response) }
)
```

Tham số truyền `null` / `nil` = giữ handler đã đăng ký trước đó.

| Handler | Bắt buộc | Khi nào gọi | Bạn cần làm |
|---|---|---|---|
| `onRequestCornerStone(params, callback)` | **Bắt buộc** | Widget cần dữ liệu (`params` chứa `ref_id`, `blockId`, `service_id`, `extParams`... bạn đã truyền) | Gọi API lấy dữ liệu rồi `callback({"lazy_loads": [...], "first_loads": [...]})`. Lỗi thì `callback({"errorCode": n})` hoặc `callback(null)`. Mỗi block trong `lazy_loads` có `block_id`, `data` (danh sách zone). `first_loads` chỉ cần khi dùng floating icon. |
| `onPress(item)` | Nên có | Người dùng bấm vào widget hoặc CTA kiểu điều hướng | `item` = `{refId, params?}` — `refId` là mã tính năng cần mở. Điều hướng theo mã đó. |
| `onTrackEvent(item)` | Nên có | Impression, impression 50%, click, close | `item` có `action` (`impression` · `impression_50per` · `click` · `close`) và các trường tracking. Chuyển tiếp cho hệ thống tracking của app. |
| `onTrackEventThirdParty(urls)` | Tuỳ chọn | Block có cấu hình tracking bên thứ ba | Gọi từng URL trong `urls`. |
| `onSubmit(params, callback)` | Cần nếu dữ liệu có nút gọi API | CTA kiểu `CALL_API`; lưu / đọc tooltip; mở feedback | Với `CALL_API` (`params = {endpoint, params}`) gọi API rồi `callback({"response_status": {"code": 200}, "data": {...}, "toast": {...}})`; mã 200 thì widget cập nhật dữ liệu và hiện toast. Các action khác (`toolTipSaved`, `saveToolTip`, `getLanguage`, `more`) xem payload trong `params["action"]`. |

Chưa đăng ký `onRequestCornerStone` thì widget báo lỗi `520` và không có dữ liệu.

---

## 2. KMM / Compose Multiplatform

Dùng trong code Kotlin Multiplatform (Compose Multiplatform). **Host app MoMo đã có sẵn phần kết nối với native widget
(`bindCornerStoneComposeView` và view factory cho Android/iOS) — team tích hợp không cần làm.**

### 2.1 Gọi widget

```kotlin
import vn.momo.compose.cornerstone.CornerStoneProviders
import vn.momo.compose.cornerstone.delegate.CornerStoneViewDelegate
import vn.momo.compose.cornerstone.model.CornerStoneExtra
import vn.momo.compose.cornerstone.model.CornerStoneModel
import vn.momo.compose.cornerstone.model.CornerStoneParams

@Composable
fun MyCnsBlock() {
    val extra = remember {
        CornerStoneExtra(
            refId = "AllServiceScreen",
            blockId = "AllServiceScreen_Default_block_1",
            serviceId = "Default",
        )
    }
    val delegate = remember {
        object : CornerStoneViewDelegate {
            override fun onUpdateData(data: CornerStoneModel) { /* widget có kết quả */ }
        }
    }

    CornerStoneProviders.providerCornerStoneView(
        params = CornerStoneParams(extra = extra),
        cornerStoneViewDelegate = delegate,
    )
}
```

`providerCornerStoneView(params, cornerStoneViewDelegate = null, backgroundColor = null)`:

| Tham số | Bắt buộc | Ý nghĩa |
|---|---|---|
| `params: CornerStoneParams` | **Bắt buộc** | Cấu hình widget, xem [2.2](#22-cornerstoneparams-và-cornerstoneextra). |
| `cornerStoneViewDelegate` | Tuỳ chọn | Nhận kết quả, thay đổi chiều cao, yêu cầu padding, xem [2.3](#23-cornerstoneviewdelegate). Không truyền thì widget vẫn render. |
| `backgroundColor: Color?` | Tuỳ chọn | Màu nền phía sau widget. iOS: mặc định là màu nền của theme; Android: không nền. |

Widget tự quyết định chiều cao theo nội dung; bạn không cần set `height`.

### 2.2 `CornerStoneParams` và `CornerStoneExtra`

`CornerStoneParams(context: Any? = null, extra: CornerStoneExtra? = null)`:

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `extra` | **Bắt buộc** (trên thực tế) | Cấu hình widget. `null` thì không có `refId`, widget không có dữ liệu. |
| `context` | Tuỳ chọn | Không cần truyền. |

`CornerStoneExtra`:

| Trường | Kiểu | Bắt buộc | Mặc định | Ý nghĩa |
|---|---|---|---|---|
| `refId` | `String?` | **Bắt buộc** | `null` | Mã màn hình / vị trí cornerstone cần lấy dữ liệu. |
| `blockId` | `String?` | **Nên truyền** | `null` | Block cần hiện (khớp `block_id` trong dữ liệu). Nếu bỏ trống, Android sẽ tìm block tên `""` và không thấy gì, nên **luôn truyền**. |
| `serviceId` | `String?` | Tuỳ chọn | `null` | Mã dịch vụ, host dùng khi lấy dữ liệu (ví dụ `"Default"`, `"ExploreTab"`). |
| `extParams` | `Map<String, Any?>?` | Tuỳ chọn | `null` | Tham số bổ sung cho request lấy dữ liệu (ví dụ `tid` của giao dịch). Host nhận ở dạng chuỗi JSON. |
| `itemSpacing` | `Int?` | Tuỳ chọn | `8` | Khoảng cách giữa các item (hiệu lực trên iOS). |
| `useMockData` | `Boolean?` | Tuỳ chọn | `false` | `true`: dùng dữ liệu mẫu để test giao diện (hiệu lực trên iOS). Production để `false`. |
| `shouldKeepCacheForSession` | `Boolean?` | Tuỳ chọn | `false` | **Chỉ iOS.** `true`: giữ cache dữ liệu của `refId` suốt phiên, không xoá khi view biến mất. Dùng cho màn hình bạn vào / ra nhiều lần (ví dụ tab). |

### 2.3 `CornerStoneViewDelegate`

Cả 3 hàm đều có sẵn cài đặt rỗng, chỉ override cái bạn cần.

| Hàm | Khi nào gọi | Bạn nên làm |
|---|---|---|
| `onUpdateData(data: CornerStoneModel)` | Widget có kết quả. `data.data` là chuỗi JSON. | Coi là **tín hiệu**: có `errorCode` trong JSON = lỗi; chuỗi `"null"` hoặc rỗng = không có block (chỉ Android gọi trường hợp này; iOS không gọi). Cấu trúc JSON khác nhau giữa 2 nền tảng nên không nên parse chi tiết. Ví dụ: đổi state "đã có dữ liệu" để hiện tiêu đề. |
| `onLayoutChanged(event: LayoutEvent)` | Chiều cao nội dung đổi. `event.height` (dp), `event.width`. | Tuỳ chọn. Dùng để ẩn / hiện phần xung quanh widget, ví dụ `showTitle = event.height > 10`. `height = 0` là widget đang rỗng. |
| `onModifier(event: CornerStoneEvent)` | Widget cần thông tin từ bạn. Hiện có `CornerStoneEvent.PaddingRequested`. | Xem bên dưới. Với mọi event khác (kể cả `CustomEvent`, hiện chưa được phát) cứ bỏ qua (`else -> {}`). |

**`PaddingRequested(callback)`** — widget hỏi padding bao quanh. Gọi `event.callback(PaddingValues(start, top, end, bottom))`
(đơn vị dp, kiểu `Float`) để đặt padding. Không gọi thì không có padding. Padding **chỉ áp khi widget có nội dung**
(chiều cao > 0), nên widget rỗng không để lại khoảng trống thừa.

```kotlin
override fun onModifier(event: CornerStoneEvent) {
    when (event) {
        is CornerStoneEvent.PaddingRequested ->
            event.callback(PaddingValues(start = 12f, top = 0f, end = 12f, bottom = 16f))
        else -> {}
    }
}
```

### 2.4 Lưu ý khi dùng

- **`remember` `CornerStoneExtra` và delegate** như ví dụ, để không tạo lại mỗi lần recompose.
- **Đổi `blockId` mà giữ nguyên `refId`:** widget không tự dựng lại. Bọc trong `key(blockId) { ... }` để buộc dựng lại.
- **Không có nội dung:** iOS không gọi `onUpdateData` khi không có block. Nếu bạn đang chờ dữ liệu để hiện UI, hãy đặt thêm timeout
  (ví dụ 5 giây, hết giờ thì coi như không có dữ liệu) hoặc theo dõi `onLayoutChanged`.
- Không cần tự xử lý chiều cao: Android co theo nội dung, iOS được cập nhật qua `onLayoutChanged` nội bộ.

---

## 3. Mini app (React Native)

Dùng component `CornerStoneWidget` của package `@momo-platform/cornerstone-native`. Package tự xử lý khác biệt giữa
Android và iOS, nên code mini app **giống nhau cho cả hai hệ điều hành**.

```tsx
import { CornerStoneWidget } from '@momo-platform/cornerstone-native';

<CornerStoneWidget
  params={{
    refId: 'AllServiceScreen',
    blockId: 'AllServiceScreen_Default_block_1',
  }}
/>
```

Xem [trang Mini App (RN) trong tab Documentation](/docs?doc=INTEGRATION) để biết đầy đủ props.

---

## 4. Checklist khi widget không hiện

1. Đã đăng ký handler `onRequestCornerStone` **trước** khi widget xuất hiện chưa (native)? Với KMM và mini app, host đã làm sẵn.
2. `refId` đúng chưa? Native: key là `ref_id` (Android) / `refId` (iOS).
3. `blockId` có khớp `block_id` trong dữ liệu không, và không phải chuỗi rỗng?
4. Dữ liệu trả về có dạng `{"lazy_loads": [...]}` (không bọc thêm lớp `data`) không?
5. `onLoaded` / `onUpdateData` báo gì? `errorCode` `204` là dữ liệu rỗng, `408` là quá 30 giây, `520` là chưa đăng ký handler hoặc lỗi không xác định.
6. Chiều cao `0` nghĩa là rỗng hoặc lỗi, kiểm tra như bước 3 và 5.
