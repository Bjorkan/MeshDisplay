# GEO-02a: active-frame placement

Candidate based on GEO-05a, not final GEO-02 acceptance. The visible tile map
owns the projection. Its getPosition/getLocation and passive mesh sample are
adapted to world kilometres with the same X-east, Y-up, Z-south transform as
the rendered terrain group, including an explicit translation to the exact
site origin. All projection and mesh queries pass loadTile: false, because
3.5.7 otherwise initiates a request even for an analytic coordinate lookup.
Scene computes one anchor per node and supplies
it to station geometry, label/arc endpoints and focus. Unknown coordinates or
missing tile samples are not placed on invented ground. Flat/grid fallback
keeps the existing local approximation, and unknown physical elevation is null.

The rendered tile transform is not a universal cross-LOD coordinate system:
GEO-01 measured coarse-level north/south discrepancies. GEO-03 must resolve
level alignment and last-good handoff, and GEO-04 must verify triangulated
ground, anchor invalidation, physical model heights and camera clearance.
Tile antimeridian crossing is explicitly unsupported until measured; the
fallback projection still wraps longitude. The current fallback grid's
legacy interpolation is retained pending GEO-04.

Unit tests exercise the adapter contract with a deliberately distinct mock
projection. Actual library round-trip is covered by the existing GEO-01
probe. The ≤1 m station-to-landmark integration tolerance remains unverified
until the stacked vector/fixture scenarios run on the integrated revision.
Independent review and actual rendered evidence remain required.
