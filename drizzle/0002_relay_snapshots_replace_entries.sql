DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE relay_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at INTEGER NOT NULL,
  payload TEXT NOT NULL
);
