# Outdoor spatial prototype

An isolated experiment for the MySEKAI planner assessment. This demo's presets
and in-memory state remain separate. The main React editor now uses production
spatial commands and a Three.js renderer, sharing only these selected extracted
assets and their evidence with the demo.

## Run locally

From the repository root, run `pnpm dev --host 127.0.0.1`, then open
`http://127.0.0.1:5173/mysekai-planner/prototypes/spatial/`.
The normal Vite build includes this separate HTML entry. The integrated editor
is at `/mysekai-planner/`. Nothing has been published or deployed.

Select a scene at the top. Selecting a palette item switches to overhead
placement; click a grid cell to place its top-left anchor there. The palette
remains selected for repeated placement. Switch to Select to edit an existing
object, or use the angled view to inspect it. The two views share the same
orthographic scale, target and object coordinates. Focus Objects frames the
current layout; View Field shows the complete 20x16 experiment area.

Moving/rotating a support carries its descendants. Deleting it also removes
those descendants; Undo restores them. Roads and tiles do not raise or carry
furniture. Hide Clear Blocks changes visibility only. All edits are in memory;
refreshing resets the scene, without touching existing planner saves.

## Verification

- `pnpm test:spatial`: 10 placement/support checks passed.
- TypeScript project build and Vite production build passed. Vite reports its
  standard large-chunk warning for the standalone Three.js bundle.
- Browser checks passed for table/lamp move and rotation, height 0.35 in both
  views, overhang rejection, deleting a support and undo, repeated placement
  onto a table versus ground, and the clear-support visibility toggle.
- All five scene presets were rendered and inspected. A 390px viewport showed
  no horizontal overflow and a correctly proportioned overhead grid.
- No browser console errors or warnings remained in the checked local demo.
- Actual-model pass: native FBX parsing checked both triangle counts, finite
  position/normal/UV attributes, bottom pivots and table-top height. Browser
  selection, moving and rotating the real table carried the real lamp at Y=0.35
  in both views. Texture fidelity failed the thumbnail comparison as detailed
  below; this result is deliberately marked as incomplete.

The UI was implemented by Codex after the user suspended agy for this task.

## What this experiment measures

- A road/fence corner, red/white mosaic, stepped coloured blocks, and table/lamp.
- One spatial layout rendered through overhead and angled orthographic cameras.
- Grid placement, selection, movement and rotation; support relationships rather
  than independent floating heights; undo and a clear-support editing toggle.

Table 7 and lamp 15 now use extracted game geometry and base-colour textures.
The other eight fixture types remain schematic. This is a spatial/interaction
proof, not a game-validity checker. Appearance is still incomplete: the table's
texture pattern does not match its public game thumbnail. The Unity shadow pass
and lamp emission/animation are also not reproduced.

## Evidence and deliberate limits

`evidence.json` contains the ten selected master records from commit
`db430d712d9418d11977d7fa2b188b0babd30071` and public `fixture_metadata.asset`
records. The table's support height is 0.35 world units; all four selected 1x1
blocks have height 0.25 and an enabled support cell. The table has a full 2x2
support mask. Blue/white block metadata was checked on 2026-10-08; the remaining
cached metadata was checked on 2026-10-02.

Source paths:

- [Pinned master records](https://github.com/Sekai-World/sekai-master-db-diff/blob/db430d712d9418d11977d7fa2b188b0babd30071/mysekaiFixtures.json)
- [Table metadata](https://storage.sekai.best/sekai-jp-assets/mysekai/fixture/mdl_mis0001_fixture_table1/fixture_metadata.asset)
- [Red block metadata](https://storage.sekai.best/sekai-jp-assets/mysekai/fixture/mdl_non3001_block_rd1/fixture_metadata.asset)

The horizontal conversion is now provisionally 0.25 world units per cell, based
on the extracted table (0.47 wide across a 2-cell footprint) and lamp (0.2086 wide
inside one cell). This fits both without changing their native geometry or
pivot; it is not independent proof of the game's grid conversion. Road edges,
fence connections and the other eight model shapes remain illustrative.
Support-mask rotation beyond these full rectangular masks, overhang behaviour,
game height limits, character reactions and table-on-block eligibility are not
verified. Prototype placement restrictions must not be read as game rules.

## Actual-model proof, checked 2026-10-08

The earlier CloudFront 403 was resolved by matching the maintained downloader's
request format: normalize the signature endpoint's Set-Cookie values into cookie
pairs, send the metadata request with Accept and X-Unity-Version, and use the
cookie for CDN downloads. No account registration or user authentication was
used. Signature, game-version metadata, index and all three selected bundles
were downloaded successfully. The two fixture closures share `mysekai/shader`;
their total advertised download size is 4,962,943 bytes. Raw downloads and the
large asset index remain in the separate local probe directory.

Export uses `unity-rs==0.5.3`, with Unity version `2022.3.21f1`. The asset-bundle
container identifies the exact `.prefab` root; this avoids the duplicate source
FBX hierarchy in each bundle. Export includes the complete selected hierarchy,
not the first mesh. Both texture exports report zero skipped references.

| Fixture | Main triangles | Native bounds, X/Y/Z | Main texture |
| --- | ---: | --- | --- |
| Table 7 | 174 | 0.4700 / 0.3500 / 0.4700 | 256 x 256 |
| Lamp 15 | 448 | 0.2086 / 0.3051 / 0.2086 | 256 x 256 |

Both have centered X/Z pivots at ground Y=0. The table top agrees with the
metadata support height 0.35. UVs and normals survive export and parsing. The
lamp's exported emission-mask texture is retained for evidence but not used by
this initial material adapter. Native `mdl_shadow` meshes are hidden because
their Unity shader pass is not represented by ordinary Three materials; the
prototype uses its own dynamic shadows instead.

### Remaining appearance issue

The textured browser result was compared with the public table/lamp thumbnails.
Silhouettes are recognizable, but the table's star pattern and front edge do not
map correctly; the lamp shade also needs appearance calibration. This is **not
a faithful final render**. Flipping the texture vertically or horizontally did
not fix the pair and those experimental changes were removed.

For the table, a second reader (UnityPy) agrees with native vertex positions,
normals, UV0 values and triangle indices to float precision. Parsed Three UVs
also match the source vertices. Material `_MainTex` has scale 1 and offset 0;
the mesh has no secondary UV channel or additional vertex stream. The cause of
the appearance mismatch is still unresolved. The next investigation should
trace the game's actual runtime material/mesh setup, rather than assuming that
successful FBX export implies visual fidelity. Custom shader settings and
vertex markers are present, but have not been proven to cause the mismatch.

The material follow-up is recorded in `assets/material-audit.json`: the table
has no active overlay, vertex colour blending, secondary texture or UV offset.
Phase 1 decoded the exact GLES Base-pass variant (blob 42, matching both material
keywords) from Unity 2022's `m_PlayerSubPrograms`. It directly samples UV0 plus
the material's zero offsets; `_MainTex_ST` and vertex blending are unused. The
earlier diagnostic exporter skipped those player programs, so its output did
not establish absence of readable shader source. See
`assets/evidence-shader-phase1.json` for the matched source and provenance.
Ordered native triangle-corner positions, normals and UVs also match the
production FBX parse for both models, recorded in
`assets/evidence-corner-phase1.json`. No further texture flips were applied.
The lamp's emission flags are enabled but its static emission colour is black;
a guessed emissive tint would not establish runtime fidelity. A same-revision
game reference and runtime texture/mesh/material state are still needed to
explain the base-texture discrepancy and certify the declared lamp appearance.

Phase 1's `assets/evidence-phase1.json` adds representative support masks:
desk 235 has one enabled cell in a 3×4 mask, and round table 271 disables the
corners of its 4×4 mask. These are evidence cases, not supported release fixtures.
Mask orientation/rotation, overhang, eligibility, horizontal units, height limits
and road/fence alignment remain open. Rectangular prototype containment must
not be generalized to these masks.

The October 9 native representative capture pins desk 235 and round table 271's
public support fields to Android asset revision `7.0.0.20`: both match exactly.
Road 111 and fence 116 native bundles have no `fixture_metadata` asset, explaining
their derived public metadata 404s in this revision. Road uses four quadrant
cells with connection shader inputs; fence has pole/wing connection variants,
including inactive branches that must not all be exported as visible geometry.
Source hashes and selected roots are retained in `assets/evidence-phase1.json`;
raw type trees, bounds and reproducible probes are under
`D:/Personal/.mysekai-model-probe-20261008/phase1-representative-20261009*`.
This establishes native source facts, not runtime connection semantics or new
verified production coverage. Same-revision game/runtime evidence remains missing.

`extract_models.py` writes the selected static prefab FBX plus textures and
`assets/provenance.json` with source hashes and prefab identity. It normalizes
the native ASCII writer's indentation and inline braces for Three's ASCII
reader. A short comment prevents a false negative in the reader's format
heuristic. No vertex, UV, normal, index or transform values are changed. The
binary writer was also tested, but the resulting Three geometry lacked UV and
normal attributes, so it is not used here.

The main application's Phase 3 library now contains 1,409 approximate native
fixtures across 1,392 roots in `public/spatial-assets`, including byte-identical
table/lamp exports. Five source roots are absent from the pinned index. The
user accepted the static appearance for planning on October 9 and deferred
exact shader/lighting differences. This prototype retains its selected palette
and historical comparison evidence; its other fixtures remain schematic.
`src/data/spatialAssets.json` records production provenance and separate geometry,
appearance and rule statuses. The shared exporter in
`scripts/spatial-assets/extract_selected.py` owns the export algorithm; this
directory's command remains a wrapper retaining the prototype destination.
It checks declared root/dependency hashes, exact prefab identity and model/
texture output hashes before writing. See `scripts/spatial-assets/README.md`.

The offline road/fence follow-up is recorded in
`assets/evidence-road-fence-phase3.json`. Road 111's statically matched GLES
program uses world X/Z and runtime road scale for RGB, and UV0 for alpha;
connection inputs affect procedural shadows. A plain UV0 base-colour adapter
does not reproduce this mapping. Fence 116's selected serialized active state
contains exactly left pole, default long wing and right pole; inactive branches
remain excluded. Its nearest readable shader candidate is diagnostic only:
effective keyword/program selection remains unresolved. Two referenced textures
round-trip to native RGBA without flips. Runtime globals, neighbor assignments,
matching game renders and irregular-mask placement outcomes are still missing;
both families now have approximate static production geometry; connection
behavior and placement-rule certification remain open.

To reproduce these two outputs from the acquired local bundles:

```powershell
uv run --with unity-rs==0.5.3 prototypes/spatial/extract_models.py `
  --bundle-dir D:\Personal\.mysekai-model-probe-20261008\bundles
```

The browser loads the small FBX files and explicit sRGB base-colour textures,
then caches and clones the prefab hierarchy. No conversion service or Blender
installation is required. GLB remains a suitable later packaging step, but it is
not needed to prove these two textured fixtures in the browser.

Sources for the acquisition/export contract:

- [Maintained metadata headers](https://github.com/Sekai-World/sekai-assets-updater/blob/020ab883c88683d896a17bb05268a6f8380a529c/updater/net/http.py#L47)
- [Normalized signature cookies](https://github.com/Sekai-World/sekai-assets-updater/blob/020ab883c88683d896a17bb05268a6f8380a529c/updater/net/cookies.py#L26)
- [Native scene and texture export adapter](https://github.com/Sekai-World/sekai-assets-updater/blob/020ab883c88683d896a17bb05268a6f8380a529c/updater/unity_rs_adapter.py#L789)
