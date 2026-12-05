// Widget: a glanceable relay status — the verdict, the runner state, and
// the three counts that matter (waiting, processing, needs review), plus
// when the status was last checked. Reads the same dashboard query as App
// and follows the same UI language (English by default).

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { widgetId, widgetSize } from "./spaceTarget";
import { formatAge, formatTime, sortRunnersByLastProgress, useLang } from "./i18n";

const VERDICT_COLOR: Record<string, string> = {
  attention: "#d43a2f",
  waiting: "#d97706",
  sleeping: "#1e9e6a",
  healthy: "#1e9e6a",
};

export function Widget() {
  const { s, lang } = useLang();
  const dashboard = useQuery({
    queryKey: ["relay-dashboard", { historyLimit: 96 }],
    queryFn: () => api.getRelayDashboard({ historyLimit: 96 }),
    refetchInterval: 30_000,
  });

  const snapshot = dashboard.data?.snapshot ?? null;
  const large = widgetSize === "large";
  const small = widgetSize === "small" || widgetSize === "watch" || widgetSize === "watch_round";

  const firstRunner = snapshot
    ? sortRunnersByLastProgress(snapshot.runners.items)[0]
    : undefined;
  const firstState = firstRunner?.inferred ?? "";

  return (
    <div
      className="flex h-screen w-screen flex-col justify-center p-4"
      data-widget={widgetId ?? "default"}
      data-widget-size={widgetSize ?? "small"}
    >
      {dashboard.isPending ? (
        <p className="text-sm text-[var(--dim)]">{s.widget.loading}</p>
      ) : !snapshot ? (
        <div>
          <p className="font-semibold text-[var(--text)]">Relay</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{s.widget.noChecks}</p>
        </div>
      ) : (
        <div>
          <p
            className={`flex items-center gap-2 font-bold ${small ? "text-base" : "text-xl"}`}
            style={{ color: VERDICT_COLOR[snapshot.verdict] ?? "var(--text)" }}
          >
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: VERDICT_COLOR[snapshot.verdict] ?? "#999" }}
            />
            {s.verdicts[snapshot.verdict]?.label ?? snapshot.verdict}
          </p>
          {!small ? (
            <p className="mt-1 text-sm text-[var(--dim)]">
              {snapshot.runners.sleeping
                ? s.widget.sleepingLine
                : snapshot.runners.stuckCount > 0
                  ? s.widget.stuckLine(snapshot.runners.stuckCount)
                  : firstRunner
                    ? s.widget.runnerLine(
                        firstRunner.uuid.slice(0, 8),
                        s.runnerStateInline[firstState] ?? firstState,
                        formatAge(firstRunner.heartbeatAgeS, s),
                      )
                    : s.widget.noRunner}
            </p>
          ) : (
            <p className="mt-1 text-xs text-[var(--dim)]">
              {snapshot.runners.sleeping
                ? s.widget.sleepingShort
                : firstRunner
                  ? s.widget.runnerShort(firstState)
                  : s.widget.noRunnerShort}
            </p>
          )}
          <div className={`mt-3 flex ${small ? "gap-2.5 text-center" : "gap-4"}`}>
            <div>
              <p className={`${small ? "text-lg" : "text-2xl"} font-bold text-[var(--text)]`}>
                {snapshot.counts.pending}
              </p>
              <p className={`${small ? "text-[10px]" : "text-xs"} text-[var(--dim)]`}>
                {s.widget.pending}
              </p>
            </div>
            <div>
              <p className={`${small ? "text-lg" : "text-2xl"} font-bold text-[var(--text)]`}>
                {snapshot.counts.processing}
              </p>
              <p className={`${small ? "text-[10px]" : "text-xs"} text-[var(--dim)]`}>
                {s.widget.processing}
              </p>
            </div>
            <div>
              <p
                className={`${small ? "text-lg" : "text-2xl"} font-bold`}
                style={{ color: snapshot.counts.exception > 0 ? "#d43a2f" : "var(--text)" }}
              >
                {snapshot.counts.exception}
              </p>
              <p className={`${small ? "text-[10px]" : "text-xs"} text-[var(--dim)]`}>
                {s.widget.needsReview}
              </p>
            </div>
            {large ? (
              <div>
                <p className="text-2xl font-bold text-[var(--text)]">{snapshot.counts.failed}</p>
                <p className="text-xs text-[var(--dim)]">{s.widget.failed}</p>
              </div>
            ) : null}
          </div>
          {!small ? (
            <p className="mt-3 text-xs text-[var(--dim)]">
              {s.widget.checkedAt(formatTime(snapshot.capturedAt, lang), snapshot.semver ?? "?")}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
