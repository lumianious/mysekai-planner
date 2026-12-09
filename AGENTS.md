# MySekai Planner

Spatial layout editor for Project Sekai's MySekai outdoor area (React 19, TypeScript, Vite 8, Three.js active canvas, Zustand + zundo, Tailwind v4). Static site deployed to GitHub Pages.

- Active canvas is Three.js (`src/spatial/`, `src/components/canvas/SpatialCanvas.tsx`); legacy Konva modules remain for test coverage only and are not mounted.
- UI supports Chinese (`zh`) and Japanese (`ja`); game fixture and material names stay in Japanese (from game data).
- See `README.md` for architecture behavior, data baselines, and deployment details; see `package.json` for scripts (`pnpm dev`, `pnpm test`, `pnpm build`, `pnpm lint`).

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`lumianious/mysekai-planner`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.
