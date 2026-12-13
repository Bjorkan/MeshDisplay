# ADR 0005 — Privacy and data-minimisation policy

Date: 2026-12-13. Status: accepted.

## Context

MeshCore radio traffic is publicly receivable but still identifies
people, places and habits. A television in a club room is a more public
surface than an operator's terminal, and deployments cross jurisdictions.

## Decision

- Subscribe-only, read-only MQTT. Never decrypt or display private
  message contents, private keys or channel keys. Packet hashes are
  correlation metadata, never identity proof.
- Default public view shows infrastructure nodes (repeaters, room
  servers) only. Companion/sensor roles stay out unless an administrator
  opts in.
- Never invent positions: unknown coordinates stay unknown, never the
  site centre. Manual overrides and observer positions carry provenance
  and are validated.
- Operators can hide nodes, redact names and exclude sensitive locations
  from public views and APIs. Deletion and retention expectations are
  documented per deployment.
- CI and screenshots use synthetic fixtures or explicitly permitted
  sanitised data. Live payloads, keys and identifying details are never
  logged or stored in artifacts.

## Consequences

- Kiosk (public) and admin access are separate; admin routes require
  authentication and mutations are rate-limited and validated.
- Every new data source or view gets a privacy review against this
  record before it ships.
