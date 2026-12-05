// Bilingual UI strings (English default, Vietnamese switchable).
//
// The language choice lives in a React context backed by localStorage, so
// it survives reloads and is shared between the app and the widget. Every
// user-facing string in App.tsx / Widget.tsx comes from STRINGS below;
// server-produced issue texts carry a stable `code` (see privileged.ts) so
// they can be rendered in the chosen language too.

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type Lang = "en" | "vi";

const STORAGE_KEY = "giam-sat-relay-lang";

const en = {
  verdicts: {
    attention: {
      label: "Needs attention",
      detail:
        "Something abnormal needs your review — see the Needs attention section in Overview.",
    },
    waiting: {
      label: "Work in progress",
      detail:
        "Messages are waiting or being processed. Everything is flowing normally.",
    },
    sleeping: {
      label: "Asleep — normal",
      detail:
        "No runner is running and the inbox is empty. A new message will wake a runner automatically.",
    },
    healthy: {
      label: "Running well",
      detail:
        "No messages are waiting, and every hook and the WebSocket have a fresh heartbeat.",
    },
  },
  stages: {
    pending: "Pending",
    processing: "Processing",
    responded: "Responded",
    failed: "Failed",
    exception: "Needs review",
  },
  runnerMeta: {
    booting: {
      label: "Booting up",
      detail:
        "The runner was just woken and is loading its context — this usually takes 2–4 minutes before it picks up messages. Not receiving messages yet is normal at this step.",
    },
    idle: {
      label: "On standby, waiting",
      detail:
        "The runner is ready and staying on. When a new message arrives it gathers and processes it right away, with no restart.",
    },
    processing: {
      label: "Processing messages",
      detail: "The runner is working on the message(s) it holds — see the list below.",
    },
    done: {
      label: "Turn finished",
      detail:
        "The runner has finished its standby turn and is about to rest. A new message will wake a new runner.",
    },
    stuck: {
      label: "Stuck — heartbeat lost",
      detail:
        "No heartbeat update for over 15 seconds while working: this runner is considered dead/stuck. The watcher will return its messages to the queue and wake a new runner.",
    },
    gone: {
      label: "Gone",
      detail: "This runner is no longer in the running list.",
    },
    sleeping: {
      label: "Asleep",
      detail:
        "No runner is running and the inbox is empty — the system's normal resting state, inferred by the watcher. A new message will wake a new runner automatically.",
    },
    unknown: {
      label: "Unknown",
      detail: "This runner's state could not be read.",
    },
  },
  // Lowercase runner-state phrases used by the widget's one-line summary.
  runnerStateInline: {
    booting: "booting up",
    idle: "on standby, waiting",
    processing: "processing messages",
    done: "turn finished",
    stuck: "stuck",
    gone: "gone",
  } as Record<string, string>,
  actionLabels: {
    chat: "Chat",
    image: "Image generation",
    video: "Video generation",
    command: "Command",
    usage: "Usage query",
    version: "Version query",
  } as Record<string, string>,
  hookLabels: {
    "agent-relay-claim": "Claim hook (receives messages)",
    "agent-relay-watcher": "Watcher — detects dead runners",
    "agent-relay-stuck-chat": "Stuck-message hook",
    "agent-relay-watchdog": "Overall watchdog",
    "agent-relay-claim-patch": "Patch claim hook",
  } as Record<string, string>,
  nav: {
    aria: "Monitor sections",
    items: {
      overview: { label: "Overview", hint: "Verdict + message flow" },
      worker: { label: "Worker & Runner", hint: "Who is working" },
      messages: { label: "Messages", hint: "Messages by stage" },
      history: { label: "History", hint: "Past checks" },
      system: { label: "System", hint: "Hooks, WebSocket, patches" },
    } as Record<string, { label: string; hint: string }>,
    footnote:
      "Data is read directly from the machine running the relay, re-checked every 15 seconds while this page is open and every 5 minutes while it is closed.",
  },
  langToggle: { aria: "Language", en: "EN", vi: "VI" },
  app: {
    loading: "Loading relay status…",
    loadErrorTitle: "Could not load monitoring data",
    loadErrorBody: "The stored data is temporarily unreadable. Please reload.",
    reload: "Reload",
    noChecksTitle: "No checks yet",
    noChecksBody:
      "The page is reading the relay status on its own — after the first check it updates every 15 seconds, no button needed.",
    refreshError:
      "Could not read the relay status. The page will retry in a few seconds.",
  },
  refresh: { updating: "Updating…", now: "Refresh now" },
  pipeline: {
    title: "Message flow",
    viewStage: (label: string) => `View messages in ${label}`,
    oldest: (age: string) => `Oldest message: ${age}`,
    empty: "Empty",
    footnote:
      "Tap a stage to see its messages in the Messages view. Normal flow: Pending → Processing → Responded.",
  },
  attention: {
    title: "Needs attention",
    none: "Nothing abnormal in the most recent check.",
  },
  messages: {
    title: "Messages by stage",
    filterAria: "Filter messages by stage",
    all: (count: number) => `All (${count})`,
    footnote: (time: string) =>
      `These are the messages from the most recent check (${time}). Responded / failed messages are kept for 7 days, then cleaned up.`,
    emptyAll: "There are currently no messages in any of the 5 stages.",
    emptyStage: "This stage is empty.",
    fallbackAction: "Message",
    inStageFor: (age: string) => `In this stage for ${age}`,
    recovered: (n: number) => ` · recovered ${n} time(s)`,
    byRunner: (id: string) => ` · runner ${id}`,
    reason: (r: string) => ` · reason: ${r}`,
    claimExpires: (time: string) => `Claim lease expires ${time}`,
    contentLabel: "Content",
    noContent: "This message has no text content.",
  },
  system: {
    componentsTitle: "Components",
    wsLabel: "WebSocket — new-message bell",
    heartbeatAgo: (age: string) => `Heartbeat ${age} ago`,
    hookRan: (age: string, max: string) => `Ran ${age} ago · threshold ${max}`,
    healthOk: "Running",
    healthStale: "No heartbeat",
    patchTitle: "Patches & held results",
    patchesPending: (n: number) => `Patches waiting: ${n}`,
    patchApplied: (semver: string, seq: string, time: string, id: string) =>
      `Applied: ${semver} · seq ${seq} · ${time} · ${id}`,
    noPatches: "No patches applied yet.",
    heldCount: (n: number) => `Held results: ${n}`,
    heldLine: (id: string, status: string, age: string) =>
      `${id} · status ${status} · held ${age}`,
    heldNote:
      "The supervisor handles held results in its 5-minute check: under 30 minutes old it resends them verbatim; over 24 hours it deletes them.",
    retention: (responded: number, failed: number, runners: number) =>
      `Due for 7-day cleanup: ${responded} responded message(s) · ${failed} failed message(s) · ${runners} old runner file(s)`,
  },
  history: {
    trendTitle: "Recent trend",
    trendCaption: "Waiting / processing / needs-review messages at each check.",
    trendEmpty:
      "Not enough data to draw the trend yet — at least 2 checks are needed. With the page open, a check runs every 15 seconds.",
    tooltipAt: (time: string) => `At ${time}`,
    listTitle: "Each check",
    listIntro:
      "Newest first. Just keep scrolling — the page loads older checks automatically, no button needed.",
    loading: "Loading history…",
    loadError: "Could not load the check history.",
    retry: "Retry",
    empty: "No checks have been stored yet.",
    countsLine: (
      pending: number,
      processing: number,
      responded: number,
      failed: number,
      exception: number,
      held: number,
    ) =>
      `Pending ${pending} · processing ${processing} · responded ${responded} · failed ${failed} · needs review ${exception} · held ${held}`,
    workerSleeping: "Worker asleep",
    runnersLive: (live: number, stuck: number) =>
      `Live runners: ${live}${stuck > 0 ? ` · stuck: ${stuck}` : ""}`,
    versionSuffix: (semver: string, seq: string) =>
      ` · Relay v${semver} · patch_seq ${seq}`,
    loadingMore: "Loading older checks…",
    loadMore: "Load older checks",
    end: "End of stored history.",
  },
  worker: {
    sectionAria: "Worker and runner status",
    title: "Worker & Runner — who is working?",
    introA: "There is exactly ",
    introWorker: "1 worker",
    introB: " — a fixed chat",
    introCode: (short: string) => ` (id ${short}…)`,
    introC: ". Each time the worker is woken, it runs as a brand-new ",
    introRunner: "runner",
    introD:
      " with its own id — the runner is the one doing the actual work. A runner reports 4 states itself (booting → standby → processing → done); “stuck” and “asleep” are inferred by the watcher/system, because a stuck or resting runner can no longer report itself.",
    overallLabel: "Overall state",
    liveLabel: "Live runners",
    inList: (n: number) => `${n} in the list`,
    stuckGoneLabel: "Stuck / gone",
    stuckHint: "stuck = heartbeat over 15 seconds",
    sleepingTitle: "Worker asleep — normal",
    sleepingExtra:
      " When a new message arrives, a hook wakes the worker; a new runner appears after about 2–4 minutes of booting, starting in the “Booting up” state.",
    noRunnerTitle: "No runner seen yet",
    noRunnerBody:
      "The system is not asleep but no runner is in the list either — a runner may be in its 2–4 minute boot window (status file not written yet), or the latest wake-up failed. If a message waits more than 4 minutes with still no runner, the watcher will wake one again.",
    selfReported: (self: string, inferred: string) =>
      `(runner reports: ${self} — watcher concludes: ${inferred})`,
    lifecycleAria: "Runner lifecycle",
    heartbeatLabel: "Heartbeat",
    ago: (age: string) => `${age} ago`,
    atTime: (time: string) => ` · at ${time}`,
    uptimeLabel: "Uptime",
    startedAt: (time: string) => `started ${time}`,
    submittedLabel: "Results submitted",
    submittedCount: (n: number) => `${n} message(s)`,
    submittedNote: "in this run",
    lastProgressLabel: "Last process",
    holdingLabel: "Holding messages",
    holdingCount: (n: number) => `${n} message(s)`,
    holdingNone: "Holding none",
    holdingIdle: "on standby, waiting for new messages",
    holdingProcessing: "processing, no message id attached yet",
  },
  heartbeat: {
    none: "No heartbeat yet",
    fresh: "Fresh heartbeat (≤15 seconds)",
    late: "Heartbeat late (>15 seconds)",
    lost: "Heartbeat lost",
  },
  runnerSummary: {
    sleeping: "Worker asleep — no runner is up, the inbox is empty.",
    none: "No runner in the list yet — open the Worker & Runner view for details.",
    noneShort: "No runner seen yet.",
    line: (
      id: string,
      state: string,
      heartbeatAge: string,
      extra: string,
      stuckNote: string,
    ) =>
      `Runner ${id}: ${state} · heartbeat ${heartbeatAge} ago${extra}${stuckNote}`,
    extra: (n: number) => ` (+${n} more runner(s))`,
    stuck: (n: number) => ` · ${n} runner(s) stuck`,
  },
  verdictBand: {
    checkedAt: (time: string) => `Checked at ${time}`,
    snapshotLabel: (label: string) => ` · build ${label}`,
    pipelineV2: " · pipeline v2",
    pause: "Pause",
    resume: "Resume",
    pauseAria: "Pause automatic updates",
    resumeAria: "Resume automatic updates",
    intervalLabel: "Refresh every",
    intervalUnit: "seconds",
    intervalAria: "Refresh interval in seconds (5–300), saved when you leave the field",
  },
  liveStatus: {
    paused: "Automatic updates paused",
    live: (ageText: string, seconds: number) =>
      `Live · updated ${ageText} · auto-checks every ${seconds} seconds`,
    justNow: "just now",
    ago: (age: string) => `${age} ago`,
  },
  issues: {
    exception:
      "A message sits in the Needs review stage (0_exception) — stuck for an unknown reason; please take a look.",
    processingStuck:
      "A message is being processed but its runner has died — the watcher will return it to the queue.",
    processingNoRunner:
      "A message is being processed but is not attached to any runner — please check.",
    wsStale:
      "The WebSocket listener has lost its heartbeat — new-message bells may not arrive; the claim hook is covering.",
    hookStale: (label: string, hookId: string) =>
      `${label} has not run for a while — check hook ${hookId}.`,
    stuckRunner: "A runner is stuck (heartbeat lost for over 15 seconds while working).",
    commandPending: "A stop/new command is waiting in the inbox.",
    heldPayloads:
      "A result is being held, waiting for the supervisor to handle it in the 5-minute check.",
    inboxPending: "A message is waiting for a runner to pick it up.",
    patchPending: "A patch is waiting in the patch queue.",
  } as Record<string, string | ((label: string, hookId: string) => string)>,
  widget: {
    loading: "Loading relay status…",
    noChecks: "No checks yet.",
    sleepingLine: "Worker asleep — no runner is up, inbox empty.",
    stuckLine: (n: number) => `${n} runner(s) stuck (heartbeat lost).`,
    runnerLine: (id: string, state: string, heartbeatAge: string) =>
      `Runner ${id}…: ${state} · heartbeat ${heartbeatAge} ago`,
    noRunner: "No runner seen yet.",
    sleepingShort: "Worker asleep",
    runnerShort: (state: string) => `Runner: ${state}`,
    noRunnerShort: "No runner",
    pending: "Pending",
    processing: "Processing",
    needsReview: "Review",
    failed: "Failed",
    checkedAt: (time: string, semver: string) =>
      `Checked at ${time} · Relay v${semver}`,
  },
  age: {
    seconds: (n: number) => `${n} sec`,
    minutes: (n: number) => `${n} min`,
    hours: (h: number, m: number) =>
      m > 0 && h < 3 ? `${h} hr ${m} min` : `${h} hr`,
    days: (n: number) => (n === 1 ? "1 day" : `${n} days`),
  },
};

export type Strings = typeof en;

const vi: Strings = {
  verdicts: {
    attention: {
      label: "Cần chú ý",
      detail:
        "Có mục bất thường cần anh xem — chi tiết ở phần Cần chú ý trong mục Tổng quan.",
    },
    waiting: {
      label: "Đang có việc chạy",
      detail: "Có tin đang chờ hoặc đang được xử lý. Mọi thứ vẫn trong luồng bình thường.",
    },
    sleeping: {
      label: "Đang ngủ — bình thường",
      detail:
        "Không có runner nào đang chạy và inbox đang trống. Tin mới tới sẽ tự đánh thức runner.",
    },
    healthy: {
      label: "Đang chạy tốt",
      detail: "Không có tin nào đang chờ, các hook và WebSocket đều có nhịp tim mới.",
    },
  },
  stages: {
    pending: "Chờ xử lý",
    processing: "Đang xử lý",
    responded: "Đã trả lời",
    failed: "Thất bại",
    exception: "Cần xem riêng",
  },
  runnerMeta: {
    booting: {
      label: "Đang khởi động",
      detail:
        "Runner vừa được gọi dậy, đang nạp ngữ cảnh — thường mất 2–4 phút rồi mới nhận tin. Chưa nhận tin là bình thường ở bước này.",
    },
    idle: {
      label: "Đang trực, chờ tin",
      detail:
        "Runner đã sẵn sàng và đang ở lại trực (stay-on). Tin mới tới là nó gom và xử lý ngay, không phải khởi động lại.",
    },
    processing: {
      label: "Đang xử lý tin",
      detail: "Runner đang làm việc trên (các) tin nó giữ — xem danh sách tin bên dưới.",
    },
    done: {
      label: "Đã xong lượt",
      detail: "Runner đã hết lượt trực và chuẩn bị nghỉ. Tin mới tới sẽ gọi một runner mới dậy.",
    },
    stuck: {
      label: "Bị kẹt — mất nhịp tim",
      detail:
        "Nhịp tim quá 15 giây không cập nhật trong lúc đang làm việc: runner này coi như đã chết/mắc kẹt. Watcher sẽ hồi tin của nó về hàng chờ và gọi runner mới.",
    },
    gone: {
      label: "Đã biến mất",
      detail: "Runner không còn trong danh sách đang chạy nữa.",
    },
    sleeping: {
      label: "Đang ngủ",
      detail:
        "Không có runner nào đang chạy và inbox đang trống — trạng thái nghỉ bình thường của cả hệ thống, do watcher suy ra. Tin mới tới sẽ tự đánh thức một runner mới.",
    },
    unknown: {
      label: "Không rõ",
      detail: "Chưa đọc được trạng thái của runner này.",
    },
  },
  runnerStateInline: {
    booting: "đang khởi động",
    idle: "đang trực, chờ tin",
    processing: "đang xử lý tin",
    done: "đã xong lượt",
    stuck: "bị kẹt",
    gone: "đã biến mất",
  },
  actionLabels: {
    chat: "Chat",
    image: "Tạo ảnh",
    video: "Tạo video",
    command: "Lệnh",
    usage: "Hỏi usage",
    version: "Hỏi version",
  },
  hookLabels: {
    "agent-relay-claim": "Hook nhận tin (claim)",
    "agent-relay-watcher": "Watcher — canh runner chết",
    "agent-relay-stuck-chat": "Hook canh tin kẹt",
    "agent-relay-watchdog": "Watchdog tổng",
    "agent-relay-claim-patch": "Hook nhận patch",
  },
  nav: {
    aria: "Mục giám sát",
    items: {
      overview: { label: "Tổng quan", hint: "Kết luận + đường đi của tin" },
      worker: { label: "Worker & Runner", hint: "Ai đang làm việc" },
      messages: { label: "Tin nhắn", hint: "Tin theo từng mục" },
      history: { label: "Lịch sử", hint: "Các lần kiểm tra đã qua" },
      system: { label: "Hệ thống", hint: "Hook, WebSocket, patch" },
    },
    footnote:
      "Dữ liệu đọc trực tiếp từ máy chạy relay, tự kiểm tra mỗi 15 giây khi trang đang mở và mỗi 5 phút khi trang đóng.",
  },
  langToggle: { aria: "Ngôn ngữ", en: "EN", vi: "VI" },
  app: {
    loading: "Đang tải trạng thái relay…",
    loadErrorTitle: "Không tải được dữ liệu giám sát",
    loadErrorBody: "Dữ liệu đã lưu tạm thời không đọc được. Anh thử tải lại.",
    reload: "Tải lại",
    noChecksTitle: "Chưa có lần kiểm tra nào",
    noChecksBody:
      "Trang đang tự đọc trạng thái relay — sau lần đầu, trang tự cập nhật mỗi 15 giây, không cần bấm gì thêm.",
    refreshError: "Không đọc được trạng thái relay. Trang sẽ tự thử lại sau ít giây.",
  },
  refresh: { updating: "Đang cập nhật…", now: "Cập nhật ngay" },
  pipeline: {
    title: "Đường đi của tin nhắn",
    viewStage: (label: string) => `Xem tin ở mục ${label}`,
    oldest: (age: string) => `Tin lâu nhất: ${age}`,
    empty: "Đang trống",
    footnote:
      "Bấm vào một mục để xem danh sách tin trong mục Tin nhắn. Luồng bình thường: Chờ xử lý → Đang xử lý → Đã trả lời.",
  },
  attention: {
    title: "Cần chú ý",
    none: "Không có gì bất thường trong lần kiểm tra gần nhất.",
  },
  messages: {
    title: "Tin nhắn theo mục",
    filterAria: "Lọc tin theo mục",
    all: (count: number) => `Tất cả (${count})`,
    footnote: (time: string) =>
      `Đây là các tin trong lần kiểm tra gần nhất (${time}). Tin đã trả lời / thất bại được giữ 7 ngày rồi dọn.`,
    emptyAll: "Hiện không có tin nào trong cả 5 mục.",
    emptyStage: "Mục này đang trống.",
    fallbackAction: "Tin nhắn",
    inStageFor: (age: string) => `Ở mục này ${age}`,
    recovered: (n: number) => ` · đã hồi ${n} lần`,
    byRunner: (id: string) => ` · runner ${id}`,
    reason: (r: string) => ` · lý do: ${r}`,
    claimExpires: (time: string) => `Lease claim hết hạn ${time}`,
    contentLabel: "Nội dung",
    noContent: "Tin này không có nội dung chữ.",
  },
  system: {
    componentsTitle: "Các thành phần",
    wsLabel: "WebSocket — chuông báo tin mới",
    heartbeatAgo: (age: string) => `Nhịp tim ${age} trước`,
    hookRan: (age: string, max: string) => `Chạy ${age} trước · ngưỡng ${max}`,
    healthOk: "Đang chạy",
    healthStale: "Mất nhịp",
    patchTitle: "Patch & kết quả đang giữ",
    patchesPending: (n: number) => `Patch đang chờ: ${n}`,
    patchApplied: (semver: string, seq: string, time: string, id: string) =>
      `Đã áp: ${semver} · seq ${seq} · ${time} · ${id}`,
    noPatches: "Chưa có patch nào đã áp.",
    heldCount: (n: number) => `Kết quả đang giữ (held): ${n}`,
    heldLine: (id: string, status: string, age: string) =>
      `${id} · trạng thái ${status} · giữ ${age}`,
    heldNote:
      "Supervisor xử lý held ở vòng kiểm tra 5 phút: dưới 30 phút thì gửi lại nguyên văn, quá 24 giờ thì xóa.",
    retention: (responded: number, failed: number, runners: number) =>
      `Sắp dọn theo hạn 7 ngày: ${responded} tin đã trả lời · ${failed} tin thất bại · ${runners} file runner cũ`,
  },
  history: {
    trendTitle: "Xu hướng gần đây",
    trendCaption: "Số tin chờ / đang xử lý / cần xem tại mỗi lần kiểm tra.",
    trendEmpty:
      "Chưa đủ dữ liệu để vẽ xu hướng — cần ít nhất 2 lần kiểm tra. Trang đang mở sẽ tự kiểm tra mỗi 15 giây.",
    tooltipAt: (time: string) => `Lúc ${time}`,
    listTitle: "Từng lần kiểm tra",
    listIntro:
      "Mới nhất ở trên. Cứ lăn xuống là trang tự tải thêm các lần kiểm tra cũ hơn — không cần bấm nút.",
    loading: "Đang tải lịch sử…",
    loadError: "Không tải được lịch sử kiểm tra.",
    retry: "Thử lại",
    empty: "Chưa có lần kiểm tra nào được lưu.",
    countsLine: (
      pending: number,
      processing: number,
      responded: number,
      failed: number,
      exception: number,
      held: number,
    ) =>
      `Chờ ${pending} · đang xử lý ${processing} · đã trả lời ${responded} · thất bại ${failed} · cần xem ${exception} · đang giữ ${held}`,
    workerSleeping: "Worker đang ngủ",
    runnersLive: (live: number, stuck: number) =>
      `Runner đang sống: ${live}${stuck > 0 ? ` · kẹt: ${stuck}` : ""}`,
    versionSuffix: (semver: string, seq: string) =>
      ` · Relay v${semver} · patch_seq ${seq}`,
    loadingMore: "Đang tải thêm các lần kiểm tra cũ hơn…",
    loadMore: "Tải thêm lần kiểm tra cũ hơn",
    end: "Đã hết lịch sử đã lưu.",
  },
  worker: {
    sectionAria: "Trạng thái worker và runner",
    title: "Worker & Runner — ai đang làm việc?",
    introA: "Chỉ có ",
    introWorker: "1 worker",
    introB: " — một chat cố định",
    introCode: (short: string) => ` (mã ${short}…)`,
    introC: ". Mỗi lần worker được gọi dậy, nó chạy thành một ",
    introRunner: "runner",
    introD:
      " mới với mã riêng — runner là người làm việc thật. Runner tự báo 4 trạng thái (khởi động → trực → xử lý → xong); “bị kẹt” và “đang ngủ” do watcher/hệ thống suy ra, vì runner đã kẹt hoặc đã nghỉ thì không tự báo được nữa.",
    overallLabel: "Trạng thái chung",
    liveLabel: "Runner đang sống",
    inList: (n: number) => `${n} trong danh sách`,
    stuckGoneLabel: "Kẹt / đã biến mất",
    stuckHint: "kẹt = nhịp tim quá 15 giây",
    sleepingTitle: "Worker đang ngủ — bình thường",
    sleepingExtra:
      " Khi có tin mới, hook sẽ gọi worker dậy; một runner mới xuất hiện sau khoảng 2–4 phút khởi động, bắt đầu ở trạng thái “Đang khởi động”.",
    noRunnerTitle: "Chưa thấy runner nào",
    noRunnerBody:
      "Hệ thống không ở trạng thái ngủ nhưng cũng chưa có runner nào trong danh sách — có thể một runner đang trong 2–4 phút khởi động (chưa kịp ghi file trạng thái), hoặc lần gọi dậy gần nhất đã hỏng. Nếu tin đang chờ quá 4 phút mà vẫn chưa có runner, watcher sẽ gọi dậy lại.",
    selfReported: (self: string, inferred: string) =>
      `(runner tự báo: ${self} — watcher kết luận: ${inferred})`,
    lifecycleAria: "Vòng đời runner",
    heartbeatLabel: "Nhịp tim",
    ago: (age: string) => `${age} trước`,
    atTime: (time: string) => ` · lúc ${time}`,
    uptimeLabel: "Đã chạy được",
    startedAt: (time: string) => `bắt đầu ${time}`,
    submittedLabel: "Đã gửi kết quả",
    submittedCount: (n: number) => `${n} tin`,
    submittedNote: "trong lượt chạy này",
    lastProgressLabel: "Process cuối cùng",
    holdingLabel: "Đang giữ tin",
    holdingCount: (n: number) => `${n} tin`,
    holdingNone: "Không giữ tin nào",
    holdingIdle: "đang trực chờ tin mới",
    holdingProcessing: "đang xử lý, chưa gắn mã tin",
  },
  heartbeat: {
    none: "Chưa có nhịp tim",
    fresh: "Nhịp tim tươi (≤15 giây)",
    late: "Nhịp tim đang trễ (>15 giây)",
    lost: "Mất nhịp tim",
  },
  runnerSummary: {
    sleeping: "Worker đang ngủ — chưa có runner nào dậy, inbox đang trống.",
    none: "Chưa thấy runner nào trong danh sách — mở mục Worker & Runner để xem chi tiết.",
    noneShort: "Chưa thấy runner nào.",
    line: (
      id: string,
      state: string,
      heartbeatAge: string,
      extra: string,
      stuckNote: string,
    ) =>
      `Runner ${id}: ${state} · nhịp tim ${heartbeatAge} trước${extra}${stuckNote}`,
    extra: (n: number) => ` (+${n} runner nữa)`,
    stuck: (n: number) => ` · ${n} runner bị kẹt`,
  },
  verdictBand: {
    checkedAt: (time: string) => `Kiểm tra lúc ${time}`,
    snapshotLabel: (label: string) => ` · bản ${label}`,
    pipelineV2: " · pipeline v2",
    pause: "Tạm dừng",
    resume: "Bật lại",
    pauseAria: "Tạm dừng tự động cập nhật",
    resumeAria: "Bật lại tự động cập nhật",
    intervalLabel: "Tự cập nhật mỗi",
    intervalUnit: "giây",
    intervalAria: "Khoảng thời gian tự cập nhật tính bằng giây (5–300), lưu khi rời khỏi ô",
  },
  liveStatus: {
    paused: "Đã tạm dừng tự động cập nhật",
    live: (ageText: string, seconds: number) =>
      `Trực tiếp · cập nhật ${ageText} · tự kiểm tra mỗi ${seconds} giây`,
    justNow: "vừa xong",
    ago: (age: string) => `${age} trước`,
  },
  issues: {
    exception:
      "Có tin nằm ở mục Cần xem (0_exception) — tin treo không rõ nguyên nhân, cần anh xem.",
    processingStuck:
      "Có tin đang xử lý mà runner phụ trách đã chết — watcher sẽ hồi tin về hàng chờ.",
    processingNoRunner:
      "Có tin đang xử lý nhưng không gắn với runner nào — cần xem lại.",
    wsStale:
      "WebSocket listener mất nhịp tim — chuông báo tin mới có thể không tới, hook claim đang gánh thay.",
    hookStale: (label: string, hookId: string) =>
      `${label} đã lâu không chạy — kiểm tra hook ${hookId}.`,
    stuckRunner: "Có runner bị kẹt (mất nhịp tim quá 15 giây khi đang làm việc).",
    commandPending: "Có lệnh stop/new đang chờ xử lý trong inbox.",
    heldPayloads:
      "Có kết quả đang giữ (held) chờ supervisor xử lý ở vòng kiểm tra 5 phút.",
    inboxPending: "Có tin đang chờ runner nhận việc.",
    patchPending: "Có patch đang chờ trong hàng đợi patch.",
  },
  widget: {
    loading: "Đang tải trạng thái relay…",
    noChecks: "Chưa có lần kiểm tra nào.",
    sleepingLine: "Worker đang ngủ — chưa có runner nào dậy, inbox trống.",
    stuckLine: (n: number) => `Có ${n} runner bị kẹt (mất nhịp tim).`,
    runnerLine: (id: string, state: string, heartbeatAge: string) =>
      `Runner ${id}…: ${state} · nhịp tim ${heartbeatAge} trước`,
    noRunner: "Chưa thấy runner nào.",
    sleepingShort: "Worker đang ngủ",
    runnerShort: (state: string) => `Runner: ${state}`,
    noRunnerShort: "Chưa có runner",
    pending: "Chờ",
    processing: "Đang xử lý",
    needsReview: "Cần xem",
    failed: "Thất bại",
    checkedAt: (time: string, semver: string) =>
      `Kiểm tra lúc ${time} · Relay v${semver}`,
  },
  age: {
    seconds: (n: number) => `${n} giây`,
    minutes: (n: number) => `${n} phút`,
    hours: (h: number, m: number) =>
      m > 0 && h < 3 ? `${h} giờ ${m} phút` : `${h} giờ`,
    days: (n: number) => `${n} ngày`,
  },
};

export const STRINGS: Record<Lang, Strings> = { en, vi };

// ---------- language context ----------

interface LangContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  s: Strings;
}

const LangContext = createContext<LangContextValue>({
  lang: "en",
  setLang: () => undefined,
  s: en,
});

function readStoredLang(): Lang {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "vi" ? "vi" : "en";
  } catch {
    return "en";
  }
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => readStoredLang());

  useEffect(() => {
    try {
      document.documentElement.lang = lang === "vi" ? "vi" : "en";
    } catch {
      // Non-browser environment: nothing to stamp.
    }
  }, [lang]);

  const setLang = (next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable: the choice still applies for this session.
    }
  };

  return (
    <LangContext.Provider value={{ lang, setLang, s: STRINGS[lang] }}>
      {children}
    </LangContext.Provider>
  );
}

export function useLang(): LangContextValue {
  return useContext(LangContext);
}

// EN | VI segmented toggle for the sidebar / widget-less surfaces.
export function LangToggle() {
  const { lang, setLang, s } = useLang();
  return (
    <div
      role="group"
      aria-label={s.langToggle.aria}
      className="inline-flex overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)]"
    >
      {(["en", "vi"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={lang === option}
          onClick={() => setLang(option)}
          className={`px-3 py-1.5 text-xs font-semibold ${
            lang === option
              ? "bg-[var(--text)] text-[var(--bg)]"
              : "text-[var(--dim)]"
          }`}
        >
          {option === "en" ? s.langToggle.en : s.langToggle.vi}
        </button>
      ))}
    </div>
  );
}

// ---------- language-aware formatting helpers ----------

export function formatAge(
  seconds: number | null | undefined,
  s: Strings,
): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds))
    return "—";
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return s.age.seconds(total);
  const m = Math.floor(total / 60);
  if (m < 60) return s.age.minutes(m);
  const h = Math.floor(m / 60);
  if (h < 24) return s.age.hours(h, m % 60);
  return s.age.days(Math.floor(h / 24));
}

function localeOf(lang: Lang): string {
  return lang === "vi" ? "vi-VN" : "en-US";
}

export function formatTime(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(localeOf(lang), {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  }).format(date);
}

export function formatDateTime(
  iso: string | null | undefined,
  lang: Lang,
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(localeOf(lang), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 8 ? id.slice(0, 8) : id;
}

// Worker & Runner ordering (user request 2026-12-05): the runner whose
// last progress is most recent comes first. `lastProgressAt` is stamped
// after each successful submit; snapshots stored before it existed (and
// runners that never submitted) fall back to the runner's start time,
// then to the freshest heartbeat. The server already stores items in
// this order; sorting here too keeps older stored snapshots correct.
export function sortRunnersByLastProgress<
  T extends {
    lastProgressAt?: string | null;
    lastHeartbeatAt?: string | null;
    startedAt: string | null;
  },
>(items: readonly T[]): T[] {
  const stamp = (value: string | null | undefined): number => {
    const t = value ? Date.parse(value) : NaN;
    return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
  };
  return [...items].sort(
    (a, b) =>
      stamp(b.lastProgressAt ?? b.startedAt) -
        stamp(a.lastProgressAt ?? a.startedAt) ||
      stamp(b.lastHeartbeatAt) - stamp(a.lastHeartbeatAt),
  );
}

// Renders one server-produced issue in the chosen language. Snapshots
// stored before the bilingual pass have no `code`; those fall back to the
// stored (Vietnamese) text verbatim.
export function issueText(
  issue: { code?: string | null; hookId?: string | null; text: string },
  s: Strings,
): string {
  if (!issue.code) return issue.text;
  const entry = s.issues[issue.code];
  if (entry === undefined) return issue.text;
  if (typeof entry === "function") {
    const hookId = issue.hookId ?? "";
    const label = s.hookLabels[hookId] ?? hookId;
    return entry(label, hookId);
  }
  return entry;
}
