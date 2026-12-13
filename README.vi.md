# claude-tabs (`ccx`)

[English](README.md) · **Tiếng Việt**

Nhiều account Claude Code trên một Mac: mỗi account là một profile (`CLAUDE_CONFIG_DIR` riêng), mọi profile dùng chung memory/settings/skills, xem usage 5 giờ / 7 ngày của tất cả, đổi account theo tab hoặc toàn máy.

> **Không phải công cụ chính thức của Anthropic.** ccx là dự án cá nhân, không liên kết hay được Anthropic xác nhận. Nó dựa vào chi tiết nội bộ của Claude Code (API usage không công khai, cách lưu login trong Keychain), nên có thể hỏng khi Claude Code cập nhật. Dùng cho nhiều account **của chính bạn**; không dùng để chia sẻ account cho người khác. Dùng theo [Điều khoản của Anthropic](https://www.anthropic.com/legal/consumer-terms).
>
> *Not an official Anthropic tool. Not affiliated with or endorsed by Anthropic. Relies on undocumented Claude Code internals and may break on updates. Use only with your own accounts.*

Chỉ hỗ trợ macOS (login nằm trong Keychain). Cần Node ≥ 20 và Claude Code đã cài (`claude` trong PATH).

Giao diện tiếng Việt khi `LANG` bắt đầu bằng `vi`, còn lại là tiếng Anh. Ép ngôn ngữ bằng `export CCX_LANG=vi` (hoặc `en`) trong `~/.zshrc`.

## Cài

```bash
npm install -g claude-tabs
echo 'eval "$(ccx init zsh)"' >> ~/.zshrc   # hàm claude() và cx
exec zsh
ccx add work                                 # thêm account thứ hai (đăng nhập trên trình duyệt)
```

Account đang dùng (`~/.claude`) có sẵn với tên `main`, không bị đổi gì.

Dùng Starship thì thêm vào `~/.config/starship.toml` để thấy profile bên phải prompt (`right_format` phải nằm trước bảng `[...]` đầu tiên; `CCX_SHOW` do hàm zsh cập nhật trước mỗi prompt). Không dùng Starship thì ccx tự đặt `RPROMPT` (tắt bằng `CCX_RPROMPT=0`).

```toml
right_format = "${env_var.CCX_SHOW}"

[env_var.CCX_SHOW]
format = "[\\[claude:$env_value\\]]($style)"
style = "dimmed"
```

Menu bar (tuỳ chọn): cài [SwiftBar](https://github.com/swiftbar/SwiftBar), rồi chép plugin vào thư mục plugin của SwiftBar (npm không giữ quyền chạy của file, nên cần `chmod`):

```bash
cp "$(ccx init swiftbar)" "<thư mục plugin SwiftBar>/ccx.30s.sh" && chmod +x "<thư mục plugin SwiftBar>/ccx.30s.sh"
```

Statusline (tuỳ chọn): đặt `statusLine.command` trong `~/.claude/settings.json` thành `ccx statusline`.

Extension VS Code (tuỳ chọn): `ccx vscode install` (xem [VS Code](#vs-code)).

## Dùng

| Lệnh | Việc |
|---|---|
| `ccx add work` | thêm account **mới**: tạo profile `~/.ccx/profiles/work`, symlink phần dùng chung, đăng nhập trong cửa sổ ẩn danh (`--email`, `--sso` truyền cho bước đăng nhập). Nếu account đã có ở profile khác thì login không được giữ (không báo lỗi, profile giữ nguyên) |
| `ccx login work` / `ccx logout work` | đăng nhập lại hoặc đổi account cho profile / đăng xuất nhưng giữ profile (dùng được cho cả `main`) |
| `ccx list` | profile, email, plan, trạng thái token (★ mặc định, ● tab này) |
| `cx work` / `cx` / `cx -` | ghim account cho **tab hiện tại** / xem / bỏ ghim |
| `ccx use work` / `ccx use --auto` | đổi mặc định cho tab chưa ghim và terminal mới |
| `ccx tab work` | mở tab iTerm2 (hoặc cửa sổ Terminal) đã ghim `work` |
| `ccx run team -- -p "…"` | chạy `claude` một lần bằng account khác |
| `ccx usage [--refresh] [--json]` | usage mọi account; `--refresh` làm mới token hết hạn |
| `ccx refresh team` | làm mới token (gửi 1 prompt Haiku rất ngắn) |
| `ccx memory` | memory của thư mục hiện tại và profile nào dùng chung |
| `ccx mcp [sync \| rm <server>]` | MCP server scope user của mọi profile; `sync` chép server sang profile còn thiếu, `rm` xoá một server ở mọi profile |
| `ccx doctor [--fix] [--prune-keychain]` | kiểm tra symlink, memory bị tách, Keychain entry mồ côi |
| `ccx remove work` | xoá profile, login trong Keychain và các thư mục VS Code gắn với nó; không đụng phần dùng chung |
| `ccx uninstall` | gỡ toàn bộ ccx: mọi profile và login, wrapper VS Code, `~/.ccx` (`~/.claude` giữ nguyên; `--logout-main` để đăng xuất cả `main`) |
| `ccx vscode install` / `use work` / `status` | cho extension Claude Code trong VS Code đổi theo ccx, gắn account cho từng thư mục |

Account được chọn theo thứ tự: `CCX_PROFILE` của tab (`cx`) → `~/.ccx/current` (`ccx use`) → `main` (`~/.claude`).

## VS Code

`ccx vscode install` chép một wrapper shell nhỏ vào `~/.ccx/vscode-wrapper.sh` và trỏ setting `claudeCode.claudeProcessWrapper` của extension vào đó (settings được sao lưu vào `~/.ccx/backups/` trước). Chỉ sửa editor có cài extension Claude Code (VS Code, Insiders, Cursor, Windsurf, VSCodium; `--all` cho các editor còn lại), không bao giờ ghi lại `settings.json` có comment, và không thay wrapper của người khác nếu không có `--force`.

Mỗi lần extension chạy `claude`, wrapper chọn account theo thư mục workspace:

1. thư mục gần nhất đã gắn bằng `ccx vscode use <tên>` (chạy trong project, hoặc `--dir <thư mục>`; `ccx vscode use -` để bỏ gắn),
2. account mặc định (`ccx use`),
3. `main`.

Extension không tự gắn login riêng, nên session mới chạy đúng bằng account đó. Thay đổi áp dụng cho session mở sau. `ccx vscode status` cho biết thư mục hiện tại dùng account nào; `ccx vscode uninstall` gỡ setting.

## GitHub account (tùy chọn)

Các platform độc lập nhau: `ccx <lệnh>` (hoặc `ccx claude <lệnh>`) quản lý account Claude, `ccx github <lệnh>` quản lý account GitHub. Chưa chạy `ccx github add` thì ccx không đụng gì tới GitHub.

```sh
ccx github add work --login my-work-login   # dùng lại login đã có trong `gh auth status`
ccx github add bine                         # hoặc đăng nhập mới trên trình duyệt
```

Login nằm trong kho của gh (gh ≥ 2.40). ccx cài shim `git`/`gh` nhỏ vào `~/.ccx/bin`, chọn account ở mỗi lần gọi, nên một phiên Claude làm được ở repo của nhiều account. Shim đặt token gh, credential HTTPS của git, tác giả commit và SSH key (nếu có `--ssh-key`). Token không được export vào shell.

Có 4 cách chọn account, chỉ cần dùng 1; nếu nhiều cách cùng khớp thì cách đứng trước thắng:

1. `cx github <tên>` — ghim cho tab terminal này (`cx github -` bỏ ghim)
2. `ccx github bind <tên> [dir]` — một thư mục và mọi thứ bên trong
3. `ccx github owners <tên> +org` — repo có owner của `origin` thuộc đúng 1 account (tự điền login và các org của nó)
4. `ccx github use <tên>` — mặc định toàn máy

`ccx github which` cho biết thư mục dùng account nào và vì sao. Không cách nào khớp thì git/gh chạy như cũ.

GitHub MCP server nhận `GITHUB_PERSONAL_ACCESS_TOKEN` theo thư mục lúc mở `claude`; `cd` sau đó không đổi.

## Cửa sổ đăng nhập

`ccx add` và `ccx login` mở trang đăng nhập claude.ai trong **cửa sổ ẩn danh** (Edge InPrivate, Chrome/Brave Incognito, Firefox Private Window), nên account đang đăng nhập ở trình duyệt hằng ngày không bao giờ bị chọn nhầm. ccx dùng trình duyệt mặc định nếu nó mở được cửa sổ ẩn danh từ dòng lệnh; không thì lần lượt Chrome, Edge, Brave, Firefox. Chọn bằng `--browser chrome|edge|brave|firefox`, dùng cửa sổ thường với `--browser default`, hoặc chỉ in link với `--browser none`. Biến `CCX_BROWSER` đặt lựa chọn mặc định. (ccx làm điều này bằng cách đặt biến `BROWSER` cho `claude auth login`.)

## Cách hoạt động

- Mỗi profile là một thư mục `~/.ccx/profiles/<tên>` dùng làm `CLAUDE_CONFIG_DIR`. Login (Keychain) và `.claude.json` riêng theo profile.
- `settings.json`, `CLAUDE.md`, `skills/`, `plugins/`, `agents/`, `commands/`, `output-styles/`, `projects/` (memory + lịch sử session), `plans/` là symlink về `~/.claude`, nên memory account nào ghi thì account khác đều thấy.
- MCP server thêm bằng `claude mcp add -s user` nằm trong `.claude.json` riêng của từng profile, nên symlink không chia sẻ được. `ccx mcp sync` chỉ chép key `mcpServers` giữa các profile (server có cấu hình khác nhau ở hai profile thì để nguyên); server scope local và connector của claude.ai không đồng bộ, server OAuth có thể phải `/mcp` → Authenticate một lần mỗi profile. MCP của plugin đã dùng chung qua `plugins/`.
- Usage lấy từ endpoint mà `/usage` của Claude Code dùng, cache 60 giây ở `~/.ccx/usage-cache.json` (chỉ số %, không có token).
- ccx không tự refresh token (refresh token xoay vòng); nó nhờ chính `claude` làm việc đó.

## Giới hạn

- **Desktop app (Code tab) không đổi theo ccx.** App tự đưa login của nó vào session; muốn đổi thì sign out/in trong app. Memory vẫn dùng chung vì app dùng `~/.claude`.
- Session `claude` đang chạy giữ account lúc khởi động.
- Chỉ có hàm cho zsh.

## Phát triển

```bash
npm install
npm test           # node:test, chạy thẳng src/*.ts (Node ≥ 23.6)
npm run typecheck
npm run build      # dist/ (npm pack tự build)
npm link           # dùng thử lệnh ccx từ thư mục này
```

## License

MIT
