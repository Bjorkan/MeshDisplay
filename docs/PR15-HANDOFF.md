# PR 15 development handoff

The baseline f441232 passed standard CI and live screenshots. The downloaded live desktop image shows Vättern and clustered cyan symbols. The synthetic outage artifact from run 49411426695 shows “degraded” with no center elevation during a complete DEM outage.

The working branch now uses MapLibre's DEM coverage state for stations, vegetation and center readiness. Failed sources retry in place so the current camera and last sampled station heights survive recovery. Next verify a complete outage, recovery and a genuinely zero-height tile in Chromium. Then inspect close-up station, forest, urban and live geography views, and obtain independent review and owner visual approval before merge.

All seven original browser scenarios passed locally after the recovery fix, including screenshots before and after restoring the DEM. Role-specific shared meshes, visible arc widths and the MapLibre marker positioning class are restored on the PR branch. Station focus now targets a 240 m camera range. Native MapLibre camera permalinks allow repeatable regional, woodland and urban views. Next run those geographic captures against both sources and inspect the resulting PNGs.
