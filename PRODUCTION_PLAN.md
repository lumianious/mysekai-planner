# MySEKAI Spatial Editor PRD and Production Phases

Initial plan date: 2026-10-08; initial rendering acceptance was revised on 2026-10-09. Current release status is summarized below; dated planning snapshots remain in place as historical evidence.

## Current v1 release candidate — 2026-12-11

The issue #8 candidate has passed source validation, production UI checks and a
representative visual review. It has not been merged to `main` or deployed.
The [repository](https://github.com/lumianious/mysekai-planner)
and [GitHub Pages site](https://lumianious.github.io/mysekai-planner/) are the
canonical project links; the Pages URL continues to serve the previous `main`
deployment until an approved release merge.

### Pinned coverage and implemented behavior

- The pinned Sekai master snapshot is revision
  `100ea878981049c0666a165abd4400df36c5d664`, paired with client app 7.1.1
  (300132) and asset data .110. It contains 1,493 outdoor catalogue rows and
  1,595 outdoor rows including 102 system types. Gate 900002 is included in the
  catalogue; fixed house IDs 1 and 136 are tracked separately.
- The 7.1.1-derived placement data authenticates authored support metadata for
  1,541 of 1,781 snapshot rows; 240 have no fixture-specific metadata. The
  application uses these pinned records for placement, stacking and recovery,
  and does not treat missing support metadata as permission to stack.
- The production asset manifest covers all 1,493 outdoor catalogue rows:
  1,489 have native geometry and four remain schematic (432, 433, 434 and 437).
  The refreshed set includes 79 added catalogue models, native house/gate
  models and road/fence assets. Conversion and loader reports cover 1,474 unique
  model files across 1,491 exported runtime rows and 2,175 declared texture
  bindings.
- Production code implements pinned placement validation, support-aware
  movement/rotation, strict saved-design and blueprint recovery, neighbor-derived
  road connections, fence variants, native house/gate rendering, and a daytime
  material path for cutouts, glass, lamps and road blending. The built desktop,
  emulated-touch mobile and representative road/fence visual checks for issue #8
  passed; broader catalogue appearance is not claimed.
- Night lighting, physical-device certification, live-game synchronization and
  gameplay interaction are outside this release scope.

### Nonvisual verification and bundle measurements

On Node 22.24.0 x64 and pnpm 9.15.9, `pnpm lint`, `pnpm test` and `pnpm build`
passed. Lint reported zero errors and one TanStack Virtual React Compiler
compatibility warning. The suite passed 450 tests across 48 files. Vite still
reports its expected large-chunk warning for the deferred spatial editor.

The table measures unique JavaScript files from Vite's production output. The
immediate pre-polish row retains its Vite build-report values. For the release
candidate, raw totals sum exact emitted JavaScript byte lengths; gzip totals sum
per-file compressed byte lengths from Node 24.22.3 `zlib.gzipSync` using the
default compression level. The pre-hydration row adds startup modules and data
requested by `main.tsx` before `rehydrate()`; it excludes CSS, fonts and the
deferred editor chunk.

| Build | HTML-linked initial JS | JS requested before hydration | Fresh welcome path |
| --- | ---: | ---: | ---: |
| Immediate pre-polish base `4b0f2c3` | 5,745.83 kB / 862.95 kB gzip | 6,455.95 kB / 891.26 kB gzip, including spatial metadata | Editor code was part of initial entry |
| Release candidate | 194,359 bytes / 62,409 bytes gzip | 2,566,243 bytes / 218,661 bytes gzip, including catalogue and spatial metadata | Same pre-hydration total; `EditorLayout` is deferred |

The catalogue data is a separate 1,572,709-byte JavaScript chunk (98,277 bytes
gzip); spatial metadata is a 710,121-byte chunk (28,614 bytes gzip). The welcome
path does not request `EditorLayout` (3,905,012 bytes; 676,588 bytes gzip),
which contains the editor, Three.js and asset manifest. A saved or newly started
design requests it after hydration. The previous `d6e415e` report recorded a
4,667,766-byte entry (722,249 gzip) and a 5,377,887-byte pre-hydration total
(750,863 gzip); the immediate pre-polish comparison above is from the later
integrated `4b0f2c3` base.

The built `dist/` contains 288,078,724 bytes (274.73 MiB) across 5,576 files;
the largest file is the deferred editor chunk at 3,905,012 bytes. The complete
artifact is below GitHub Pages' [1 GB published-site limit](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
No deployment was performed.

### Built app and visual checks

The production build passed all 17 UI checkpoints at 1280×720 and emulated-touch
390×844. Both runs used Edge 158/WebGL2 and recorded zero console errors, page
exceptions, HTTP errors or failed requests. The joined soil road changed from
four to three pieces after an interior erase; fence erase/undo/redo changed the
joined-edge count 6→5→6→5.

The visual spot-check used `EditorLayout-CYaZSCO1.js` with SHA-256
`6bfa66dced69ef6c25738a326db845fceeafcab6af3ad9992b2afaa65bb5d47c`, three
hash-checked 7.1.1 game frames and Edge WebGL2 via ANGLE/SwiftShader. Stone median
RGB was 243/225/215 in the reference and 242/219/209 in the editor; soil was
225/175/151 and 217/156/125. Grass pixels inside the measured joined stone run,
stone branch, soil branch and isolated 2×2 stone were all zero. Deleting the
center stone changed 3,643/3,601/3,611 sampled pixels in its west/east/south
stone neighbors and changed no pixels outside the removed tile and those three
neighbors. Fence 114 rendered honey-colored and fence 115 cream-colored. These
checks used software WebGL; no physical-device or live-game session was run.

### Release status

Maintainer review and merge to `main` are tracked in the
[v1 release pull request #9](https://github.com/lumianious/mysekai-planner/pull/9).
The deployment workflow is triggered from `main`; the release has not been
deployed.

## Historical readiness decision (2026-10-08)

The architectural proof of concept is complete. The existing application now mounts the spatial canvas, uses one editable scene, carries supported objects through commands, and retains relationships through history, saving and blueprint exchange. Continue in this repository. A new project or another standalone editor experiment is unnecessary.

Discovery is not entirely complete. Faithful shader/lighting parity and game-compatible spatial rules still need evidence. The user has accepted the table/lamp rendering as good enough for planning and requested the rest of the assets: minor visual differences are improvement work and no longer block bulk native conversion. Converted geometry/base textures remain labelled approximate; placement-rule confidence stays separate. Broken exports, missing sources and special runtime behaviour receive explicit status rather than blocking other catalogue fixtures.

The current baseline is an integrated development build. Passing software tests establish implemented behavior; they do not establish that provisional rules match the game.

## Historical evidence snapshot (2026-10-08)

The implementation chat, **Build the MySEKAI spatial editor**, completed the initial integrated workflow. Saved logs at `D:/Personal/.mysekai-model-probe-20261008/integrated-tests.log` and `integrated-build.log` report 254 tests across 34 files passing and a successful production build on October 8. The chat also reports browser checks and scoped lint passing, with seven existing full-lint errors. These checks were not rerun for this planning assessment.

| Finding | Evidence | Consequence |
| --- | --- | --- |
| Main application uses the spatial renderer | `src/components/layout/EditorLayout.tsx`, `src/spatial/renderer.ts` | Integration feasibility is established. |
| Scene commands, support IDs, history and v2 blueprints exist | `src/spatial/scene.ts`, `src/stores/__tests__/spatialStore.test.ts`, `src/persistence/__tests__/blueprintSpatial.test.ts` | Extend the existing implementation rather than replace it again. |
| Recursive autosave fixed in Phase 1 | `src/persistence/designStorage.ts`, separate non-persisted `saveStatus.ts`, `src/__tests__/saveReliability.test.ts` | One changed edit writes once; unchanged transient actions do not write or advance the success timestamp. |
| Storage failure and migration recovery tested | `SaveRecoveryPanel.tsx`, persistence and recovery tests | Quota/unavailable storage report failure. Invalid/newer saves remain untouched across edits/reloads; explicit replacement first creates a verified backup. Original and current-design downloads remain available. |
| Only table 7 and lamp 15 have native meshes; their appearance is unresolved | `src/spatial/gameModels.ts`, `prototypes/spatial/assets/material-audit.json` | The model pipeline is demonstrated, not visually certified. |
| Grid conversion, support eligibility and collision heights remain provisional | `src/spatial/scene.ts`, `prototypes/spatial/README.md` | Do not generalize these assumptions into catalogue-wide game rules. |

Before the Phase 1 fix, the autosave defect was reproduced against the actual store with isolated in-memory storage: one `setStageScale(1.1)` action reached 26 writes before a deliberate 25-write cap stopped recursion. The new regression checks actual write counts and truthful failure status; save-status updates no longer call the persisted editor store.

The renderer already updates objects by identity rather than rebuilding the entire scene on every edit. The production implementation has progressed beyond that limitation of the original prototype.

## Product objective

Help a player design a MySEKAI outdoor area, inspect the same layout from overhead and angled views, understand required materials, and reliably resume or exchange the design. Placement and appearance should match documented game behavior for supported fixtures. Unsupported behavior must remain explicit.

### Release scope

- Outdoor areas and their supported area levels, including relevant fixed system objects.
- Existing catalogue search, categories, thumbnails, hotbar, material totals and inventory subtraction.
- Overhead and angled views of one scene, with consistent coordinates and scale.
- Furniture placement, selection, movement, quarter-turn rotation, deletion, support relationships and transparent-support visibility.
- Roads, coloured tiles, rugs and fences with their verified placement and connection behavior.
- Desktop mouse/keyboard editing and usable touch editing on a narrow screen.
- Autosave, undo/redo, supported legacy imports, spatial blueprint export/import and understandable errors.
- Real game geometry and appearance for a declared release set; honest fallback status elsewhere.

The intended catalogue scope is outdoor fixtures from a pinned data snapshot. Phase 1 establishes the snapshot and count; Phase 3 publishes coverage and explicit exceptions. The cached October 2 counts are historical inputs, not a current completeness target. A partial release must say what is partial; it must not be reported as the completed catalogue.

Indoor planning, characters and their reactions, animated gameplay simulation, multiplayer editing, cloud accounts and synchronizing designs into the game are outside this release. Recognisable native geometry and base textures with usable transparency are the rendering bar accepted on October 9. Exact Unity lighting, emission, advanced shaders and animated effects are deferred improvements; their omission is declared. Approximate visual conversion does not certify placement rules.

### Required user journeys

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R1 | Find and place a fixture | Search/filter/hotbar selection uses the same catalogue identity; preview and committed footprint agree in both views. |
| R2 | Build and edit a supported arrangement | A supported child keeps a valid relationship and derived height; moving/rotating a parent carries the subtree; deleting and undoing restores it completely. |
| R3 | Control the placement destination | The user can understand and choose ground versus an eligible support; move/reparent behavior is explicit. Preview includes the resulting subtree and elevation. |
| R4 | Paint surfaces and fences | Continuous strokes, corners, overwrite, erasing and undo follow verified family rules; invalid operations do not partially corrupt the layout. |
| R5 | Keep work reliably | Reload preserves the scene; failed writes do not display “saved”; a recoverable copy/export remains possible. Invalid or newer saves are retained rather than silently overwritten. |
| R6 | Exchange designs | v2 round trips preserve stable IDs, supports, edges and area. Supported v1 imports have a defined conversion. Rejected imports leave the current design intact and explain the rejection. Inventory remains personal and is not replaced by a shared layout. |
| R7 | Understand costs and limits | Materials include supported children and fences; inventory subtraction is unchanged. Placement capacity is distinguished from object count and follows the verified game contract. |
| R8 | Navigate on desktop and touch | Pan, zoom, select, place, move, rotate and delete remain usable without hover or right-click on touch; controls do not cover essential editing actions. |
| R9 | Understand asset availability | Catalogue/selection status distinguishes verified appearance, approximate appearance and missing assets. Appearance confidence and placement-rule confidence are separate. |

### Engineering requirements

- Keep one authoritative scene document and atomic commands. Rendering and previews derive from it.
- Replace sample-specific support allowlists and invented catalogue heights with evidence-backed metadata for supported fixtures. Unknown values must not imply game validation.
- Pin compatible catalogue, model and spatial metadata revisions. Current live-master loading must not silently mix new catalogue records with older validated rules.
- Preserve complete selected prefab hierarchies and material dependencies. Record source identity and revisions through a reproducible extraction path.
- Reuse existing React components, Zustand/zundo and test tooling. Do not create a parallel editor state, another prototype application, or a replacement workflow framework.
- Validate performance on the existing dense regression size of 200 items plus 500 fence edges and the largest supported field. This is a minimum engineering scenario, not a new game limit.
- Initial performance targets: p95 scene-command latency at most 100 ms, and at least 30 fps during navigation of that scenario on recorded reference desktop and touch devices. These are targets to measure, not current claims. Asset loading is measured separately.

## Historical production plan and phase notes

### Phase 0 Integration proof

Status: complete for architectural feasibility.

Delivered: production-mounted Three renderer, shared scene records, spatial commands, support-aware history, autosave schema v5, blueprint v2 and legacy v1 decoding. The native table/lamp pair demonstrates acquisition, extraction and browser rendering. Appearance and game-rule certification are not part of this completion claim.

### Phase 1 Reliable foundation and verified contracts

Status: reliability gate passed on October 8; approximate table/lamp rendering accepted by the user on October 9. Exact material parity is deferred improvement work. Game-rule certification remains open and independent of asset conversion. Data baseline and representative evidence set are recorded.

Deliverables:

1. Fix recursive autosave and expose real save success/failure. Cover storage-write counts, quota/unavailable storage, malformed saves, future versions and legacy layouts newly invalid under spatial rules. Preserve recoverable originals.
2. Close the table/lamp material discrepancy using existing bundles and new evidence only when needed. Demonstrate correct texture landmarks, geometry/pivots and the declared lamp appearance. Do not repeat texture flips already disproven.
3. Establish horizontal units, support heights/masks, mask rotation, eligibility, overhang policy and applicable height limits from game-backed evidence. Check road/fence alignment as separate family behavior.
4. Pin the data baseline and record a small representative validation set: table, lamp, transparent/coloured blocks, road, coloured tile, fence and an irregular support case where the catalogue provides one.

Exit gates:

- A single edit produces bounded persistence writes, and the save UI reflects failures accurately.
- Supported old designs migrate without silent loss; invalid/newer payloads have a tested recovery path.
- The selected materials render correctly against identified references, or a precisely scoped unsupported effect is excluded without concealing base-texture errors.
- Supported spatial rules have traceable evidence and regression cases. Unresolved rules are explicitly unsupported, not guessed into validity checks.

If an investigation cannot close a gate, record the exact missing evidence, approaches already eliminated and the affected scope. Continue independent work. A narrower release scope must be presented explicitly; a placeholder is not a passed gate.

### Phase 2 Workspace design and complete editing workflows

Status: software and viewport workflows accepted after the October 9 corrections passed independent review. Closed-details drag projection and no-op redo preservation were missed by the October 8 checks, then fixed and revalidated. Rule-dependent acceptance and physical-device certification remain open. Phase 1 material and game-rule investigations remain open. UI design is a deliverable of this phase, not deferred release polish.

#### Product direction

Create a spacious planning workspace in which the layout is the visual focus. Reuse the catalogue, material calculations, controls and familiar restrained rounded styling, while composing them around the spatial canvas. The existing combination of old chrome and temporary spatial controls is an integration scaffold, not the target design.

Use a quiet neutral field, consistent panels and one clear accent for the active tool or selection. Reserve stronger colours for meaningful warnings and errors. Use consistent Chinese interface labels; original Japanese fixture names may remain. Give primary actions readable labels or accessible names and tooltips. Do not rely on diamonds, fixture IDs or colour alone to explain asset availability.

The working modes are overhead for precise layout and angled for inspecting appearance and height. Both show the same scene and preserve the editing location and world scale when switching. They do not require two permanently visible canvases.

#### Phase 2A Workspace and camera

Status: implemented; the six acceptance criteria below passed through built desktop/touch-size browser checks and focused interaction tests. Physical touch-device and complete workflow certification remain Phase 2C work.

Objective: make the existing main editor understandable and comfortable to use before adding more interactions or bulk assets.

| Surface | Required behavior |
| --- | --- |
| Desktop workspace | Compact top bar for design status, area, costs and sharing; collapsible catalogue on the left; one compact editing toolbar near the bottom; selection details shown contextually at the side. The canvas fills the remaining workspace. Keep common controls in stable positions. |
| View controls | Group overhead/angled, zoom and framing controls together. Provide explicit focus-selection, focus-design and entire-field actions, with clear disabled/empty behavior. Place transparent-support visibility with view options. |
| Catalogue | Retain search, categories and thumbnails. Show rendering availability before placement and offer a filter for fixtures with available game geometry. Explain approximate appearance separately from schematic geometry and loading failure. |
| Selection details | Show the selected fixture, appearance status, support destination and relevant editing actions. Keep exact coordinates available as secondary controls. Use the fixture name in ordinary copy rather than internal IDs. |
| Hotbar | Retain quick access without reserving a large panel for nine empty slots. Keep it compact and collapsible; active-slot state stays visible when used. |
| Help and errors | Put shortcut help and technical detail behind an explicit help/details action. Show concise actionable errors near the relevant operation. Keep save/recovery failures visible until resolved. |
| Diagnostics | Remove validation-sample buttons, debug fixture shortcuts and implementation paragraphs from the normal workspace. Use existing prototype/evidence tools for diagnostics. Removing debug UI must not hide material or rule limitations. |

Camera requirements:

- Open a new/empty design at a useful local editing scale, not an automatic fit of the largest field. Initial overhead targets are 20–32 CSS pixels per grid cell on desktop and 16–24 on a narrow touch screen. These are UI targets, not changes to game world units.
- Restore a valid previous editing view when reopening the same design. Treat camera position, zoom and view mode as UI state; they must not create layout undo entries or alter blueprint geometry.
- When a layout has no saved view, frame its user-placed content. Sparse arrangements should be readable; widely separated content may require an overview, with focus-selection offering close inspection. Fixed house/gate objects alone must not force every opening into a distant full-field view.
- Fit projected bounds to the unobscured canvas, accounting for aspect ratio and open panels, with modest padding. Selection framing includes its supported subtree; design framing includes user-placed items and fences. Entire-field remains available for planning boundaries and system objects.
- Derive orthographic zoom limits from useful visible scale rather than a fixed multiplier that leaves small fixtures unreadable on a large field. If a percentage is shown, define 100% against a stable editing scale rather than an arbitrary previous fit.
- Zoom around the pointer or touch gesture centre. Switching views, opening a panel or receiving a status message must not unexpectedly reset the camera. Resizing should preserve the current editing location, adjusting only as needed to keep it usable.
- Selecting a catalogue item must not move the camera automatically. Explicit framing commands and deliberate first-open behavior are the only automatic framing cases.

Touch requirements:

- Use a compact top bar and toolbar, with catalogue and selection details in dismissible sheets. Keep at most one expanded editing sheet at a time. Choosing a fixture returns attention to placement; provide a clear finish/cancel action for the current tool.
- Support one-finger selection/placement and object dragging, plus two-finger pan/pinch zoom. A second pointer must not accidentally place another object or commit a partially started drag.
- Use touch targets of at least 44×44 CSS pixels for primary actions. Every essential action must work without hover, keyboard modifiers or right-click. Keep any horizontal scrolling local to an intentional control strip, not the page.

Phase 2A acceptance:

1. At 1280×720 with the catalogue expanded and selection details closed, the drawable canvas occupies at least 60% of the viewport area. At 390×844 with sheets closed, the visible editing canvas occupies at least 55% of the viewport height. Check actual rendered bounds, not only absence of overflow.
2. A new design at the largest field size opens at the local editing scale above. A 2×2 fixture is visibly editable. Entire-field intentionally zooms out; focus-selection restores a useful view. Test empty, compact and widely spread designs.
3. View switching and panel open/close preserve the editing target and scale. Reopening the same design restores its valid saved view. Camera actions leave scene state and undo history unchanged.
4. The normal workspace contains no validation-sample row or fixture-ID shortcuts. Users can find the extracted table and lamp through the catalogue/filter, with an explicit unverified-appearance status, without knowing IDs 7 and 15.
5. Catalogue cards for a schematic table and the extracted table visibly differ in availability before placement. A failed model load has a distinct error/retry state. No card claims verified game appearance or rules without evidence.
6. Capture desktop and touch screenshots of the built main editor in empty, browsing, selected and placement states. Check hierarchy, readable labels, useful canvas space and control overlap. These are acceptance evidence; creating another standalone mockup does not complete Phase 2A.

#### Phase 2B Editing interactions and feedback

Status: implemented. The interaction gate passed in the built main editor at desktop and touch viewport sizes, with controlled gesture/storage-failure tests. This does not close the Phase 1 appearance/game-rule gates or Phase 2C physical-device and comprehensive visual acceptance.

Objective: complete the editing journeys within the Phase 2A workspace.

- Make ground versus an eligible support an explicit, understandable destination. Show the chosen surface and resulting height in placement and move previews. If automatic targeting is offered, identify its chosen support; an explicit target must not silently change during rotation or movement.
- Define moving onto another support, moving back to ground and moving a parent with children. Preview the complete affected subtree at its proposed transforms and heights. The committed result must match the preview; unsupported placement must explain why it is rejected.
- Provide selection through overlapping objects on desktop and touch. Indicate the selected object and its support relationship without making invisible support blocks impossible to manage.
- Finish furniture placement, repeated placement, rotation, deletion, overwrite, surface brush strokes, fence drawing/corners and erasing. Define cancel behavior before implementing gestures. Cancelling a preview leaves the scene unchanged; completed gestures form deliberate undo units; rejected operations preserve redo history.
- Keep keyboard mappings, hotbar actions and contextual controls consistent. Disable unavailable actions with understandable feedback. Prevent editing shortcuts from firing while typing in fields.
- Complete area-change behavior, material totals, inventory subtraction and placement-capacity feedback. Use existing verified rules; do not invent game legality to improve the interaction.
- Keep import failures visible with their reason and preserve the current scene. Preserve the Phase 1 save/recovery behavior throughout UI changes.

Phase 2B acceptance: exercise R1–R9 through normal controls, including ground/support/reparenting, child and parent edits, invalid destinations, cancellation, overlap selection, brush/fence strokes, area changes and storage/import failures. Each successful command matches its preview; each rejected or cancelled operation has the documented scene/history outcome. Rule-dependent cases remain provisional until Phase 1 evidence passes.

#### Phase 2C Integrated UI acceptance

Status: software and desktop/phone viewport acceptance passed after the October 9 corrective checks below. The earlier acceptance missed two independently reproduced defects. Actual touch-device certification and game-rule-dependent acceptance remain open; this does not mark Phase 2 fully complete.

Objective: verify the complete experience before calling the UI ready for release.

Run the built main editor at 1280×720 desktop and 390×844 touch dimensions, including both camera modes. Complete catalogue search → place → stack → move → rotate → delete → undo/redo → reload → export/import. Compare stable IDs, support relationships, positions, edges and area; confirm personal inventory semantics. Repeat critical rejection and cancellation paths. Check that ordinary actions are discoverable without debug controls or knowledge of implementation IDs.

Review visual states together: empty design, sparse layout, largest field, dense layout, expanded catalogue, selection details, placement preview, unavailable asset and actionable error. Confirm readable object scale, consistent controls and labels, no obstructed essential actions, and useful touch editing space. Asset-library completeness remains Phase 3; the UI must already explain partial coverage correctly.

Exit gate: Phase 2A and 2B acceptance passes, R1–R9 pass their integrated journeys, and desktop/touch visual evidence is recorded with any remaining limitations. Workspace/interaction work can be completed before Phase 1 research, but final game-rule-dependent acceptance stays open until that evidence exists. Do not mark Phase 2 fully complete using schematic placeholders or functional test counts alone.

Implementation order: 2A workspace/camera/catalogue clarity → 2B editing behavior → 2C integrated verification. Use the existing main application throughout. Do not postpone framing, debug-control removal or availability labels to Phase 3 or Phase 4.

### Phase 3 Expand and maintain the asset library

Status: the available-source approximate library passed its revised exit gate on October 9. Of 1,414 pinned outdoor fixtures, 1,409 have native runtime exports across 1,392 model roots; five source roots are absent from the pinned index and retain schematic geometry. Exact material parity and game-rule certification no longer gate static conversion; their status remains explicit. This is accounted coverage with exceptions, not an unqualified complete catalogue.

Deliverables: a production asset manifest, reproducible selected-dependency extraction, cached/lazy model loading, fixture-family coverage and explicit exception reporting. Remove the production loader's dependency on the prototype asset directory when replacing that path with the production library.

Convert available roots from the pinned outdoor catalogue with dependency-aware prefab selection and generic material bindings. Preserve inactive hierarchy state; record special-family limitations and individual failures. Do not count output files as verified appearance or game-valid placements.

Exit gate: every record in the pinned release scope has an accounted-for status. Available approximate models pass hierarchy, texture-reference, finite-bounds, file-loading and representative browser checks. Publish separate counts for approximate native assets, missing/failed assets, verified appearance and verified spatial metadata. Exact shader/effect and placement-family verification remain independently tracked improvements/gates. Exceptions prevent an unqualified “full catalogue complete” claim.

### Phase 4 Release verification

Status: in progress. Initial software, ground-appearance, dense-scene loading and command-latency checks passed on October 10. Sustained navigation frame-rate and physical touch-device certification remain open; no release or deployment is claimed.

Deliverables: measured performance at the stated scene sizes, browser/touch acceptance, successful existing test/build checks, no newly introduced lint errors, documented disposition of pre-existing lint failures, save/upgrade/recovery checks, and production-path asset loading checks. Test the built main application rather than treating the standalone prototype as release evidence.

Exit gate: no unresolved data-loss or core-workflow defects; declared supported assets and rules pass their gates; performance targets pass on the recorded devices; the release candidate and remaining explicit limitations are reviewable. Deployment requires the user's specific authorization. This document does not authorize a push or deployment.

## Work continuity

Use this plan as the current spatial-production baseline. Historical CLAUDE/GSD planning remains historical, as directed by the user; it is not a new approval gate.

When implementation is authorized, continue through dependent, in-scope work without asking the user to choose the next routine step after every phase. A phase boundary requires evidence and a status update, not another open-ended discovery proposal. Ask only when a decision materially changes scope, an external prerequisite prevents progress, or an operation needs authorization.

Keep progress here: phase status, completed acceptance evidence, unresolved blocker and next concrete action. Do not create a second roadmap or restart the proof of concept. Phase completion must name the passed gate; test counts alone do not close appearance or game-rule requirements.

Current progress, recorded 2026-10-08 at 18:12 Asia/Shanghai:

- Reliability: implemented bounded writes, independent save status, quota/unavailable-storage retry, strict save validation and field whitelisting, lossless valid legacy migration, and protected recovery for malformed/future/spatially invalid payloads. Recovery is available on welcome and editor screens. Backups use `mysekai:design:v1:backup:<timestamp>` and are verified before replacement. Download the original for a separate recoverable copy.
- Validation: 274 tests across 37 files passed; production build and scoped lint passed. Logs: `D:/Personal/.mysekai-model-probe-20261008/phase1-tests.log` and `phase1-build.log`. The built main editor saved a reversible placement; undo/reload returned the exact original blueprint, including IDs and support relationships, with no runtime errors. The previously reported seven full-lint errors remain outside this change. The build reports large chunks; bundled catalogue data now contributes to the main chunk, and performance certification remains Phase 4 work.
- Baseline: pinned master `db430d712d9418d11977d7fa2b188b0babd30071`, verified against upstream. Bundled fixture footprints are available synchronously for save validation; classification and material requests use the same immutable revision. Counts: 1,686 total fixtures, 1,414 outdoor catalogue entries, 94 outdoor systems. `src/data/snapshot/baseline.json` records source URLs, hashes and counts. This deliberately selected snapshot is not a claim of latest catalogue completeness or compatible rendering certification.
- Material investigation: `prototypes/spatial/assets/evidence-shader-phase1.json` records the exact GLES Base-pass variant matching table/lamp keywords. It directly samples UV0 plus zero offsets. The earlier assertion that no readable shader source existed was disproven: the diagnostic exporter missed Unity 2022 `m_PlayerSubPrograms`. `evidence-corner-phase1.json` compares ordered native triangle-corner positions/normals/UVs against the production FBX parse: zero mismatches for 522 table and 1,344 lamp corners. No texture flips were repeated. Static lamp emission colour is black, so an invented emissive tint does not pass the gate.
- Spatial investigation: `prototypes/spatial/assets/evidence-phase1.json` records the representative catalogue set and captured asymmetric desk 235 (3×4 mask, one enabled cell, height 0.35) and round table 271 (4×4 mask with disabled corners, height 0.22). Public road 111/fence 116 metadata requests returned 404. These observations establish evidence cases, not release support for those fixtures.
- Phase 2A workspace: allocated desktop catalogue/canvas/details areas, compact Chinese top bar and bottom toolbar, collapsible hotbar, and dismissible touch catalogue/details/cost sheets. Touch details reserve space below the canvas rather than obscure the selected object. At most one catalogue/details/cost sheet is expanded. Sample/ID shortcuts and implementation paragraphs were removed from the normal workspace; limitations and shortcuts are in Help.
- Phase 2A camera: largest empty field opens at 24 CSS pixels per cell on desktop and 20 on touch. View changes, catalogue selection, panels and resizing preserve target and world scale. Pointer/pinch zoom anchors to the ground point; a second touch pointer cancels pending stamp, move, brush and erase edits without changing scene/history. Focus selection includes descendants; focus design includes user fixtures/fences and excludes fixed systems; full field intentionally zooms out. Camera state uses the separate `mysekai:camera-view:v1` key and restores for the matching design without blueprint/history changes.
- Phase 2A clarity: cards distinguish schematic geometry from extracted game geometry with explicit unverified appearance/rules, before placement. A geometry filter reveals the table and lamp without ID knowledge. Loading failures and retry are separate from thumbnail failures. Intermittent upstream catalogue/material fetch failures were observed in fresh sessions; the canvas, save/export and editing controls remain available from bundled fixture metadata, with a visible refresh/retry action. Catalogue and material requests still depend on the pinned external source.
- Phase 2A acceptance evidence: built main editor at 1280×720 with expanded catalogue and closed details has an actual 1024×560 canvas (62.2% of viewport area). At 390×844 with sheets closed, canvas height is 622 (73.7% of viewport height); page width remains 390. Empty, compact and widely spread layouts were checked in overhead/angled views; full-field scale of 4.85 CSS pixels per cell returned to a readable selected view. Reload restored the exact angled camera target and 160-pixel scale. Eight required screenshots plus selected-overhead and wide-layout views are `D:/Personal/.mysekai-model-probe-20261008/phase2a-{desktop,touch}-{empty,browsing,selected,placement}.png`; measured results are in `phase2a-browser-evidence.json`. Pointer cancellation and off-centre zoom anchoring use real scene/store and Three camera math in tests with the WebGL renderer mocked; these are not claims of physical-device certification.
- Phase 2A validation: 307 tests across 43 files passed (`phase2a-tests.log`), production build passed (`phase2a-build.log`), and scoped lint has no errors. Full lint retains four existing errors in GhostPreview, FloatbarDragHandle, ImportDialog and useFixtureData, plus the existing TanStack Virtual compiler warning (`phase2a-lint.log`). The build still warns about large chunks. Appearance, game-rule, Phase 2B/2C and release gates remain open.

Phase 2B progress, recorded 2026-10-08 at 19:19 Asia/Shanghai:

- Explicit destinations: placement offers automatic targeting, ground or a named eligible support; movement defaults to its existing destination. Rotation retains support. Previews show the chosen surface and provisional elevation. Reparenting, return to ground and parent movement use complete-subtree drafts, including carried children, proposed elevations and overwritten removals; confirmation commits the same prepared document.
- Complete gestures: desktop and touch furniture placement, repeated placement, surface brush, fence corners and erasing defer scene changes until release. A completed stroke is one undo unit; rejected strokes are atomic. Escape, cancellation, a second pointer, lost pointer capture/focus, tool/hotbar/history changes abandon drafts without scene/history writes. Exact-coordinate movement has preview/confirm/cancel controls. Overlap selection works through named buttons and canvas Tab, including hidden transparent supports; fence selection exposes deletion.
- Feedback: keyboard, hotbar and contextual actions agree on availability and rotation targets; typing and dialogs suppress editing shortcuts. Area changes reuse the existing house/gate anchors while preserving IDs and move their descendants atomically; bounds/collision/capacity failures keep the original scene and redo. Costs include every non-system child and fence edge once, use pinned firstPutCost limits and subtract personal material inventory. The mobile cost pill and expanded panel show readable usage, limits, remaining capacity and the active item cost. Older over-capacity saves can remove records while preserving all surviving objects; additions, transforms and imports still enforce capacity.
- Built-editor acceptance: R1–R9 interaction checks exercised catalogue search/model filtering and hotbar fixture identity; table/lamp placement; explicit table-to-table reparenting and return to ground; invalid landing with a visible reason; complete parent movement/rotation/deletion/undo; overwrite deleting a child subtree and exact undo; a four-tile road stroke; seven fence edges with corners; a three-edge erase; area rejection and exact area undo; exact v2 export/import/reload; and retained inventory (two screws held, two still required). Each completed brush/fence/erase/overwrite operation restored the exact exported blueprint after one undo. A rejected placement kept redo available. Twenty-three 540-cost catalogue fixtures produced usage 12,719/13,000; the next was rejected with a 259 shortfall. At 390×844, hidden supports remained selectable, lamp reparenting previewed elevation 0.25, and page width stayed 390.
- Evidence and limits: exported-blueprint assertions and viewport results are in `D:/Personal/.mysekai-model-probe-20261008/phase2b-browser-evidence.json`; eight `phase2b-*.png` screenshots include desktop subtree preview, rejected ground move, hidden-support selection and mobile capacity feedback. Mouse/touch PointerEvent tests use the real scene/store with a mocked WebGL renderer; renderer tests use real Three camera/scene math. Storage quota/unavailable/protected-recovery failures are covered by controlled storage and visible recovery-panel tests, not injected browser quota. Actual touch hardware and the full visual-state matrix remain Phase 2C. All rule-dependent outcomes remain provisional.
- Validation: 363 tests across 46 files passed (`phase2b-tests.log`); production build passed (`phase2b-build.log`); scoped lint passed (`phase2b-scoped-lint.log`). Full lint retains three pre-existing errors in GhostPreview, FloatbarDragHandle and useFixtureData plus the TanStack Virtual compiler warning (`phase2b-lint.log`); the old ImportDialog effect error was removed by the in-scope dialog update. Large build chunks remain a Phase 4 concern. No push or deployment was performed.

Phase 2C progress, recorded 2026-10-08 at 20:34 Asia/Shanghai:

- Integrated journey: fresh catalogue search, table placement, supported lamp placement, complete-subtree movement and rotation, deletion, exact undo/redo, reload and v2 export/import were exercised through ordinary controls at 1280×720 and 390×844. Exported records retained their original IDs, support indices and transformed coordinates. Phone inventory retained two held screws after reload/import, with eight required and six missing. Cancelled movement and cancelled import preserved the exact current blueprint. Unsupported-version rejection explained that the current design was unchanged.
- Visual review: 19 `phase2c-*.png` captures in `D:/Personal/.mysekai-model-probe-20261008` cover largest empty field, sparse arrangements, both camera modes, catalogue browsing, selection, placement/movement preview, schematic asset status and actionable errors. The dense visual sample has 207 item records (including two systems) and 200 fence edges; both views were inspected on both sizes, and export/import/reload retained every record. An area change retained all edge IDs, undo restored the exact blueprint, and an invalid shrink left the scene unchanged. Dense/widely spread overview objects require explicit focus-selection for close editing; the focused phone sample used 122.85 pixels per cell. This is not the Phase 4 performance benchmark.
- Fixes found by acceptance: mobile catalogue opening now meets the 44-pixel touch target; exact-position inputs/disclosure meet the same minimum. Preview-active details reserve scroll space so the last controls can be brought above the preview bar. Area rejection feedback is dismissible and yields to the file menu. A real browser check reproduced the original area notice intercepting import, then confirmed the import dialog opened and replacement succeeded after the fix.
- Validation: 22 canvas/layout checks passed; three cost/area-control checks passed after correcting the new assertion to use the test file's existing Vitest matchers. Production build, scoped lint and diff whitespace checks passed. Logs: `phase2c-tests.log`, `phase2c-controls-tests.log`, `phase2c-build.log`, `phase2c-lint.log`. The unchanged Phase 2B full-suite baseline is 363 passing tests; it was not rerun for these layout changes. No browser runtime errors were observed. Large chunks and the three previously recorded full-lint errors remain. The user's preview design was untouched; test origins were isolated and temporary servers/tabs were closed.
- Acceptance boundary: R1–R9 software behavior is supported by this integrated journey plus the Phase 1/2A/2B evidence, including the earlier atomic brush/fence/erase, hidden-support, capacity and storage-fault cases. Model-load failure/retry, quota and protected recovery remain controlled-test evidence, not newly injected browser faults. Phone viewport checks and simulated pointer tests do not certify physical touch hardware. Appearance, support masks/units and family connection behavior remain provisional; no game-valid or faithful-rendering release claim is made.

October 9 review corrections and representative investigation, recorded at 14:00 Asia/Shanghai:

- Corrected acceptance: the October 8 journey did not cover a drag that begins with details closed, or a valid no-op that clears an earlier error while redo is available. Those omissions allowed two Phase 2 defects through. The fixes below close these specific software defects; earlier test counts alone did not establish them.
- Stable drag projection: canvas-pointer selection/details expansion now waits until pointer release. The previously selected details content remains stable during the gesture. Cancellation, a second pointer, a tool change, lost capture and blur abandon the pending selection/draft. A selection-only click still opens details on release without editing the scene.
- Built renderer/layout regression: at 1280×720, the reviewer's exact overhead drag from (960,380) to (1008,380), with 48 pixels per cell and a 1024-pixel canvas, now moves the table from (53,55) to (54,55). Details then reduce canvas width to 772 pixels. At 390×844, horizontal and vertical one-cell drags at 32.76 pixels per cell produced (54,55) and (53,56); the details sheet subsequently reduced canvas height from 622.4 to 272.4 pixels. Angled-view one-cell X movement also produced (54,55) on both sizes. A selection-only click kept the exact blueprint, and one undo restored the initial blueprint. These use the actual built Three renderer/layout with automated mouse input; cancellation/second-touch paths use controlled pointer tests, not physical-device certification.
- No-op history regression: an equivalent document now clears feedback/selection through transient fields while preserving scene object references. The actual-store regression places a table at (5,5), moves to (8,5), undoes, rejects (-1,5), then moves to unchanged (5,5). The error clears; undo stays empty, the same redo entry survives, items/edges/grid references remain identical, and redo still moves to (8,5).
- Validation/evidence: 369 tests across 46 files passed, including 26 canvas and 16 spatial-store checks; production build, scoped lint and diff whitespace checks passed. No runtime errors occurred in the isolated browser tab. `D:/Personal/.mysekai-model-probe-20261008/phase2-review-fixes-{tests,build,lint}.log`, four `phase2-review-fixes-{desktop,phone}*.png` captures and `phase2-review-fixes-browser-evidence.json` record results. The original review screenshot remains separate. No commit, push or deployment occurred; the user's normal design was untouched and the temporary tab/server were closed.
- Independent Phase 1 progress: acquired only the four exact road 111, fence 116, desk 235 and round-table 271 roots from captured Android revision `7.0.0.20`, reusing their already captured shader dependency. All returned HTTP 200: 275,400 wire bytes, 275,384 decoded bytes matching the index. Exact source URLs, hashes, selected prefab roots, hierarchy/active flags, materials, colliders and finite mesh AABBs are captured without type-tree errors in `phase1-representative-20261009-{evidence,summary}.json`; the report and reproducible probe scripts are alongside them. `prototypes/spatial/assets/evidence-phase1.json` retains a compact provenance record.
- New facts and limits: road/fence native containers and components contain no `fixture_metadata` asset in this revision, explaining the public derived metadata 404s. Road has four quadrant cells and serialized connection shader inputs; fence has nine pole and nine wing enum variants, including inactive branches. Exporting all fence branches as visible would overlap connection variants. Desk/round-table native support masks/heights exactly match the prior public captures, resolving their asset-revision provenance. The desk's full mesh height differs from its support height, so bounds cannot replace support metadata. These are source observations, not new certified models or rules; production geometry coverage and support allowlists were not expanded.

Exact open gates and next actions:

1. Appearance requires a game reference from asset revision `7.0.0.20` and runtime texture assignment, mesh/UV state, shader keyword/property overrides and lamp emission colour. Public thumbnails are unversioned. Static mapping and exporter corner association are now checked; neither explains the base-texture mismatch. A placeholder shader adjustment or another texture flip is not a passed gate.
2. Game rules require traceable horizontal units, mask axes/quarter-turn rotation, overhang semantics, eligibility interpretation, accumulated-height limits and road/fence alignment/connection behavior. The October 9 native capture resolves desk/round-table mask source revision and road/fence prefab structure, but serialized components contain identities/defaults rather than executable method implementations. Same-revision gameplay or runtime code/state establishing those semantics is unavailable in the current local sources. Pinned master-to-asset compatibility remains unconfirmed. No fixture has certified complete game-compatible spatial metadata; do not generalize rectangular containment to asymmetric/rounded masks.
3. Phase 2A/2B/2C software/viewport acceptance has been corrected, revalidated and independently accepted for the two reviewed defects. Physical touch certification and the Phase 4 performance benchmark remain open. The road/fence static probe and Phase 3 preparation below are delivered; faithful appearance and game-rule acceptance still need runtime/reference evidence. Phase 3 bulk conversion remains gated; no push or deployment is authorized.

Phase 3 preparation and representative source findings, recorded 2026-10-09 at 14:18 Asia/Shanghai:

- Production asset path: the main loader now reads the byte-identical table/lamp FBX and PNG files from `src/assets/spatial`. `src/data/spatialAssets.json` pins the master, Android app/asset/Unity/extractor revisions, asset-index hash, exact prefab roots, root/shader hashes and output hashes. Appearance and complete spatial-rule validation are separate from geometry evidence. The four new sources remain source-only; no geometry or support allowlist was expanded.
- Accounted scope: coverage derives from the pinned outdoor non-system catalogue. Of 1,414 fixtures, 2 have approximate native runtime geometry and 1,412 use schematic geometry. Six native sources are captured; 1,408 remain uncaptured. Verified appearance: 0. Certified complete spatial rules: 0. Every unlisted catalogue record falls into the schematic/unverified remainder. This accounts for the selected scope without claiming catalogue conversion or a completed Phase 3 library.
- Reproducible selection: `scripts/spatial-assets/extract_selected.py` accepts explicitly selected manifest runtime IDs, checks every root/dependency hash and exact prefab identity, then checks all FBX/PNG output hashes before writing. It excludes duplicate source FBX roots, does not download assets, and rejects the source-only representatives. The documented prototype command reuses this algorithm. Offline extraction of IDs 7/15 reproduced all five production model/texture files byte for byte; single-fixture extraction also passed. A wrong root hash in a selected batch and an attempted fence export both failed without creating outputs or changing an existing output sentinel.
- Road material contract: the four source materials bind the same 512×512 texture. The statically matched GLES Base candidate 5 uses world X/Z times runtime `_RoadTextureScale` for RGB (captured local-mapping toggle is 0), and UV0 with alpha tiling/offset for alpha. Connection inputs change procedural edge/corner shading under phenomena lighting. A plain UV0 base-colour adapter therefore misses this source shader behavior. Runtime scale/light values, effective device variant and neighbor-to-input assignment remain unknown.
- Fence state contract: the selected captured prefab active state contains exactly left pole, default long wing and right pole. Inactive branches and inactive ancestors remain excluded. Only the referenced 256×256 base texture was decoded. The nearest readable GLES candidate 8 has an extra alpha-clip keyword; global keywords, pass stripping and effective selection remain unresolved. It is diagnostic interface evidence, not proof of an invalid material or verified runtime selection.
- Source probe validation: zero network requests or new runtime assets; pinned dependency hashes match; selected geometry/transforms are finite; ancestor visibility is retained; the two referenced texture PNGs match native decoded RGBA exactly without flips. `prototypes/spatial/assets/evidence-road-fence-phase3.json` records compact findings. The reproducible script, detailed evidence, report and separate shader/mesh/PNG artifacts are `D:/Personal/.mysekai-model-probe-20261008/phase3-representative-*`.
- Built production-path check: the isolated main editor's geometry filter showed exactly the table/lamp pair. Both were placed and rendered with their base textures in angled view, with zero browser errors. `phase3-production-assets.png` and `phase3-production-browser-evidence.json` record the result. The temporary tab/server were closed and the user's ordinary preview design was untouched. This checks asset loading, not game fidelity or touch performance.
- Software/integration validation: the focused availability/coverage/retry file passed all 3 tests and scoped ESLint passed after review corrections. The final production build passed (`phase3-build.log`), retaining the existing large-chunk warning. Integration checks verified all six manifest dependency closures against the hash-pinned index, all six root hashes, all four newly captured prefab identities and all five reproduced model/texture hashes (`phase3-manifest-integration-evidence.json`). The prototype wrapper's original provenance fields remain compatible and were checked on both fixtures. Rejected export cases are in `phase3-extractor-negative-evidence.json`. The unchanged broad Phase 2 suite was not rerun.

Concrete prerequisite for the next family expansion:

- Same-revision game frames plus runtime material/property-block state for table/lamp texture landmarks and lamp emission; road isolated tile, horizontal/vertical pair, corner, T and cross; fence isolated edge in both orientations, collinear pair, corner, T and endpoints. Include road scale/connection values and active fence pole/wing selections with grid anchors. Frames alone cannot resolve all property assignments.
- Game placement outcomes for desk 235's enabled versus disabled cells at all four rotations, round table 271's interior versus disabled corners, a child spanning enabled/disabled cells or overhanging, and an accepted/rejected stacked-height boundary. Record grid/mask origin, axes, occupied cells and outcomes. Serialized masks alone do not establish these rules.
- A targeted local project/probe search found no APK/AAB, Assembly-CSharp, libil2cpp/global-metadata or same-version gameplay captures. Editor screenshots and unversioned thumbnails cannot supply the missing evidence. Until suitable captures or executable runtime sources are available, the representative family gates remain open and bulk conversion stays blocked; independent preparation above is complete.

Live game reference update, 2026-10-09:

- The user supplied a running MuMu instance with Project SEKAI foreground. Existing ADB connection `127.0.0.1:16384` works; installed `com.sega.pjsekai` app version is `7.0.0`. A read-only screen capture now shows the blue star table and white-shade/blue-base lamp together, with the lamp on the table. `D:/Personal/.mysekai-model-probe-20261008/mumu-table-lamp-20261009.png` and `mumu-table-lamp-reference-20261009.json` retain the reference and comparison observations. No game input or layout changes were made.
- The table's top colour, pale legs and star motif broadly agree with the extracted model. Different camera/object orientations prevent judging motif placement. The in-game lamp shade appears smooth and bright in this capture, while the existing planner view has visible bands and a dark top opening. These observations do not establish a UV error or its cause.
- Game frames are now accessible directly; the previous absence of a local reference is no longer the access blocker. The exact active asset revision, matched viewing conditions and runtime material/emission state remain unverified. The next bounded comparison is to align camera/fixture orientation and establish source revision before changing the material adapter. Appearance and rule gates remain open.

Bulk approximate library acceptance update, 2026-10-09:

- The user accepted the current rendering for planning and explicitly requested the remaining assets. This supersedes the earlier material/rule prerequisite for bulk conversion recorded above. Shader/lighting/emission parity, animation, road mapping/connections and fence variant selection remain improvement work; placement-rule confidence remains provisional.
- Pinned acquisition: app `7.0.0`, Android asset version `7.0.0.20`, master revision `db430d712d9418d11977d7fa2b188b0babd30071`. All 1,455 dependency-closure bundles were acquired and validated as UnityFS containers. The index advertises 168,425,332 bytes; 68 valid bundles differ from its size estimates, so native stored-size validation is authoritative. Source/dependency hashes and output hashes are retained in `src/data/spatialAssets.json` and `public/spatial-assets/provenance.json`.
- Coverage: 1,409 approximate native fixtures, 1,392 unique FBX exports and 1,660 material-referenced textures, about 241 MB. Zero conversion failures. IDs 432, 433, 434, 437 and 445 are `missing-source` exceptions because their roots are absent from the pinned index. Certified exact appearance and complete game-rule contracts remain zero; the two previously verified native corner/UV contracts remain recorded separately.
- The offline generator and selected reproducer share exact prefab/dependency selection. Five bundles needed direct referenced-Texture2D export because whole-bundle animation metadata is malformed. Seventy-four FBX files needed zero-weight empty-cluster serialization for Three's parser. Every unique model passes actual FBXLoader parsing, material-name matching, inactive-path matching and finite raw/skinned positions: 2,292 meshes and 3,238,965 vertices, zero errors. Three's four-influence skinning limit emits a warning and remains an approximation. Table/lamp outputs remain byte-identical.
- The application loads public models and explicit material textures lazily, clones skeletons per instance, preserves inactive branches, and uses default native fence geometry for edge records. Clear support 595 retains its established 35% editing translucency on private material copies because the game's glass shader has no safely transferable base opacity. Catalogue counts/filtering and approximate/schematic labels derive from the manifest; collision/support rules are unchanged.
- Validation: 378 tests across 46 files, TypeScript, scoped ESLint and the production build passed. The build retains the large-chunk warning (main JS about 3.81 MB / 522 KB gzip). The built editor at isolated port 4199 rendered a 16-item/two-edge sample in both views at 1280×720 and an angled sample at 390×844; actual catalogue placement rendered a second guitar correctly. The 1,409-model filter, missing-source exclusion/fallback label and clear-support visibility toggle passed. Browser errors: zero; the known skinning warning remains. Evidence: `D:/Personal/.mysekai-model-probe-20261008/bulk-{tests,build,three-verify,browser}-20261009.*` and `bulk-assets-*-20261009.png`. The user's port-4173 design was untouched.
- Next phase: Phase 4 release verification, beginning with loading/performance measurements for the expanded library and existing scene-size targets. Physical touch and game-rule evidence remain separate open gates. No commit, push or deployment was performed.

Phase 4 initial verification, 2026-10-10:

- The user requested the grassy ground while preserving the current clean design. Added `地面外观` with `简洁` (default) and `草地`; the choice lives in `mysekai:ground-appearance:v1`, outside the scene/blueprint/history. Grass reuses `src/assets/grass-texture.png`, repeats every 16 cells, loads only when selected, stays below grids/items/roads/rugs, and is reused across toggles/field rebuilds with explicit texture disposal. Neutral ground retains its existing appearance.
- Ground verification in the built main editor: neutral default, both views, grass toggle, reload remembering the choice, exact before/after blueprint equality, and returning to neutral. At 390×844 the selector is reachable and dense native models remain visible. Unit checks cover caching, rebuild/lifecycle and preference isolation. Evidence: `phase4-ground-{neutral,grass}-20261010.png` in the existing local probe directory.
- Reference desktop: Intel Core i5-13600K, Windows, Chrome 155-based in-app browser, ANGLE/D3D11 using AMD Radeon RX 9070 XT, desktop viewport 1281×720 at DPR ~1.104. The phone-size check is a 390×844 viewport on this desktop, not a physical phone or phone GPU.
- Required performance scene: 200 native item records plus 500 native hedge edges on a 100×100 field, cost 12,125/13,000. Eight item families and one fence family share nine model roots. Actual import, both camera views, neutral/grass and reload/export passed; the exported code after reload was byte-identical to the imported code, preserving all 700 IDs. No browser errors were recorded.
- Production command module benchmark (Node 24.14.0 via the installed Vite loader): 10 warmups and 60 measured samples per operation. P95 validation 1.25 ms, move 2.20 ms, rotate 2.29 ms, place 2.24 ms, remove 2.35 ms; each operation succeeded. This passes the 100 ms command target for this reference CPU, excluding UI paint, persistence and GPU work. Reproducible probe/result: `phase4-command-performance-20261010.{mjs,json}`; no separate editor implementation was created.
- Browser observations use the actual built app with a temporary observer served by a local probe, not a production debug control. A dense-scene reload requested only 17 model/texture resources (~632 KB decoded), showing shared lazy loading rather than downloading the ~241 MB library. In the recorded desktop grass run, the slowest individual resource transfer was 4.1 ms on localhost; this is not an Internet delivery or complete model-ready budget. Delegated wheel-handler CPU p95 was 16.6 ms on desktop and 14.4 ms in the phone-size viewport; these are navigation handler observations, not scene-command or GPU timings.
- The observed wheel bursts produced ~29 presented frames/s but only ~32–33 input events/s. This input-limited automation does not establish a sustained 30 fps pass or failure. The normal browser profiler was not connected to the in-app browser, so the temporary framebuffer/RAF observer records this limitation explicitly. A higher-rate navigation trace and a recorded physical touch-device run are still required before closing the performance/touch gate. Profiles: `phase4-{desktop-neutral,desktop-grass,phone-grass}-profile-20261010.json`.
- Validation: 381 tests across 46 files and the production build passed; changed renderer/canvas files pass scoped ESLint. Full lint still reports the same three existing errors in GhostPreview, FloatbarDragHandle and useFixtureData, plus the TanStack Virtual compiler warning. Their disposition is unchanged and documented; this work introduces no new lint findings. The existing large-chunk build warning remains. Logs: `phase4-{tests,build,lint}-20261010.log`.
- Next concrete gate: sustained navigation profiling and actual touch-device acceptance, then review the release candidate with its five missing sources and provisional game-rule/shader limitations. No commit, push or deployment was performed.
