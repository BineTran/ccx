# Phase 0 spike — kết quả

Ngày: 2026-10-23. CLI: `/opt/homebrew/bin/claude` 2.1.236. Desktop app chạy bản Claude Code riêng 2.1.308.

## 1. Desktop Code tab lấy account từ đâu — ĐÃ RÕ

Session Code tab được desktop app khởi chạy với:

| Env | Ý nghĩa |
|---|---|
| `CLAUDE_CODE_ENTRYPOINT=claude-desktop` | do desktop app khởi chạy |
| `CLAUDE_CODE_EXECPATH=~/Library/Application Support/Claude/claude-code/2.1.308/.../claude` | binary riêng của app, không phải `claude` trong Homebrew |
| `CLAUDE_CODE_ACCOUNT_UUID`, `CLAUDE_CODE_ORGANIZATION_UUID`, `CLAUDE_CODE_USER_EMAIL` | danh tính account do app đưa vào |
| `CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH` | app tự giữ và refresh token |
| `CLAUDE_CODE_OAUTH_SCOPES` | `user:inference user:file_upload user:profile user:sessions:claude_code user:plugins` |
| không có `CLAUDE_CONFIG_DIR` | dùng `~/.claude` → memory dùng chung với profile `main` |

**Account của desktop KHÁC account CLI hiện tại** (`accountUuid` và `organizationUuid` trong env khác `oauthAccount` trong `~/.claude.json`).

Kết luận:
- **(b) swap mode: bị loại.** Desktop không đọc credentials hay `oauthAccount` trong `~/.claude`; nó dùng login của chính app.
- **(a) `env.CLAUDE_CODE_OAUTH_TOKEN` trong settings: chưa thử, khả năng thấp.** App đã đưa auth riêng của nó vào và tự refresh, nhiều khả năng auth đó được ưu tiên. Muốn thử thì phải tạo token dài hạn (`claude setup-token`, cần login trên trình duyệt) và ghi token vào `~/.claude/settings.json`. Khi đó mọi `claude` CLI cũng dùng token này, và token nằm trong file thường.
- **(c) gần như chắc chắn:** đổi account của desktop = đổi login trong app. `ccx use` không làm desktop đổi theo.
- Memory: desktop dùng `~/.claude/projects/.../memory` → chung với mọi profile qua symlink như plan.

## 2. Tên Keychain service theo `CLAUDE_CONFIG_DIR` — ĐÃ RÕ (một phần)
- Login keychain có: `Claude Code-credentials` (profile mặc định `~/.claude`) và 3 entry có hậu tố 8 ký tự hex: `-15ee1582`, `-1dbc37fb`, `-4a10d50d` (2 Pro, 1 Team, token đều hết hạn từ tháng 9–10). Đây là login cũ từ các `CLAUDE_CONFIG_DIR` không còn trên máy.
- Hậu tố không khớp `sha256(path)[:8]` của các đường dẫn đang có trên máy, vì 3 entry trên thuộc các thư mục đã bị xoá.
- **Cập nhật sau `ccx add work`:** service mới là `Claude Code-credentials-ea716870` = `sha256("/Users/tranlongbien/.ccx/profiles/work")[:8]` (đường dẫn tuyệt đối, không có `/` cuối). Công thức đã xác nhận, nhưng ccx vẫn giữ cách so trước/sau login vì công thức là chi tiết nội bộ.
- **Quyết định thiết kế:** không tự tính hash. `ccx add` chụp danh sách service trước và sau khi login, entry mới là của profile đó → lưu vào `~/.ccx/profiles/<name>/ccx.json`. `ccx doctor` liệt kê các entry mồ côi (như 3 entry trên) để bạn quyết định có xoá không.
- Nội dung entry: `{ claudeAiOauth: { accessToken, refreshToken, expiresAt, refreshTokenExpiresAt, scopes, subscriptionType, rateLimitTier }, organizationUuid?, mcpOAuth? }`. `subscriptionType` (`pro`/`team`/`max`) dùng được cho `ccx list` mà không cần gọi mạng.

## 3. Usage endpoint — ĐÃ RÕ
`GET https://api.anthropic.com/api/oauth/usage`, headers `Authorization: Bearer <accessToken>`, `anthropic-beta: oauth-2025-04-20` → 200:

```json
{
  "five_hour":  { "utilization": 0,  "resets_at": null, "limit_dollars": null, "used_dollars": null, "remaining_dollars": null, "locked_reason": null },
  "seven_day":  { "utilization": 22, "resets_at": "2026-10-29T12:59:59.556078+00:00", ... },
  "seven_day_opus": null, "seven_day_sonnet": null, "seven_day_oauth_apps": null,
  "...": "nhiều key nội bộ khác (vd có limit_dollars/used_dollars) — bỏ qua"
}
```
- `ccx` chỉ đọc `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`; key nào `null` thì không hiện; `locked_reason` khác null → hiện "locked".
- `resets_at` có thể là `null` (chưa dùng trong cửa sổ 5h).

## 4. Refresh token — ĐÃ RÕ
- `claude auth status` (có `--json`-style output: loggedIn, authMethod, email, orgId, orgName, subscriptionType) **không** refresh: thời gian sửa Keychain không đổi.
- `claude -p "reply ok" --model haiku --max-turns 1` **có** refresh: Keychain cập nhật, `expiresAt` mới ≈ 8 giờ sau. Tốn rất ít usage.
- Access token sống ~8 giờ → hầu hết lúc mở `ccx usage`, profile nào lâu không dùng sẽ "stale".
- **Quyết định thiết kế:** `ccx refresh <name>` = chạy lệnh Haiku ở trên với `CLAUDE_CONFIG_DIR` của profile (Claude Code tự refresh và tự ghi Keychain, ccx không đụng refresh token). `ccx usage --refresh` làm việc này cho mọi profile stale.
- Khi gọi `claude` từ trong một session desktop phải bỏ các env `CLAUDE_CODE_ACCOUNT_UUID`, `CLAUDE_CODE_ORGANIZATION_UUID`, `CLAUDE_CODE_USER_EMAIL`, `CLAUDE_CODE_OAUTH_SCOPES`, `CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDECODE`, nếu không nó dính danh tính của desktop. `ccx run` luôn làm sạch các env này.

## Tổng kết cho Phase 1
| Câu hỏi | Kết quả |
|---|---|
| Desktop đổi theo `ccx use`? | Không (c). Desktop dùng login của app. |
| Memory chung với desktop? | Có, desktop dùng `~/.claude`. |
| Tìm Keychain của profile | Diff trước/sau login, lưu tên service |
| Usage | Endpoint chạy, shape như trên |
| Refresh | Gọi `claude -p` Haiku cho profile đó |

## 5. VS Code extension — ĐÃ RÕ (2026-10-24, extension 2.1.306 → 2.1.309)
- Setting `claudeCode.claudeProcessWrapper` (scope `machine`, chỉ đặt được ở user settings): extension chạy `<wrapper> <claude có sẵn trong extension> <tham số…>`.
- Mọi lần extension chạy `claude` đều đi qua wrapper, gồm cả `claude auth status --json` (trạng thái login trong UI) lẫn session chính (`--output-format stream-json …`).
- Thư mục làm việc của wrapper = thư mục workspace → chọn account theo project được.
- Extension **không** gắn login riêng: không có `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_SESSION_ACCESS_TOKEN`, `CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH`, `CLAUDE_CODE_USER_EMAIL`; `CLAUDE_CODE_ENTRYPOINT=claude-vscode`.
- Thử thật: wrapper chạy thẳng → `/status` = account của `main`; wrapper đặt `CLAUDE_CONFIG_DIR=~/.ccx/profiles/work` → session mới `/status` = account của `work`. **Đổi account cho VS Code được**, áp dụng cho session mở sau khi đổi.
