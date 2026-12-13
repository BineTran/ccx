# Spike ccx chat — kết quả

Ngày: 2026-12-13. CLI: `/opt/homebrew/bin/claude` 2.1.332. Model: Haiku (`claude-haiku-5-5`). Script: `spike/chat/probe.ts <1-5>`. Event thô của từng lần chạy nằm ở `spike/chat/out/*.jsonl`.

Câu hỏi: mỗi chat (hoặc pane) chạy một tiến trình `claude -p` với `cwd` = thư mục pane và env = `claudeEnv(profile)`. Liệu cách này có cho UI giống Claude chat không?

Lệnh dùng chung:

```
claude -p --model haiku --input-format stream-json --output-format stream-json \
  --include-partial-messages --replay-user-messages --verbose --permission-prompts host [...]
```

Gửi tin nhắn qua stdin: `{"type":"user","message":{"role":"user","content":"..."}}`, mỗi dòng một JSON.

**Kết luận chung: CÓ, cả 5 bước đều chạy được.** Bước 3 cần thêm `--permission-prompt-tool stdio`. Bước 4 có một cái giá cần hiện ra trong UI: mất thinking khi đổi org.

## 1. Stream theo token — ĐƯỢC

Prompt "đếm 1→40" trên binecs17:
- 10 event `stream_event/content_block_delta` (text_delta).
- Delta đầu về ở 1732 ms, delta cuối ở 1908 ms, `result` ở 2005 ms.
- Mỗi delta là một cụm vài số (`"1\n2\n3\n4"`), không phải từng ký tự.

Các loại event nhận được:
- `system/init`, `system/status`, `system/hook_*`
- `user` (bản replay)
- `stream_event/{message_start, content_block_start, content_block_delta, content_block_stop, message_delta, message_stop}`
- `assistant` (tin nhắn đầy đủ)
- `rate_limit_event`
- `result/success`
- Khi model có thinking: thêm `system/thinking_tokens`.

**Phát hiện thêm: `rate_limit_event` mang quota của account sau mỗi lượt:**

```
{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour",
 "unifiedWindows":{"five_hour":{"utilization":0.12,"resetsAt":1797147600,...},
                   "seven_day":{"utilization":0.62,"resetsAt":1797156000,...}}}}
```

→ Chế độ Tự động đọc quota ngay từ stream sau mỗi lượt, không cần gọi API usage riêng. `collect()` trong `src/usage.ts` vẫn cần cho các account chưa có chat nào đang chạy.

`system/init` có `cwd`, `model`, `session_id`, `permissionMode`, `tools`, `mcp_servers`… nhưng **không có email hay account**. Muốn biết account phải suy từ profile đã spawn, hoặc từ `rate_limit_event`.

## 2. Nhiều profile song song — ĐƯỢC

Hai tiến trình chạy cùng lúc:
- **A:** binecs17, cwd `spike/chat/work/s2-a`, chạy từ 225 → 1486 ms.
- **B:** work, cwd `spike/chat/work/s2-b`, chạy từ 271 → 1639 ms.

Hai tiến trình chạy chồng thời gian. Mỗi cái báo đúng `cwd` của nó và trả lời đúng ("pane A" / "pane B").

Cách kiểm tra account: `init` không có account, nên so `rate_limit_event` với `ccx usage` chạy ngay sau đó.

| Tiến trình | 5 giờ (event) | 7 ngày (event) | `ccx usage` |
|---|---|---|---|
| A (binecs17) | 0.12 · reset 1797147600 | 0.63 | 13% ↻ 14:40 · 63% |
| B (work) | 0 · reset 1797148800 | 0 | 0% ↻ 15:00 · 0% |

→ Mỗi tiến trình dùng đúng account của profile nó được spawn.

## 3. Duyệt quyền qua host — ĐƯỢC, nhưng cần thêm `--permission-prompt-tool stdio`

**Lần 1, chỉ dùng `--permission-prompts host`: KHÔNG ĐƯỢC.**
- Không có event xin quyền nào về stdout.
- Lệnh `touch` bị tự chặn, với event:

```
{"type":"system","subtype":"permission_denied","tool_name":"Bash",
 "message":"touch in '…/probe-deny.txt' needs approval. …"}
```

**Lần 2, thêm `--permission-prompt-tool stdio`: ĐƯỢC.** CLI gửi về:

```
{"type":"control_request","request_id":"554b75da-…","request":{"subtype":"can_use_tool",
 "tool_name":"Bash","input":{"command":"touch probe-allow.txt",...},
 "permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"touch probe-allow.txt"}],
   "behavior":"allow","destination":"localSettings"},{"type":"addDirectories",...,"destination":"session"}]}}
```

Host trả lời qua stdin:

```
{"type":"control_response","response":{"subtype":"success","request_id":"<id>",
 "response":{"behavior":"allow","updatedInput":<input>}}}          // hoặc
 "response":{"behavior":"deny","message":"User denied in spike"}
```

Kết quả:
- **allow:** file được tạo, Claude trả lời "done".
- **deny:** file không được tạo, `result.permission_denials` ghi lại lệnh bị từ chối, Claude trả lời "blocked" và không thử lại.

`permission_suggestions` là dữ liệu sẵn cho nút "Luôn cho phép" (rule hoặc thư mục). Chưa thử gửi kèm `updatedPermissions`.

Chú thích:
- Theo help, `--permission-prompts host` nghĩa là "the SDK host or `--permission-prompt-tool`".
- Giá trị `stdio` tôi biết từ cách Agent SDK gọi CLI. Help không ghi giá trị này. Đây là chi tiết nội bộ, có thể đổi theo phiên bản.

## 4. `--resume` chéo profile — ĐƯỢC, mất thinking và cache

Các bước:
1. Tạo session `--session-id <uuid>` trên binecs17, dặn nhớ "PELICAN-42" và "thích trà".
2. Resume trên chính binecs17.
3. Resume trên work (cùng thư mục, vì transcript nằm trong `~/.claude/projects`, mọi profile dùng chung qua symlink).

| Lần chạy | session | Trả lời | input | cache_create | cache_read |
|---|---|---|---|---|---|
| tạo (binecs17) | 8c63bc23… | noted. | 4 | 21005 | 30858 |
| resume cùng account (binecs17) | 8c63bc23… (giữ nguyên) | PELICAN-42, tea | 2 | 1571 | 30451 |
| resume chéo (work) | 8c63bc23… (giữ nguyên) | PELICAN-42, tea | 2 | 26584 | 9446 |

→ Ngữ cảnh đi theo, và session id giữ nguyên.
→ Khi chéo account, phần lớn ngữ cảnh phải ghi cache lại: cache_create tăng từ 1571 lên 26584. Đây là số của một session rất ngắn; session dài thì chênh lệch lớn hơn theo độ dài ngữ cảnh (suy luận, chưa đo).

**Resume chéo còn có thêm một event:**

```
{"type":"system","subtype":"informational","level":"warning","content":"Claude can't use thinking from another organization
Claude's earlier thinking was written while you were signed in to another organization, so Claude can't use it now. It isn't deleted:
resume this session signed in to that organization to use it again. Claude's next responses may be slower and use more tokens ..."}
```

Hệ quả cho thiết kế:
- "Chuyển account" = resume cùng session. Không cần chuyển thành "chat mới + tóm tắt".
- Vạch "Tiếp tục trên profile …" trong luồng chat phải nói rõ: thinking cũ không dùng được, lượt đầu chậm và tốn hơn. Hiện nội dung event `informational` nếu có.
- Đây thêm một lý do để giữ luật "mỗi chat dính một account, chỉ chuyển khi chạm ngưỡng".

## 5. Dừng giữa chừng — ĐƯỢC (cả hai cách)

**5a. `control_request` interrupt** (giống nút Dừng):

```
{"type":"control_request","request_id":"int-1","request":{"subtype":"interrupt"}}
```

- Gửi ở 1819 ms, sau 6 text delta.
- Nhận ack `control_response` success, rồi `result/error_during_execution` ở 1855 ms.
- Tiến trình vẫn sống. Gửi tiếp "Reply with exactly: still here" thì nhận "still here", cùng `session_id`.

→ Nút Dừng không cần giết tiến trình.

**5b. SIGINT tiến trình:**
- Tiến trình phát `result` rồi thoát với code 0.
- `--resume <id>` trong tiến trình mới trả lời: "I was counting from 1 to 300 … had printed 1 through 22 before you interrupted."

→ Phần đã stream được lưu vào transcript.

## Thiết kế đổi gì sau spike

1. Mỗi pane chạy một tiến trình với các cờ trên, thêm `--permission-prompt-tool stdio`.
2. Server ccx là cầu nối thuần: stdout JSON → WebSocket, và WebSocket → stdin.
3. Quota cho chế độ Tự động lấy từ `rate_limit_event` của chính chat đó. `ccx usage` dùng cho account đang rảnh.
4. Danh tính account không có trong stream. Server tự ghi profile đã spawn cho mỗi pane, và đó là nguồn của chip profile.
5. Vạch chuyển account phải cảnh báo mất thinking và lượt đầu tốn hơn. Hiện `system/informational` nếu có.

## Chưa kiểm

- Nhiều hơn 2 tiến trình song song, và tải khi 4 pane cùng stream.
- `updatedPermissions` cho "Luôn cho phép".
- Tin nhắn gửi lúc đang stream (xếp hàng ở stdin). Kết quả 5a có `still_queued: []` nên khả năng là có hàng đợi, nhưng chưa thử.
- Session dài: chi phí thật của lần resume chéo.
- Model có thinking hiện rõ: mới thấy `system/thinking_tokens` (đếm token), chưa thấy nội dung thinking trong stream.
