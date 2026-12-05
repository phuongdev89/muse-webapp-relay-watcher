// Drizzle schema for this space.
//
// One table: relay_snapshots. Each row is one monitoring snapshot of the
// local Relay Gateway client (~/workspace/agent-relay), captured by the
// refreshRelayStatus action (5-minute schedule + manual refresh). The full
// snapshot document lives in `payload` as JSON; the dashboard only ever
// reads stored rows, never the live relay files.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const relaySnapshots = sqliteTable("relay_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  capturedAt: integer("captured_at", { mode: "timestamp_ms" }).notNull(),
  payload: text("payload").notNull(),
});
