# ADR 0001 — Single-container distribution

Date: 2026-12-13. Status: accepted.

## Context

MeshDisplay targets radio clubs, associations, makerspaces and
exhibitions: places with a mini-PC or NAS, a television and volunteer
administrators. Any required database server, cache, reverse proxy or
cloud account raises the bar past what these deployments can maintain.

## Decision

MeshDisplay ships as one OCI image, one application process, one port
and one named persistent volume (`/data`). The only external dependency
is a subscriber connection to an existing MQTT broker; MeshDisplay never
hosts a broker, never transmits, and needs no database server, Redis,
NATS or cloud account. See `Dockerfile` and `compose.yaml`.

A single container is a deployment constraint, not a ban on
concurrency: browser workers and Bun workers are acceptable where
profiling justifies them. Node.js is acceptable for CI and
browser-testing tooling only; the shipped runtime is Bun.

## Consequences

- Installation is `docker compose up` plus the first-run wizard (M5);
  upgrades and rollbacks are image tags plus the volume.
- Hard limits (bounded caches, retention budgets, queue caps) are
  mandatory, because there is no external service to absorb growth.
- Multi-architecture images (amd64/arm64) are required for N100-class
  mini-PCs and Raspberry Pi-class hosts.
