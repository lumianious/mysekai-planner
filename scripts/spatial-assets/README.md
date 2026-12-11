# MySEKAI spatial asset library

`src/data/spatialAssets.json` covers the 1,493 outdoor catalogue rows. It keeps
the original per-model provenance for unchanged 7.0.0.20 exports and adds the
authenticated 7.1.0.110 native GLB exports for all 79 catalogue additions,
fixed houses 1 and 136, gate 900002, the alternate-path model 445, seven fence
assets, and 26 road assets. Gate 900002 is already one of the 1,493 catalogue
rows; houses 1 and 136 are distinct fixed system styles. The four remaining
model exceptions are 432, 433, 434 and 437. The checked-in source index and tree inventory contain the
exact .110 paths and SHA-256 digests.

The new GLB exports use Blender 4.5.3 LTS and the production Three.js FBXLoader.
The browser check reports geometry/material/UV parity separately from runtime
load validity, and retains node, texture, bounds and source-index mappings in
`docs/research/issue-4-native-assets-provenance.json`. It preserves original
source material indices, texture/image URI mappings, inactive-node names,
source GLB hashes, output FBX hashes and thumbnail member hashes. Appearance is
approximate; placement, rotation and stacking remain provisional. The editor
renderer applies the pinned road atlas and fence variant rules described in
`docs/research/issue-3-7.1.1-ground-truth.md`.

## Rebuild the pinned .110 native sources

The source path is offline after acquisition. `fetch_issue4_native_assets.py`
downloads and verifies all 116 fixture model manifests, 170 thumbnail
manifests, their model/texture/thumbnail members, and every SHA-256 against the
checked-in source index. It accepts an external cache directory so generated
source files do not enter the repository.

```powershell
$cache = Join-Path $env:TEMP 'mysekai-issue4-native'
$converted = Join-Path $cache 'converted'
$jobs = Join-Path $cache 'jobs.json'
$report = Join-Path $cache 'qualification.json'
python scripts/spatial-assets/fetch_issue4_native_assets.py --output $cache
python scripts/spatial-assets/prepare_issue4_native_conversion.py `
  --cache $cache --output $converted --jobs $jobs
```

Use the official portable Blender 4.5.3 Windows x64 ZIP. Its published and
local archive SHA-256 is
`6b657c8bdd3a7b65b07b9e1ae17eb4be7dd4aa23121da7f3d3354fc2551330a7`.
No machine-wide installation is required.

```powershell
$env:PYTHONHASHSEED = '0'
$blender = 'C:\tools\blender-4.5.3-windows-x64\blender.exe'
& $blender -b -t 2 -noaudio --factory-startup --python-use-system-env `
  --python-exit-code 1 -P scripts/spatial-assets/convert_native_glb.py -- $jobs
if ($LASTEXITCODE) { throw 'Native GLB conversion failed' }
python scripts/spatial-assets/check_native_glb_fbx.py $jobs $report `
  --three C:\path\to\mysekai-planner\node_modules\three `
  --runtime-acceptance --write-exports
```

The browser check uses headless Microsoft Edge and the project's pinned Three.js
0.186.1. It loads the canonical source with GLTFLoader and the converted output
with FBXLoader, checks referenced external images and all source node names,
records full and default-visible triangle/material/UV comparisons, and measures
visible bounds and mesh count. Any strict triangle differences stay visible in
the report and are retained in provenance; they are not relabeled as parity.
`--runtime-acceptance` selects the #4 gate: successful FBXLoader loads, resolved
texture references, source nodes, finite visible bounds, and model/texture file
sizes below 90 MB. `passed` continues to mean exact full and default-visible
triangle/material/UV parity. The pinned conversion's runtime and strict parity
counts are recorded in the generated qualification and provenance files.
Fixture 1790 omits 64
coincident duplicate source faces; fixtures 1924–1926 each omit one
near-degenerate source face. Their measured differences are retained in the
provenance receipt.

The full published-library check follows `src/spatial/gameModels.ts`: it loads
each FBX, resolves each exported material texture by an imported texture's
basename or loads the declared PNG from the asset folder, verifies the decoded
image, and checks that the named material receives that texture. This covers
legacy models whose FBX has geometry and material names while the production
loader attaches texture images from the JSON manifest.

## Rebuild the daytime material projection

`enrich_daytime_native_materials.py` reads every available model from the
hash-pinned `.110` tree inventory and joins its Unity material extras to the
retained spatial export by fixture ID and exact material name. Shared GLB paths
are processed once. For `_MainTex` and `_EmissionMaskTex`, it compares the
canonical manifest SHA-256 with the retained legacy texture hash. Legacy image
bytes remain unchanged; mismatches and unmatched properties are recorded per
material in `docs/research/daytime-material-coverage.json`. The runtime
projection omits shader defaults and redundant base-texture references while
keeping non-default color, opacity, alpha, blend, UV, emission, and shading
fields. Unity base colors stay linear; albedo maps load as sRGB and emission
masks as linear data. Picker emission uses its authored color and intensity;
mask emission uses the authored mask and UV set.

The preview reads the serialized `.110` SUNNY and home-site angle values, but
does not claim to recover a historical active GPU preset. The `.65` edge
threshold, `.04` edge smoothness and default `.12` emission gain are preview
choices. Lamp 15 uses a gain of `1.5` on its authored emission mask to match the
white crown and pale lavender lower shade in the December 2 home-site capture.
The historical emission attachment composite and active global edge values are
unknown.

Keep the source cache outside the repository. The existing #4 cache can seed
its overlapping models; all other manifests and GLBs are fetched and checked
against the pinned tree sizes and each manifest's member hashes:

```powershell
$cache = Join-Path $env:TEMP 'mysekai-daytime-native'
$bulk = 'C:\Users\lumian_local\.codex\worktrees\mysekai-v1-integration\asset-inputs\issue4-bulk'
python scripts/spatial-assets/enrich_daytime_native_materials.py `
  --cache $cache --seed-index (Join-Path $bulk 'index.json') --seed-cache $bulk --fetch
python scripts/spatial-assets/enrich_daytime_native_materials.py `
  --cache $cache --seed-index (Join-Path $bulk 'index.json') --seed-cache $bulk --write
```

The first command acquires source files only. The second verifies the cached
models again, prints coverage counts, and writes compact runtime material
fields plus the per-material exception report.

## Publish verified outputs

After conversion, run the publisher with the same external paths:

```powershell
python scripts/spatial-assets/publish_issue4_native_assets.py `
  --cache $cache --converted $converted --jobs $jobs --qualification $report
```

The publisher authenticates the source and conversion digests before writing
`public/spatial-assets`, the local thumbnail set, both runtime manifests and the
provenance receipt. It runs the existing manifest file/hash/reference/bounds
validator before and after publication, preserves four explicit unavailable
model statuses, verifies both fixed house models and the gate, and rejects any
output file at or above 90 MB.

`build_library.py` and `extract_selected.py` reproduce the earlier .7.0.0.20
UnityFS capture from its local bundle cache. They are not the .110 source path;
use the native GLB workflow above for current catalogue publication. The older
builder's `source` record in `spatialAssets.json` remains the provenance for
unchanged geometry.
