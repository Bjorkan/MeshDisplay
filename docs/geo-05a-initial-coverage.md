# GEO-05a: initial terrain coverage and recovery (PR #1)

Base: `bf0643a5aca4d34984dae21e688e8804eb878db5` (GEO-01 delivered). This is a review candidate, not final GEO-05 acceptance.

GEO-01 demonstrated that three-map-terrain 3.5.7 can resolve init with no usable tiles. Publishing its map before coverage exists hid the flat/grid fallback. The adapter now publishes the initial map only after a finite, passive ground sample at the site centre. A failed, thrown or timed-out initialization disposes the unpublished candidate and schedules a bounded-cadence retry (10 seconds, 30-second initialization deadline). Cleanup cancels timers; stale callbacks cannot publish a failed or cancelled candidate.

The scene selects one render source (tiles, grid or flat), reports that source explicitly, and keeps the existing data-terrain/data-geo compatibility attributes. The readiness probe itself is passive; existing station sampling behavior is unchanged.

Tests cover coverage classification and fallback selection; the screenshot recovery scenario now waits for an actual error and confirms the selected source changes from flat to tiles after requests recover.

## Scope / remaining work

- Centre coverage establishes initial usability, not full geographic or vector coverage.
- Partial coverage, last-good parent/detail swaps, camera-driven LOD, independent vector/layer status, site-switch and unmount browser tests remain GEO-05/GEO-03 work.
- GEO-02's local unpushed implementation is not included or replaced.
- Local Bun/WebGL and independent subagent reviews were unavailable to the takeover environment. GitHub CI and actual visual review are required before integrating this draft into PR #1.


### Partial-coverage browser regression

The `terrain-partial-coverage` scenario blocks a single non-centre tile and
its elevation-ancestor fallback path, leaving the other initial tiles usable.
It requires the rendered-tile source to report `partial`, captures the
incomplete landscape, restores the simulated provider, then requires `ready`
without a full-world reset. The original complete-outage scenario remains
separate. Both use the production render path with labelled synthetic API
responses; neither is human visual acceptance.
