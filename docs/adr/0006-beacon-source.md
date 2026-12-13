# ADR 0006 — Beacon as the network source

Date: 2026-12-14. Status: accepted. Supersedes the MQTT-subscriber approach
for all network ingestion (no deployment ever shipped it, so no migration).

## Context

MeshDisplay originally ingested raw MQTT observer traffic and did its own
frame decoding, identity resolution and path inference. That duplicated
work a MeshCore Beacon instance already does with full protocol context:
signed advert verification, per-hop resolution with confidence levels,
cross-observer correlation and retained observation history.

## Decision

MeshDisplay is a read-only Beacon client. It consumes public HTTPS REST
(bootstrap, polling, detail) and a live WebSocket (hello → configure →
subscribe → ping) from one configured instance (default Meshat's public
instance). It never publishes, transmits, authenticates as an observer, or
decodes raw radio frames.

- Identity, correlation and route confidence come from Beacon; the display
  never invents senders, links or locations. Ambiguous or missing
  attribution yields a node pulse, never a link.
- Single-byte path hashes (hashSize ≤ 1 with a remaining path) are dropped
  at ingest: a 2-hex-char prefix matches hundreds of keys and any
  attribution from it is a guess.
- Observations deduplicate exactly on (packetHash, observer, heardAt).
- SQLite remains the authoritative local store and offline fallback;
  Beacon is the only upstream. Polling plus WebSocket provides best-effort recovery. REST uses a persistent time watermark and paginated bounded windows; delayed data outside the overlap or upstream retention is not guaranteed. The current backfill response lacks a reliable observation cursor on each summary, so advancing an ID from unrelated packet details would risk skipping observations.
- The local store schema is versioned with the snapshot contract, not with
  any Beacon server version. Beacon API shapes are validated with zod at
  the boundary; unknown fields are stripped.

## Consequences

- No MQTT client, broker credentials or frame decoder in the codebase.
- The display depends on the configured Beacon instance; an outage shows
  the last usable world with explicit staleness and recovers automatically.
- Live integration tests run against Meshat's public instance and assert
  the full path: Beacon WS → SQLite → HTTP API → browser WebSocket.
- Deterministic offline tests use synthetic Beacon-shaped fixtures and
  never touch the network.
