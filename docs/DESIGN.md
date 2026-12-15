# Living Mesh design rules

The world is the product. Draw inspiration from Transport Tycoon Deluxe, SimCity 2000, Townscaper and physical model railways. Do not copy their interfaces or assets.

Presentation contains no permanent product chrome. Keep required geographic attribution visible. Node and packet labels are anchored to their actual world positions and disappear with their subjects. Display at most one station bubble; show only short, useful, observed information.

Explore uses simple matte, angular controls, ordinary legible text, a restrained neutral palette and a clear focus indicator. Keep details and preferences behind deliberate actions. Do not add glassmorphism, rounded dashboard cards, bento layouts, decorative badges, accent stripes, glow, gradients, CRT effects or fake military styling.

- **Only two font families are permitted: Pixelify Sans (400–700) and Rubik (300–900).** Pixelify Sans is the display face for the logo/site title, headings, large statistics, selected map labels, station bubble titles and replay titles. Rubik is the text face for station details, ordinary map and packet labels, chat, controls, forms, attribution and body text. Use tabular numerals where supported instead of monospace. Both variable fonts are bundled unmodified in `public/fonts/` with their original SIL OFL 1.1 licenses; never use external font URLs, other named fonts or a system-font stack. Browser fallback for unsupported glyphs is unavoidable; do not introduce a third project typeface.
- Preserve the existing voxel model catalogue and signal colour semantics. Use neutral daylight, natural green vegetation, blue water and neutral stone, roads and interface surfaces. Reserve ochre and amber for deliberate model details and activity, not a global warm or sepia grade.
- Do not use animation as UI decoration. Camera moves should be deliberate, calm and interruptible.
- Ensure usable contrast, touch targets, responsive layout and reduced-motion behaviour.
- Use bounded DOM pools and actual projected positions, not per-frame React trees or a second renderer.
- Review real production screenshots and deterministic browser tests. Do not add special screenshot-only app modes, fake live data or bypass tests.

See [Living Mesh](LIVING_MESH_SPEC.md) for the full design and technical contract.

City rendering must not generate overlapping boxes from irregular footprints or duplicate building parts. Keep conservative footprints and tile boundaries, anchor buildings above the terrain patch, and retain bounded instancing. City terrain uses a 256px categorical drape (128px regionally) for clearer streets and shorelines without smoothing away the voxel style.

Distant stations use 14 CSS-pixel chamfered markers (18 when selected), with a contrasting rim and dark outline, role colours and a logical antenna anchor. Keep terrain depth testing; never synthesize activity. Do not duplicate a full model with a ground dot. Visual terrain relief is fixed at 2× real elevation, without a UI or environment control.

Presentation is touch-first: only pointerdown wakes Explore. Mouse movement, wheel and keyboard alone never interrupt presentation. Terrain is always real DEM with fixed relief; the map shows live traffic only. Station bubbles, historical highlights and live-packet following are standard features, not preferences. World text scales with viewport resolution and packets retain the normal 64px nominal peak. Avoid adding controls for design defaults.

Presentation is the default and only persistent mode. Explore is temporary and always returns after two minutes of inactivity, including open settings or station selection. Live traffic and the director are fixed, not toggles. No standalone orbit, station details panel, exit presentation or fullscreen controls. Resume presentation remains explicit. Browser-native fullscreen is unaffected.

Packet models are a fixed part of the visual identity, not a configurable animation mode. Retain the automatic bounded pulse fallback only for small or over-budget packets and asset-loading failures.

Explore controls use touch-sized pixel glyphs, hand-drawn as SVG paths, with accessible names and tooltips. The full-screen region picker shows Beacon's actual codes and friendly names; URL-locked scopes hide the picker. A camera-centred sky dome shares its horizon colour with terrain fog, fading the visible tile edge at low angles without adding expensive terrain downloads.
