# Living Mesh design rules

The world is the product. Draw inspiration from Transport Tycoon Deluxe, SimCity 2000, Townscaper and physical model railways. Do not copy their interfaces or assets.

Presentation contains no permanent product chrome. Keep required geographic attribution visible. Node and packet labels are anchored to their actual world positions and disappear with their subjects. Display at most one station bubble; show only short, useful, observed information.

Explore uses simple matte, angular controls, ordinary legible text, a restrained neutral palette and a clear focus indicator. Keep details and preferences behind deliberate actions. Do not add glassmorphism, rounded dashboard cards, bento layouts, decorative badges, accent stripes, glow, gradients, CRT effects or fake military styling.

- Preserve the existing voxel model catalogue and signal colour semantics. Use neutral daylight, natural green vegetation, blue water and neutral stone, roads and interface surfaces. Reserve ochre and amber for deliberate model details and activity, not a global warm or sepia grade.
- Do not use animation as UI decoration. Camera moves should be deliberate, calm and interruptible.
- Ensure usable contrast, touch targets, responsive layout and reduced-motion behaviour.
- Use bounded DOM pools and actual projected positions, not per-frame React trees or a second renderer.
- Review real production screenshots and deterministic browser tests. Do not add special screenshot-only app modes, fake live data or bypass tests.

See [Living Mesh](LIVING_MESH_SPEC.md) for the full design and technical contract.
