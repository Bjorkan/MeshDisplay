# Code conventions

M0 requires consistent formatting, linting and TypeScript conventions so
that every change keeps the existing green checks. This file is the
short normative reference; the configs are the enforcement.

## Formatting: Prettier owns whitespace

- Run `bun run format` before committing. CI enforces
  `bun run format:check` (see `.github/workflows/ci.yml`).
- Style: single quotes, no semicolons, no spaces inside braces,
  trailing commas, 100-column width, LF endings (see `.prettierrc`).
- `bun.lock` and generated files are excluded via `.prettierignore`.
  Never hand-edit `src/routeTree.gen.ts`; it is produced by
  `bun run build` (TanStack Start router generation) and is gitignored.

## Linting: ESLint owns correctness patterns

- Run `bun run lint`. CI runs it on every push and PR.
- Config: `eslint.config.mjs` (flat config) combines
  `typescript-eslint` recommended, the TanStack Query
  (`flat/recommended`) and TanStack Router (`flat/react-recommended`)
  plugins, and `eslint-config-prettier` so Prettier has the final word
  on style.
- Scripts under `scripts/` are plain Node.js tooling (also used by
  GitHub Actions); the application itself runs on Bun.

## TypeScript conventions

- `strict: true` in `tsconfig.json`. Verify with `bun run typecheck`.
  Note: typecheck requires the generated route tree, so run
  `bun run build` first on a fresh checkout (CI does this in order).
- Non-null assertions (`!`) are reserved for bounds-checked
  binary/protocol indexing where a length check above guarantees the
  element (e.g. `backend/protocol.ts`). The
  `@typescript-eslint/no-non-null-assertion` rule is therefore off;
  prefer explicit checks everywhere else.
- Validate every external input (Beacon payloads, env vars, observer
  positions) with `zod` at the boundary. Never trust usernames,
  node names or topic strings for HTML, SQL or shell contexts.
- Keep server secrets (`BEACON_API_KEY` when a private instance needs one)
  and `bun:sqlite` access in `backend/` and `server.ts` only. Nothing under
  `src/` may import server-only modules; shared wire/API types live in
  `src/shared/`.
- Follow the TanStack lint rules: stable `QueryClient` instances,
  exhaustive query effect deps, and ordered route properties. The
  router and query ESLint plugins enforce these.

## What "green" means

A change is reviewable when all of these pass from a clean checkout:

```sh
bun install --frozen-lockfile
bun test
bun run lint
bun run format:check
bun run build
bun run typecheck
```
