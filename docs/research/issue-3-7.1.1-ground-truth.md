# Issue #3: JP MySEKAI ground-truth contracts

## Scope and evidence levels

This report records observed JP references, exact-build placement and connection behavior, and revisioned asset/material evidence for the planner. Investigation was offline/read-only; no game input or scene change was made.

Keep these evidence levels separate:

1. **Client behavior:** statically traced from the JP 7.1.1 (300132) ARM64 executable and its matching IL2CPP metadata.
2. **Immutable asset release:** public canonical JP 7.1.0.100 exports, tied to an immutable release record and byte digests. The release is temporally consistent with the December 2–3 captures, but there is no per-frame loaded-bundle receipt.
3. **Current environment snapshots:** two raw SUNNY settings documents served by the JP asset bucket on December 9, 2026. Their S3 `VersionId` is `null`; the snapshots are not immutably bound to either .100 or .110.
4. **Reference frames:** original screenshots and session preflight identify the client build and visible scene. They do not identify loaded asset revision, selected SUNNY object, active phenomenon ID, or effective GPU values.

No value below should be treated as a live session value unless the evidence explicitly says so.

## Reference frames

The originals remain at the listed local paths. All are 1280×720 PNGs; the hashes identify the captured bytes.

| Frame | Visible evidence | SHA-256 |
| --- | --- | --- |
| `D:\Personal\automysekai\local\probes\mumu0-20261202-225126\entered-hw.png` | Home site with blue star table, pale white/lavender lamp shade, green-roof house, grass, parasol, streetlights, road and fence. At original size, inspect x=585–687, y=445–590 for the lamp/table. | `4906441e1cb64499ded65733c50b8499c845f1bd6cd4bc4199e00f1a1785b8b4` |
| `D:\Personal\automysekai\local\implementation\choose-beach.png` | Lower home camera angle; blue sky, background foliage, house siding/roof and canopy. | `67dfcf0f273a3a8a32da5259b611c23eb2c0ce0738e86eca1c4d6f5d9feeae35` |
| `D:\Personal\automysekai\local\probes\mumu0-20261202-225126\grassland-start.png` | Grassland terrain, bushes, canopy and shade. Sibling `grassland-start.json` records site 5, yaw 90.3384°, pitch 32°. | `b0b3306b0ba4469a394ca5db731f01f3c22ba1d258842654bb290a4ab799e6c5` |

The December 2 `preflight.txt` (SHA-256 `1b837eded4471b81ec1ddc513078f8a84e411b9096f5f968362c85fd2277ff62`) records `com.sega.pjsekai`, version 7.1.1 (300132), Android 15, MuMu index 3, serial `127.0.0.1:16480`. The December 3 validation independently records the same build. These establish client version for the capture session, not its loaded asset bundle or active settings.

## Build and release identity

The exact local client evidence is under `D:\Personal\autosk\local\game-inspection\pjsekai-20261130-711`:

| Artifact | Identity |
| --- | --- |
| Package | `com.sega.pjsekai`, 7.1.1 / 300132, `arm64-v8a` |
| `libil2cpp.so` | 199,530,672 bytes; SHA-256 `28d73853f0004b7969ca99248032a6d4136ab8dee9c76533d4a00ac19ef3c178`; ELF build ID `5f5f90b697a816c34fd164709233ecf2ec96573d` |
| Raw `global-metadata.dat` | 28,320,248 bytes; SHA-256 `74b2d70840c840379d517abb07cb52a1dc2337d561686680462a63cff4a325eb` |
| Decoded metadata | 28,320,248 bytes; SHA-256 `a06cc4afe49f67d98552e9569e60d615ee594e57f41a280fa92aca8e734d7864` |

The immutable [JP release record](https://github.com/Team-Haruki/haruki-sekai-master/blob/3861d5f8abec7399ed41d21b23692d9ec8a1bba8/versions/current_version.json) binds app 7.1.1 to assets 7.1.0.100, asset UUID `031ee347-8f39-4d65-91c1-00a91ad08f1d`, data 7.1.0.103 and master commit `3861d5f8abec7399ed41d21b23692d9ec8a1bba8` (November 30). The next published JP master is December 8 and reports .110. The December 2–3 frames predate that .110 master, which makes .100 temporally consistent but does not prove that the device loaded it.

The pinned [immutable .100 canonical archive](https://storage.pjsk.moe/history/jp/canonical) identifies revision `7.1.0.100-031ee347-8f39-4d65-91c1-00a91ad08f1d-3861d5f8abec`, canonical revision SHA-256 `18d31ca95555c5bb25da1168aaba8cbaba155643e2213e2b877af2b56a871c6c`. The focused [67-entry inventory](./mysekai-jp-7.1.0.100-asset-inventory.json) preserves source paths, manifest/member hashes and the receipt hash. It covers client config, runtime fixture areas/attach points/catalogue, fixture metadata/models, seven shader programs, site models and three textures. It is an inventory of this focused MySEKAI extraction, not a complete game asset index or a device cache receipt.

The [support receipt](./mysekai-jp-7.1.0.100-support-receipt.json) holds nine reproducible fixture fingerprints. The canonical `fixture_metadata.json` projection publishes support matrices but omits the scalar Unity `stackHeight`. The receipt authenticates the full serialized Unity objects against their immutable .100 manifest fingerprints using MonoScript SHA-256 `140e13a365faac727afc05d831ad6881d37d123e7603091c3c450d8044ba5e6b`. Nine of nine fingerprints were independently reproduced from the retained inputs.

### Refreshed catalogue roots and thumbnails

The focused 67-entry runtime/shader/scene inventory above is separate from the catalogue-refresh receipt. The [refresh inventory](./mysekai-jp-7.1.0.100-catalogue-refresh-inventory.json), SHA-256 `f254159e8dc58d77167ac88d179079060cf41f3f68c82e39280127ebcb5034ee`, compares the planner's 1,686-row snapshot with the 1,781-row .100 master at commit `3861d5f8abec7399ed41d21b23692d9ec8a1bba8`. Its addition filter excludes `mysekaiSettableSiteType == "room"` and `mysekaiFixtureType == "system"`; it yields 1,493 outdoor, non-system rows, 79 additions and targeted existing IDs 1 and 900002. For all 81 candidate IDs, the immutable .100 canonical root returned HTTP 200 for each source triplet:

| Source family | Immutable .100 path pattern | Verified count and member type |
| --- | --- | --- |
| Authored fixture metadata | `mysekai/fixture/<bundle>/fixture_metadata.asset.json` | 81 JSON documents |
| Fixture prefab model | `mysekai/fixture/<bundle>/<bundle>.asset.json` | 81 GLB members |
| Catalogue thumbnail | `mysekai/thumbnail/fixture/<bundle>_1.asset.json` | 81 PNG members |

The current master-data refresh is a separate .110 snapshot. The [source index](./mysekai-jp-current-master-source-index.json), SHA-256 `c5ed86f0e007a26f0bdd8423391c468942e3d7f739e2b4d83b40ab1674a38144`, pins six files to `Sekai-World/sekai-master-db-diff` commit `100ea878981049c0666a165abd4400df36c5d664`, which reports app 7.1.1 and asset/data .110. It records source URL, digest and row count for `mysekaiFixtures` (1,781), `mysekaiMaterials` (100), `mysekaiBlueprints` (1,734), `mysekaiBlueprintMysekaiMaterialCosts` (4,831), `mysekaiFixtureMainGenres` (33) and `mysekaiFixtureSubGenres` (37). These master files are not evidence that .110 assets were loaded in the December 2–3 frames.

The parallel .110 canonical-tree handoff identifies the immutable base `https://storage.pjsk.moe/jp@7.1.0.110-337ea503-35a7-40fb-905b-cd06b48359b7-0610097bb5bc/`, revision digest `a0581667198e822bcac4746ae83378e6b2edaf4c012a036fa9081fe49d3acb6d`, and local packed tree `%TEMP%\mysekai-i3-trees-jp-canonical.gz`. The checked-in [#4 tree inventory](../../scripts/spatial-assets/source-data/issue4-native-tree-inventory.json), SHA-256 `549c712d470c02daafee75dd6292f83956c7f89398a0d39b1289f7b2c4596b22`, covers 1,493 outdoor non-system catalogue rows plus fixed houses 1 and 136. Gate 900002 is included in the catalogue count. The [native source index](../../scripts/spatial-assets/source-data/issue4-native-source-index.json), SHA-256 `bf0bb5dc4f9c1e471b51f3d47f65679a1c4a7d52b051bbbc772d848a7af3a44a`, pins 116 model records, including the 79 additions, fixed houses 1 and 136, gate 900002, 26 roads and seven fences. All source manifests and members are hash-checked by the [rebuild workflow](../../scripts/spatial-assets/README.md). The [conversion provenance](./issue-4-native-assets-provenance.json) preserves per-model source/output digests, material/node/image mappings and browser-loader results. The separate [full-library FBXLoader report](./issue-4-fbxloader-check.json) passed for 1,474 unique model files across 1,491 exported runtime rows, with all 2,175 declared material-texture bindings loaded and assigned and a largest individual model/texture of 389,784 bytes. Fixture 445 uses the `mysekai/custom_fixture_attach` model (manifest SHA-256 `dd3c7524fe03c37c48921dd7e31e0101228fe5e0591923fe073e52a4230799a1`; GLB SHA-256 `48d544d7734e616f6a821e71c621f8c4d1712e3aab838d890970e368e5482ac5`). IDs 432, 433, 434 and 437 remain without exact-name models in that canonical tree. These exports establish pinned source and conversion evidence; they do not show which asset revision was loaded in the December 2–3 frames.

The exact extraction roots are therefore distinct: runtime site/attach/catalogue definitions use `mysekai-runtime/`; fixture data and prefab manifests use `mysekai/fixture/`; catalogue images use `mysekai/thumbnail/fixture/`; client and native behavior are from the local 7.1.1 APK extraction. The inventory records manifests and image/model member hashes, not just successful URL probes.

## Placement and stacking contract

The following methods were resolved from the exact-build metadata token to the relocated code-generation method-pointer table, then disassembled from the hashed ELF above. Addresses are ELF virtual addresses from that mapping.

| Method | Metadata token | ELF VA |
| --- | --- | --- |
| `FixtureModel.CreateStackEnableData` | `0x06016d9e` | `0x589416c` |
| `SiteLayoutUtility.CanPutFloor` (overloads) | `0x06016323` / `0x06016328` | `0x57c3c74` / `0x57c5b04` |
| `SiteLayoutUtility.CanPutFloorGridSize` | `0x06016324` | `0x57c473c` |
| `SiteLayoutUtility.CanPutFloorAddUsingBoundList` | `0x06016325` | `0x57c4d10` |
| `SiteLayoutUtility.CanPutStackedFixture` | `0x06016326` | `0x57c52dc` |
| `SiteLayoutUtility.CanPutOnBaseFixture` | `0x06016329` | `0x57c5c10` |
| `SiteLayoutUtility.ValidateBasicPlacementConditions` | `0x0601632a` | `0x57c61bc` |
| `SiteLayoutUtility.ValidateStackingAndSpace` | `0x0601632c` | `0x57c6314` |
| `SiteLayoutUtility.CanStack` | `0x06016333` | `0x57c6464` |
| `SiteLayoutUtility.HasStackedFixtureCrossingMultipleBaseFixtures` | `0x06016334` | `0x57c70d8` |
| `SiteLayoutUtility.IsStackedFixtureOutsideOfBase` | `0x06016335` | `0x57c7574` |
| `SiteLayoutUtility.CalculateRotatedPosition` | `0x06016345` | `0x57c8928` |
| `SiteLayoutUtility.AdjustRotatePosition` | `0x06016346` | `0x57c8a7c` |
| `MysekaiFixtureUtility.AdjustStackPosition` | `0x06015fa7` / `0x06015fa8` | `0x5774ffc` / `0x57750c8` |
| `FixtureController.get_StackHeight` | `0x06016bd9` | `0x5875770` |
| `FixtureController.AdjustStackPosition` | `0x06016c06` | `0x587963c` |
| `FixtureModel.get_StackHeight` | `0x06016d7a` | `0x5893020` |
| `FixtureModel.GetFieldPosition` | `0x06016d9c` | `0x5894850` |
| `FloorEditState.AdjustSelectTileHeight` | `0x0601679c` | `0x5825684` |

Verified behavior:

- `CreateStackEnableData` reads the authored 2D `stackEnables` mask, transforms cell positions for the fixture rotation, and emits support records only for enabled cells. The mask is per-cell support eligibility, not a scalar height.
- `CanStack` requires the underlying fixture to be in the base-fixture category and matches the requested packed tile position against its support records. `CanPutOnBaseFixture` runs basic placement checks, resolves the occupant at the site tile, then invokes stacking/space validation. A disabled or missing support cell cannot support a stacked placement through this path.
- Basic placement requires `IsPutTarget` and a valid site/grid placement. `CanPutFloorGridSize` checks the candidate footprint and site/rank unavailable zones; cells at vertical level `y >= 1` route through base-fixture placement. The general floor path also checks footprint bounds and occupied stacked fixtures. Plant and rug fixtures route through special placement methods.
- `MysekaiFixtureUtility.AdjustStackPosition` finds the fixture below and applies its `StackHeight` through `FixtureController.AdjustStackPosition` / `FixtureModel.GetFieldPosition`. The controller getter combines local vertical position with positive authored `StackHeight`, otherwise falling back to the fixture height. This is a per-fixture vertical placement offset, not a maximum stack limit.
- `AdjustSelectTileHeight` searches available vertical grid cells. The removal path calls `HasStackedFixtureCrossingMultipleBaseFixtures`, which uses `IsStackedFixtureOutsideOfBase`; a stacked fixture crossing multiple bases can prevent that base-removal action. This was not observed as a general insertion veto.

### Horizontal grid coordinates and rotation

`GridPosition` X/Z values are integer site-grid-cell coordinates: a delta of 1 selects the neighboring cell. They are not a universal Unity-meter scale. `FieldUtility.ConvertGridToField` converts the integer coordinates through the location's field-size/origin data; the conversion uses the site grid spacing with a 0.5 factor, so a metric position needs the applicable site/location data.

`FixtureModel.CreateStackEnableData` indexes the serialized mask as `stackEnables[row][column]`: the outer row index maps to Z, the inner column index maps to X. For `rows=R`, `columns=C`, it builds the centered candidate point from the fixture layout center:

```text
Qx = centerX + column - floor((C - 1) / 2)
Qz = centerZ + row    - floor((R - 1) / 2)
P  = FixtureLayoutData.GetSquareMin()
```

`SiteLayoutUtility.CalculateRotatedPosition` rotates the relative point `Q-P` and adds the pivot back. Direction codes are the exact 7.1.1 quarter-turns in X/Z:

| Direction | Rotate `(x,z)` to |
| --- | --- |
| 0 | `(x,z)` |
| 1 | `(z,-x)` |
| 2 | `(-x,-z)` |
| 3 | `(-z,x)` |

`SiteLayoutUtility.AdjustRotatePosition` then adds `(max(layoutGridSizeX,layoutGridSizeZ)-1, 0)` to the horizontal X/Z coordinate for directions 2 and 3; directions 0 and 1 add `(0,0)`. Thus the final native cell is `P + Rotate(Q-P,d) + A_d`. This is the support-cell path, not a claim that every gameplay position uses the same normalization.

For the authenticated desk mask `FFFF / FFTF / FFFF` (4 columns × 3 rows), its only enabled cell is row 1, column 2. Its centered candidate offset from the layout center is `(1,0)`; since `GetSquareMin` is center minus `(1,1)`, its relative input to rotation is `(2,1)`. Code-derived final offsets from pivot P are `(2,1)`, `(1,-2)`, `(1,-1)`, `(2,2)` for directions 0–3 respectively, after the direction 2/3 adjustment of `(3,0)`. These are integer cell coordinates derived from the native methods, not live placement captures.

Authenticated .100 examples, with grid sizes from fixture-area data and support masks from the full-object receipt:

| Fixture | Grid size (X×Z×height) | Authored `stackHeight` | Enabled support mask (rows) |
| --- | --- | ---: | --- |
| Miscellaneous table 7 | 2×2×2 | 0.35 | `TT / TT` |
| Lamp 15 | 1×1×2 | 0.00 | none |
| Desk 235 | 4×3×3 | 0.35 | `FFFF / FFTF / FFFF` |
| Round table 271 | 4×4×1 | 0.22 | `FTTF / TTTT / TTTT / FTTF` |
| Clear block 595 | 1×1×1 | 0.25 | `T` |
| Clear block 616 | 2×2×2 | 0.50 | `TT / TT` |
| Red, blue and white blocks | each 1×1×1 | 0.25 | each `T` |

`T` means an enabled cell; rows preserve source order. Placement bounds are therefore the fixture footprint/support data plus the particular site's grid and rank-unavailable zones. This evidence establishes no global numeric stack cap. A concrete maximum for a given site requires that site's `GridData` and relevant rank state.

## Road and fence behavior

Road/fence CPU logic is from the exact 7.1.1 ELF and metadata, not inferred from the screenshot. The mapped methods include `RoadView.UpdateView` (`0x06016f15`, VA `0x58c3b28`), `TileNeighbourData.CanConnect` (`0x06016f2d`, VA `0x58c4a50`), `RoadNativeArrayCache.CopyFromRoad` (`0x06016ed4`, VA `0x58beb40`), `FenceConnectData.UpdateConnectData` (`0x06016b26`, VA `0x586caf4`), `FenceConnectData.GetConnectTypeToPosition` (`0x06016b3c`, VA `0x586c1f0`) and `FenceController.Connect` (`0x06016b40`, VA `0x586dc08`).

### Road

- A road fixture footprint expands to four ground-level cells from its minimum grid coordinate: 0=`Left_Down (x,z)`, 1=`Left_Up (x,z+1)`, 2=`Right_Down (x+1,z)`, 3=`Right_Up (x+1,z+1)`. Its own cells participate in the neighborhood, so one isolated road fixture still has internal connections.
- Eight neighbors are read in `L,R,U,D,LU,RU,LD,RD` order, with `L=x−1`, `R=x+1`, `U=z+1`, `D=z−1`. A neighboring road connects when a joint UID resolves to a fixture with the same master fixture ID as the center road. A different fixture ID disconnects even if it shares a mesh; color does not enter this ID comparison, though color is separately passed to registration/rendering.
- Per cell, the renderer writes the four-float connection vector in `(R,L,U,D)` order. The four material slots choose atlas neighbors and disable alpha clip as follows:

| Slot | Atlas A | Atlas B | Alpha clip disabled iff |
| --- | --- | --- | --- |
| 0 | D | R | R, D and RD |
| 1 | L | D | L, D and LD |
| 2 | R | U | R, U and RU |
| 3 | U | L | L, U and LU |

  Each slot tiles at `(0.5,0.5)`; UV offset is `(0,0)`, `(0,0.5)`, `(0.5,0.5)`, `(0.5,0)` for A/B states `00`, `10`, `01`, `11` respectively. The exact branch is asset evidence below; native code also writes per-renderer connection and clip state.

### Fence

- Each fence probe resets to empty and checks the first joint UID on its tile, resolving it in the fence list. It connects when that fixture has the same master fixture ID as the center; color is not compared. The order matters if a joint list has overlapping occupants. A separate `IsSameMysekaiUid` test checks full joint-list intersection for two probes.
- The eight local probe keys are `UP_RIGHT, UP_LEFT, RIGHT_UP, RIGHT_DOWN, DOWN_RIGHT, DOWN_LEFT, LEFT_UP, LEFT_DOWN`; coordinates are based on inclusive layout min `(x0,z0)` and max `(x1,z1)`, at the minimum layout height. Direction rotates the probe order:

| Probe key | Native position `(X,Y,Z)` |
| --- | --- |
| `UP_RIGHT (UR)` | `(x1, minY, z1+1)` |
| `UP_LEFT (UL)` | `(x1-1, minY, z1+1)` |
| `RIGHT_UP (RU)` | `(x1+1, minY, z1)` |
| `RIGHT_DOWN (RD)` | `(x1+1, minY, z1-1)` |
| `DOWN_RIGHT (DR)` | `(x0+1, minY, z0-1)` |
| `DOWN_LEFT (DL)` | `(x0, minY, z0-1)` |
| `LEFT_UP (LU)` | `(x0-1, minY, z0+1)` |
| `LEFT_DOWN (LD)` | `(x0-1, minY, z0)` |

  `x0,z0` and `x1,z1` are the inclusive footprint minimum and maximum; `minY` is the layout minimum height. All positions are integer grid cells.

| Center direction | Probe order 0–7 |
| --- | --- |
| 0 | UR, UL, RU, RD, DR, DL, LU, LD |
| 1 | RD, RU, DR, DL, LD, LU, UR, UL |
| 2 | DL, DR, LD, LU, UL, UR, RD, RU |
| 3 | LU, LD, UL, UR, RU, RD, DL, DR |

- Let `E(i)` mean probe i is occupied, `P(i)` mean parallel to the center, and `S(i,j)` mean the two probes share a joint UID. The directional and corner connections follow these exact predicates:

| Connection | Predicate |
| --- | --- |
| R | `E2 && E3 && (S(2,3) || !P2 || !P3)` |
| L | `E6 && E7 && (S(6,7) || !P6 || !P7)` |
| U | `E1 && E0 && (S(1,0) || P1 || P0)` |
| D | `E5 && E4 && (S(5,4) || P5 || P4)` |
| RU | `E0 && E2 && E3 && !S(1,0) && !P2` |
| LU | `E1 && E6 && E7 && !S(1,0)` |
| RD | `E4 && E3 && E2 && !S(5,4)` |
| LD | `E5 && E7 && E6 && !S(5,4) && !P7` |

- `FenceController.Connect` first hides managed pole/wing objects, then activates the enum-selected variants. The retained iron-fence model has 22 nodes: root, three geometry nodes, and 18 connection variants. An isolated fence shows the center pole. The variant conditions are:

| Pole variant | Show when | Wing variant | Show when |
| --- | --- | --- | --- |
| `center` | `!(R && L) || (U xor D)` | `default` | `!C` |
| `center_up` | U | `short_center_up` | U |
| `center_down` | D | `short_center_down` | D |
| `right` | R and direction in {2,3} | `short_right` | `R && (U || D || !L)` |
| `left` | L and direction in {0,1} | `short_left` | `L && (U || D || !R)` |
| `right_up` | RU | `short_right_up` | RU |
| `right_down` | RD | `short_right_down` | RD |
| `left_up` | LU | `short_left_up` | LU |
| `left_down` | LD | `short_left_down` | LD |

Here `C = !(R && L) || (U xor D)` is the center-pole visibility condition; the default wing is shown when `!C`. No historical frame includes a captured fixture UID or active submesh, so these are native selection rules, not screenshot-specific assertions.

### Planner fence projection

The editor stores each `PlacedEdge` as an undirected horizontal span from `(x,z)` to `(x+1,z)` or a vertical span from `(x,z)` to `(x,z+1)`. The renderer derives a deterministic adapter from this graph; it does not reconstruct the native game's original 2×2 layout or fixture UID order. Isolated, straight, and cross vertices keep the existing vertex-centered assembly. At a same-style elbow it chooses the horizontal incident half-edge; at a T it chooses the unique incident direction whose opposite is absent. One return assembly is placed at the chosen edge's midpoint, with its authored X axis aligned to that stem. It selects the measured `short_left` or `short_right` from the midpoint to the junction, the matching side pole, and the matching `short_{left|right}_{up|down}` plus corner pole for each perpendicular half-span. The vertex-centered assembly at the junction is suppressed; adjoining endpoint assemblies supply the other half-spans. Directional wings and poles are fitted using the FBX root's measured axes and authored endpoints. Return assemblies belong to the chosen incoming edge for hit ownership. Pole variants are deduplicated at exact half-grid world positions, with fixture ID, owner edge ID, and assembly key as stable tie-breakers. Different fixture IDs retain separate connection state and edge targets.

## Revision-pinned material and shader inputs

The 7.1.1 client metadata defines the input schema: `LightSettingsData` has `phenomenaDirectionalLightColor`, `phenomenaShadeColor`, `angleXZ`, `angleY`, `_homeSiteLightAngleData`, two drop-shadow colors and `dropShadowEdgeSmoothness`; `OverrideLightAngleData` has `_isActive`, `_angleXZ`, `_angleY`. `MysekaiObjectShadeSettings` defines edge threshold/smoothness and shadow-mask controls. The emission enums are `None/Bright/Dark` and override `NoOverride/ForceEnable/ForceDisable`. These type/enum definitions are pinned to decoded metadata SHA-256 `a06cc4afe49f67d98552e9569e60d615ee594e57f41a280fa92aca8e734d7864`; they establish available controls, not the selected capture values.

The following material and compiled shader behavior is independently pinned to the immutable .100 asset archive. Manifest path IDs/member hashes are in the source receipts and linked from the [immutable base](https://storage.pjsk.moe/jp@7.1.0.100-031ee347-8f39-4d65-91c1-00a91ad08f1d-3861d5f8abec/).

- **Table/lamp toon pass:** the authored base material uses render queue 2065, SrcBlend 1, DstBlend 0, Cull 2, ZTest 4, ZWrite 1 and `_UseAlphaClip=0`. The valid saved local keywords are `_DISABLE_DITHER` and `_RECEIVE_SHADOWS_OFF`; they match the .100 `Mysekai/Fixture/Basic` Base program 14, sources 18/19. Runtime global keywords could select another variant.
- **Toon inputs:** source 19 computes `d=(dot(_GlobalDirectionalLightVector, normalizedNormal)+1)/2`, then `shade=clamp((T+S-d)/(2*S),0,1)` for nonzero `S`, with `T=_GlobalEdgeThreshold`, `S=_GlobalEdgeSmoothness`. It mixes base RGB with base multiplied by `_GlobalPhenomenaDirectionalLightColor.rgb` using that color's alpha, then mixes with `_GlobalPhenomenaShadeColor.rgb` by shade. This path has no cubic `smoothstep`. Authored material values do not supply the active global thresholds or direction.
- **Lamp emission:** source 19 reads the lamp's `_EmissionMaskTex` at UV0 (`_UseEmissionColorPicker=0`, `_EmissionUVSelection=0`). Emission type 1 gates on Bright, 2 on Dark; override 1 forces on and 2 forces off. Lamp metadata enables both emission flags and has an emission mask with no override; table flags are both off and no mask is bound. The current frame's emission gate, resulting intensity and downstream compositing are unmeasured.
- **Grass cutout:** home field grass uses `Mysekai/Site/FieldObject`, queue 2040, `_UseAlphaClip=1`, `_AlphaClip=.5`; Base fragment discards MainTex alpha `< .5` (alpha exactly .5 passes), followed by a screen-dither discard.
- **Clear support blocks:** .100 specimens 595 and 616 use `Mysekai/Fixture/TransparentBlock`, queue 3020, fixed `SrcAlpha`/`OneMinusSrcAlpha` blend factors, back-face cull, LessEqual depth test and depth writes off. The base fragment scales alpha by `_TransparentBlockFixtureFaceOpacity`; this active global is unknown. Neither clear block appears in the selected reference frames.
- **Road shader:** .100 source `mysekai/shader/mysekai-fixture-road`, shader asset path ID `-3055064985504258232`, member SHA-256 `e96d30f212f27f5318e90bdd2fc23ffa173a4d4e09d5f24ca50c6be22d3279c0`. It clips when `_UseAlphaClip > .5` and alpha `< .5`. Its lit path tests world XZ relative to renderer translation, scaled by 8, against direction uniforms with strict `> .5` tests to select signed edge attenuation. Static saved direction floats are zero; native renderer state may overwrite them.

These source and material facts provide pinned inputs and rules. They do not prove that a particular frame loaded the .100 bundle or which runtime pass/global values were effective.

## Two current JP SUNNY settings snapshots

On December 9, 2026, the JP Sekai Viewer bucket served the following complete serialized objects. Both had `VersionId: null` and one listed current object version. The current [JP versions record](https://github.com/Sekai-World/sekai-master-db-diff/blob/100ea878981049c0666a165abd4400df36c5d664/versions.json) reports app 7.1.1 and asset/data 7.1.0.110. The bucket timestamps and matching current-version declaration show that these were available during .110; they do **not** cryptographically bind either object to .110. Raw bytes are preserved locally for exact reproduction:

| Object | SHA-256 | Bytes | ETag | Last modified (UTC) |
| --- | --- | ---: | --- | --- |
| [Global SUNNY](https://storage.sekai.best/sekai-jp-assets/mysekai/effect/site/environment/001_sunny/global/env_001_sunny.asset) [`raw`](./assets/jp-sunny-global-env_001_sunny.asset) | `42a579426d97e484fde35b3e6a9bb50bfbd3e66639bcf540d76f36aff4d4a0da` | 2,596 | `47935bb47c3935c28a08e40c107b80e1` | 2026-12-09 02:14:00 |
| [Home-field SUNNY](https://storage.sekai.best/sekai-jp-assets/mysekai/site/field/home/env/001_sunny/env_001_sunny.asset) [`raw`](./assets/jp-sunny-home-env_001_sunny.asset) | `c8fe13092babbf5e404dcce7cc5be2922d0a922ebf1a615b6ec7c0fce015dbf9` | 2,504 | `effdba43c7005ee26a03e5a19e027248` | 2026-12-09 02:23:18 |

Their serialized daylight controls differ:

| Setting | Global SUNNY | Home-field SUNNY |
| --- | --- | --- |
| `_emissionType` | 1 | 0 |
| `phenomenaDirectionalLightColor` | `(1,1,1,1)` | `(1,1,1,1)` |
| `phenomenaShadeColor` | `(0.8248537,0.8232467,0.9433962,1)` | `(0.5,0.5,0.5,1)` |
| `angleXZ`, `angleY` | `80`, `57.9` | `129`, `74.1` |
| Home angle override | active, `240`, `70` | inactive, `0`, `55` stored |
| `dropShadowColor1` | `(0.51063544,0.5548976,0.7075472,0.33333334)` | `(0.1137255,0.50801224,0.7372549,0.39215687)` |
| `dropShadowColor2` | `(0.8666667,0.12660092,0.10196078,0.23529412)` | same |
| `dropShadowEdgeSmoothness` | `1` | `1` |

The exact-build metadata contains string paths `mysekai/effect/site/environment/{0}/common`, `/global`, and `/unique/{1}`, which makes the global preset a candidate for normal outdoor use. The Sunny phenomenon master also identifies phenomenon 1 and asset bundle `001_sunny`. This does not establish which object or override the captured scene used. The immutable .100 focused inventory has SUNNY sky/ramp/cloud textures, but no verified complete settings object at these current paths. The object timestamps also postdate the reference frames by a week.

## Resolved contracts and capture-specific unknowns

**Resolved:** exact-build client placement/support selection and per-fixture vertical offset; authenticated .100 support masks and authored `stackHeight` examples; site/rank-dependent placement checks without a demonstrated global cap; road/fence connection selection; .100 material/shader source inputs and branch behavior; visible reference pixels and 7.1.1/300132 client preflight; two materially different current JP SUNNY settings snapshots with raw hashes and bucket timestamps.

**Not established for the December 2–3 frames:** which asset revision was actually loaded; which SUNNY object/path and phenomenon ID was active; whether the home override applied to that camera/site; and the effective global light direction, toon edge values, lamp emission gate/intensity, selected shader/pass variant or downstream compositing. The frames do not include an identified clear support-block specimen. Current `.110` SUNNY snapshots are candidates for parameter comparison, not evidence of historical active values. The lighting uncertainty is capture-specific; missing revision binding and GPU-state capture are the reasons those numeric scene values cannot be assigned to these frames.

## Reproduction pointers

- Focused release inventory: [mysekai-jp-7.1.0.100-asset-inventory.json](./mysekai-jp-7.1.0.100-asset-inventory.json), 67 entries; file SHA-256 `b1c49d6da718288fc8b41e2e37b9ac4e6ddc5e79423e1667941fdca68b565709`.
- Catalogue delta/source roots and all 81 per-item thumbnail receipts: [mysekai-jp-7.1.0.100-catalogue-refresh-inventory.json](./mysekai-jp-7.1.0.100-catalogue-refresh-inventory.json).
- Six .110 current master input hashes and row counts: [mysekai-jp-current-master-source-index.json](./mysekai-jp-current-master-source-index.json).
- Authenticated support fields: [mysekai-jp-7.1.0.100-support-receipt.json](./mysekai-jp-7.1.0.100-support-receipt.json), 9 records; file SHA-256 `967f05c6b238bceb0f215db1ca2e00e275c000c2b8de5d071e5850c49100a008`.
- SUNNY raw objects: files and hashes in the table above.
- Exact-build code: the ELF/metadata paths and SHA-256 values are in the Build section. Method token-to-address mapping was resolved from IL2CPP v31 metadata and ELF codegen-module pointers; the focused reader and disassembly notes were retained under `%TEMP%\mysekai-i3-connection` during analysis.
- Immutable public asset base: `https://storage.pjsk.moe/jp@7.1.0.100-031ee347-8f39-4d65-91c1-00a91ad08f1d-3861d5f8abec/`.
