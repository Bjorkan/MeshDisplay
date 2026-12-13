# ADR 0003 — Snapshot and event-stream model

Date: 2026-12-13. Status: accepted.

## Context

Browsers need full state on load and cheap updates afterwards, over one
port with no extra services. Naively re-sending the whole snapshot on
every packet does not scale and makes animation timing unpredictable.

## Decision

Two mechanisms, with distinct contracts:

- **Versioned snapshot** (`GET /api/snapshot`, schema in
  `src/shared/api.ts`): authoritative, cache-disabled, validated by the
  client with `parseSnapshot()`. Used on load, reconnect and sequence
  gaps. Currently version 1.
- **Invalidation stream** (`/live` WebSocket): tiny `changed`
  notifications today; batched typed deltas with sequence numbers,
  stream epoch and resume/recovery arrive with M1. Slow consumers are
  shed by reverts to snapshot, never by blocking ingestion.

Reality distinctions are load-bearing: reception (one observer hearing
one transmission), logical packet (correlated across observers), path
observation, and visual event are separate concepts. The stream never
invents links, locations or traffic.

## Consequences

- TanStack Query owns snapshots and caching; TanStack DB owns live
  collections; Pacer batches UI-facing updates without hiding persisted
  receptions. The render loop consumes a compact scene projection, never
  React state per frame.
- Quiet periods show the last known world with explicit staleness, not
  synthetic activity. A demo/replay mode must be labelled and separate.
