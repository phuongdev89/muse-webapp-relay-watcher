// Actions for the Relay monitor.
//
// refreshRelayStatus runs the privileged local probe (relay.py
// supervisor-check + state files), stores the snapshot in the artifact DB,
// and prunes history to the newest 1440 rows. It is invoked by the 5-minute
// space_action schedule and, while the page is open, by the page's realtime
// loop (a fresh probe every 15 seconds — the denser rows are thinned back
// out for the trend chart in getRelayDashboard). getRelayDashboard reads
// stored snapshots only.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, lt } from "drizzle-orm";
import { privileged } from "@space/privileged";
import * as schema from "./schema";

// Mirror of the snapshot document produced by server/src/privileged.ts
// (kept in sync by hand; the privileged contract validates the original,
// this schema validates what comes back out of the DB).
const snapshotSchema = z.object({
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
    // Optional so snapshots stored before the worker/runner clarity pass
    // (which lacked these fields) still parse and render.
    workerChatShort: z.string().nullable().optional(),
    items: z.array(
      z.object({
        uuid: z.string(),
        state: z.string().nullable(),
        inferred: z.string(),
        heartbeatAgeS: z.number().nullable(),
        lastHeartbeatAt: z.string().nullable().optional(),
        // Optional so snapshots stored before the last-progress ordering
        // pass still parse; those fall back to startedAt for ordering.
        lastProgressAt: z.string().nullable().optional(),
        workerChatShort: z.string().nullable().optional(),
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
      // Optional so snapshots stored before the message-content pass
      // (which lacked this field) still parse and render.
      content: z.string().nullable().optional(),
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
      // Optional so snapshots stored before the bilingual pass still parse;
      // the client falls back to `text` when no code is present.
      code: z.string().optional(),
      hookId: z.string().nullable().optional(),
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
});

type Snapshot = z.infer<typeof snapshotSchema>;

const MAX_SNAPSHOTS = 1440;

const refreshResponse = z.object({
  ok: z.literal(true),
  capturedAt: z.string(),
  verdict: z.enum(["attention", "waiting", "sleeping", "healthy"]),
});

const historyPageResponse = z.object({
  items: z.array(
    z.object({
      id: z.number().int(),
      capturedAt: z.string(),
      verdict: z.enum(["attention", "waiting", "sleeping", "healthy"]),
      exception: z.number().int().nonnegative(),
      pending: z.number().int().nonnegative(),
      processing: z.number().int().nonnegative(),
      responded: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      held: z.number().int().nonnegative(),
      semver: z.string().nullable(),
      patchSeq: z.number().int().nullable(),
      sleeping: z.boolean(),
      liveRunners: z.number().int().nonnegative(),
      stuckRunners: z.number().int().nonnegative(),
    }),
  ),
  nextCursor: z.number().int().nullable(),
});

const dashboardResponse = z.object({
  hasSnapshot: z.boolean(),
  snapshot: snapshotSchema.nullable(),
  history: z.array(
    z.object({
      capturedAt: z.string(),
      verdict: z.enum(["attention", "waiting", "sleeping", "healthy"]),
      exception: z.number().int().nonnegative(),
      pending: z.number().int().nonnegative(),
      processing: z.number().int().nonnegative(),
      responded: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
  ),
});

function parseSnapshot(payload: string): Snapshot | null {
  try {
    const parsed = snapshotSchema.safeParse(JSON.parse(payload) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const Actions = {
  refreshRelayStatus: defineAction({
    description:
      "Probes the local Relay Gateway client (supervisor-check plus state files) and stores one monitoring snapshot.",
    request: z.object({}),
    response: refreshResponse,
    privileged: [privileged.readRelaySnapshot],
    async handler(ctx): Promise<z.infer<typeof refreshResponse>> {
      const snapshot = await ctx.executePrivileged(privileged.readRelaySnapshot, {});
      const db = ctx.db<typeof schema>();
      await db.insert(schema.relaySnapshots).values({
        capturedAt: new Date(snapshot.capturedAt),
        payload: JSON.stringify(snapshot),
      });
      // Prune to the newest MAX_SNAPSHOTS rows.
      const boundary = await db
        .select({ id: schema.relaySnapshots.id })
        .from(schema.relaySnapshots)
        .orderBy(desc(schema.relaySnapshots.id))
        .limit(1)
        .offset(MAX_SNAPSHOTS - 1);
      const boundaryRow = boundary[0];
      if (boundaryRow) {
        await db
          .delete(schema.relaySnapshots)
          .where(lt(schema.relaySnapshots.id, boundaryRow.id));
      }
      ctx.invalidateQueries();
      return { ok: true as const, capturedAt: snapshot.capturedAt, verdict: snapshot.verdict };
    },
  }),

  getRelayDashboard: defineAction({
    description:
      "Returns the latest stored relay monitoring snapshot plus recent snapshot history for the trend view.",
    request: z.object({
      historyLimit: z.number().int().positive().max(288).default(96),
    }),
    response: dashboardResponse,
    async handler(ctx, args): Promise<z.infer<typeof dashboardResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.relaySnapshots)
        .orderBy(desc(schema.relaySnapshots.id))
        .limit(args.historyLimit);
      const snapshots = rows
        .map((row) => parseSnapshot(row.payload))
        .filter((s): s is Snapshot => s !== null);
      const latest = snapshots[0] ?? null;
      // Snapshots arrive newest-first. The realtime loop stores a row every
      // 15s while the page is open, so thin the trend points back to roughly
      // one per 4 minutes (always keeping the newest) to keep the chart's
      // time span meaningful regardless of insert density.
      const points = snapshots.map((s) => ({
        capturedAt: s.capturedAt,
        verdict: s.verdict,
        exception: s.counts.exception,
        pending: s.counts.pending,
        processing: s.counts.processing,
        responded: s.counts.responded,
        failed: s.counts.failed,
      }));
      const thinned: typeof points = [];
      let lastKeptMs = Number.POSITIVE_INFINITY;
      for (const point of points) {
        const t = Date.parse(point.capturedAt);
        if (thinned.length === 0 || lastKeptMs - t >= 240_000) {
          thinned.push(point);
          lastKeptMs = t;
        }
      }
      const history = thinned.reverse();
      return { hasSnapshot: latest !== null, snapshot: latest, history };
    },
  }),

  getRelayHistory: defineAction({
    description:
      "Returns one page of stored relay monitoring snapshots (newest first) for the history view's infinite scroll. Pass the previous page's nextCursor as cursor to load older snapshots.",
    request: z.object({
      cursor: z.number().int().positive().nullable().default(null),
      limit: z.number().int().positive().max(50).default(25),
    }),
    response: historyPageResponse,
    async handler(ctx, args): Promise<z.infer<typeof historyPageResponse>> {
      const db = ctx.db<typeof schema>();
      const base = db.select().from(schema.relaySnapshots);
      const rows = await (args.cursor !== null
        ? base
            .where(lt(schema.relaySnapshots.id, args.cursor))
            .orderBy(desc(schema.relaySnapshots.id))
            .limit(args.limit + 1)
        : base.orderBy(desc(schema.relaySnapshots.id)).limit(args.limit + 1));
      const pageRows = rows.slice(0, args.limit);
      const items = pageRows
        .map((row) => {
          const s = parseSnapshot(row.payload);
          if (!s) return null;
          return {
            id: row.id,
            capturedAt: s.capturedAt,
            verdict: s.verdict,
            exception: s.counts.exception,
            pending: s.counts.pending,
            processing: s.counts.processing,
            responded: s.counts.responded,
            failed: s.counts.failed,
            held: s.counts.held,
            semver: s.semver,
            patchSeq: s.patchSeq,
            sleeping: s.runners.sleeping,
            liveRunners: s.runners.liveCount,
            stuckRunners: s.runners.stuckCount,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      const lastRow = pageRows[pageRows.length - 1];
      const nextCursor =
        rows.length > args.limit && lastRow ? lastRow.id : null;
      return { items, nextCursor };
    },
  }),
} satisfies ActionsModule;
