import { useEffect, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type ApiResponse } from "./api";
import {
  LangToggle,
  formatAge,
  formatDateTime,
  formatTime,
  issueText,
  shortId,
  sortRunnersByLastProgress,
  useLang,
  type Strings,
} from "./i18n";

// Realtime cadence: while the page is open and visible, it re-probes the
// relay on its own — no manual refresh needed. The interval is adjustable
// in the verdict band (default 15s, clamped to 5–300s) and persists in
// localStorage; committing the field applies it immediately.
const DEFAULT_REFRESH_SECONDS = 15;
const MIN_REFRESH_SECONDS = 5;
const MAX_REFRESH_SECONDS = 300;
const REFRESH_INTERVAL_KEY = "giam-sat-relay-refresh-interval";

function clampRefreshSeconds(value: number): number {
  return Math.min(
    MAX_REFRESH_SECONDS,
    Math.max(MIN_REFRESH_SECONDS, Math.round(value)),
  );
}

function loadRefreshSeconds(): number {
  try {
    const raw = window.localStorage.getItem(REFRESH_INTERVAL_KEY);
    const parsed = raw === null ? NaN : Number(raw);
    return Number.isFinite(parsed)
      ? clampRefreshSeconds(parsed)
      : DEFAULT_REFRESH_SECONDS;
  } catch {
    return DEFAULT_REFRESH_SECONDS;
  }
}

type Dashboard = ApiResponse<typeof api, "getRelayDashboard">;
type Snapshot = NonNullable<Dashboard["snapshot"]>;
type StageKey = "exception" | "pending" | "processing" | "responded" | "failed";
type Verdict = Snapshot["verdict"];
type ViewKey = "overview" | "worker" | "messages" | "history" | "system";

const VERDICT_STYLE: Record<Verdict, { band: string; dot: string; text: string }> = {
  attention: {
    band: "bg-[#fdeceb] dark:bg-[#3a1512]",
    dot: "bg-[#d43a2f]",
    text: "text-[#a0271f] dark:text-[#ff9d94]",
  },
  waiting: {
    band: "bg-[#fdf3e0] dark:bg-[#38300f]",
    dot: "bg-[#d97706]",
    text: "text-[#9a6206] dark:text-[#f5c15c]",
  },
  sleeping: {
    band: "bg-[#e9f5ee] dark:bg-[#123324]",
    dot: "bg-[#1e9e6a]",
    text: "text-[#157347] dark:text-[#5fd598]",
  },
  healthy: {
    band: "bg-[#e9f5ee] dark:bg-[#123324]",
    dot: "bg-[#1e9e6a]",
    text: "text-[#157347] dark:text-[#5fd598]",
  },
};

const STAGES: Array<{ key: StageKey; hint: string; color: string }> = [
  { key: "pending", hint: "1_pending", color: "#d97706" },
  { key: "processing", hint: "2_processing", color: "#2563eb" },
  { key: "responded", hint: "3_responded", color: "#1e9e6a" },
  { key: "failed", hint: "4_failed", color: "#d43a2f" },
  { key: "exception", hint: "0_exception", color: "#8c2b1d" },
];

// Colour per runner state. `stuck` and `sleeping` are never self-reported
// by a runner — the watcher/system infers them (a runner that is stuck or
// gone cannot report itself). Labels/details live in the i18n dictionary.
const RUNNER_STYLE: Record<string, { dot: string; chip: string }> = {
  booting: {
    dot: "bg-[#d97706]",
    chip: "bg-[#fdf3e0] text-[#9a6206] dark:bg-[#38300f] dark:text-[#f5c15c]",
  },
  idle: {
    dot: "bg-[#2563eb]",
    chip: "bg-[#e3ecfd] text-[#1d4ed8] dark:bg-[#16294d] dark:text-[#93b8fa]",
  },
  processing: {
    dot: "bg-[#2563eb]",
    chip: "bg-[#e3ecfd] text-[#1d4ed8] dark:bg-[#16294d] dark:text-[#93b8fa]",
  },
  done: {
    dot: "bg-[#6f7a72]",
    chip: "bg-[var(--surface)] text-[var(--dim)]",
  },
  stuck: {
    dot: "bg-[#d43a2f]",
    chip: "bg-[#fdeceb] text-[#a0271f] dark:bg-[#3a1512] dark:text-[#ff9d94]",
  },
  gone: {
    dot: "bg-[#6f7a72]",
    chip: "bg-[var(--surface)] text-[var(--dim)]",
  },
  sleeping: {
    dot: "bg-[#1e9e6a]",
    chip: "bg-[#e9f5ee] text-[#157347] dark:bg-[#123324] dark:text-[#5fd598]",
  },
  unknown: {
    dot: "bg-[#6f7a72]",
    chip: "bg-[var(--surface)] text-[var(--dim)]",
  },
};

const RUNNER_STYLE_FALLBACK = {
  dot: "bg-[#6f7a72]",
  chip: "bg-[var(--surface)] text-[var(--dim)]",
};

// The runner lifecycle in order, for the stepper in the worker section.
const RUNNER_FLOW = ["booting", "idle", "processing", "done"] as const;

// Runner states arrive as free-form strings from the relay; index the
// (fixed-key) label table through a record view.
function runnerMetaTable(
  s: Strings,
): Record<string, { label: string; detail: string }> {
  return s.runnerMeta;
}

// Heartbeat freshness against the 15s stuck threshold (heartbeat is
// touched by a background loop every 10s, so >15s means truly stuck).
export function heartbeatFreshness(
  ageS: number | null | undefined,
  s: Strings,
): { label: string; tone: "fresh" | "late" | "lost" | "unknown" } {
  if (ageS === null || ageS === undefined || !Number.isFinite(ageS)) {
    return { label: s.heartbeat.none, tone: "unknown" };
  }
  if (ageS <= 15) return { label: s.heartbeat.fresh, tone: "fresh" };
  if (ageS <= 60) return { label: s.heartbeat.late, tone: "late" };
  return { label: s.heartbeat.lost, tone: "lost" };
}

// One-line worker/runner summary used in the verdict band so the state of
// the worker is visible at the very top, without scrolling.
export function runnerSummary(snapshot: Snapshot, s: Strings): string {
  const { runners } = snapshot;
  if (runners.sleeping) {
    return s.runnerSummary.sleeping;
  }
  if (runners.items.length === 0) {
    return s.runnerSummary.none;
  }
  const first = sortRunnersByLastProgress(runners.items)[0];
  if (!first) return s.runnerSummary.noneShort;
  const stateLabel = runnerMetaTable(s)[first.inferred]?.label ?? first.inferred;
  const extra =
    runners.items.length > 1 ? s.runnerSummary.extra(runners.items.length - 1) : "";
  const stuckNote =
    runners.stuckCount > 0 ? s.runnerSummary.stuck(runners.stuckCount) : "";
  return s.runnerSummary.line(
    shortId(first.uuid),
    stateLabel,
    formatAge(first.heartbeatAgeS, s),
    extra,
    stuckNote,
  );
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h2 className="text-base font-semibold text-[var(--text)]">{children}</h2>
  );
}

// Sidebar navigation entries. Badges are live counts computed from the
// latest snapshot so a problem is visible from any view.
const NAV_KEYS: ViewKey[] = ["overview", "worker", "messages", "history", "system"];

export function App() {
  const { s } = useLang();
  const queryClient = useQueryClient();
  const [view, setView] = useState<ViewKey>("overview");
  const [stageFilter, setStageFilter] = useState<"all" | StageKey>("all");
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [refreshSeconds, setRefreshSeconds] = useState<number>(loadRefreshSeconds);
  const refreshMs = refreshSeconds * 1000;

  // Committing the interval field saves it and applies it at once: the
  // state change re-arms both the probe loop and the query refetch below.
  const commitRefreshSeconds = (next: number) => {
    const clamped = clampRefreshSeconds(next);
    setRefreshSeconds(clamped);
    try {
      window.localStorage.setItem(REFRESH_INTERVAL_KEY, String(clamped));
    } catch {
      // Storage unavailable — the new interval still applies this session.
    }
  };

  const dashboard = useQuery({
    queryKey: ["relay-dashboard", { historyLimit: 288 }],
    queryFn: () => api.getRelayDashboard({ historyLimit: 288 }),
    refetchInterval: live ? refreshMs : false,
  });

  const refresh = useMutation({
    mutationFn: async () => await api.refreshRelayStatus({}),
    onSuccess: () => {
      setRefreshError(null);
      void queryClient.invalidateQueries({ queryKey: ["relay-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["relay-history"] });
    },
    onError: () => {
      setRefreshError(s.app.refreshError);
    },
  });

  // Realtime loop: probe immediately on open, then every refreshMs while
  // the page is visible. Skips a tick while a probe is still running.
  // Changing the interval re-runs this effect, so the new cadence (and an
  // immediate probe) applies as soon as the field is committed.
  const refreshPendingRef = useRef(false);
  useEffect(() => {
    refreshPendingRef.current = refresh.isPending;
  }, [refresh.isPending]);
  const mutateRef = useRef(refresh.mutate);
  mutateRef.current = refresh.mutate;

  useEffect(() => {
    if (!live) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (refreshPendingRef.current) return;
      mutateRef.current();
    };
    tick();
    const id = window.setInterval(tick, refreshMs);
    return () => window.clearInterval(id);
  }, [live, refreshMs]);

  const snapshot = dashboard.data?.snapshot ?? null;
  const history = dashboard.data?.history ?? [];

  const badges: Partial<Record<ViewKey, number>> = snapshot
    ? {
        overview: snapshot.issues.filter((i) => i.severity === "attention").length,
        worker: snapshot.runners.stuckCount,
        messages:
          snapshot.counts.pending + snapshot.counts.processing + snapshot.counts.exception,
        system:
          (snapshot.ws.stale ? 1 : 0) +
          snapshot.hooks.filter((h) => h.stale).length +
          snapshot.patches.pending,
      }
    : {};

  const goToMessages = (stage: StageKey) => {
    setStageFilter(stage);
    setView("messages");
  };

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <div className="mx-auto flex w-full max-w-6xl flex-col lg:flex-row">
        {/* Sidebar: left column on desktop, sticky top bar on phone */}
        <aside className="sticky top-0 z-20 shrink-0 bg-[var(--bg)] lg:top-0 lg:flex lg:h-screen lg:w-60 lg:flex-col lg:border-r lg:border-[var(--border)]">
          <nav
            aria-label={s.nav.aria}
            className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-col lg:overflow-visible lg:px-3 lg:py-5"
          >
            {NAV_KEYS.map((key) => {
              const item = s.nav.items[key] ?? { label: key, hint: "" };
              const badge = badges[key] ?? 0;
              const active = view === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setView(key)}
                  className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-left text-sm font-medium lg:w-full lg:flex-col lg:items-stretch lg:gap-1 lg:rounded-[var(--radius)] lg:px-3 lg:py-2.5 ${
                    active
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "bg-[var(--surface)] text-[var(--text)] lg:bg-transparent"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="whitespace-nowrap">{item.label}</span>
                    {badge > 0 ? (
                      <span
                        className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
                          key === "worker" || key === "overview"
                            ? "bg-[#d43a2f] text-white"
                            : "bg-[#d97706] text-white"
                        }`}
                      >
                        {badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="hidden text-xs font-normal opacity-60 lg:block">
                    {item.hint}
                  </span>
                </button>
              );
            })}
          </nav>
          <div className="px-3 pb-3 lg:mt-auto lg:px-4 lg:pb-5">
            <LangToggle />
            <p className="mt-3 hidden text-xs leading-relaxed text-[var(--dim)] lg:block">
              {s.nav.footnote}
            </p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-10 lg:px-6">
          {dashboard.isPending ? (
            <div className="mt-5 rounded-[var(--radius)] bg-[var(--surface)] p-5">
              <p className="text-sm text-[var(--dim)]">{s.app.loading}</p>
            </div>
          ) : dashboard.isError ? (
            <div className="mt-5 rounded-[var(--radius)] bg-[#fdeceb] p-5 dark:bg-[#3a1512]">
              <p className="font-semibold text-[#a0271f] dark:text-[#ff9d94]">
                {s.app.loadErrorTitle}
              </p>
              <p className="mt-1 text-sm text-[var(--text)]">{s.app.loadErrorBody}</p>
              <button
                type="button"
                onClick={() => void dashboard.refetch()}
                className="mt-3 rounded-full bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--bg)]"
              >
                {s.app.reload}
              </button>
            </div>
          ) : !snapshot ? (
            <div className="mt-5 rounded-[var(--radius)] bg-[var(--surface)] p-5">
              <p className="font-semibold text-[var(--text)]">{s.app.noChecksTitle}</p>
              <p className="mt-1 text-sm text-[var(--dim)]">{s.app.noChecksBody}</p>
              <RefreshButton refresh={refresh} />
              {refreshError ? (
                <p className="mt-2 text-sm text-[#d43a2f]">{refreshError}</p>
              ) : null}
            </div>
          ) : view === "overview" ? (
            <>
              <section className="pt-5 lg:pt-6">
                <VerdictBand
                  snapshot={snapshot}
                  refresh={refresh}
                  refreshError={refreshError}
                  live={live}
                  onToggleLive={() => setLive((current) => !current)}
                  refreshSeconds={refreshSeconds}
                  onCommitRefreshSeconds={commitRefreshSeconds}
                />
              </section>
              <PipelineSection snapshot={snapshot} onPickStage={goToMessages} />
              <AttentionSection snapshot={snapshot} />
            </>
          ) : view === "worker" ? (
            <WorkerRunnerSection snapshot={snapshot} />
          ) : view === "messages" ? (
            <MessagesView
              snapshot={snapshot}
              stageFilter={stageFilter}
              onStageFilterChange={setStageFilter}
            />
          ) : view === "history" ? (
            <HistoryView history={history} live={live} refreshMs={refreshMs} />
          ) : (
            <SystemView snapshot={snapshot} />
          )}
        </main>
      </div>
    </div>
  );
}

function PipelineSection({
  snapshot,
  onPickStage,
}: {
  snapshot: Snapshot;
  onPickStage: (stage: StageKey) => void;
}) {
  const { s } = useLang();
  return (
    <section className="mt-6">
      <SectionTitle>{s.pipeline.title}</SectionTitle>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {STAGES.map((stage) => {
          const label = s.stages[stage.key];
          return (
            <button
              key={stage.key}
              type="button"
              aria-label={s.pipeline.viewStage(label)}
              onClick={() => onPickStage(stage.key)}
              className="rounded-[var(--radius)] bg-[var(--surface)] p-3 text-left"
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: stage.color }}
              />
              <p className="mt-1 text-sm font-medium text-[var(--text)]">{label}</p>
              <p className="text-3xl font-bold leading-tight text-[var(--text)]">
                {snapshot.counts[stage.key]}
              </p>
              <p className="text-xs text-[var(--dim)]">
                {snapshot.counts[stage.key] > 0
                  ? s.pipeline.oldest(formatAge(snapshot.oldestAgeS[stage.key], s))
                  : s.pipeline.empty}
              </p>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">{s.pipeline.footnote}</p>
    </section>
  );
}

function AttentionSection({ snapshot }: { snapshot: Snapshot }) {
  const { s } = useLang();
  return (
    <section className="mt-6">
      <SectionTitle>{s.attention.title}</SectionTitle>
      {snapshot.issues.length === 0 ? (
        <p className="mt-2 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--text)]">
          {s.attention.none}
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {snapshot.issues.map((issue, index) => (
            <li
              key={`${issue.text}-${index}`}
              className={`flex items-start gap-2 rounded-[var(--radius)] p-3 text-sm ${
                issue.severity === "attention"
                  ? "bg-[#fdeceb] text-[#7c1d16] dark:bg-[#3a1512] dark:text-[#ffb4ab]"
                  : "bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              <span
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                  issue.severity === "attention" ? "bg-[#d43a2f]" : "bg-[#d97706]"
                }`}
              />
              <span>{issueText(issue, s)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MessagesView({
  snapshot,
  stageFilter,
  onStageFilterChange,
}: {
  snapshot: Snapshot;
  stageFilter: "all" | StageKey;
  onStageFilterChange: (stage: "all" | StageKey) => void;
}) {
  const { s, lang } = useLang();
  return (
    <section className="pt-5 lg:pt-6">
      <SectionTitle>{s.messages.title}</SectionTitle>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={s.messages.filterAria}>
        <button
          type="button"
          aria-pressed={stageFilter === "all"}
          onClick={() => onStageFilterChange("all")}
          className={`rounded-full px-3 py-1.5 text-sm font-medium ${
            stageFilter === "all"
              ? "bg-[var(--text)] text-[var(--bg)]"
              : "bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          {s.messages.all(snapshot.messages.length)}
        </button>
        {STAGES.map((stage) => {
          const count = snapshot.messages.filter((m) => m.stage === stage.key).length;
          return (
            <button
              key={stage.key}
              type="button"
              aria-pressed={stageFilter === stage.key}
              onClick={() => onStageFilterChange(stage.key)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                stageFilter === stage.key
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "bg-[var(--surface)] text-[var(--text)]"
              }`}
            >
              {s.stages[stage.key]} ({count})
            </button>
          );
        })}
      </div>
      <MessageList snapshot={snapshot} stageFilter={stageFilter} />
      <p className="mt-3 text-xs text-[var(--dim)]">
        {s.messages.footnote(formatTime(snapshot.capturedAt, lang))}
      </p>
    </section>
  );
}

function SystemView({ snapshot }: { snapshot: Snapshot }) {
  const { s, lang } = useLang();
  return (
    <section className="pt-5 lg:pt-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <SectionTitle>{s.system.componentsTitle}</SectionTitle>
          <ul className="mt-2 divide-y divide-[var(--border)] rounded-[var(--radius)] bg-[var(--surface)] px-4">
            <li className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-medium text-[var(--text)]">{s.system.wsLabel}</p>
                <p className="text-xs text-[var(--dim)]">
                  {s.system.heartbeatAgo(formatAge(snapshot.ws.heartbeatAgeS, s))}
                </p>
              </div>
              <HealthChip stale={snapshot.ws.stale} />
            </li>
            {snapshot.hooks.map((hook) => (
              <li key={hook.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-medium text-[var(--text)]">
                    {s.hookLabels[hook.id] ?? hook.label}
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    {s.system.hookRan(formatAge(hook.logAgeS, s), formatAge(hook.maxAgeS, s))}
                  </p>
                </div>
                <HealthChip stale={hook.stale} />
              </li>
            ))}
          </ul>
        </div>

        <div>
          <SectionTitle>{s.system.patchTitle}</SectionTitle>
          <div className="mt-2 rounded-[var(--radius)] bg-[var(--surface)] p-4">
            <p className="text-sm text-[var(--text)]">
              {s.system.patchesPending(snapshot.patches.pending)}
            </p>
            {snapshot.patches.processed.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {snapshot.patches.processed.map((patch) => (
                  <li key={patch.patchId} className="text-sm text-[var(--dim)]">
                    {s.system.patchApplied(
                      patch.semver ?? "?",
                      String(patch.versionSeq ?? "?"),
                      formatTime(patch.processedAt, lang),
                      shortId(patch.patchId),
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-[var(--dim)]">{s.system.noPatches}</p>
            )}
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <p className="text-sm text-[var(--text)]">
                {s.system.heldCount(snapshot.counts.held)}
              </p>
              {snapshot.held.map((held) => (
                <p key={held.id} className="mt-1 font-mono text-xs text-[var(--dim)]">
                  {s.system.heldLine(shortId(held.id), held.status ?? "?", formatAge(held.ageS, s))}
                </p>
              ))}
              <p className="mt-2 text-xs text-[var(--dim)]">{s.system.heldNote}</p>
            </div>
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <p className="text-sm text-[var(--text)]">
                {s.system.retention(
                  snapshot.retention.prunableResponded,
                  snapshot.retention.prunableFailed,
                  snapshot.retention.prunableRunners,
                )}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// History view: trend chart on top, then every stored check as a list that
// loads older pages automatically as the reader scrolls (infinite scroll,
// cursor-paginated by getRelayHistory — 25 checks per page).
function HistoryView({
  history,
  live,
  refreshMs,
}: {
  history: Dashboard["history"];
  live: boolean;
  refreshMs: number;
}) {
  const { s, lang } = useLang();
  const historyQuery = useInfiniteQuery({
    queryKey: ["relay-history"],
    queryFn: ({ pageParam }: { pageParam: number | null }) =>
      api.getRelayHistory({ cursor: pageParam, limit: 25 }),
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchInterval: live ? refreshMs : false,
  });

  const items = historyQuery.data?.pages.flatMap((page) => page.items) ?? [];

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = historyQuery;
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting) && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <section className="pt-5 lg:pt-6">
      <SectionTitle>{s.history.trendTitle}</SectionTitle>
      <div className="mt-2 rounded-[var(--radius)] bg-[var(--surface)] p-4">
        {history.length >= 2 ? (
          <>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history} margin={{ top: 4, right: 8, bottom: 0, left: -24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    dataKey="capturedAt"
                    tickFormatter={(value: string) => formatTime(value, lang)}
                    tick={{ fontSize: 11, fill: "var(--dim)" }}
                    minTickGap={40}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--dim)" }} />
                  <Tooltip
                    labelFormatter={(value) => s.history.tooltipAt(formatTime(String(value), lang))}
                    formatter={(value, name) => [value, name]}
                  />
                  <Line type="monotone" dataKey="pending" name={s.stages.pending} stroke="#d97706" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="processing" name={s.stages.processing} stroke="#2563eb" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="exception" name={s.stages.exception} stroke="#d43a2f" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">{s.history.trendCaption}</p>
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">{s.history.trendEmpty}</p>
        )}
      </div>

      <div className="mt-6">
        <SectionTitle>{s.history.listTitle}</SectionTitle>
        <p className="mt-1 text-sm text-[var(--dim)]">{s.history.listIntro}</p>
        {historyQuery.isPending ? (
          <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
            {s.history.loading}
          </p>
        ) : historyQuery.isError ? (
          <div className="mt-3 rounded-[var(--radius)] bg-[#fdeceb] p-4 dark:bg-[#3a1512]">
            <p className="text-sm font-medium text-[#a0271f] dark:text-[#ff9d94]">
              {s.history.loadError}
            </p>
            <button
              type="button"
              onClick={() => void historyQuery.refetch()}
              className="mt-2 rounded-full bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--bg)]"
            >
              {s.history.retry}
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
            {s.history.empty}
          </p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] bg-[var(--surface)] px-4">
              {items.map((item) => {
                const verdict = s.verdicts[item.verdict];
                const style = VERDICT_STYLE[item.verdict];
                return (
                  <li key={item.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-[var(--text)]">
                        {formatDateTime(item.capturedAt, lang)}
                      </p>
                      <span
                        className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${style.band} ${style.text}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                        {verdict.label}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[var(--dim)]">
                      {s.history.countsLine(
                        item.pending,
                        item.processing,
                        item.responded,
                        item.failed,
                        item.exception,
                        item.held,
                      )}
                    </p>
                    <p className="text-xs text-[var(--dim)]">
                      {item.sleeping
                        ? s.history.workerSleeping
                        : s.history.runnersLive(item.liveRunners, item.stuckRunners)}
                      {item.semver
                        ? s.history.versionSuffix(item.semver, String(item.patchSeq ?? "?"))
                        : ""}
                    </p>
                  </li>
                );
              })}
            </ul>
            <div ref={sentinelRef} aria-hidden="true" className="h-1" />
            {isFetchingNextPage ? (
              <p className="py-3 text-center text-sm text-[var(--dim)]">
                {s.history.loadingMore}
              </p>
            ) : hasNextPage ? (
              <div className="py-3 text-center">
                <button
                  type="button"
                  onClick={() => void fetchNextPage()}
                  className="rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--text)]"
                >
                  {s.history.loadMore}
                </button>
              </div>
            ) : (
              <p className="py-3 text-center text-sm text-[var(--dim)]">{s.history.end}</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// Worker vs runner, made explicit: there is exactly ONE worker (a fixed
// chat); every time it wakes it runs as a NEW runner with its own uuid.
// This section answers, at a glance: is the worker awake, which runner is
// running, what state is it in, is its heartbeat fresh, and what is it
// holding.
function WorkerRunnerSection({ snapshot }: { snapshot: Snapshot }) {
  const { s } = useLang();
  const { runners } = snapshot;
  // Latest last progress first — the most recently active runner leads
  // the list and the section's overall state.
  const items = sortRunnersByLastProgress(runners.items);
  const workerShort =
    runners.workerChatShort ?? items[0]?.workerChatShort ?? null;
  const overall = runners.sleeping
    ? "sleeping"
    : runners.stuckCount > 0
      ? "stuck"
      : (items[0]?.inferred ?? "unknown");
  const overallMeta = runnerMetaTable(s)[overall] ?? s.runnerMeta.unknown;
  const overallStyle = RUNNER_STYLE[overall] ?? RUNNER_STYLE_FALLBACK;

  return (
    <section className="pt-5 lg:pt-6" aria-label={s.worker.sectionAria}>
      <SectionTitle>{s.worker.title}</SectionTitle>
      <p className="mt-1 max-w-2xl text-sm text-[var(--dim)]">
        {s.worker.introA}
        <strong className="text-[var(--text)]">{s.worker.introWorker}</strong>
        {s.worker.introB}
        {workerShort ? s.worker.introCode(workerShort) : null}
        {s.worker.introC}
        <strong className="text-[var(--text)]">{s.worker.introRunner}</strong>
        {s.worker.introD}
      </p>

      {/* Summary strip */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-[var(--radius)] bg-[var(--surface)] p-3">
          <p className="text-xs text-[var(--dim)]">{s.worker.overallLabel}</p>
          <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${overallStyle.dot}`} />
            {overallMeta.label}
          </p>
        </div>
        <div className="rounded-[var(--radius)] bg-[var(--surface)] p-3">
          <p className="text-xs text-[var(--dim)]">{s.worker.liveLabel}</p>
          <p className="text-2xl font-bold leading-tight text-[var(--text)]">
            {runners.liveCount}
          </p>
          <p className="text-xs text-[var(--dim)]">{s.worker.inList(items.length)}</p>
        </div>
        <div className="rounded-[var(--radius)] bg-[var(--surface)] p-3">
          <p className="text-xs text-[var(--dim)]">{s.worker.stuckGoneLabel}</p>
          <p
            className={`text-2xl font-bold leading-tight ${
              runners.stuckCount > 0 ? "text-[#d43a2f]" : "text-[var(--text)]"
            }`}
          >
            {runners.stuckCount} / {runners.goneCount}
          </p>
          <p className="text-xs text-[var(--dim)]">{s.worker.stuckHint}</p>
        </div>
      </div>

      {runners.sleeping && items.length === 0 ? (
        <div className="mt-2 rounded-[var(--radius)] bg-[#e9f5ee] p-4 dark:bg-[#123324]">
          <p className="flex items-center gap-2 font-semibold text-[#157347] dark:text-[#5fd598]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#1e9e6a]" />
            {s.worker.sleepingTitle}
          </p>
          <p className="mt-1 text-sm text-[var(--text)]">
            {s.runnerMeta.sleeping.detail}
            {s.worker.sleepingExtra}
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-2 rounded-[var(--radius)] bg-[#fdf3e0] p-4 dark:bg-[#38300f]">
          <p className="font-semibold text-[#9a6206] dark:text-[#f5c15c]">
            {s.worker.noRunnerTitle}
          </p>
          <p className="mt-1 text-sm text-[var(--text)]">{s.worker.noRunnerBody}</p>
        </div>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((runner) => (
            <RunnerCard
              key={runner.uuid}
              runner={runner}
              capturedAt={snapshot.capturedAt}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

type RunnerItem = Snapshot["runners"]["items"][number];

function RunnerCard({
  runner,
  capturedAt,
}: {
  runner: RunnerItem;
  capturedAt: string;
}) {
  const { s, lang } = useLang();
  const meta = runnerMetaTable(s)[runner.inferred] ?? s.runnerMeta.unknown;
  const style = RUNNER_STYLE[runner.inferred] ?? RUNNER_STYLE_FALLBACK;
  const selfMeta =
    runner.state && runner.state !== runner.inferred
      ? (runnerMetaTable(s)[runner.state] ?? null)
      : null;
  const freshness = heartbeatFreshness(runner.heartbeatAgeS, s);
  const freshnessColor =
    freshness.tone === "fresh"
      ? "text-[#157347] dark:text-[#5fd598]"
      : freshness.tone === "late"
        ? "text-[#9a6206] dark:text-[#f5c15c]"
        : freshness.tone === "lost"
          ? "text-[#a0271f] dark:text-[#ff9d94]"
          : "text-[var(--dim)]";
  // How long this runner has been up (started_at → snapshot instant).
  const startedMs = runner.startedAt ? Date.parse(runner.startedAt) : NaN;
  const capturedMs = Date.parse(capturedAt);
  const uptimeS =
    Number.isFinite(startedMs) && Number.isFinite(capturedMs)
      ? Math.max(0, (capturedMs - startedMs) / 1000)
      : null;
  // Age of the runner's last progress (last submit) at the snapshot
  // instant — the timestamp the runner list is ordered by.
  const lastProgressMs = runner.lastProgressAt
    ? Date.parse(runner.lastProgressAt)
    : NaN;
  const lastProgressAgeS =
    Number.isFinite(lastProgressMs) && Number.isFinite(capturedMs)
      ? Math.max(0, (capturedMs - lastProgressMs) / 1000)
      : null;
  const flowIndex = (RUNNER_FLOW as readonly string[]).indexOf(runner.inferred);

  return (
    <li className="rounded-[var(--radius)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${style.chip}`}>
            <span
              className={`mr-1.5 inline-block h-2 w-2 rounded-full ${style.dot} ${
                runner.inferred === "processing" || runner.inferred === "idle"
                  ? "animate-pulse"
                  : ""
              }`}
            />
            {meta.label}
          </span>
          {selfMeta ? (
            <span className="text-xs text-[var(--dim)]">
              {s.worker.selfReported(selfMeta.label, meta.label)}
            </span>
          ) : null}
        </p>
        <p className="font-mono text-xs text-[var(--dim)]">
          runner {shortId(runner.uuid)}…
          {runner.workerChatShort ? ` · worker ${runner.workerChatShort}…` : ""}
        </p>
      </div>

      <p className="mt-2 text-sm text-[var(--text)]">{meta.detail}</p>

      {/* Lifecycle stepper: only for the four self-reported states */}
      {flowIndex >= 0 ? (
        <ol className="mt-3 flex flex-wrap items-center gap-1" aria-label={s.worker.lifecycleAria}>
          {RUNNER_FLOW.map((step, index) => (
            <li key={step} className="flex items-center gap-1">
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  index === flowIndex
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : index < flowIndex
                      ? "bg-[#e9f5ee] text-[#157347] dark:bg-[#123324] dark:text-[#5fd598]"
                      : "bg-[var(--bg)] text-[var(--dim)]"
                }`}
              >
                {runnerMetaTable(s)[step]?.label ?? step}
              </span>
              {index < RUNNER_FLOW.length - 1 ? (
                <span className="text-xs text-[var(--dim)]">→</span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <dt className="text-xs text-[var(--dim)]">{s.worker.heartbeatLabel}</dt>
          <dd className={`font-medium ${freshnessColor}`}>
            {s.worker.ago(formatAge(runner.heartbeatAgeS, s))}
          </dd>
          <dd className="text-xs text-[var(--dim)]">
            {freshness.label}
            {runner.lastHeartbeatAt ? s.worker.atTime(formatTime(runner.lastHeartbeatAt, lang)) : ""}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--dim)]">{s.worker.uptimeLabel}</dt>
          <dd className="font-medium text-[var(--text)]">
            {uptimeS !== null ? formatAge(uptimeS, s) : "—"}
          </dd>
          <dd className="text-xs text-[var(--dim)]">
            {s.worker.startedAt(formatTime(runner.startedAt, lang))}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--dim)]">{s.worker.submittedLabel}</dt>
          <dd className="font-medium text-[var(--text)]">
            {s.worker.submittedCount(runner.submittedCount)}
          </dd>
          <dd className="text-xs text-[var(--dim)]">{s.worker.submittedNote}</dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--dim)]">{s.worker.lastProgressLabel}</dt>
          <dd className="font-medium text-[var(--text)]">
            {runner.lastProgressAt ? formatTime(runner.lastProgressAt, lang) : "—"}
          </dd>
          <dd className="text-xs text-[var(--dim)]">
            {lastProgressAgeS !== null
              ? s.worker.ago(formatAge(lastProgressAgeS, s))
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--dim)]">{s.worker.holdingLabel}</dt>
          <dd className="font-medium text-[var(--text)]">
            {runner.processingIds.length > 0
              ? s.worker.holdingCount(runner.processingIds.length)
              : s.worker.holdingNone}
          </dd>
          <dd className="font-mono text-xs text-[var(--dim)]">
            {runner.processingIds.length > 0
              ? runner.processingIds.map(shortId).join(", ")
              : runner.inferred === "idle"
                ? s.worker.holdingIdle
                : runner.inferred === "processing"
                  ? s.worker.holdingProcessing
                  : "—"}
          </dd>
        </div>
      </dl>
    </li>
  );
}

function RefreshButton({
  refresh,
}: {
  refresh: { mutate: () => void; isPending: boolean };
}) {
  const { s } = useLang();
  return (
    <button
      type="button"
      onClick={() => refresh.mutate()}
      disabled={refresh.isPending}
      className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
    >
      {refresh.isPending ? s.refresh.updating : s.refresh.now}
    </button>
  );
}

function VerdictBand({
  snapshot,
  refresh,
  refreshError,
  live,
  onToggleLive,
  refreshSeconds,
  onCommitRefreshSeconds,
}: {
  snapshot: Snapshot;
  refresh: { mutate: () => void; isPending: boolean };
  refreshError: string | null;
  live: boolean;
  onToggleLive: () => void;
  refreshSeconds: number;
  onCommitRefreshSeconds: (seconds: number) => void;
}) {
  const { s, lang } = useLang();
  const verdict = s.verdicts[snapshot.verdict];
  const style = VERDICT_STYLE[snapshot.verdict];
  return (
    <div className={`rounded-[var(--radius)] p-5 ${style.band}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`flex items-center gap-2 text-2xl font-bold ${style.text}`}>
            <span className={`h-3 w-3 rounded-full ${style.dot}`} />
            {verdict.label}
          </p>
          <p className="mt-1 max-w-xl text-sm text-[var(--text)]">{verdict.detail}</p>
          <p className="mt-2 flex max-w-xl items-center gap-2 text-sm font-medium text-[var(--text)]">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                snapshot.runners.stuckCount > 0
                  ? "bg-[#d43a2f]"
                  : snapshot.runners.sleeping
                    ? "bg-[#1e9e6a]"
                    : "bg-[#2563eb]"
              }`}
            />
            {runnerSummary(snapshot, s)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending}
          className="shrink-0 rounded-full bg-[var(--text)] px-4 py-2 text-sm font-medium text-[var(--bg)] disabled:opacity-60"
        >
          {refresh.isPending ? s.refresh.updating : s.refresh.now}
        </button>
      </div>
      <p className="mt-3 text-xs text-[var(--dim)]">
        {s.verdictBand.checkedAt(formatTime(snapshot.capturedAt, lang))} · Relay{" "}
        <span className="font-mono">v{snapshot.semver ?? "?"}</span> · patch_seq{" "}
        <span className="font-mono">{snapshot.patchSeq ?? "?"}</span>
        {snapshot.snapshotLabel ? s.verdictBand.snapshotLabel(snapshot.snapshotLabel) : null}
        {snapshot.pipelineV2 ? s.verdictBand.pipelineV2 : ""}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <LiveStatus capturedAt={snapshot.capturedAt} live={live} refreshSeconds={refreshSeconds} />
        <button
          type="button"
          onClick={onToggleLive}
          aria-label={live ? s.verdictBand.pauseAria : s.verdictBand.resumeAria}
          className="rounded-full bg-black/10 px-3 py-1.5 text-xs font-medium text-[var(--text)] dark:bg-white/10"
        >
          {live ? s.verdictBand.pause : s.verdictBand.resume}
        </button>
        <RefreshIntervalInput
          seconds={refreshSeconds}
          onCommit={onCommitRefreshSeconds}
        />
      </div>
      {refreshError ? <p className="mt-2 text-sm text-[#d43a2f]">{refreshError}</p> : null}
    </div>
  );
}

// Refresh-interval field: a plain number input the reader edits freely;
// the value is saved and applied only when the field loses focus (or Enter
// is pressed). Blank or non-numeric input reverts to the current value;
// out-of-range input is clamped to 5–300 seconds.
function RefreshIntervalInput({
  seconds,
  onCommit,
}: {
  seconds: number;
  onCommit: (seconds: number) => void;
}) {
  const { s } = useLang();
  const [draft, setDraft] = useState(String(seconds));
  // Keep the field in sync when the committed value changes elsewhere
  // (e.g. clamping rewrote what was typed).
  useEffect(() => {
    setDraft(String(seconds));
  }, [seconds]);

  const commit = () => {
    const parsed = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(parsed)) {
      onCommit(parsed);
    } else {
      setDraft(String(seconds));
    }
  };

  return (
    <label className="flex items-center gap-1.5 text-xs font-medium text-[var(--text)]">
      <span>{s.verdictBand.intervalLabel}</span>
      <input
        type="number"
        inputMode="numeric"
        min={MIN_REFRESH_SECONDS}
        max={MAX_REFRESH_SECONDS}
        step={1}
        value={draft}
        aria-label={s.verdictBand.intervalAria}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        className="w-16 rounded-full border border-transparent bg-black/10 px-2.5 py-1.5 text-center text-xs font-semibold text-[var(--text)] dark:bg-white/10"
      />
      <span>{s.verdictBand.intervalUnit}</span>
    </label>
  );
}

// Live indicator: re-renders itself once a second so the "updated … ago"
// label stays honest without re-rendering the whole page.
function LiveStatus({
  capturedAt,
  live,
  refreshSeconds,
}: {
  capturedAt: string;
  live: boolean;
  refreshSeconds: number;
}) {
  const { s } = useLang();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (!live) {
    return (
      <span className="flex items-center gap-2 text-xs font-medium text-[var(--dim)]">
        <span className="h-2 w-2 rounded-full bg-[var(--dim)]" />
        {s.liveStatus.paused}
      </span>
    );
  }
  const ageS = Math.max(0, (Date.now() - new Date(capturedAt).getTime()) / 1000);
  return (
    <span className="flex items-center gap-2 text-xs font-medium text-[var(--text)]">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#1e9e6a] opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-[#1e9e6a]" />
      </span>
      {s.liveStatus.live(
        ageS < 5 ? s.liveStatus.justNow : s.liveStatus.ago(formatAge(ageS, s)),
        refreshSeconds,
      )}
    </span>
  );
}

function HealthChip({ stale }: { stale: boolean }) {
  const { s } = useLang();
  return stale ? (
    <span className="shrink-0 rounded-full bg-[#fdeceb] px-2.5 py-1 text-xs font-semibold text-[#a0271f] dark:bg-[#3a1512] dark:text-[#ff9d94]">
      {s.system.healthStale}
    </span>
  ) : (
    <span className="shrink-0 rounded-full bg-[#e9f5ee] px-2.5 py-1 text-xs font-semibold text-[#157347] dark:bg-[#123324] dark:text-[#5fd598]">
      {s.system.healthOk}
    </span>
  );
}

function MessageList({
  snapshot,
  stageFilter,
}: {
  snapshot: Snapshot;
  stageFilter: "all" | StageKey;
}) {
  const { s, lang } = useLang();
  const rows = snapshot.messages.filter(
    (message) => stageFilter === "all" || message.stage === stageFilter,
  );
  if (rows.length === 0) {
    return (
      <p className="mt-2 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
        {stageFilter === "all" ? s.messages.emptyAll : s.messages.emptyStage}
      </p>
    );
  }
  return (
    <ul className="mt-2 divide-y divide-[var(--border)] rounded-[var(--radius)] bg-[var(--surface)] px-4">
      {rows.map((message) => {
        const stage = STAGES.find((st) => st.key === message.stage);
        return (
          <li key={`${message.stage}-${message.id}`} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[var(--text)]">
                {s.actionLabels[message.action ?? ""] ?? message.action ?? s.messages.fallbackAction}
                <span className="ml-2 font-mono text-xs font-normal text-[var(--dim)]">
                  {shortId(message.id)}
                </span>
              </p>
              <span
                className="rounded-full px-2.5 py-1 text-xs font-semibold text-white"
                style={{ backgroundColor: stage?.color ?? "#666" }}
              >
                {stage ? s.stages[stage.key] : message.stage}
              </span>
            </div>
            {message.content ? (
              <div className="mt-2 rounded-[calc(var(--radius)-4px)] bg-[var(--bg)] px-3 py-2">
                <p className="text-xs font-medium text-[var(--dim)]">
                  {s.messages.contentLabel}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-[var(--text)]">
                  {message.content}
                </p>
              </div>
            ) : message.content === null ? (
              <p className="mt-1 text-xs italic text-[var(--dim)]">
                {s.messages.noContent}
              </p>
            ) : null}
            <p className="mt-1 text-sm text-[var(--dim)]">
              {s.messages.inStageFor(formatAge(message.ageS, s))}
              {message.retries !== null && message.retries > 0
                ? s.messages.recovered(message.retries)
                : ""}
              {message.lastRunner ? s.messages.byRunner(shortId(message.lastRunner)) : ""}
              {message.failedReason ? s.messages.reason(message.failedReason) : ""}
            </p>
            {message.claimExpiresAt ? (
              <p className="text-xs text-[var(--dim)]">
                {s.messages.claimExpires(formatTime(message.claimExpiresAt, lang))}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
