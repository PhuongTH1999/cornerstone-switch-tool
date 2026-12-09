# Viết release notes

Áp dụng cho hai package `cornerstone-native` (Mini App) và `native-widget` (Native / KMM). Release notes giúp các team khác biết **version mới thay đổi gì** và **team họ có cần sửa code không**. Người đọc thường không có thời gian đọc changelog kỹ thuật, nên hãy viết ngắn và rõ.

## Khi nào viết

Ngay sau mỗi lần release. Changelog tự động đã có sẵn trên [ChangeLog](/docs?doc=changelog); release notes là phần bạn viết thêm cho người đọc.

## Cách viết

1. Mở [ChangeLog](/docs?doc=changelog), chọn package và version vừa release.
2. Bấm **Chỉnh sửa**.
3. Chọn loại release: **Feature** (tính năng mới) hoặc **Hotfix** (sửa lỗi gấp). Để trống thì hiện là "Chưa phân loại"; tool không tự đoán.
4. Điền hai phần:
   - **Tóm tắt và Thay đổi gì:** version này làm gì, ai bị ảnh hưởng.
   - **Các team cần làm gì:** checklist các việc cần làm. Không cần làm gì thì bấm **Không cần sửa code**.
5. Ghi tên bạn ở ô **Tên người sửa**, rồi lưu.

Khi mở form, phần nào còn trống đã có sẵn **khung mẫu** ở dưới, kèm dòng khai báo dependency đúng package và version. Nếu có changelog tự động, nó nằm dưới "Thay đổi gì" để bạn chuyển vào bảng. Khung mẫu **chỉ được lưu khi bạn sửa nội dung**; mở rồi huỷ thì không ghi gì. Cần khung lại từ đầu thì bấm **Chèn khung mẫu**.

## Khung mẫu

Tiêu đề và hai mục đầu nằm ở phần thứ nhất; hai mục sau nằm ở phần "Các team cần làm gì". Bạn được đổi tên, bỏ hay thêm mục tuỳ ý.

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

**Mẹo viết cho người không làm kỹ thuật:**

- Câu đầu tiên của phần Tóm tắt hiện ngay trong danh sách version. Hãy để nó nói được điều quan trọng nhất.
- Ghi rõ **ai bị ảnh hưởng** (Mini App nào, màn hình nào) và **ai không bị ảnh hưởng**.
- Mỗi việc cần làm là một dòng checklist, bắt đầu bằng động từ: "Cập nhật…", "Kiểm tra…".

## Trình soạn thảo

- Soạn trực tiếp như văn bản thường: tiêu đề, in đậm, danh sách, checklist, bảng, khối code, link. Có chế độ **Markdown** để dán hoặc sửa thô.
- Khối code được tô màu cho Kotlin, Swift, TypeScript, JavaScript, JSON, Bash/Shell, Gradle, Groovy, XML, YAML, Properties, Diff.
- Hiện ai cũng sửa được, chưa cần đăng nhập. Vì vậy HTML thô hiện dạng chữ, và link chỉ nhận `http(s)`, `mailto:` hoặc đường dẫn trong tool.

## Người đọc thấy gì

- **Danh sách version:** version, ngày, nhãn Feature/Hotfix, câu đầu tiên của phần Tóm tắt và câu đầu tiên của phần "Các team cần làm gì".
- **Trang chi tiết:** đọc liền một mạch, có nút **Sao chép link** để gửi cho team khác. Phần "Các team cần làm gì" nằm trong một khung riêng để dễ thấy.
- Checklist bấm được để người đọc tự đánh dấu, nhưng **không lưu** lên server.
- Version chưa có release notes: hiện changelog tự động, phần "Các team cần làm gì" để trống kèm dòng khai báo dependency.

---

## Chi tiết kỹ thuật (cho maintainer)

### Dữ liệu

| Trường | Ai ghi | Nội dung |
|--------|--------|----------|
| `changelog` | Script publish, qua `POST /packages/sync` | Changelog tự động lúc release. Câu giữ chỗ `Release <version>` (script gửi khi CHANGELOG.md không có mục cho version đó) được coi như trống: không hiện ở danh sách, trang chi tiết, mục thu gọn hay khung mẫu |
| `release_type` | Người dùng trong tool (sync chỉ điền khi đang trống) | `feature` hoặc `hotfix`; trống là **Chưa phân loại** (tool không tự đoán) |
| `summary` | Người dùng trong tool | Markdown (GFM): dòng `# H1` là tiêu đề tài liệu, rồi mặc định mục **Tóm tắt** và **Thay đổi gì** |
| `service_action` | Người dùng trong tool | Markdown (GFM): mục **Các team cần làm gì** (checklist, dòng khai báo dependency) và **Lưu ý** |
| `notes_updated_at`, `notes_updated_by` | be-platform, mỗi lần tool lưu | Thời điểm và người sửa lần cuối (lưu không kèm tên thì người sửa thành trống) |

`POST /packages/sync` **không bao giờ ghi đè** `summary`, `service_action` và `notes_*`, nên publish hay sync lại không làm mất release notes.

Tool ghép `summary` và `service_action` thành một trang: `# H1` đầu tiên của `summary` là tiêu đề trang (không lặp lại trong nội dung), các `##` là mục. `summary` chưa có H1 (bản cũ) thì tiêu đề là "<nhãn package> <version>". Dữ liệu lưu là GFM, gửi nguyên văn (be-platform lưu verbatim).

Link chi tiết: `/docs?doc=changelog&pkg=<tên package>&version=<version>`. Ô **Tên người sửa** tự điền tên user đã đăng nhập thật (user giả `admin` khi dev thì bỏ qua) hoặc tên nhập tay, và được nhớ trên trình duyệt.

### API (be-platform, `cornerstone-package`)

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
