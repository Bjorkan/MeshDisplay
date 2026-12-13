# ADR 0004 — Geographic data providers and caching

Date: 2026-12-13. Status: accepted.

## Context

The display needs real terrain, water, roads, buildings and land cover
to look like the place it monitors (ROADMAP M2). Tiles come from third
parties with terms, quotas and attribution requirements that differ per
provider and change over time.

## Decision

- Elevation: Terrarium-encoded PNG tiles from AWS Terrain Tiles or a
  documented compatible source, verified against the known Terrarium
  encoding (never assume the formula matches another encoding).
- Vectors: OpenFreeMap / OpenFreeMapTiles-compatible MVT, decoded in a
  worker; Natural Earth for background landmasses if a globe view lands.
- Weather (optional): Open-Meteo with caching and stale marking.
- All tiles live in a bounded on-disk cache under `/data/cache` keyed by
  provider, dataset version, tile and encoding, with coalescing,
  timeouts, negative caching and LRU eviction. A warmed site stays usable
  through a provider outage; the last good landscape is never blanked.
- Attribution is always visible (map + credits page). Provider terms,
  licences and redistribution/caching permissions are recorded in a
  data-source registry before any provider ships as default; no provider
  is assumed to permit caching.

## Consequences

- A controlled, cancellable site prewarm operation exists for permitted
  data; no indiscriminate bulk downloads.
- CI uses deterministic permitted map fixtures; real provider traffic is
  tested separately and never becomes a screenshot baseline.
- Water levels, building heights and other estimates are labelled as
  approximations, never presented as measurements.
