# MySekai Planner

![Deploy](https://github.com/lumianious/mysekai-planner/actions/workflows/deploy.yml/badge.svg)

A spatial layout editor for Project Sekai's MySekai outdoor area, with overhead and rotating angled views, crafting lists, material totals, autosave and blueprint codes. Placement uses pinned 7.1.1 data and rules.

**Repository:** [lumianious/mysekai-planner](https://github.com/lumianious/mysekai-planner)

**GitHub Pages:** [lumianious.github.io/mysekai-planner](https://lumianious.github.io/mysekai-planner/)

## Release status

GitHub Pages serves the published version of `main`. The local planner adds a
browser API and editable example layouts. These features stay local to the
launcher. Blueprint codes transfer designs between editors.

## Stack

React 19 + TypeScript + Vite 8 + Three.js (active canvas) + Zustand persist / zundo (state and history) + Tailwind v4.

## Local Development

```bash
pnpm install --frozen-lockfile
pnpm local        # Open the local planner on 127.0.0.1:5180
pnpm garden       # Open the French garden in its own save
pnpm dev          # Standard Vite development server on port 5173
pnpm test         # vitest
pnpm build        # tsc -b && vite build -> dist/
```

On Windows with Node and pnpm installed, double-click **French Garden.cmd**.
It installs missing dependencies and opens the [French garden](http://127.0.0.1:5180/mysekai-planner/?layout=french-garden).
The launcher reuses a running planner on port 5180. Append `--no-open` to
`pnpm local` or `pnpm garden` for a headless session. Press Ctrl+C in the
server terminal to stop it. The first launch needs network access for catalogue
categories and recipes. Verified tables are cached under `node_modules/.cache/mysekai-planner`.
Material icons still use the external asset host.

### Agent workflow

Use the same placement rules and catalogue as the editor from a shell. The
[French garden plan](layouts/french-garden.json) is a complete example.

```bash
pnpm --silent planner catalog fountain
pnpm --silent planner check layouts/french-garden.json
pnpm --silent planner export layouts/french-garden.json garden.txt
pnpm --silent planner inspect garden.txt
pnpm --silent planner sheet layouts/french-garden.json garden.csv
```

Omit the catalogue query for the full outdoor list, or search by ID, Japanese
name, asset name, `road`, `fence`, `house` or `gate`. Omit the output filename
to get a blueprint code or JSON build sheet on stdout. Save a new plan as
`layouts/courtyard.json` and use `pnpm local courtyard` to open it.

```json
{
  "areaLevel": 2,
  "commands": [
    {"type":"fill","fixtureId":741,"x":0,"y":0,"width":4,"depth":6},
    {"type":"place","fixtureId":178,"id":"bench","x":0,"y":0},
    {"type":"fence","fixtureId":117,"x":4,"y":5,"toX":0,"toY":5}
  ]
}
```

Coordinates start at zero in the upper left of the overhead field. `x` goes
right and `y` goes down. Fill dimensions use cells and must fit whole road or
color tiles. Fences run between grid corners on one axis. Placement defaults to
0° and automatic support. Supply `supportId` for a parent or `null` for ground.
Use `move` with coordinates, `rotate` with `direction` set to `cw` or `ccw`,
`swapFixture` with a style ID, or `remove` by instance ID. New plans seed
`house` and `gate`. To continue an exported design, replace `areaLevel` with
`"blueprint": "v2.…"` and use the IDs from `inspect`.

Each layout name seeds its own autosave and camera once. Reopening it keeps
manual edits. Use a new name for a fresh revision. The CLI reads the plan file.
To work with the **open** editor, run JavaScript in the local planner tab.

```js
const editor = window.mysekai
editor.read()  // current grid, placedItems and placedEdges
const batch = [{ type: 'rotate', id: 'bench', direction: 'cw' }]
const preview = editor.preview(batch)
if (preview.ok) editor.apply(batch)
editor.view({ view: 'angled', azimuthDegrees: 30, frame: 'board' })
await editor.buildSheet()
editor.blueprint()
```

`editor.start(plan)` requires an empty editor. `editor.catalog(query)` and
`editor.summary()` report available fixtures and capacity. A rejected command
reports its zero-based index and leaves the design unchanged. A successful
batch is one undo step. The API operates only on the planner in that tab.

### Using the editor

The standard editor is at `http://127.0.0.1:5173/mysekai-planner/`. Pick furniture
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
Hold **W/A/S/D** to pan up, left, down or right in either view without changing
tools. Choose the hand (**平移画布**, **H**) to drag anywhere, even over furniture,
without editing the layout. **V** or **Esc** returns to Select.
In **斜视**, drag the angle beside the view buttons to orbit at fixed pitch.
Double-click the angle to face front. Tap **Q** or **E** or either onscreen
chevron to turn 15°. Hold to rotate smoothly and release to stop.
**Shift + left-drag** rotates the camera anywhere on the
canvas, including over furniture. In selection mode, left-drag empty ground or
the blue background to pan. On a touchscreen in selection mode, drag the blue
background with one finger to orbit. **视图设置 → 水平视角**
keeps the precise slider, **正面** and **恢复默认** presets.
**俯视** stays north-up. **全场** keeps the field in view through turns and
resizes until you pan or zoom. View controls also offer pointer-anchored zoom,
focus-selection and focus-design. Fresh empty designs use a local editing
scale; matching designs restore the camera from separate UI storage. On narrow
screens, catalogue/details sheets are dismissible; choosing furniture closes
the catalogue. Two-finger navigation cancels pending touch edits. Help contains
shortcuts and the remaining appearance/rule limitations.

Under **地面外观**, **晴天草地** is the default and **简洁** uses neutral ground. This preference
is remembered separately from the design and does not change blueprints or undo
history. Grass loads on demand; grid lines, roads and rugs remain above it.

Open **图层** in the view dock to hide the house, gate, paving, fences or a
particular furniture height. **逐层搭建** starts at the lowest occupied layer
and keeps earlier work visible. Use **只看本层** to isolate a step or select a
row in its quantity list to show just that fixture on the current layer.
**全部显示** restores all layers. These filters leave saves, costs and undo
history unchanged. Hidden items still occupy their space.

Keep the entire house footprint clear of roads, rugs and color tiles. Paving
may meet the house at its edge. Older local saves with this overlap open with
a warning so you can move the house or remove paving one piece at a time.

The authoritative scene is the store's item/edge records, area level and grid
size; elevations derive from stable support IDs. Saves migrate legacy flat
items to ground after validation. Failed writes show a failure state while the
current design remains exportable. Malformed, newer or otherwise spatially invalid saves
are protected from automatic replacement; recovery offers the original download
and a verified backup before an explicit replacement. Spatial blueprint v2 preserves instance IDs and support links;
v1 import remains available. Imports violating current bounds, support, collision
or placement-capacity checks are rejected without replacing the current scene.
Import preserves personal material inventory. Area changes reanchor existing
house/gate instances and reject layouts that cannot fit, as one undo unit.
Open **放置** (**已用** on mobile) for **材料总计** and **制作清单**. Copy
the grouped quantities, including supported items, road tiles and individual
fence segments. The sheet separates items with no recipe from unknown recipe
data. Totals assume crafting all ordinary items from scratch. Fixed house and
gate styles are excluded. A selected alternate house with a known recipe has
its own one-time requirements. Capacity uses the pinned firstPutCost metadata.
Older over-capacity saves remain removable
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
issue #8 visual review confirmed representative road tiling and fence colors
against 7.1.1 references. Night lighting, physical-device certification and
synchronization with the live game are out of scope.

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
evidenced 7.1.1 contracts; the built workflow and visual checks are summarized
in the production plan. Models and their material textures load lazily from
`public/spatial-assets`.
See [prototype evidence](prototypes/spatial/README.md) and the
[material audit](prototypes/spatial/assets/material-audit.json). The separate
prototype remains an assessment reference; production commands live in
`src/spatial/scene.ts`, and its demo presets do not own editor state.

### Release candidate build evidence

On Node 22.24.0 x64 and pnpm 9.15.9, `pnpm lint` passed with zero errors and one
TanStack Virtual compatibility warning; `pnpm test` passed 450 tests across 48
files; and `pnpm build` passed. The build keeps the Three.js editor and asset
manifest in a deferred editor chunk. The [production plan](PRODUCTION_PLAN.md)
records the bundle measurements, browser checks and release status.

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

A failing test, type error, or build error blocks deployment. The previous successful deployment continues serving until a green build replaces it.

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
