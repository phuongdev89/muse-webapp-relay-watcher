# Relay Watcher — Giám sát Relay

> **English below** · **Tiếng Việt bên dưới**
> - [English](#relay-watcher-english)
> - [Tiếng Việt](#relay-watcher-tiếng-việt)

A bilingual (EN/VI) monitoring dashboard for the local Relay Gateway client.
It is a read-only status console: it watches, it never controls the relay.

Bảng giám sát song ngữ (Anh/Việt) cho Relay Gateway client chạy trên máy local.
Đây là bảng trạng thái chỉ-đọc: chỉ theo dõi, không điều khiển relay.

---

<a id="relay-watcher-english"></a>
# Relay Watcher (English)

## What it is

Relay Watcher is the monitoring space for the Relay Gateway — the bridge that
lets the owner send chat / image / video / command work to Muse from a
dashboard (`muse-relay.lephuong.org`) and get results back through
`submit_result`.

The space answers one question, at a glance: **is the relay healthy right
now, and if not, what exactly needs attention?** It reads the truth from the
machine that runs the relay — `supervisor-check` plus the relay's own state
files — and turns it into plain language. It does not talk to the gateway
dashboard and does not claim any status it cannot see locally.

- **Name:** Relay Watcher (Giám sát Relay)
- **Slug:** `giam-sat-relay`
- **Kind:** Muse TypeScript web artifact (space), React client + server
  actions, Drizzle ORM + SQLite
- **Default language:** English (EN | VI toggle, choice saved)

## Features

- **Verdict band** — one plain-language verdict per check: `Healthy`,
  `Waiting` (messages flowing), `Sleeping` (no runner up, inbox empty —
  normal), `Needs attention`. The raw `ok:false` from supervisor-check is
  never shown as a scary headline: ordinary pending messages and held
  payloads are translated into severity (`attention` vs `note`).
- **Message flow** — the pipeline in flow order: Pending → Processing →
  Responded / Failed, with Exception called out separately. Each stage card
  shows its count and oldest message age, and deep-links into the Messages
  view with that stage pre-filtered.
- **Worker & Runner** — exactly **one worker** (fixed chat) versus a **new
  runner per wake** (own UUID). Per-runner cards show: state chip with its
  plain-language meaning, the lifecycle stepper
  booting → standby → processing → done, heartbeat age against the 15s stuck
  threshold, uptime, submitted count, and the message ids the runner is
  holding. Runners are sorted by **most recent last process**
  (`last_progress_at`, falling back to `started_at`); each card shows the
  last-process time and its age. The section verdict, the verdict-band
  summary line, and the widget all follow the top runner.
- **Runner states** — self-reported: `booting`, `idle`, `processing`,
  `done`. Watcher/system-inferred: `stuck` (no heartbeat update for over
  15 seconds while working) and `sleeping` (system-level, no runner up).
  A runner reports its heartbeat every 10 seconds.
- **Messages** — every message currently in the pipeline, filterable by
  stage, newest first, with action, retries, last runner, claim expiry, and
  failure reason where present. Each row also shows the message's own text
  ("Content") read from the claim envelope (`params.prompt`, capped at
  4000 characters); messages with no text show an explicit note.
- **History** — trend chart (thinned to roughly one point per 4 minutes)
  plus every stored check, newest first, with infinite scroll (25 rows per
  page) and a manual "Load more" fallback.
- **System** — WebSocket heartbeat, hook health (each hook with its own
  `max_age_s` threshold), held payloads, pending/processed patches, and the
  live relay version (`semver` / `patch_seq`, read from `state.json`, never
  hard-coded).
- **Bilingual UI** — every string lives in the dictionary in
  `client/src/i18n.tsx` (`STRINGS.en` / `STRINGS.vi`, typed so both
  languages carry identical keys). Default is English; the EN | VI toggle
  sits in the sidebar (visible on phone and desktop) and the choice persists
  in `localStorage` (`giam-sat-relay-lang`) and is shared with the widget.
  Dates/times render with the matching Intl locale (`en-US` / `vi-VN`).
  Server-produced issue texts carry a stable `code` so they translate too;
  stored text remains as fallback.
- **Realtime** — while the page is open and visible, the client probes
  immediately on open and then every **15 seconds** (skipping ticks while a
  probe is in flight or the tab is hidden). A pulsing "Live · updated … ago"
  line shows the last probe age, with a pause/resume toggle. The manual
  "Refresh now" button stays as a fallback. While the page is closed, the
  5-minute scheduled refresh keeps snapshots coming.
- **Widget** — a glanceable "Relay status" widget (refresh every 5 minutes)
  that follows the same top runner.
- **Live nav badges** — attention issues, stuck runners, waiting messages,
  and stale components / pending patches are visible from any view.

## How it works

```
Relay Gateway client (~/workspace/agent-relay)
  │  python3 relay.py supervisor-check   (local files only, no network, no token)
  │  + state.json, work/*heartbeat.json, inbox folders,
  │    processing/held, patches/processed
  ▼
server/src/privileged.ts  — readRelaySnapshot (privileged contract)
  │  builds ONE snapshot: verdict, counts, oldest ages, WS/hooks,
  │  runners (sorted by last progress), messages, held, issues, patches
  ▼
refreshRelayStatus  ──►  relay_snapshots table (app.db, SQLite/Drizzle)
  │  one row per probe; pruned to the newest 1440 rows (~5 days at the
  │  5-minute cadence; the 15s realtime loop inserts denser rows while
  │  the page is open)
  ▼
getRelayDashboard / getRelayHistory  ──►  React client (TanStack Query)
   latest snapshot + thinned trend  /  paged history, newest first
```

### Server actions

| Action | What it does |
| --- | --- |
| `refreshRelayStatus` | Runs the privileged probe and stores one snapshot row. Invoked by the 5-minute space schedule and by the page's 15s realtime loop. |
| `getRelayDashboard` | Returns the latest stored snapshot plus recent history for the trend view. Reads stored rows only, never the live relay files. |
| `getRelayHistory` | Returns one page of stored snapshots (newest first, 25/page, max 50) for infinite scroll. Pass the previous page's `nextCursor` for older rows. |

### Data sources

- **Primary:** `python3 relay.py supervisor-check` in
  `~/workspace/agent-relay`. Its JSON gives `ok` / `issues`, WS heartbeat,
  per-hook log ages, inbox arrays, runner lists, and held payloads.
- **Enrichment:** state files read directly by the server —
  `state.json` (version, worker chat id), `work/ws-heartbeat.json`,
  `work/supervisor-heartbeat.json`, the five inbox folders
  (`0_exception`, `1_pending`, `2_processing`, `3_responded`,
  `4_failed`), `processing/held`, and `patches/processed` envelopes.
  Per-message rows come from each file's mtime plus its `.meta.json`
  sidecar (`action`, `retries`, `last_runner`, `failed_reason`,
  `claim_expires_at`).

### Privacy — what is never read

- Message text (`params.prompt`) **is** read and stored in snapshots, and
  shown in the Messages view (added at the owner's explicit request on
  2026-12-05; previously the space was metadata-only).
- Full claim ids are **never** rendered (short ids only).
- The full worker chat id is **never** rendered (short id only).
- No token, no network call to the gateway. Monitoring metadata plus the
  message text itself.

## Requirements

- A machine running the Relay Gateway client at `~/workspace/agent-relay`
  with a working `python3 relay.py supervisor-check`.
- [Bun](https://bun.sh) 1.3.10 (see `packageManager` in `package.json`).
- Muse with the TypeScript space runtime (platformVersion 31) to build and
  publish the space. Cloning this repo alone does not publish anything.

## Deployment

> The space is built and published by Muse's artifact builder. The steps
> below deploy the source in this repo as the live space; `bun run build`
> only produces local bundles and does **not** publish the artifact.

### 1. Clone the repo

```bash
git clone git@github.com:phuongdev89/muse-webapp-relay-watcher.git
cd muse-webapp-relay-watcher
```

### 2. Point it at your relay (only if the relay lives elsewhere)

The relay directory is a constant in `server/src/privileged.ts`:

```ts
const RELAY_DIR = "/home/hatch/workspace/agent-relay";
```

If your relay client lives at a different path, change that one line and
redeploy. Everything else (inbox folders, state files, `relay.py`) is
resolved relative to it.

### 3. Verify the data source first

```bash
cd ~/workspace/agent-relay
python3 relay.py supervisor-check
```

It must print a JSON report (`ok`, `semver`, `patch_seq`, `ws`, `hooks`,
`inbox`, `runners`, `held_payloads`, `issues`). If this command fails, the
space has nothing to show — fix the relay client before deploying.

### 4. Typecheck

```bash
bun install
bun run typecheck
```

This runs `tsc --noEmit` for both `client/` and `server/`. It must pass
with no errors before you deploy.

### 5. Deploy as a Muse space

Deploy through Muse's artifact tools as a TypeScript web artifact with
slug `giam-sat-relay` (the slug in `space.json`). The builder installs the
managed refresh schedule for you:

- **Managed cron `giam-sat-relay-refresh`** (`space.json` →
  `managedCronJobs`) — runs `refreshRelayStatus` every **5 minutes** so
  snapshots keep coming while the page is closed.

The space targets mobile, desktop, and widget (`space.json` → `targets`),
with the `relay` widget refreshing every 5 minutes.

### 6. Verify the live space

1. Open the space. The first probe runs immediately — the verdict band
   should show a verdict within seconds, not "No checks yet".
2. Leave it open a minute: the "Live · updated … ago" line should tick and
   the counts should refresh every 15 seconds.
3. Open **History**: the trend chart and the check list should show the
   checks just stored.
4. Switch EN | VI in the sidebar and reload: the language choice should
   stick.

### Updating

1. Edit the source, then `bun run typecheck`.
2. Redeploy through Muse's artifact tools (same slug). The snapshot
   history in `app.db` is runtime data — it is **not** in this repo and is
   not wiped by a redeploy.
3. Older stored snapshots still parse after schema additions: new snapshot
   fields are optional (`lastProgressAt`, `code`, `hookId`,
   `workerChatShort`, …), with the stored text / `startedAt` as fallback.

### Rollback

```bash
git log --oneline
git revert <commit>   # or: git checkout <older-commit>
# then redeploy through Muse as in step 5
```

## Configuration

| Setting | Value | Where |
| --- | --- | --- |
| Relay directory | `/home/hatch/workspace/agent-relay` | `server/src/privileged.ts` → `RELAY_DIR` |
| Realtime probe while open | 15 s | `client/src/App.tsx` → `LIVE_REFRESH_MS` |
| Scheduled refresh while closed | 5 min | Managed cron `giam-sat-relay-refresh` |
| Widget refresh | 5 min | `space.json` → `widgets[0].refreshMinutes` |
| Runner heartbeat | 10 s | Relay client (`relay.py`) |
| Stuck threshold | heartbeat older than 15 s | `privileged.ts` / `list_runners()` |
| Snapshot retention | newest 1440 rows | `server/src/actions.ts` → `MAX_SNAPSHOTS` |
| Trend thinning | ~1 point / 4 min | `getRelayDashboard` |
| History page size | 25 rows (max 50) | `getRelayHistory` |
| Default language | English | `client/src/i18n.tsx`, persisted as `giam-sat-relay-lang` |

## Project structure

```
.
├── AGENTS.md                  # Build rules for this space (artifact tools only)
├── DATA-PLAN.md               # Design notes: sources, verdicts, layout decisions
├── README.md                  # This file (EN + VI)
├── bun.lock / bunfig.toml
├── package.json               # bun 1.3.10; scripts: typecheck, build, build:server, build:client
├── space.json                 # slug, targets, widget, managed cron jobs
├── tsconfig.base.json
├── client/
│   ├── build.mjs / index.html / tsconfig.json
│   └── src/
│       ├── App.tsx            # All five views + realtime loop + sidebar
│       ├── Widget.tsx         # Glanceable widget
│       ├── api.ts             # Typed action client
│       ├── i18n.tsx           # EN/VI dictionary + runner sorting by last progress
│       ├── main.tsx           # LangProvider, entry
│       ├── spaceTarget.ts
│       └── theme.css
├── server/
│   ├── tsconfig.json
│   └── src/
│       ├── actions.ts         # refreshRelayStatus / getRelayDashboard / getRelayHistory
│       ├── privileged.ts      # readRelaySnapshot: supervisor-check + state files
│       └── schema.ts          # relay_snapshots table
├── drizzle/
│   ├── 0001_initial.sql
│   ├── 0002_relay_snapshots_replace_entries.sql
│   └── meta/_journal.json
└── icon.webp
```

Files that are **not** in this repo (and must stay out — see `.gitignore`):
`app.db` / `app.db-shm` / `app.db-wal` (live snapshot data),
`node_modules/`, `client/dist/`, `server/dist/`, `.space-build/`,
`.harness/`, `audits/`, `server/.generated/`, `*.tsbuildinfo`.

## Troubleshooting

| Symptom | Likely cause / what to do |
| --- | --- |
| "No checks yet" | No snapshot stored yet. Wait for the first probe; check that `python3 relay.py supervisor-check` works on the relay machine and that the 5-minute cron is installed. |
| Verdict "Sleeping" | Normal: no runner is up and the inbox is empty. A new message wakes the worker. |
| Runner "Stuck" | No heartbeat update for over 15 s while working. The watcher returns its messages to the queue and wakes a new runner. Check the runner's lifecycle log on the relay machine. |
| Hook shows stale | That hook's log is older than its `max_age_s`. Check whether the hook is enabled and its last run on the relay machine. |
| WebSocket stale | `ws.heartbeat_age_s` is high. Check the WS listener (`work/ws-heartbeat.json`) and the gateway connection. |
| Version shows blank | `state.json` could not be read. Check the relay directory path (`RELAY_DIR`) and file permissions. |
| Language resets to English | The saved choice lives in `localStorage` (`giam-sat-relay-lang`) per browser. Pick VI again in the sidebar; it persists from then on. |
| Old snapshots look odd after an update | Expected: new fields are optional, old rows render with stored-text / `startedAt` fallbacks. They age out as retention prunes to the newest 1440 rows. |

## Development

```bash
bun install        # install dependencies from bun.lock
bun run typecheck  # tsc --noEmit for client + server (must pass)
```

Do not hand-edit anything under a built bundle directory, and do not
`bun run build` expecting it to publish — publishing goes through Muse's
artifact builder (see `AGENTS.md`). Keep new UI strings in
`client/src/i18n.tsx` with identical keys in both languages, and keep new
snapshot fields optional in `server/src/actions.ts` so old rows still parse.

---

<a id="relay-watcher-tiếng-việt"></a>
# Relay Watcher (Tiếng Việt)

## Đây là gì

Relay Watcher là space giám sát cho Relay Gateway — cầu nối để chủ nhân gửi
công việc chat / ảnh / video / lệnh cho Muse từ dashboard
(`muse-relay.lephuong.org`) và nhận kết quả về qua `submit_result`.

Space trả lời một câu hỏi duy nhất, nhìn là thấy: **relay lúc này có khỏe
không, và nếu không thì chính xác cái gì cần chú ý?** Nó đọc sự thật từ máy
đang chạy relay — `supervisor-check` cộng với các file trạng thái của relay —
rồi dịch ra tiếng người. Nó không nói chuyện với dashboard của gateway và
không khẳng định trạng thái nào mà nó không tự thấy được trên máy local.

- **Tên:** Relay Watcher (Giám sát Relay)
- **Slug:** `giam-sat-relay`
- **Dạng:** Web artifact TypeScript của Muse (space), client React +
  server actions, Drizzle ORM + SQLite
- **Ngôn ngữ mặc định:** tiếng Anh (nút chuyển EN | VI, lựa chọn được lưu)

## Tính năng

- **Dải kết luận** — mỗi lần kiểm tra cho một kết luận bằng tiếng người:
  `Healthy` (đang chạy tốt), `Waiting` (đang có tin chờ / đang xử lý),
  `Sleeping` (không có runner trực, inbox trống — bình thường),
  `Needs attention` (cần chú ý). Cờ `ok:false` thô của supervisor-check
  không bao giờ hiện nguyên xi gây hoảng: tin đang chờ và payload bị giữ
  được dịch thành mức độ (`attention` hay chỉ là `note`).
- **Luồng tin nhắn** — đường đi của tin theo đúng thứ tự: Chờ → Đang xử lý
  → Đã trả lời / Thất bại, riêng mục Ngoại lệ được tách ra. Mỗi thẻ mục hiện
  số lượng và tuổi của tin cũ nhất, bấm vào sẽ sang mục Tin nhắn với bộ lọc
  của mục đó.
- **Worker & Runner** — đúng **1 worker** (chat cố định) đối với **mỗi lần
  dậy là 1 runner mới** (UUID riêng). Mỗi thẻ runner hiện: chip trạng thái
  kèm nghĩa bằng tiếng người, thanh vòng đời
  booting → standby → processing → done, tuổi nhịp tim so với ngưỡng kẹt
  15 giây, thời gian chạy (uptime), số kết quả đã nộp, và mã các tin runner
  đang giữ. Runner được xếp theo **process cuối cùng mới nhất**
  (`last_progress_at`, thiếu thì lấy `started_at`); mỗi thẻ hiện rõ giờ
  process cuối cùng kèm tuổi của nó. Trạng thái chung của mục, dòng tóm tắt
  runner ở dải kết luận và widget đều lấy theo runner đứng đầu.
- **Trạng thái runner** — tự báo cáo: `booting`, `idle`, `processing`,
  `done`. Watcher / hệ thống suy ra: `stuck` (quá 15 giây không có nhịp tim
  mới trong lúc đang làm việc) và `sleeping` (cấp hệ thống, không có runner
  trực). Runner báo nhịp tim mỗi 10 giây.
- **Tin nhắn** — mọi tin đang nằm trong đường ống, lọc được theo từng mục,
  mới nhất lên đầu, kèm hành động, số lần thử lại, runner cuối, hạn claim,
  và lý do lỗi nếu có. Mỗi dòng còn hiện nội dung của tin ("Nội dung") đọc
  từ phong bì claim (`params.prompt`, giới hạn 4000 ký tự); tin nào không
  có nội dung chữ sẽ hiện ghi chú rõ ràng.
- **Lịch sử** — biểu đồ xu hướng (thưa còn khoảng 1 điểm / 4 phút) cộng với
  toàn bộ các lần kiểm tra đã lưu, mới nhất lên đầu, cuộn vô hạn
  (25 dòng / trang) kèm nút "Tải thêm".
- **Hệ thống** — nhịp tim WebSocket, sức khỏe từng hook (mỗi hook có ngưỡng
  `max_age_s` riêng), payload bị giữ, patch đang chờ / đã xử lý, và phiên
  bản relay đang chạy (`semver` / `patch_seq`, đọc trực tiếp từ
  `state.json`, không hard-code).
- **Song ngữ** — mọi chuỗi giao diện nằm trong từ điển ở
  `client/src/i18n.tsx` (`STRINGS.en` / `STRINGS.vi`, có kiểu bắt buộc hai
  ngôn ngữ phải đủ key giống nhau). Mặc định tiếng Anh; nút chuyển EN | VI
  nằm ở sidebar (thấy được cả trên điện thoại và desktop), lựa chọn lưu ở
  `localStorage` (`giam-sat-relay-lang`) và dùng chung cho widget.
  Ngày giờ hiển thị theo locale tương ứng (`en-US` / `vi-VN`). Các thông báo
  do server sinh ra mang mã `code` ổn định nên cũng dịch được; văn bản đã
  lưu còn đó làm dự phòng.
- **Realtime** — khi trang đang mở và hiển thị, client kiểm tra ngay lúc mở
  rồi lặp lại mỗi **15 giây** (bỏ nhịp khi đang có lần kiểm tra chạy dở hoặc
  tab bị ẩn). Dòng "Trực tiếp · cập nhật … trước" nhấp nháy hiện tuổi lần
  kiểm tra cuối, có nút tạm dừng / bật lại. Nút "Cập nhật ngay" vẫn còn làm
  dự phòng. Khi trang đóng, lịch 5 phút vẫn tiếp tục lưu snapshot.
- **Widget** — widget "Trạng thái Relay" xem nhanh (làm mới mỗi 5 phút),
  lấy theo đúng runner đứng đầu như trên.
- **Huy hiệu trên menu** — số lỗi cần chú ý, runner kẹt, tin đang chờ, và
  thành phần cũ / patch đang chờ đều nhìn thấy từ bất kỳ mục nào.

## Cách hoạt động

```
Relay Gateway client (~/workspace/agent-relay)
  │  python3 relay.py supervisor-check   (chỉ file local, không mạng, không token)
  │  + state.json, work/*heartbeat.json, các thư mục inbox,
  │    processing/held, patches/processed
  ▼
server/src/privileged.ts  — readRelaySnapshot (privileged contract)
  │  dựng MỘT snapshot: kết luận, số lượng, tuổi cũ nhất, WS/hooks,
  │  runner (xếp theo process cuối), tin nhắn, held, lỗi, patch
  ▼
refreshRelayStatus  ──►  bảng relay_snapshots (app.db, SQLite/Drizzle)
  │  mỗi lần kiểm tra là 1 dòng; chỉ giữ 1440 dòng mới nhất (khoảng 5 ngày
  │  ở nhịp 5 phút; vòng realtime 15 giây chèn dày hơn khi trang đang mở)
  ▼
getRelayDashboard / getRelayHistory  ──►  client React (TanStack Query)
   snapshot mới nhất + xu hướng đã thưa  /  lịch sử theo trang, mới nhất trước
```

### Server actions

| Action | Làm gì |
| --- | --- |
| `refreshRelayStatus` | Chạy probe đặc quyền rồi lưu 1 dòng snapshot. Lịch space 5 phút gọi, vòng realtime 15 giây của trang cũng gọi. |
| `getRelayDashboard` | Trả snapshot mới nhất đã lưu cộng lịch sử gần đây cho biểu đồ xu hướng. Chỉ đọc dòng đã lưu, không bao giờ đọc file relay trực tiếp. |
| `getRelayHistory` | Trả 1 trang snapshot đã lưu (mới nhất trước, 25/trang, tối đa 50) cho cuộn vô hạn. Muốn trang cũ hơn thì truyền `nextCursor` của trang trước. |

### Nguồn dữ liệu

- **Chính:** `python3 relay.py supervisor-check` trong
  `~/workspace/agent-relay`. JSON của nó cho `ok` / `issues`, nhịp tim WS,
  tuổi log từng hook, các mảng inbox, danh sách runner, và payload bị giữ.
- **Bổ sung:** file trạng thái server đọc trực tiếp —
  `state.json` (phiên bản, id chat worker), `work/ws-heartbeat.json`,
  `work/supervisor-heartbeat.json`, 5 thư mục inbox
  (`0_exception`, `1_pending`, `2_processing`, `3_responded`,
  `4_failed`), `processing/held`, và phong bì ở `patches/processed`.
  Dòng chi tiết từng tin lấy từ mtime của file cộng với file `.meta.json`
  kề bên (`action`, `retries`, `last_runner`, `failed_reason`,
  `claim_expires_at`).

### Riêng tư — những thứ không bao giờ đọc

- Nội dung tin (`params.prompt`) **được** đọc và lưu vào snapshot, rồi hiện
  trong mục Tin nhắn (thêm theo yêu cầu trực tiếp của chủ nhân ngày
  2026-12-05; trước đó space chỉ đọc metadata).
- Claim id đầy đủ **không bao giờ** hiển thị (chỉ id rút gọn).
- Id chat worker đầy đủ **không bao giờ** hiển thị (chỉ id rút gọn).
- Không token, không gọi mạng tới gateway. Chỉ metadata giám sát cộng với
  chính nội dung tin.

## Yêu cầu

- Một máy đang chạy Relay Gateway client ở `~/workspace/agent-relay`, lệnh
  `python3 relay.py supervisor-check` chạy được.
- [Bun](https://bun.sh) 1.3.10 (xem `packageManager` trong
  `package.json`).
- Muse có runtime space TypeScript (platformVersion 31) để build và phát
  hành space. Chỉ clone repo này về thì chưa phát hành được gì.

## Triển khai

> Space được build và phát hành bởi artifact builder của Muse. Các bước
> dưới đây đưa mã nguồn trong repo này thành space đang chạy; `bun run build`
> chỉ tạo bundle trên máy local, **không** phát hành artifact.

### 1. Clone repo

```bash
git clone git@github.com:phuongdev89/muse-webapp-relay-watcher.git
cd muse-webapp-relay-watcher
```

### 2. Trỏ tới relay của anh (chỉ khi relay không nằm ở chỗ mặc định)

Thư mục relay là một hằng số trong `server/src/privileged.ts`:

```ts
const RELAY_DIR = "/home/hatch/workspace/agent-relay";
```

Nếu relay client của anh ở đường dẫn khác, sửa đúng một dòng này rồi triển
khai lại. Mọi thứ khác (thư mục inbox, file trạng thái, `relay.py`) đều
được tính tương đối từ nó.

### 3. Kiểm tra nguồn dữ liệu trước

```bash
cd ~/workspace/agent-relay
python3 relay.py supervisor-check
```

Lệnh này phải in ra báo cáo JSON (`ok`, `semver`, `patch_seq`, `ws`,
`hooks`, `inbox`, `runners`, `held_payloads`, `issues`). Nếu lệnh này lỗi
thì space chẳng có gì để hiện — sửa relay client trước rồi hãy triển khai.

### 4. Kiểm tra kiểu (typecheck)

```bash
bun install
bun run typecheck
```

Lệnh này chạy `tsc --noEmit` cho cả `client/` và `server/`. Phải sạch
không lỗi rồi mới triển khai.

### 5. Triển khai thành space của Muse

Triển khai qua artifact tools của Muse dưới dạng web artifact TypeScript,
slug `giam-sat-relay` (slug trong `space.json`). Builder sẽ tự cài lịch làm
mới cho anh:

- **Cron quản lý `giam-sat-relay-refresh`** (`space.json` →
  `managedCronJobs`) — chạy `refreshRelayStatus` mỗi **5 phút** để snapshot
  vẫn được lưu khi trang đóng.

Space chạy trên mobile, desktop và widget (`space.json` → `targets`),
widget `relay` làm mới mỗi 5 phút.

### 6. Kiểm tra space đang chạy

1. Mở space. Lần kiểm tra đầu chạy ngay khi mở — dải kết luận phải hiện
   kết luận trong vài giây, không phải "No checks yet" / "Chưa có lần kiểm
   tra nào".
2. Để mở một phút: dòng "Trực tiếp · cập nhật … trước" phải nhảy số và
   các con số làm mới mỗi 15 giây.
3. Mở **Lịch sử**: biểu đồ xu hướng và danh sách các lần kiểm tra phải
   hiện các lần kiểm tra vừa lưu.
4. Chuyển EN | VI ở sidebar rồi tải lại trang: lựa chọn ngôn ngữ phải được
   giữ nguyên.

### Cập nhật

1. Sửa mã nguồn, rồi chạy `bun run typecheck`.
2. Triển khai lại qua artifact tools của Muse (cùng slug). Lịch sử snapshot
   trong `app.db` là dữ liệu chạy — **không** nằm trong repo này và không bị
   xóa khi triển khai lại.
3. Snapshot cũ vẫn đọc được sau khi thêm trường mới: các trường snapshot
   mới đều là optional (`lastProgressAt`, `code`, `hookId`,
   `workerChatShort`, …), thiếu thì lấy văn bản đã lưu / `startedAt` làm
   dự phòng.

### Quay lại bản cũ (rollback)

```bash
git log --oneline
git revert <commit>   # hoặc: git checkout <commit-cũ-hơn>
# rồi triển khai lại qua Muse như bước 5
```

## Cấu hình

| Cài đặt | Giá trị | Ở đâu |
| --- | --- | --- |
| Thư mục relay | `/home/hatch/workspace/agent-relay` | `server/src/privileged.ts` → `RELAY_DIR` |
| Kiểm tra realtime khi mở trang | 15 giây | `client/src/App.tsx` → `LIVE_REFRESH_MS` |
| Làm mới theo lịch khi đóng trang | 5 phút | Cron quản lý `giam-sat-relay-refresh` |
| Làm mới widget | 5 phút | `space.json` → `widgets[0].refreshMinutes` |
| Nhịp tim runner | 10 giây | Relay client (`relay.py`) |
| Ngưỡng kẹt | nhịp tim cũ hơn 15 giây | `privileged.ts` / `list_runners()` |
| Giữ lại snapshot | 1440 dòng mới nhất | `server/src/actions.ts` → `MAX_SNAPSHOTS` |
| Thưa biểu đồ xu hướng | ~1 điểm / 4 phút | `getRelayDashboard` |
| Kích thước trang lịch sử | 25 dòng (tối đa 50) | `getRelayHistory` |
| Ngôn ngữ mặc định | tiếng Anh | `client/src/i18n.tsx`, lưu thành `giam-sat-relay-lang` |

## Cấu trúc dự án

```
.
├── AGENTS.md                  # Luật build của space này (chỉ dùng artifact tools)
├── DATA-PLAN.md               # Ghi chú thiết kế: nguồn dữ liệu, kết luận, bố cục
├── README.md                  # File này (EN + VI)
├── bun.lock / bunfig.toml
├── package.json               # bun 1.3.10; scripts: typecheck, build, build:server, build:client
├── space.json                 # slug, targets, widget, cron quản lý
├── tsconfig.base.json
├── client/
│   ├── build.mjs / index.html / tsconfig.json
│   └── src/
│       ├── App.tsx            # Cả 5 mục + vòng realtime + sidebar
│       ├── Widget.tsx         # Widget xem nhanh
│       ├── api.ts             # Client gọi action có kiểu
│       ├── i18n.tsx           # Từ điển EN/VI + xếp runner theo process cuối
│       ├── main.tsx           # LangProvider, điểm vào
│       ├── spaceTarget.ts
│       └── theme.css
├── server/
│   ├── tsconfig.json
│   └── src/
│       ├── actions.ts         # refreshRelayStatus / getRelayDashboard / getRelayHistory
│       ├── privileged.ts      # readRelaySnapshot: supervisor-check + file trạng thái
│       └── schema.ts          # Bảng relay_snapshots
├── drizzle/
│   ├── 0001_initial.sql
│   ├── 0002_relay_snapshots_replace_entries.sql
│   └── meta/_journal.json
└── icon.webp
```

Những file **không** có trong repo này (và phải ở ngoài — xem
`.gitignore`): `app.db` / `app.db-shm` / `app.db-wal` (dữ liệu snapshot
đang chạy), `node_modules/`, `client/dist/`, `server/dist/`,
`.space-build/`, `.harness/`, `audits/`, `server/.generated/`,
`*.tsbuildinfo`.

## Xử lý sự cố

| Hiện tượng | Nguyên nhân thường gặp / cách xử lý |
| --- | --- |
| "Chưa có lần kiểm tra nào" | Chưa có snapshot nào được lưu. Chờ lần kiểm tra đầu; kiểm tra xem `python3 relay.py supervisor-check` có chạy được trên máy relay không, và cron 5 phút đã được cài chưa. |
| Kết luận "Sleeping" | Bình thường: không có runner trực và inbox trống. Có tin mới tới là worker dậy. |
| Runner "Stuck" | Quá 15 giây không có nhịp tim mới trong lúc đang làm việc. Watcher sẽ trả tin của nó về hàng chờ rồi gọi runner mới dậy. Xem log lifecycle của runner trên máy relay. |
| Hook hiện stale | Log của hook đó cũ hơn ngưỡng `max_age_s` của nó. Kiểm tra hook có đang bật không và lần chạy cuối trên máy relay. |
| WebSocket stale | `ws.heartbeat_age_s` cao. Kiểm tra WS listener (`work/ws-heartbeat.json`) và kết nối tới gateway. |
| Phiên bản hiện trống | Không đọc được `state.json`. Kiểm tra đường dẫn thư mục relay (`RELAY_DIR`) và quyền đọc file. |
| Ngôn ngữ tự về tiếng Anh | Lựa chọn đã lưu nằm trong `localStorage` (`giam-sat-relay-lang`) của từng trình duyệt. Chọn lại VI ở sidebar, từ đó nó sẽ được giữ. |
| Snapshot cũ trông lạ sau khi cập nhật | Bình thường: trường mới là optional, dòng cũ hiển thị bằng văn bản đã lưu / `startedAt` làm dự phòng. Các dòng cũ sẽ tự hết khi retention chỉ giữ 1440 dòng mới nhất. |

## Phát triển

```bash
bun install        # cài dependencies từ bun.lock
bun run typecheck  # tsc --noEmit cho client + server (phải sạch)
```

Không sửa tay bất cứ thứ gì trong thư mục bundle đã build, và đừng chạy
`bun run build` với hy vọng nó phát hành — phát hành đi qua artifact
builder của Muse (xem `AGENTS.md`). Chuỗi giao diện mới nhớ thêm vào
`client/src/i18n.tsx` với key giống hệt ở cả hai ngôn ngữ, và trường
snapshot mới nhớ để optional trong `server/src/actions.ts` để dòng cũ vẫn
đọc được.
