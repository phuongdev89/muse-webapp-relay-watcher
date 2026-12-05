// Privileged host access for the Relay monitor.
//
// The only contract, readRelaySnapshot, builds ONE monitoring snapshot of
// the local Relay Gateway client in ~/workspace/agent-relay:
//   1. runs `python3 relay.py supervisor-check` (local files only — no
//      network, no token) and parses its JSON report;
//   2. enriches it from state.json, the five inbox state folders (file
//      mtimes + .meta.json sidecars), processing/held, and
//      patches/processed envelopes.
// Each message row also carries the message's own text (params.prompt
// from the claim envelope) so the Messages view can show what each
// message actually says (user request 2026-12-05). Full claim ids are
// still never read into the snapshot.

import { execFile } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
definePrivilegedContracts,
definePrivilegedHandlers,
z,
} from "@hatch/space-sdk";

const execFileAsync = promisify(execFile);

const RELAY_DIR = "/home/hatch/workspace/agent-relay";
const RELAY_PY = join(RELAY_DIR, "relay.py");
const INBOX_DIR = join(RELAY_DIR, "inbox");
const HELD_DIR = join(RELAY_DIR, "processing", "held");
const PATCH_PROCESSED_DIR = join(RELAY_DIR, "patches", "processed");

const STAGES = [
  { key: "exception", folder: "0_exception" },
  { key: "pending", folder: "1_pending" },
  { key: "processing", folder: "2_processing" },
  { key: "responded", folder: "3_responded" },
  { key: "failed", folder: "4_failed" },
] as const;

type StageKey = (typeof STAGES)[number]["key"];

const HOOK_LABELS: Record<string, string> = {
  "agent-relay-claim": "Hook nhận tin (claim)",
  "agent-relay-watcher": "Watcher — canh runner chết",
  "agent-relay-stuck-chat": "Hook canh tin kẹt",
  "agent-relay-watchdog": "Watchdog tổng",
  "agent-relay-claim-patch": "Hook nhận patch",
};

export const privileged = definePrivilegedContracts({
  readRelaySnapshot: {
    request: z.object({}),
    response: z.object({
      capturedAt: z.string(),
      sourceCheckedAt: z.string().nullable(),
      semver: z.string().nullable(),
      patchSeq: z.number().int().nullable(),
      versionSeq: z.number().int().nullable(),
      snapshotLabel: z.string().nullable(),
      gatewayHost: z.string().nullable(),
      pipelineV2: z.boolean().nullable(),
      verdict: z.enum(["attention", "waiting", "sleeping", "healthy"]),
      counts: z.object({
        exception: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        processing: z.number().int().nonnegative(),
        responded: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        held: z.number().int().nonnegative(),
        patchesPending: z.number().int().nonnegative(),
        commandsPending: z.number().int().nonnegative(),
      }),
      oldestAgeS: z.object({
        exception: z.number().nullable(),
        pending: z.number().nullable(),
        processing: z.number().nullable(),
        responded: z.number().nullable(),
        failed: z.number().nullable(),
      }),
      ws: z.object({
        heartbeatAgeS: z.number().nullable(),
        stale: z.boolean(),
      }),
      hooks: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          logAgeS: z.number().nullable(),
          stale: z.boolean(),
          maxAgeS: z.number(),
        }),
      ),
      runners: z.object({
        sleeping: z.boolean(),
        liveCount: z.number().int().nonnegative(),
        stuckCount: z.number().int().nonnegative(),
        goneCount: z.number().int().nonnegative(),
        workerChatShort: z.string().nullable(),
        items: z.array(
          z.object({
            uuid: z.string(),
            state: z.string().nullable(),
            inferred: z.string(),
            heartbeatAgeS: z.number().nullable(),
            lastHeartbeatAt: z.string().nullable(),
            lastProgressAt: z.string().nullable(),
            workerChatShort: z.string().nullable(),
            startedAt: z.string().nullable(),
            submittedCount: z.number().int().nonnegative(),
            processingIds: z.array(z.string()),
          }),
        ),
      }),
      messages: z.array(
        z.object({
          id: z.string(),
          stage: z.enum(["exception", "pending", "processing", "responded", "failed"]),
          action: z.string().nullable(),
          content: z.string().nullable(),
          ageS: z.number().nonnegative(),
          retries: z.number().int().nullable(),
          lastRunner: z.string().nullable(),
          failedReason: z.string().nullable(),
          claimExpiresAt: z.string().nullable(),
        }),
      ),
      held: z.array(
        z.object({
          id: z.string(),
          ageS: z.number().nullable(),
          status: z.string().nullable(),
        }),
      ),
      issues: z.array(
        z.object({
          severity: z.enum(["attention", "note"]),
          text: z.string(),
          // Stable code so the client can render the issue in the chosen
          // UI language; `text` stays the Vietnamese rendering as fallback.
          code: z.string(),
          hookId: z.string().nullable(),
        }),
      ),
      patches: z.object({
        pending: z.number().int().nonnegative(),
        processed: z.array(
          z.object({
            patchId: z.string(),
            semver: z.string().nullable(),
            versionSeq: z.number().int().nullable(),
            processedAt: z.string(),
          }),
        ),
      }),
      retention: z.object({
        prunableResponded: z.number().int().nonnegative(),
        prunableFailed: z.number().int().nonnegative(),
        prunableRunners: z.number().int().nonnegative(),
      }),
    }),
  },
});

type RelaySnapshot = z.infer<(typeof privileged)["readRelaySnapshot"]["response"]>;

// ---------- loose parsing helpers for relay.py's JSON report ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asInt(value: unknown): number | null {
  const n = asNumber(value);
  return n === null ? null : Math.trunc(n);
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === "string");
}

async function readJsonFile(path: string): Promise<unknown> {
  try {
    const text = await readFile(path, "utf8");
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

// ---------- snapshot building blocks ----------

interface MessageRow {
  id: string;
  stage: StageKey;
  action: string | null;
  content: string | null;
  ageS: number;
  retries: number | null;
  lastRunner: string | null;
  failedReason: string | null;
  claimExpiresAt: string | null;
}

async function scanStageMessages(nowMs: number): Promise<{
  messages: MessageRow[];
  oldestAgeS: Record<StageKey, number | null>;
}> {
  const messages: MessageRow[] = [];
  const oldestAgeS: Record<StageKey, number | null> = {
    exception: null,
    pending: null,
    processing: null,
    responded: null,
    failed: null,
  };

  for (const { key, folder } of STAGES) {
    const dir = join(INBOX_DIR, folder);
    let names: string[] = [];
    try {
      names = await readdir(dir);
    } catch {
      names = [];
    }
    const files = names
      .filter((name) => name.endsWith(".json") && !name.endsWith(".meta.json"))
      .sort();
    let oldest: number | null = null;
    for (const name of files) {
      const id = name.slice(0, -".json".length);
      const filePath = join(dir, name);
      let ageS = 0;
      try {
        const info = await stat(filePath);
        ageS = Math.max(0, (nowMs - info.mtimeMs) / 1000);
      } catch {
        ageS = 0;
      }
      if (oldest === null || ageS > oldest) oldest = ageS;

      const meta = asRecord(await readJsonFile(join(dir, `${id}.meta.json`)));
      // The claim envelope carries the message itself: its action (fallback
      // when the sidecar lacks one) and its text in params.prompt — the
      // content the Messages view displays. relay.py caps prompts at
      // 4000 chars; slice defensively to the same bound.
      const claim = asRecord(await readJsonFile(filePath));
      const claimMessage = asRecord(claim.message);
      const params = asRecord(claimMessage.params);
      const prompt = asString(params.prompt);
      const action = asString(meta.action) ?? asString(claimMessage.action);
      messages.push({
        id,
        stage: key,
        action,
        content: prompt === null ? null : prompt.slice(0, 4000),
        ageS: Math.round(ageS * 10) / 10,
        retries: asInt(meta.retries),
        lastRunner: asString(meta.last_runner),
        failedReason: asString(meta.failed_reason),
        claimExpiresAt: asString(meta.claim_expires_at),
      });
    }
    oldestAgeS[key] = oldest === null ? null : Math.round(oldest * 10) / 10;
  }

  // Newest first within the whole list; the client groups by stage.
  messages.sort((a, b) => a.ageS - b.ageS);
  return { messages, oldestAgeS };
}

async function scanHeld(
  heldIds: string[],
  nowMs: number,
): Promise<Array<{ id: string; ageS: number | null; status: string | null }>> {
  const out: Array<{ id: string; ageS: number | null; status: string | null }> = [];
  for (const id of heldIds) {
    const path = join(HELD_DIR, `${id}.json`);
    let ageS: number | null = null;
    try {
      const info = await stat(path);
      ageS = Math.round(Math.max(0, (nowMs - info.mtimeMs) / 1000) * 10) / 10;
    } catch {
      ageS = null;
    }
    const payload = asRecord(await readJsonFile(path));
    out.push({ id, ageS, status: asString(payload.status) });
  }
  return out;
}

async function scanProcessedPatches(): Promise<
  Array<{ patchId: string; semver: string | null; versionSeq: number | null; processedAt: string }>
> {
  let names: string[] = [];
  try {
    names = await readdir(PATCH_PROCESSED_DIR);
  } catch {
    names = [];
  }
  const files = names.filter((name) => name.endsWith(".json"));
  const rows: Array<{
    patchId: string;
    semver: string | null;
    versionSeq: number | null;
    processedAt: string;
    mtimeMs: number;
  }> = [];
  for (const name of files) {
    const path = join(PATCH_PROCESSED_DIR, name);
    let mtimeMs = 0;
    try {
      mtimeMs = (await stat(path)).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    const record = asRecord(await readJsonFile(path));
    const envelope = asRecord(record.envelope);
    rows.push({
      patchId: asString(record.patch_id) ?? name.slice(0, -".json".length),
      semver: asString(envelope.semver),
      versionSeq: asInt(envelope.version_seq),
      processedAt: new Date(mtimeMs).toISOString(),
      mtimeMs,
    });
  }
  rows.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return rows.slice(0, 5).map(({ mtimeMs: _mtimeMs, ...rest }) => rest);
}

// Each issue carries a stable `code` (plus `hookId` for hook issues) so
// the client can render it in the chosen UI language; `text` is the
// Vietnamese rendering, kept as the fallback for unrecognized codes.
function translateIssue(raw: string): {
  severity: "attention" | "note";
  text: string;
  code: string;
  hookId: string | null;
} {
  const lower = raw.toLowerCase();
  if (lower.startsWith("exception needs review")) {
    return {
      severity: "attention",
      code: "exception",
      hookId: null,
      text: "Có tin nằm ở mục Cần xem (0_exception) — tin treo không rõ nguyên nhân, cần anh xem.",
    };
  }
  if (lower.startsWith("processing stuck")) {
    return {
      severity: "attention",
      code: "processingStuck",
      hookId: null,
      text: "Có tin đang xử lý mà runner phụ trách đã chết — watcher sẽ hồi tin về hàng chờ.",
    };
  }
  if (lower.startsWith("processing without runner")) {
    return {
      severity: "attention",
      code: "processingNoRunner",
      hookId: null,
      text: "Có tin đang xử lý nhưng không gắn với runner nào — cần xem lại.",
    };
  }
  if (lower.startsWith("ws listener heartbeat stale")) {
    return {
      severity: "attention",
      code: "wsStale",
      hookId: null,
      text: "WebSocket listener mất nhịp tim — chuông báo tin mới có thể không tới, hook claim đang gánh thay.",
    };
  }
  if (lower.startsWith("hook ") && lower.includes("log stale")) {
    const hookId = raw.split(" ")[1] ?? "";
    const label = HOOK_LABELS[hookId] ?? hookId;
    return {
      severity: "attention",
      code: "hookStale",
      hookId,
      text: `${label} đã lâu không chạy — kiểm tra hook ${hookId}.`,
    };
  }
  if (lower.startsWith("stuck runner")) {
    return {
      severity: "attention",
      code: "stuckRunner",
      hookId: null,
      text: "Có runner bị kẹt (mất nhịp tim quá 15 giây khi đang làm việc).",
    };
  }
  if (lower.startsWith("command ") && lower.includes("pending")) {
    return {
      severity: "attention",
      code: "commandPending",
      hookId: null,
      text: "Có lệnh stop/new đang chờ xử lý trong inbox.",
    };
  }
  if (lower.startsWith("held payloads")) {
    return {
      severity: "note",
      code: "heldPayloads",
      hookId: null,
      text: "Có kết quả đang giữ (held) chờ supervisor xử lý ở vòng kiểm tra 5 phút.",
    };
  }
  if (lower.startsWith("inbox pending")) {
    return {
      severity: "note",
      code: "inboxPending",
      hookId: null,
      text: "Có tin đang chờ runner nhận việc.",
    };
  }
  if (lower.startsWith("patch inbox pending")) {
    return {
      severity: "note",
      code: "patchPending",
      hookId: null,
      text: "Có patch đang chờ trong hàng đợi patch.",
    };
  }
  return { severity: "note", code: "raw", hookId: null, text: raw };
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async readRelaySnapshot() {
    const { stdout } = await execFileAsync("/usr/bin/python3", [RELAY_PY, "supervisor-check"], {
      cwd: RELAY_DIR,
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8",
    });
    const report = asRecord(JSON.parse(stdout) as unknown);
    const nowMs = Date.now();

    const state = asRecord(await readJsonFile(join(RELAY_DIR, "state.json")));
    const features = asRecord(state.features);
    const snapshotsMap = asRecord(state.snapshots);
    const patchSeq = asInt(report.patch_seq) ?? asInt(state.patch_seq);
    const snapshotLabel =
      patchSeq !== null ? asString(snapshotsMap[String(patchSeq)]) : null;

    const ws = asRecord(report.ws);
    const hooksRaw = asRecord(report.hooks);
    const hooks = Object.entries(hooksRaw).map(([id, value]) => {
      const hook = asRecord(value);
      return {
        id,
        label: HOOK_LABELS[id] ?? id,
        logAgeS: asNumber(hook.log_age_s),
        stale: hook.stale === true,
        maxAgeS: asInt(hook.max_age_s) ?? 0,
      };
    });

    const inbox = asRecord(report.inbox);
    const processingRaw = Array.isArray(inbox.processing) ? inbox.processing : [];
    const processingCount = processingRaw.length;

    const runnersRaw = asRecord(report.runners);
    const runnerItemsRaw = Array.isArray(runnersRaw.runners) ? runnersRaw.runners : [];
    const shortOf = (id: string | null): string | null =>
      id ? id.slice(0, 8) : null;
    const stateWorkerShort = shortOf(asString(state.worker_chat_id));
    const runnerItems = runnerItemsRaw.map((value) => {
      const rec = asRecord(value);
      const age = asNumber(rec.heartbeat_age_s);
      return {
        uuid: asString(rec.uuid) ?? "(không rõ)",
        state: asString(rec.state),
        inferred: asString(rec.inferred) ?? asString(rec.state) ?? "unknown",
        heartbeatAgeS: age === null ? null : Math.round(age * 10) / 10,
        lastHeartbeatAt: asString(rec.last_heartbeat),
        // Stamped at runner start and after every successful submit
        // (relay.py note_submit_done); older runner files may lack it.
        lastProgressAt: asString(rec.last_progress_at),
        workerChatShort: shortOf(asString(rec.worker_chat_id)) ?? stateWorkerShort,
        startedAt: asString(rec.started_at),
        submittedCount: asInt(rec.submitted_count) ?? 0,
        processingIds: asStringArray(rec.processing),
      };
    });
    // Worker & Runner lists the runner with the latest last progress
    // first (user request 2026-12-05). Runners without a progress stamp
    // fall back to their start time — the same fallback relay.py's
    // wedged-runner check uses. Ties break on the freshest heartbeat.
    const progressMs = (item: (typeof runnerItems)[number]): number => {
      const stamp = item.lastProgressAt ?? item.startedAt;
      const t = stamp ? Date.parse(stamp) : NaN;
      return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
    };
    const heartbeatMs = (item: (typeof runnerItems)[number]): number => {
      const t = item.lastHeartbeatAt ? Date.parse(item.lastHeartbeatAt) : NaN;
      return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
    };
    runnerItems.sort(
      (a, b) => progressMs(b) - progressMs(a) || heartbeatMs(b) - heartbeatMs(a),
    );
    const workerChatShort =
      stateWorkerShort ?? runnerItems[0]?.workerChatShort ?? null;

    const { messages, oldestAgeS } = await scanStageMessages(nowMs);
    const countStage = (key: StageKey) => messages.filter((m) => m.stage === key).length;

    const heldIds = asStringArray(report.held_payloads);
    const held = await scanHeld(heldIds, nowMs);
    const processedPatches = await scanProcessedPatches();

    const retentionRaw = asRecord(report.retention);
    const retentionCount = (key: string) =>
      Array.isArray(retentionRaw[key]) ? (retentionRaw[key] as unknown[]).length : 0;

    const issuesRaw = asStringArray(report.issues);
    const issues = issuesRaw.map(translateIssue);

    const counts = {
      exception: countStage("exception"),
      pending: countStage("pending"),
      processing: processingCount || countStage("processing"),
      responded: countStage("responded"),
      failed: countStage("failed"),
      held: heldIds.length,
      patchesPending: asStringArray(report.patches_pending).length,
      commandsPending: Array.isArray(report.commands_pending)
        ? report.commands_pending.length
        : 0,
    };

    const sleeping = runnersRaw.sleeping === true;
    const stuckCount = asStringArray(runnersRaw.stuck).length;
    const liveCount = asStringArray(runnersRaw.live).length;
    const anyHookStale = hooks.some((h) => h.stale);
    const wsStale = ws.stale === true;

    // "waiting" only when work is really in the pipeline or a runner is
    // live. Held payloads and pending commands do NOT make the headline
    // "busy": held is supervisor bookkeeping (shown as a note issue), and
    // a pending command already counts inside pending/processing.
    let verdict: RelaySnapshot["verdict"];
    if (counts.exception > 0 || stuckCount > 0 || wsStale || anyHookStale) {
      verdict = "attention";
    } else if (counts.pending > 0 || counts.processing > 0 || liveCount > 0) {
      verdict = "waiting";
    } else if (sleeping) {
      verdict = "sleeping";
    } else {
      verdict = "healthy";
    }

    return {
      capturedAt: new Date(nowMs).toISOString(),
      sourceCheckedAt: asString(report.checked_at),
      semver: asString(report.semver) ?? asString(state.semver),
      patchSeq,
      versionSeq: asInt(state.version_seq),
      snapshotLabel,
      gatewayHost: asString(state.gateway_host),
      pipelineV2: typeof features.pipeline_v2 === "boolean" ? features.pipeline_v2 : null,
      verdict,
      counts,
      oldestAgeS,
      ws: {
        heartbeatAgeS: asNumber(ws.heartbeat_age_s),
        stale: wsStale,
      },
      hooks,
      runners: {
        sleeping,
        liveCount: asStringArray(runnersRaw.live).length,
        stuckCount,
        goneCount: asStringArray(runnersRaw.gone).length,
        workerChatShort,
        items: runnerItems,
      },
      messages,
      held,
      issues,
      patches: {
        pending: counts.patchesPending,
        processed: processedPatches,
      },
      retention: {
        prunableResponded: retentionCount("prunable_responded"),
        prunableFailed: retentionCount("prunable_failed"),
        prunableRunners: retentionCount("prunable_runners"),
      },
    };
  },
});
