# Maintenance and upgrade procedure

This documents how MeshDisplay dependencies and toolchains are kept
reproducible. It covers M0 acceptance: a fresh checkout builds and tests
with locked dependencies.

## Pinned toolchain

- **Bun 1.4.4** is the tested runtime. It is pinned in three places that
  must be changed together:
  - `Dockerfile` (`oven/bun:1.4.4`, build and runtime stages)
  - `.github/workflows/ci.yml` (`oven-sh/setup-bun` `bun-version`)
  - `.github/workflows/ui-screenshots.yml` (same action)
- **JavaScript dependencies** are locked in `bun.lock`. CI and Docker
  install with `bun install --frozen-lockfile`, so a fresh checkout
  either reproduces the exact tree or fails loudly.
- **GitHub Actions** use pinned action versions
  (`actions/checkout@v7.0.1`, `oven-sh/setup-bun@v2.2.0`,
  `actions/upload-artifact@v7.0.2`, `actions/github-script@v9.0.0`)
  on `ubuntu-latest`. These actions target current supported Node.js
  runtimes (Node 24); check for deprecation warnings after each run.

## Upgrading Bun

1. Change the three pin locations above to the new version.
2. Delete `bun.lock` and regenerate with `bun install` using the new Bun.
3. Run the full gate: `bun test`, `bun run build`, `bun run typecheck`,
   `docker build -t meshdisplay:test .`.
4. Commit `bun.lock`, the workflow files and `Dockerfile` together.
5. Watch the next CI run on `dev` for both the `verify` and `live-beacon`
   jobs before merging further work.

## Upgrading dependencies

1. Update the version range in `package.json`.
2. Regenerate with `bun install` (same Bun version as pinned).
3. Run the full gate above. For TanStack major/minor bumps, also run
   the UI screenshot workflow and visually review the artifact.
4. Commit `package.json` and `bun.lock` together with a note on what
   was validated.

## Upgrading GitHub Actions

1. Check this repository's recent workflow runs for runtime
   deprecation notices (e.g. `runs-on` image or Node runtime warnings).
2. Bump one action at a time to its new pinned tag, push to `dev`,
   and confirm the affected workflow still passes.
3. Major-version bumps of `actions/checkout`, `actions/upload-artifact`
   or `actions/github-script` require re-checking artifact links and
   the single-comment bot behavior in `ui-screenshots.yml` /
   `ui-screenshot-fork-comment.yml`.

## Local verification

```sh
bun install --frozen-lockfile
bun test
bun run build
bun run typecheck
```
