# PR 15 development handoff

The baseline f441232 passed standard CI and live screenshots. The downloaded live desktop image shows Vättern and clustered cyan symbols. The synthetic outage artifact from run 49411426695 shows “degraded” with no center elevation during a complete DEM outage.

The working branch now uses MapLibre's DEM coverage state for stations, vegetation and center readiness. Failed sources retry in place so the current camera and last sampled station heights survive recovery. Next verify a complete outage, recovery and a genuinely zero-height tile in Chromium. Then inspect close-up station, forest, urban and live geography views, and obtain independent review and owner visual approval before merge.

All seven original browser scenarios passed locally after the recovery fix, including screenshots before and after restoring the DEM. Role-specific shared meshes, visible arc widths and the MapLibre marker positioning class are restored on the PR branch. Station focus now targets a 240 m camera range. Native MapLibre camera permalinks allow repeatable regional, woodland and urban views. Next run those geographic captures against both sources and inspect the resulting PNGs.

59f8e2a passed all six checks, including the eight live geographic views. The approved Open Landmarks catalogue reviewed on 2026-12-15 contained 24 models around Paris and no Swedish coverage. The new landmark layer shares the station renderer, loads approved close-range models, caps residency at four and exposes named credits in the footer. Next exercise loading, drawing, zoom-out and empty coverage with the local catalogue fixture, then inspect current CI. Independent review identified partial DEM retries, focus on late-arriving nodes, click picking, observer pulses and mobile layout for follow-up.

The landmark GLB, plum roof pixels, author credit, valid zero-metre ground and zoom-out eviction passed in local Chromium. Full DEM outage/recovery also passed. The reviewer's mixed-success DEM reproduction led to per-tile retries, and station focus now follows a requested node when its coordinates arrive after startup.
