# 🔄 Đồng bộ tài liệu từ native-widget

> Dành cho maintainer. Tài liệu SDUI spec, tài liệu từng component và hướng dẫn tích hợp Native/KMM do repo **native-widget** sở hữu. Tool chỉ giữ bản sao, cập nhật bằng một lệnh.

## Nguồn nào đồng bộ gì

| Nội dung | Cách cập nhật |
|----------|---------------|
| **Changelog** `native-widget` | Tự động: native-widget đẩy changelog lên registry API mỗi lần release. Tab **ChangeLog** đọc `momo-platform/native-widget`. Release notes viết tay sửa trong tool (xem [Release notes](#release-notes-trong-tab-changelog)). |
| Hướng dẫn Native/KMM (và SDUI spec, tài liệu component khi nguồn đã có bản mới) | Chạy `npm run sync:native-widget` (xem bên dưới), review diff, commit. |
| Changelog `cornerstone-native` (Mini App) | Đã có sẵn trên registry API, không cần làm gì. Release notes viết tay sửa trong tool như trên. |
| Tổng quan tích hợp, trang Mini App (RN) | Viết tay trong tool: `docs/integration/` và bản copy ở `public/docs/`. |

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

1. native-widget release → changelog tự lên registry (tab ChangeLog tự cập nhật). Mở version mới trong tab ChangeLog, bấm **Chỉnh sửa**, chọn **Feature/Hotfix** và điền khung tài liệu (đặc biệt là **Các team cần làm gì**, hoặc bấm **Không cần sửa code**).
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

## Release notes trong tab ChangeLog

Mỗi version của `cornerstone-native` và `native-widget` có một **tài liệu release** đọc liền một mạch. Tiêu đề và các mục do người viết đặt; tool chỉ thêm dòng thông tin (loại release, version, ngày phát hành, người sửa cuối). Dữ liệu nằm ở các trường:

| Trường | Ai ghi | Nội dung |
|--------|--------|----------|
| `changelog` | Script publish, qua `POST /packages/sync` | Changelog tự động lúc release. Câu giữ chỗ `Release <version>` (script gửi khi CHANGELOG.md không có mục cho version đó) được coi như trống: không hiện ở danh sách, trang chi tiết, mục thu gọn hay khung mẫu |
| `release_type` | Người dùng trong tool (sync chỉ điền khi đang trống) | `feature` hoặc `hotfix`; trống là **Chưa phân loại** (tool không tự đoán) |
| `summary` | Người dùng trong tool | Markdown (GFM): dòng `# H1` là tiêu đề tài liệu, rồi mặc định mục **Tóm tắt** và **Thay đổi gì** |
| `service_action` | Người dùng trong tool | Markdown (GFM): mục **Các team cần làm gì** (checklist, dòng khai báo dependency) và **Lưu ý** |
| `notes_updated_at`, `notes_updated_by` | be-platform, mỗi lần tool lưu | Thời điểm và người sửa lần cuối (lưu không kèm tên thì người sửa thành trống) |

`POST /packages/sync` **không bao giờ ghi đè** `summary`, `service_action` và `notes_*`, nên publish hay sync lại không làm mất release notes.

**Khung tài liệu chuẩn**

```markdown
# <nhãn package> <version> — Có gì mới & các team cần làm gì

## Tóm tắt
Một đoạn ngắn: sửa/thêm gì, áp dụng cho app nào, API và props có đổi không.
- **Ai bị ảnh hưởng:** …
- **Cần làm:** …
- **App ngoài phạm vi:** …

## Thay đổi gì
| Hạng mục | Thay đổi |
| --- | --- |
| … | … |
Xem diff đầy đủ: [link compare](…)

## Các team cần làm gì
- [ ] Cập nhật `package.json` lên đúng version
- [ ] Chạy `yarn install`
- [ ] …
(khối ```json chứa "@momo-platform/<package>": "<version>")

## Lưu ý
- **…:** …
```

Tiêu đề và hai mục đầu nằm trong `summary`, hai mục sau trong `service_action`. Tool ghép chúng thành một trang: `# H1` đầu tiên của `summary` là tiêu đề trang (không lặp lại trong nội dung), các `##` là mục. Mọi heading là nội dung thường: người viết đổi tên, bỏ hay thêm mục tuỳ ý. `summary` chưa có H1 (bản cũ) thì tiêu đề là "<nhãn package> <version>".

**Hiển thị**

- Danh sách: version, ngày, nhãn Feature/Hotfix, câu đầu tiên của `summary` (bỏ qua tiêu đề và heading; trống thì lấy từ `changelog`) và câu đầu của `service_action` nếu đã có.
- Chi tiết: `/docs?doc=changelog&pkg=<tên package>&version=<version>`, chia sẻ được bằng nút **Sao chép link**. Dòng thông tin dưới tiêu đề có nhãn loại release, `package@version`, ngày phát hành, người/giờ sửa cuối và link nhảy tới phần các team cần làm. Phần `service_action` có vạch nhấn bên trái để dễ thấy.
- Version chưa có release notes: hiện changelog tự động, phần các team cần làm hiện trạng thái trống kèm dòng khai báo dependency.
- Checklist trên trang đọc bấm được để người đọc tự theo dõi, **không lưu** lên server.
- Changelog tự động vẫn xem được ở mục thu gọn cuối trang khi đã có `summary`.

**Chỉnh sửa**

- Bấm **Chỉnh sửa** ở trang chi tiết. Hiện ai cũng sửa được, chưa cần đăng nhập. Ô **Tên người sửa** tự điền tên user đã đăng nhập thật (user giả `admin` tự đăng nhập khi dev thì bỏ qua) hoặc tên nhập tay; tên được nhớ trên trình duyệt.
- Trường nào còn trống sẽ mở sẵn **khung tài liệu chuẩn** ở trên: tiêu đề gợi ý lấy từ nhãn package và version đang xem, kèm dòng khai báo dependency đúng package và version. Nếu có changelog tự động, nó được đặt dưới "Thay đổi gì" để chuyển vào bảng. Khung **chỉ được lưu khi bạn sửa nội dung**; mở rồi huỷ không ghi gì.
- Nút **Chèn khung mẫu** (cả hai phần) và **Không cần sửa code** (phần "Các team cần làm gì").
- Trình soạn thảo kiểu WYSIWYG (Milkdown, chỉ tải khi mở form): kiểu đoạn (tiêu đề tài liệu `#`, tiêu đề mục `##`, ...), in đậm/nghiêng/gạch ngang, code trong dòng, link, danh sách, **checklist** (bấm ô vuông để đánh dấu), trích dẫn, bảng (thêm/xoá hàng, cột), khối code có chọn ngôn ngữ, hoàn tác. Chế độ **Markdown** để dán hoặc sửa thô.
- Dữ liệu lưu là GFM, cùng định dạng với `changelog`, gửi nguyên văn (be-platform lưu verbatim) nên bản cũ hiển thị được mà không cần chuyển đổi.
- Tô màu code (trang đọc lẫn editor): Kotlin, Swift, TypeScript, JavaScript, JSON, Bash/Shell, Gradle, Groovy, XML, YAML, Properties, Diff. Ngôn ngữ khác hiện dạng code thường.
- Nội dung do ai cũng sửa được nên được coi là không tin cậy: HTML thô hiện dạng chữ, link chỉ nhận `http(s)`, `mailto:` hoặc đường dẫn trong tool.
- Lỗi đã biết của server được giải thích bằng tiếng Việt (ví dụ `503` khi be-platform chưa chạy migration), kèm câu gốc.

**API (be-platform, `cornerstone-package`)**

```http
GET   /packages/:scope/:name/versions
PATCH /packages/:scope/:name/versions/:version
```

Body của `PATCH` (mọi key đều tuỳ chọn, cần ít nhất một trong ba trường nội dung; key lạ bị từ chối):

```json
{
  "release_type": "hotfix",
  "summary": "# Tiêu đề\n\n## Tóm tắt\n\n...",
  "service_action": null,
  "updated_by": "ten.nguoi.sua"
}
```

- Thiếu key: giữ nguyên. `null`, chuỗi rỗng hoặc chỉ khoảng trắng: xoá trường đó. `release_type` chỉ nhận `feature`, `hotfix` hoặc `null`.
- `summary`/`service_action` lưu nguyên văn. Tool giới hạn 50.000 ký tự mỗi phần; server cho tối đa 256 KB mỗi phần (quá thì `413`).
- `:version` được encode (`encodeURIComponent`), kể cả bản pre-release.
- Thành công: `200 { "success": true, "package_name": "...", "version": { ...dòng đã cập nhật } }`; tool cập nhật đúng version đó, không tải lại danh sách.
- Lỗi: `{ "success": false, "error": "..." }` với `400` (dữ liệu sai), `404` (`Package not found` / `Version not found`), `413` (quá lớn), `503` (`Release notes storage is not initialized`, khi chưa chạy migration), `500`. Câu `error` hiện thẳng cho người dùng.

Khi API chưa trả các trường mới (bản be-platform cũ hoặc chưa chạy migration), tab ChangeLog vẫn hiển thị như trước: không có nhãn, "Thay đổi gì" lấy từ `changelog`, "Các team cần làm gì" hiện trạng thái trống. Riêng nút lưu sẽ báo lỗi cho tới khi be-platform có `PATCH`.

## Lưu ý

- Không sửa tay các file đã đồng bộ (`docs/sdui/sdui-spec.md`, `docs/sdui/components/*.md`, `native-kmm.md`): lần sync sau sẽ ghi đè. Sửa ở native-widget.
- Link tương đối kiểu `../android/...` trong `native-kmm.md` trỏ vào repo native-widget nên tool hiển thị chúng dạng code, không bấm được.
- Hợp đồng SDUI JSON dùng chung với native-widget: đổi schema hoặc renderer preview ảnh hưởng hợp đồng thì báo owner native-widget.
