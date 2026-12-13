# ADR 0002 — SQLite persistence and retention model

Date: 2026-12-13. Status: accepted.

## Context

The display needs node identities, observer state, recent receptions,
neighbor evidence and aggregates across restarts, without operating a
database server (see ADR 0001).

## Decision

Embedded SQLite via `bun:sqlite` with WAL mode is the only database.
Access is typed and centralised in `backend/database.ts` today;
schema migrations, repositories, aggregates and retention enforcement
arrive with M1/M6 without changing the deployment shape.

Retention is bounded by category, not by hope: receptions and neighbor
evidence expire on short windows, node/observer summaries on longer
ones, and on-disk tile caches under `/data/cache` get explicit budgets
and LRU eviction. Unbounded growth is a release blocker.

## Consequences

- Backup is a volume snapshot plus SQLite online backup; restore must be
  tested, including migration failure and corrupt-cache paths.
- Query latency (snapshot assembly, aggregates) is benchmarked under a
  representative load envelope; indexes follow measurements.
- No raw packet contents or private message bodies are persisted, only
  metadata needed for correlation and display (see ADR 0005).
