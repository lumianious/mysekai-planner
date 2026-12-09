# MySEKAI spatial asset library

`src/data/spatialAssets.json` maps all 1,414 pinned outdoor non-system fixture
IDs to the native prefab exports in `public/spatial-assets/<assetbundleName>/`.
The current pinned capture contains 1,392 unique indexed roots; five additional
fixture roots are absent from that pinned index and remain explicit
`missing-source` entries. Aliases share one output directory and runtime key.

The output retains the exact prefab hierarchy and material references. Each
record includes the source bundle/dependency SHA-256 values, model and texture
hashes, `_MainTex` bindings, basic alpha/color settings, hidden name paths for
inactive or shadow/effect-only nodes, and finite prefab bounds. Five assets
whose source bundles contain malformed animation metadata use the same exact
material Texture2D references with the existing Pillow encoder; their selected
static prefabs still export successfully. Empty skin-cluster arrays are
serialized as a zero-weight vertex-0 sentinel so Three.js's FBXLoader can parse
the otherwise unchanged static/skinned geometry.

All assets use static native geometry and approximate material handling.
Appearance is accepted for catalogue use; shader/lighting differences are
improvement items. Placement, rotation, stacking, collision, road connections,
and fence variant rules remain provisional.

## Rebuild from the pinned local cache

The default command is offline. It verifies the pinned asset index and cached
UnityFS bundle headers, converts each unique indexed root, resumes from the
checkpoint outside the repository, and writes the runtime manifest and compact
provenance file. It requires `unity-rs==0.5.3`; Pillow is used only for the
five animation-metadata fallbacks.

```powershell
$py = 'D:\Personal\.mysekai-model-probe-20261008\.venv\Scripts\python.exe'
& $py scripts/spatial-assets/build_library.py
```

To fetch missing members of the same pinned dependency closure, pass
`--download`. This uses the pinned `versions.json`, `game-version.json`, and
`asset-index.json`, requests a temporary CDN signature, and downloads at most
six bundles concurrently. It does not refresh the master data, versions, asset
index, or account state. The downloaded decoded bundles are checked against
their UnityFS declared stored size; the index's `fileSize` is retained as an
estimate because some entries differ slightly.

```powershell
& $py scripts/spatial-assets/build_library.py --download
```

## Reproduce selected exports offline

The selected extractor accepts any successful fixture ID declared in the
manifest, verifies the root and transitive dependency hashes, then writes the
same export paths under `public/spatial-assets` by default.

```powershell
& $py scripts/spatial-assets/extract_selected.py --fixture-id 7 --fixture-id 15
```

Use `--output <directory>` to write into a separate verification location. The
conversion checkpoint and acquisition logs live under
`D:\Personal\.mysekai-model-probe-20261008`; full type trees are not shipped
with the web library.
