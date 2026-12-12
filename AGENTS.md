# MySekai Planner

Spatial layout editor for Project Sekai's MySekai outdoor area (React 19, TypeScript, Vite 8, Three.js active canvas, Zustand + zundo, Tailwind v4). Static site deployed to GitHub Pages.

- Active canvas is Three.js (`src/spatial/`, `src/components/canvas/SpatialCanvas.tsx`).
- UI is in Chinese (`zh`); game fixture and material names stay in Japanese (from game data).
- See `README.md` for architecture behavior, data baselines, and deployment details; see `package.json` for scripts (`pnpm dev`, `pnpm test`, `pnpm build`, `pnpm lint`).
- For layout requests, see the README's **Agent workflow**. Use `pnpm --silent planner` for catalogue search, plan validation and exports, or `window.mysekai` in a `pnpm local` tab for editing the open design. Preview before applying a batch.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`lumianious/mysekai-planner`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.
