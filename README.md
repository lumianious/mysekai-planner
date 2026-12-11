# MySekai Planner

![Deploy](https://github.com/lumianious/mysekai-planner/actions/workflows/deploy.yml/badge.svg)

A spatial layout editor for Project Sekai's MySekai outdoor area, with overhead and angled views, material calculations, autosave and blueprint codes. The v1 release candidate uses pinned 7.1.1 placement data and rule evidence. Its built desktop/mobile walkthroughs and visual comparison against 7.1.1 references are still pending.

**Repository:** [lumianious/mysekai-planner](https://github.com/lumianious/mysekai-planner)

**GitHub Pages:** [lumianious.github.io/mysekai-planner](https://lumianious.github.io/mysekai-planner/)

## Release status

This release candidate is on `release/v1`; it has not been deployed. The Pages
URL currently serves the last revision published from `main`. The remaining
release checks are the built desktop and mobile workflows and a side-by-side
visual review against 7.1.1 daytime references. No live-game or physical-device
acceptance is claimed.

## Stack

React 19 + TypeScript + Vite 8 + Three.js (active canvas) + Zustand persist / zundo (state and history) + Tailwind v4.

## Local Development

```bash
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # vitest
pnpm build        # tsc -b && vite build -> dist/
```

The main editor is at `http://127.0.0.1:5173/mysekai-planner/`. Pick furniture
from the catalogue, then click the field. Catalogue cards identify schematic
fixtures versus extracted game models with approximate appearance; the model
filter finds all converted furniture without knowing fixture IDs.
Placement offers automatic targeting, ground, or a named eligible support.
Previews identify the chosen surface and resulting height. Moves retain their
current support unless another destination is explicitly chosen; rotations retain
their support. Moving or rotating a parent carries its descendants. The inspector
can preview and confirm a move, including its complete supported subtree.
The overlap chooser includes hidden transparent supports. Deleting a parent
removes its subtree. Mouse and touch placement, brush, fence-corner and erase
gestures commit on release as one undo unit; Escape, tool changes, lost focus or
pointer cancellation abandon the preview without changing the scene or redo.
Use the inspector coordinates or drag to move, R / Shift+R to rotate, and
Ctrl+Z / Ctrl+Shift+Z for undo / redo. Right-button or Alt-drag pans the camera.
View controls offer overhead/angled, pointer-anchored zoom, focus-selection,
focus-design and full-field framing. Fresh empty designs use a local editing
scale; matching designs restore the camera from separate UI storage. On narrow
screens, catalogue/details sheets are dismissible; choosing furniture closes
the catalogue. Two-finger navigation cancels pending touch edits. Help contains
shortcuts and the remaining appearance/rule limitations.

The view controls include **地面外观**: **简洁** keeps the neutral ground by
default, while **草地** uses the earlier planner's grass texture. This preference
is remembered separately from the design and does not change blueprints or undo
history. Grass loads on demand; grid lines, roads and rugs remain above it.

The authoritative scene is the store's item/edge records, area level and grid
size; elevations derive from stable support IDs. Saves migrate legacy flat
items to ground after validation. Failed writes show a failure state while the
current design remains exportable. Malformed, newer or spatially invalid saves
are protected from automatic replacement; recovery offers the original download
and a verified backup before an explicit replacement. Spatial blueprint v2 preserves instance IDs and support links;
v1 import remains available. Imports violating current bounds, support, collision
or placement-capacity checks are rejected without replacing the current scene.
Import preserves personal material inventory. Area changes reanchor existing
house/gate instances and reject layouts that cannot fit, as one undo unit.
Material totals and capacity include supported children and fence edges; capacity
uses the pinned firstPutCost metadata. Older over-capacity saves remain removable
without permitting additions or changing surviving objects. Stable IDs
increase large blueprint lengths, so dense layouts should be shared as copied
codes rather than short URLs.

Catalogue and classification data are pinned to master revision
`100ea878981049c0666a165abd4400df36c5d664` (app 7.1.1, asset data .110). The
snapshot contains 1,493 outdoor catalogue rows and 1,595 outdoor rows including
102 system types. Gate ID 900002 is already part of the 1,493 catalogue rows.
Fixed house ID 136 is the seeded house anchor; ID 1 remains a distinct fixed
house style. Source hashes and counts are in
`src/data/snapshot/baseline.json`.

Spatial validation uses the pinned 7.1.1 fixture metadata and placement
contracts. Authored support data is authenticated for 1,541 of the 1,781
snapshot rows; 240 rows are explicitly marked as having no fixture-specific
metadata. Unknown support data does not grant stacking eligibility. The game
contract and recovery tests cover support masks and rotation, placement bounds,
capacity, strict import checks and preservation of invalid saved designs.

The editor derives road connections from neighboring tiles and selects fence
pole/wing variants from adjacent edges. House and gate use native models. The
daytime material path handles cutouts, translucent glass, lamp surfaces and road
blending, but visual parity has not been approved. Night lighting, physical
device certification and synchronization with the live game are out of scope.

The production [asset manifest](src/data/spatialAssets.json) accounts for all
1,493 catalogue rows: 1,489 have native geometry and four remain schematic (IDs
432, 433, 434 and 437). It also includes fixed house models for IDs 1 and 136.
The 79 added catalogue models, selected fence/road assets, fixed houses and gate,
and the alternate-path model for ID 445 use authenticated .110 GLBs, textures
and local PNG thumbnails. Unchanged model rows retain their earlier per-model source
digests; source revisions are recorded separately in the manifest and
[conversion provenance](docs/research/issue-4-native-assets-provenance.json).
The [full-library FBXLoader report](docs/research/issue-4-fbxloader-check.json)
passed for all 1,474 unique model files across 1,491 exported runtime rows,
including all 2,175 declared material-texture bindings. The largest model or
texture file is 389,784 bytes.
The [spatial asset workflow](scripts/spatial-assets/README.md) reproduces and
checks these files from the pinned inputs. Placement behavior is limited to the
evidenced 7.1.1 contracts; this code evidence does not replace the pending built
walkthroughs or visual comparison. Models and their material textures load
lazily from `public/spatial-assets`.
See [prototype evidence](prototypes/spatial/README.md) and the
[material audit](prototypes/spatial/assets/material-audit.json). The separate
prototype remains an assessment reference; production commands live in
`src/spatial/scene.ts`, and its demo presets do not own editor state.

### Release candidate build evidence

On Node 22.24.0 and pnpm 9.15.9, `pnpm lint` passed with zero errors and one
TanStack Virtual compatibility warning; `pnpm test` passed 418 tests across 47
files; and `pnpm build` passed. The build keeps the Three.js editor and asset
manifest in a deferred editor chunk. The [production plan](PRODUCTION_PLAN.md)
records the measured initial and pre-hydration chunk totals and the remaining
release gates.

## Deployment

The site is hosted on [GitHub Pages](https://lumianious.github.io/mysekai-planner/)
and re-deploys automatically on every push to `main` via
[`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

**Repository:** [github.com/lumianious/mysekai-planner](https://github.com/lumianious/mysekai-planner)

**Public URL:** [https://lumianious.github.io/mysekai-planner/](https://lumianious.github.io/mysekai-planner/)

**What triggers a redeploy:**
- Any push to `main` (including merged PRs)
- Manual run via Actions tab → Deploy to GitHub Pages → Run workflow

**Build pipeline:**
1. `pnpm install --frozen-lockfile`
2. `pnpm lint` — must pass
3. `pnpm test` — must pass
4. `pnpm build` — `tsc -b` typecheck then `vite build` to `dist/`
5. Upload `dist/` as Pages artifact
6. Deploy artifact to `github-pages` environment

A failing test, type error, or build error blocks the deploy step entirely; the previous successful deployment continues serving until a green build replaces it. At the time of this release-candidate review (2026-12-11), this branch has not been merged to `main` or deployed.

### One-time setup for a fresh fork

Required after forking or cloning to a new GitHub account:

1. **Create the repo on GitHub.** Visit https://github.com/new and create an empty repo named `mysekai-planner` under your account (no README, no .gitignore — this repo already has them).
2. **Push your local clone:**
   ```bash
   git remote add origin git@github.com:<owner>/mysekai-planner.git
   git push -u origin main
   ```
3. **Enable Pages from Actions.** In the repo, go to **Settings → Pages → Source** and select **GitHub Actions**. The first push to `main` will trigger the workflow and the site will appear at `https://<owner>.github.io/mysekai-planner/` within a minute or two.

### Verifying a deploy

After a successful Actions run, the public URL must serve:
- `index.html` (HTTP 200)
- Code-split JS/CSS chunks under `/mysekai-planner/assets/...` (HTTP 200, no 404s)
- Static data under `/mysekai-planner/sprites/manifest.json` (HTTP 200)
- Thumbnail PNGs referenced by the manifest (HTTP 200)

Quick smoke test:
```bash
curl -sI https://<owner>.github.io/mysekai-planner/ | head -1
curl -sI https://<owner>.github.io/mysekai-planner/sprites/manifest.json | head -1
```

Both should return `HTTP/2 200`.

## License

See [`LICENSE`](./LICENSE) if present, otherwise all rights reserved by the repo owner. Game data and assets belong to SEGA / Colorful Palette.
