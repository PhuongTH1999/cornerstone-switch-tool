# Đồng bộ tài liệu từ native-widget

Tài liệu SDUI spec, tài liệu từng component và hướng dẫn tích hợp Native/KMM do repo **native-widget** sở hữu. Tool chỉ giữ bản sao, cập nhật bằng một lệnh.

## Nguồn nào đồng bộ gì

| Nội dung | Cách cập nhật |
|----------|---------------|
| **Changelog** `native-widget` | Tự động: native-widget đẩy changelog lên registry API mỗi lần release. Tab **ChangeLog** đọc `momo-platform/native-widget`. Release notes viết tay sửa trong tool (xem [Viết release notes](/docs?doc=release-notes)). |
| Hướng dẫn Native/KMM (và SDUI spec, tài liệu component khi nguồn đã có bản mới) | Chạy `npm run sync:native-widget` (xem bên dưới), review diff, commit. |
| Changelog `cornerstone-native` (Mini App) | Đã có sẵn trên registry API, không cần làm gì. Release notes viết tay sửa trong tool như trên. |
| Giới thiệu, SDUI là gì?, Tổng quan tích hợp, Mini App (RN), API, Viết release notes, Preview layout | Viết tay trong tool: file trong `docs/` và bản copy giống hệt ở `public/docs/` (trang Docs đọc bản ở `public/docs/`). Sửa thì sửa cả hai. |

## Lệnh

```bash
# Từ một git tag/branch/commit của native-widget (mặc định repo: /Users/bin/Documents/native-widget)
npm run sync:native-widget -- --ref v1.1.0

# Từ một thư mục (working tree), ví dụ worktree đang sửa tài liệu
npm run sync:native-widget -- --source /đường/dẫn/native-widget

# Chỉ lấy một vài doc theo id (phân tách bằng dấu phẩy)
npm run sync:native-widget -- --source /đường/dẫn/native-widget --only integration-guide

# Kiểm tra drift: không ghi file, thoát mã 1 và liệt kê file lệch
npm run sync:native-widget -- --ref v1.1.0 --check

# Repo native-widget ở chỗ khác
npm run sync:native-widget -- --ref v1.1.0 --repo /path/to/native-widget
```

Cần đúng một trong `--ref` hoặc `--source`. Mã thoát: `0` thành công / không drift, `1` có drift (chỉ với `--check`), `2` lỗi (tham số sai, thiếu manifest, không đọc được file).

`--ref` đọc bằng `git show`, không đụng working tree của native-widget nên an toàn khi repo đó đang ở nhánh khác.

## Manifest

Script đọc `docs/sync-manifest.json` trong native-widget:

```json
{
  "formatVersion": 1,
  "package": "@momo-platform/native-widget",
  "specVersion": "1.1.1",
  "docs": [
    { "id": "sdui-spec", "source": "docs/sdui-spec.md", "kind": "spec", "documentVersion": "1.1.1" },
    { "id": "sdui-button", "source": "docs/sdui/button.md", "kind": "component", "documentVersion": "1.1.1" },
    { "id": "integration-guide", "source": "docs/integration-guide.md", "kind": "integration", "documentVersion": "1.1.0" },
    { "id": "integration-flows", "source": "docs/integration-flows.md", "kind": "integration", "documentVersion": "1.1.0" },
    { "id": "android-fabric", "source": "docs/android-fabric.md", "kind": "reference", "documentVersion": "unversioned" }
  ]
}
```

native-widget quyết định **file nguồn và version**. Tool quyết định **đường dẫn đích** (bảng map trong `scripts/sync-native-widget.ts`):

| `id` | Ghi vào |
|------|---------|
| `sdui-spec` | `docs/sdui/sdui-spec.md` |
| `sdui-<type>` (kind `component`) | `docs/sdui/<file>` theo entry cùng `id` trong `docs/sdui/manifest.json` (vd. `pageIndicator` → `components/page-indicator.md`) |
| `integration-guide` | `docs/integration/native-kmm.md` và `public/docs/native-kmm.md` |
| `integration-flows` | không map (tài liệu nội bộ của native-widget, chỉ in `Bỏ qua`) |

Ngoài việc ghi file, script cập nhật `specVersion` và `documentVersion` của từng component trong `docs/sdui/manifest.json` (sửa tại chỗ, giữ nguyên định dạng).

Các trường hợp đặc biệt:

- **`id` chưa có đích** (không có trong bảng map, kind `reference`, hoặc component chưa có entry trong `docs/sdui/manifest.json`): in `Bỏ qua <id>` và bỏ qua. Muốn thêm component mới: thêm entry vào `docs/sdui/manifest.json` trước, rồi chạy lại.
- **Chặn hạ version (downgrade guard)**: nếu `documentVersion` của `sdui-spec` hoặc một component ở nguồn **thấp hơn** bản đang có trong `docs/sdui/manifest.json`, script từ chối ghi và liệt kê doc bị chặn (`--check` thoát mã `1`, ghi thật thoát mã `2`). Cách xử lý: dùng nguồn mới hơn, lấy riêng doc cần bằng `--only <id>`, hoặc thêm `--allow-downgrade` nếu cố ý. So sánh chỉ xét phần số của version (`1.1.1`).
- **Doc của tool mà nguồn không có** (vd. component): script báo `Nguồn không có component: …` và **giữ nguyên**, không bao giờ xóa hay làm rỗng.
- **Ref không có manifest** (bản native-widget cũ): báo lỗi rõ ràng, không ghi gì. Không có bảng map dự phòng vì đoán sai danh sách file còn nguy hiểm hơn là dừng lại. Dùng ref mới hơn hoặc `--source`.
- **`formatVersion` khác `1`**, trùng `id`, `source` tuyệt đối hoặc chứa `..`: báo lỗi.
- File được liệt kê nhưng không đọc được: báo lỗi, không ghi file nào.

## Quy trình mỗi lần native-widget release

1. native-widget release → changelog tự lên registry (tab ChangeLog tự cập nhật). Mở version mới trong tab ChangeLog, bấm **Chỉnh sửa**, chọn **Feature/Hotfix** và điền khung tài liệu (đặc biệt là **Các team cần làm gì**, hoặc bấm **Không cần sửa code**). Cách viết: [Viết release notes](/docs?doc=release-notes).
2. Trong tool: `npm run sync:native-widget -- --ref <tag>`.
3. Xem `git diff docs/ public/docs/`, chạy `npm test`, rồi commit.
4. CI hoặc trước khi deploy: `npm run sync:native-widget -- --ref <tag> --check` phải thoát mã `0`.

## Trạng thái hiện tại

Tool đang giữ SDUI spec 1.1.1 và tài liệu 10 component, đến từ nhánh `fix/button_sdui` của native-widget (chưa merge vào `main`). Nhánh `main`/tag `v1.1.0-rc.3` chỉ có spec 1.0.x và chưa có tài liệu component, nên manifest của `main` chỉ liệt kê spec, `integration-guide`, `integration-flows` (nội bộ) và các tài liệu tham chiếu. Vì vậy hiện chỉ `integration-guide` được đồng bộ (`--only integration-guide`); đồng bộ đầy đủ spec và component chỉ khả dụng từ `main` sau khi `fix/button_sdui` được merge và manifest có thêm các entry `sdui-<component>`.

## Thử không ghi vào repo

`--target <thư mục>` đổi gốc repo tool để thử trên bản copy: cần thư mục chứa sẵn `docs/sdui/manifest.json`.

```bash
cp -R docs /tmp/docs-scratch/docs
npm run sync:native-widget -- --source <native-widget> --only integration-guide --target /tmp/docs-scratch
```

## Lưu ý

- Không sửa tay các file đã đồng bộ (`docs/sdui/sdui-spec.md`, `docs/sdui/components/*.md`, `native-kmm.md`): lần sync sau sẽ ghi đè. Sửa ở native-widget.
- Link tương đối kiểu `../android/...` trong `native-kmm.md` trỏ vào repo native-widget nên tool hiển thị chúng dạng code, không bấm được.
- Hợp đồng SDUI JSON dùng chung với native-widget: đổi schema hoặc renderer preview ảnh hưởng hợp đồng thì báo owner native-widget.
