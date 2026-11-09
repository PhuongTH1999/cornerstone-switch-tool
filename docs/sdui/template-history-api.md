# Prompt — SDUI Template Version History API

> Prompt để giao cho BE (hoặc AI agent chạy trong repo backend `cornerstone-package`) implement lịch sử chỉnh sửa SDUI template.
> FE (`cornerstone-switch-tool`) đã code sẵn theo contract dưới đây; khi endpoint chưa có (404/405/501), FE tự fallback về lịch sử lưu trong browser.
> Phía FE: `src/hooks/useSDUITemplates.ts` (`listSDUITemplateVersions`), `src/lib/templateHistory.ts`.
>
> **Trạng thái (2026-11-03): đã implement** trong `be-platform/cornerstone-package` (migration `002_create_sdui_template_versions.sql`, `sdui-routes.js`, `sdui-store.js`; tài liệu chính thức: `cornerstone-package/SDUI_API.md`). Khác với prompt bên dưới:
> - API chưa có auth ⇒ tác giả do FE gửi trong field `author` (tự khai), lưu ở `created_by` dạng **string**, không phải object.
> - List trả `{ success, total, limit, versions: [...] }` (không có envelope `data.items`).
> - Version được ghi bằng **trigger Postgres** (supabase-js không chạy transaction nhiều bước); `change_summary` / `updated_by` là 2 cột mới trên bảng template để trigger chép sang version.
> - Thứ tự deploy: chạy migration 002 trên Supabase **trước**, rồi mới deploy Lambda.

---

## Prompt (copy từ đây)

You are working in the backend that serves the Cornerstone SDUI template REST API under
`/api/cornerstone-package/sdui/templates`. Add **version history** for templates: every successful save
creates an immutable snapshot, and a new endpoint lists those snapshots. Follow the existing code style,
auth middleware, response envelope and error format of the current template endpoints. Do not change the
behaviour or response shape of the existing endpoints apart from what is listed here.

### Existing endpoints (do not break)

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/sdui/templates` | — | list templates |
| GET | `/sdui/templates/:id` | — | template detail |
| GET | `/sdui/templates/:id/json` | — | raw SDUI JSON |
| POST | `/sdui/templates` | `{ name, schema }` | create |
| PUT | `/sdui/templates/:id` | `{ name, schema }` | update (overwrites today) |
| DELETE | `/sdui/templates/:id` | — | delete |

All requests carry `Authorization: Bearer <access_token>` (token from `POST /auth/login`, user has `id`, `username`, `email`, `role`).

### 1. Storage

Create a table (Postgres example, adapt to the project's DB / ORM / migration tool):

```sql
CREATE TABLE sdui_template_versions (
  id               BIGSERIAL PRIMARY KEY,
  template_id      TEXT        NOT NULL REFERENCES sdui_templates(id) ON DELETE CASCADE,
  version          INTEGER     NOT NULL,             -- 1, 2, 3… per template
  name             TEXT        NOT NULL,             -- template name at that save
  schema           JSONB       NOT NULL,             -- full SDUI JSON snapshot that was saved
  change_summary   VARCHAR(200),                     -- sent by FE, nullable
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_id    TEXT,
  created_by_name  TEXT,
  created_by_email TEXT,
  UNIQUE (template_id, version)
);
CREATE INDEX sdui_template_versions_template_idx ON sdui_template_versions (template_id, version DESC);
```

Adjust the `template_id` type / FK to match the real templates table.

### 2. Write a version on every save

- `POST /sdui/templates` → after the template row is inserted, insert version `1`.
- `PUT /sdui/templates/:id` → after the template row is updated, insert version `max(version) + 1`.
- Do the template write and the version insert **in one transaction**. Make the version number safe under
  concurrent saves (row lock on the template, or retry on the unique-constraint violation).
- `created_by_*` comes from the authenticated user of the request (never from the body).
- **New optional body field** on both POST and PUT: `change_summary` (string, trim, max 200 chars; longer → cut
  to 200). Store it in `change_summary`. Unknown/missing → `NULL`. Do not reject requests that omit it.
  Example: `{ "name": "Half Banner", "schema": { … }, "change_summary": "+1 added · 3 edited" }`
- If a PUT changes neither `name` nor `schema` (deep-equal JSON), do **not** create a new version.
- `DELETE /sdui/templates/:id` removes its versions (the FK cascade above).

### 3. New endpoint — list versions

```
GET /api/cornerstone-package/sdui/templates/:id/versions?limit=50&before=<version>
```

- Newest first (`version DESC`).
- `limit`: default 50, max 200. `before`: optional, return versions with `version < before` (paging).
- **Do not return `schema`** in the list (it can be large).
- `404` with the usual error body when the template does not exist.
- Same auth as the other template endpoints.

Response `200` (use the same envelope as the other endpoints; FE accepts `data`, `data.items`, or a bare array):

```json
{
  "data": {
    "items": [
      {
        "version": 3,
        "name": "Half Banner",
        "change_summary": "+1 added · 3 edited",
        "created_at": "2026-11-03T08:15:42.000Z",
        "created_by": { "id": "u_123", "username": "phuong.tran18", "email": "phuong.tran18@mservice.com.vn" }
      },
      {
        "version": 2,
        "name": "Half Banner",
        "change_summary": null,
        "created_at": "2026-10-21T03:02:11.000Z",
        "created_by": { "id": "u_456", "username": "an.nguyen", "email": "an.nguyen@mservice.com.vn" }
      }
    ],
    "total": 3
  }
}
```

`created_at` is ISO-8601 UTC. `created_by` may be `null` for backfilled rows.

### 4. (Recommended, same PR) Get one version

```
GET /api/cornerstone-package/sdui/templates/:id/versions/:version
```

Returns the list item fields **plus** `"schema": { … }` (the full snapshot). `404` if the template or version
does not exist. FE does not call it yet; it is for the upcoming preview / restore feature.

### 5. Backfill

Migration: for every existing template with no versions, insert version `1` from its current `name` / `schema`,
`created_at` = the template's `updated_at` (or `created_at`), `created_by_*` = `NULL`,
`change_summary` = `'Initial snapshot'`.

### 6. Tests / acceptance criteria

1. POST creates the template and version 1 with the caller as `created_by`.
2. Two PUTs with changes → versions 2 and 3, newest first in the list, with the `change_summary` that was sent.
3. PUT with identical `name` + `schema` → no new version.
4. PUT without `change_summary` still succeeds; the version has `change_summary = null`.
5. `change_summary` over 200 chars is cut to 200.
6. Two concurrent PUTs on the same template → two distinct version numbers, no 500.
7. List does not contain `schema`; `limit` / `before` page correctly; unknown template → 404.
8. DELETE template → its versions are gone.
9. Existing endpoints keep their current response shape (snapshot / contract tests).
10. Backfill migration is idempotent (running it twice creates no duplicates).

---

## Ghi chú cho FE (không cần đưa vào prompt)

- FE gọi `GET …/:id/versions` khi mở template và khi bấm **History**. 404 / 405 / 501 ⇒ coi như BE chưa hỗ trợ, hiện lịch sử lưu trong browser (localStorage, key `cornerstone_sdui_history:<templateId>`).
- FE chỉ gửi `change_summary` trong POST/PUT sau khi endpoint versions đã trả 200 (tránh BE cũ có validate strict từ chối field lạ).
- Khi BE đã có lịch sử, các bản lưu trong browser **cũ hơn** version sớm nhất của BE vẫn được hiển thị (đánh dấu "this browser"), bản mới hơn bị bỏ để không trùng.
