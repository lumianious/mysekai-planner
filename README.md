# MySekai Planner

![Deploy](https://github.com/<owner>/mysekai-planner/actions/workflows/deploy.yml/badge.svg)

A spatial layout editor for Project Sekai's MySekai outdoor area, with overhead and angled views, material calculations, autosave and blueprint codes. The horizontal grid conversion and stacking eligibility remain provisional.

**Live site:** https://<owner>.github.io/mysekai-planner/

## Stack

React 19 + TypeScript + Vite 8 + Three.js (active canvas) + Zustand persist / zundo (state and history) + Tailwind v4. The old Konva modules remain for existing coverage but are no longer mounted by the editor.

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

Catalogue footprints are bundled from master revision
`db430d712d9418d11977d7fa2b188b0babd30071`; classification and material data load
from that same revision. The selected snapshot contains 1,414 outdoor catalogue
entries and 94 outdoor system records. This is a pinned development baseline,
not a claim of current or verified model coverage. Source hashes and counts are
in `src/data/snapshot/baseline.json`.

The production [asset manifest](src/data/spatialAssets.json) accounts for the pinned
1,414-fixture outdoor catalogue: 1,409 approximate native models across 1,392
distinct model roots, with five schematic exceptions whose sources are absent
from the pinned asset index (IDs 432, 433, 434, 437 and 445). The user accepted
the table/lamp appearance for planning on October 9; exact shaders, lighting,
emission, animation and road/fence connection behavior remain improvements.
Placement rules remain provisional. Public thumbnails are unversioned references.
Models and material-referenced textures load lazily from `public/spatial-assets`;
the [offline conversion tools](scripts/spatial-assets/README.md) reproduce exports
from hash-pinned roots and their dependency closures. The local generated library
is about 241 MB; it is copied into the build, rather than eagerly loaded by the page.
See [prototype evidence](prototypes/spatial/README.md) and the
[material audit](prototypes/spatial/assets/material-audit.json). The separate
prototype remains an assessment reference; production commands live in
`src/spatial/scene.ts`, and its demo presets do not own editor state.

## Deployment

The site is hosted on GitHub Pages and re-deploys automatically on every push to `main` via [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

**Public URL:** `https://<owner>.github.io/mysekai-planner/` (replace `<owner>` with your GitHub username after first deploy)

**What triggers a redeploy:**
- Any push to `main` (including merged PRs)
- Manual run via Actions tab → Deploy to GitHub Pages → Run workflow

**Build pipeline:**
1. `pnpm install --frozen-lockfile`
2. `pnpm test --run` — must pass
3. `pnpm build` — `tsc -b` typecheck then `vite build` to `dist/`
4. Upload `dist/` as Pages artifact
5. Deploy artifact to `github-pages` environment

A failing test, type error, or build error blocks the deploy step entirely; the previous successful deployment continues serving until a green build replaces it.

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
- Sprite PNGs referenced by the manifest (HTTP 200)

Quick smoke test:
```bash
curl -sI https://<owner>.github.io/mysekai-planner/ | head -1
curl -sI https://<owner>.github.io/mysekai-planner/sprites/manifest.json | head -1
```

Both should return `HTTP/2 200`.

## License

See [`LICENSE`](./LICENSE) if present, otherwise all rights reserved by the repo owner. Game data and assets belong to SEGA / Colorful Palette.
