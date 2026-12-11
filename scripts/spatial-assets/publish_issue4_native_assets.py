"""Publish authenticated .110 native GLB conversions and provenance."""
import argparse
import hashlib
import importlib.util
import json
import math
import os
import struct
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / "scripts" / "spatial-assets" / "source-data"
BASELINE_PATH = ROOT / "src" / "data" / "snapshot" / "baseline.json"
MASTER_PATH = ROOT / "src" / "data" / "snapshot" / "mysekaiFixtures.json"
SPATIAL_PATH = ROOT / "src" / "data" / "spatialAssets.json"
SPRITE_PATH = ROOT / "public" / "sprites" / "manifest.json"
PROVENANCE_PATH = ROOT / "docs" / "research" / "issue-4-native-assets-provenance.json"
OUTPUT_ROOT = ROOT / "public" / "spatial-assets"
MAX_ASSET_BYTES = 90_000_000
BLENDER_ZIP_SHA256 = "6b657c8bdd3a7b65b07b9e1ae17eb4be7dd4aa23121da7f3d3354fc2551330a7"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def safe_path(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"Unsafe path: {relative}")
    return path


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(data)
    os.replace(temporary, path)


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def png_dimensions(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError(f"Thumbnail is not a valid PNG: {path}")
    return struct.unpack_from(">II", data, 16)


def glb_document(path: Path) -> dict:
    data = path.read_bytes()
    magic, version, length, json_length, chunk_type = struct.unpack_from("<4sIIII", data)
    if (magic, version, length, chunk_type) != (b"glTF", 2, len(data), 0x4E4F534A):
        raise ValueError(f"Invalid source GLB header: {path}")
    return json.loads(data[20:20 + json_length])


def canonical_source_bundle(record: dict) -> str:
    model = record["assets"]["model"]
    return str(Path(model["path"]).parent).replace("\\", "/")


def canonical_model_root(record: dict) -> str:
    model = record["assets"]["model"]
    model_member = next(member for member in model["members"] if member["role"] == "model")
    return str(Path(model_member["path"]).parent).replace("\\", "/")


def verify_file(path: Path, expected_hash: str, *, label: str) -> None:
    if not path.is_file():
        raise FileNotFoundError(f"{label} missing: {path}")
    size = path.stat().st_size
    if size >= MAX_ASSET_BYTES:
        raise ValueError(f"{label} is at or above the 90 MB asset limit: {path} ({size} bytes)")
    if file_sha256(path) != expected_hash:
        raise ValueError(f"{label} SHA-256 mismatch: {path}")


def expected_source_data() -> tuple[dict, dict, dict]:
    baseline = read_json(BASELINE_PATH)
    index_path = SOURCE_DIR / "issue4-native-source-index.json"
    tree_path = SOURCE_DIR / "issue4-native-tree-inventory.json"
    index_bytes, tree_bytes = index_path.read_bytes(), tree_path.read_bytes()
    if sha256(index_bytes) != baseline["nativeAssetInventory"]["sourceIndexSha256"]:
        raise ValueError("Native source index failed its pinned digest")
    if sha256(tree_bytes) != baseline["nativeAssetInventory"]["treeInventorySha256"]:
        raise ValueError("Native tree inventory failed its pinned digest")
    index, tree = json.loads(index_bytes), json.loads(tree_bytes)
    if index["masterCommit"] != baseline["masterRevision"]:
        raise ValueError("Native source index is pinned to another master revision")
    if index["base"] != f"https://storage.pjsk.moe/jp@{baseline['assetRevision']}/":
        raise ValueError("Native source index is pinned to another asset revision")
    return baseline, index, tree


def checked_source_record(record: dict, cache: Path) -> tuple[Path, Path, dict]:
    model = record["assets"]["model"]
    manifest_path = safe_path(cache, model["local"])
    verify_file(manifest_path, model["sha256"], label="Native model manifest")
    manifest = read_json(manifest_path)
    if manifest.get("fingerprint") != model["fingerprint"]:
        raise ValueError(f"Native model manifest fingerprint mismatch: {model['path']}")
    for member in model["members"]:
        verify_file(safe_path(cache, member["local"]), member["sha256"], label=member["role"])
    model_member = next(member for member in model["members"] if member["role"] == "model")
    return manifest_path, safe_path(cache, model_member["local"]), manifest


def previous_output_files(record: dict, public_root: Path) -> dict[str, str]:
    export = record.get("export") or {}
    directory = export.get("directory")
    if not directory:
        return {}
    result = {}
    model = export.get("model")
    if model and export.get("modelSha256"):
        result[model] = export["modelSha256"]
    for texture in export.get("textures", []):
        if texture.get("file") and texture.get("sha256"):
            result[texture["file"]] = texture["sha256"]
    for name, digest in result.items():
        verify_file(safe_path(public_root / directory, name), digest,
                    label=f"Previous fixture {record['fixtureId']} asset")
    return result


def compact_native_mappings(conversion: dict, glb: dict) -> dict:
    nodes = []
    for row in conversion["nativeNodeMappings"]:
        extra = row.get("extras") or {}
        nodes.append({
            "sourceIndex": row["index"],
            "sourceName": row.get("name"),
            "fbxName": row["fbxName"],
            "inactive": extra.get("active") is False,
            "meshIndex": conversion["nodes"][row["index"]].get("mesh"),
        })
    materials = []
    for row in conversion["nativeMaterialMappings"]:
        native = row["native"]
        pbr = native.get("pbrMetallicRoughness", {})
        base_texture = pbr.get("baseColorTexture")
        materials.append({
            "sourceIndex": row["index"],
            "sourceName": native.get("name"),
            "fbxName": row["fbxName"],
            "alphaMode": native.get("alphaMode"),
            "alphaCutoff": native.get("alphaCutoff"),
            "doubleSided": native.get("doubleSided"),
            "baseColorFactor": pbr.get("baseColorFactor"),
            "baseColorTextureIndex": base_texture.get("index") if base_texture else None,
            "baseColorTextureCoord": base_texture.get("texCoord") if base_texture else None,
        })
    images = [
        {"sourceIndex": row["index"], "sourceUri": row["sourceUri"],
         "publishedFile": row["file"], "sha256": row["sha256"]}
        for row in conversion["nativeImageMappings"]
    ]
    by_image = {row["sourceIndex"]: row for row in images}
    textures = []
    for index, texture in enumerate(glb.get("textures", [])):
        image_index = texture.get("source")
        image = by_image.get(image_index)
        textures.append({
            "sourceIndex": index,
            "imageIndex": image_index,
            "sourceUri": image["sourceUri"] if image else None,
            "publishedFile": image["publishedFile"] if image else None,
            "sha256": image["sha256"] if image else None,
            "sampler": texture.get("sampler"),
        })
    return {"nodes": nodes, "materials": materials, "images": images, "textures": textures}


def browser_runtime_valid(row: dict) -> bool:
    errors = row.get("loadErrors", row.get("errors", [])) or []
    missing_nodes = row.get("missingNodes", []) or []
    bad_textures = row.get("badTextures", row.get("badTextureBindings", [])) or []
    bounds = row.get("bounds")
    if not bounds or len(bounds.get("min", [])) != 3 or len(bounds.get("max", [])) != 3:
        return False
    coordinates = bounds["min"] + bounds["max"]
    finite = all(isinstance(value, (int, float)) and math.isfinite(value) for value in coordinates)
    if not finite or any(bounds["min"][axis] > bounds["max"][axis] for axis in range(3)):
        return False
    if int(row.get("meshCount", 0)) <= 0 or int(row.get("nodeCount", 1)) <= 0:
        return False
    declared = row.get("runtimeValid")
    return not errors and not missing_nodes and not bad_textures and declared is not False


def exact_triangle_parity(row: dict) -> bool:
    if row.get("exactParity") is not None:
        return row["exactParity"] is True
    return (row.get("passed") is True
            and not row.get("parity", {}).get("misses", 0)
            and not row.get("visibleParity", {}).get("misses", 0))


DAYTIME_FLOAT_PROPERTIES = (
    "_AlphaClip", "_BaseOpacity", "_BrightPhenomenaEmission", "_Cull",
    "_DarkPhenomenaEmission", "_DstBlend", "_EmissionIntensity",
    "_EmissionUVSelection", "_LocalEdgeSmoothness", "_LocalEdgeThreshold",
    "_LocalShadingIntensity", "_OverrideShadingParameter",
    "_PhenomenaEmissionOverrideMode", "_SrcBlend", "_UseAlphaClip",
    "_UseEmissionColorPicker", "_UsePhenomenaLighting",
    "_UseVertexAlphaOpacity", "_UseVertexColorBlend", "_ReceiveShadow",
    "_ZTest", "_ZWrite",
)
DAYTIME_COLOR_PROPERTIES = ("_Color", "_EmissionColor")
DAYTIME_TEXTURE_PROPERTIES = ("_MainTex", "_EmissionMaskTex")


def native_daytime_material(row: dict, glb: dict, conversion: dict, asset_version: str) -> dict | None:
    native = row.get("native") or {}
    unity = (native.get("extras") or {}).get("unity") or {}
    if not unity:
        return None

    image_files = {int(image["index"]): image["file"]
                   for image in conversion.get("nativeImageMappings", [])}
    texture_images = {index: texture.get("source")
                      for index, texture in enumerate(glb.get("textures", []))}
    texture_bindings = {}
    for property_name in DAYTIME_TEXTURE_PROPERTIES:
        binding = (unity.get("textures") or {}).get(property_name) or {}
        texture_index = binding.get("texture")
        if not isinstance(texture_index, int):
            continue
        image_index = texture_images.get(texture_index)
        filename = image_files.get(image_index)
        if not filename:
            continue
        texture_bindings[property_name] = {
            "file": filename,
            "scale": binding.get("scale", [1.0, 1.0]),
            "offset": binding.get("offset", [0.0, 0.0]),
        }

    floats = unity.get("floats") or {}
    colors = unity.get("colors") or {}
    result = {
        "shader": unity.get("shader"),
        "renderQueue": unity.get("renderQueue"),
        "validKeywords": ((unity.get("keywords") or {}).get("valid") or []),
        "textureBindings": texture_bindings,
        "floats": {name: floats[name] for name in DAYTIME_FLOAT_PROPERTIES if name in floats},
        "colors": {name: colors[name] for name in DAYTIME_COLOR_PROPERTIES if name in colors},
        "source": {"assetVersion": asset_version, "modelSha256": conversion.get("sourceSha256")},
    }
    return result


def runtime_export(conversion: dict, validation: dict, directory: str, glb: dict, asset_version: str) -> dict:
    exported = conversion["export"]
    if not browser_runtime_valid(validation):
        raise ValueError(f"FBXLoader runtime acceptance failed for {validation.get('fixtureIds')}")
    native_by_name = {
        row["fbxName"]: native_daytime_material(row, glb, conversion, asset_version)
        for row in conversion.get("nativeMaterialMappings", [])
    }
    materials = []
    emission_files = set()
    for binding in exported.get("materials", []):
        item = dict(binding)
        native = native_by_name.get(binding["name"])
        if native is not None:
            item["native"] = native
            emission = native["textureBindings"].get("_EmissionMaskTex")
            if emission:
                emission_files.add(emission["file"])
        materials.append(item)
    textures = [{key: texture[key] for key in ("file", "sha256", "role") if key in texture}
                for texture in exported.get("textures", [])]
    for texture in textures:
        if texture["file"] in emission_files and texture.get("role") != "base-color":
            texture["role"] = "emission-mask"
    return {
        "directory": directory,
        "model": exported["model"],
        "modelSha256": exported["modelSha256"],
        "textures": textures,
        "materials": materials,
        "hiddenNodes": validation.get("hiddenNodes", []),
        "bounds": validation["bounds"],
        "meshCount": validation["meshCount"],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True, help="Authenticated .110 input cache")
    parser.add_argument("--converted", type=Path, required=True, help="Blender output directory")
    parser.add_argument("--jobs", type=Path, required=True, help="Job JSON passed to the converter")
    parser.add_argument("--qualification", type=Path, required=True, help="Browser parity report")
    args = parser.parse_args()

    baseline, index, tree = expected_source_data()
    source_index_hash = baseline["nativeAssetInventory"]["sourceIndexSha256"]
    tree_hash = baseline["nativeAssetInventory"]["treeInventorySha256"]
    cache, converted = args.cache.resolve(), args.converted.resolve()
    jobs = read_json(args.jobs)
    report = read_json(args.qualification)
    qualification_hash = file_sha256(args.qualification.resolve())
    expected_rows = baseline["nativeAssetInventory"]["nativeModelRecords"]
    if len(index["records"]) != expected_rows or len(jobs) != expected_rows or len(report) != expected_rows:
        raise ValueError(f"Native publication requires all {expected_rows} pinned model rows and browser results")
    runtime_failures = [i for i, row in enumerate(report) if not browser_runtime_valid(row)]
    if runtime_failures:
        raise ValueError(f"Native publication blocked by FBXLoader runtime failures at rows {runtime_failures}")
    strict_parity_failures = [i for i, row in enumerate(report) if not exact_triangle_parity(row)]

    master = read_json(MASTER_PATH)
    master_by_id = {row["id"]: row for row in master}
    old = read_json(SPATIAL_PATH)
    old_by_id = {row["fixtureId"]: row for row in old["runtimeAssets"]}
    record_by_id = {row["id"]: row for row in index["records"]}
    if len(record_by_id) != expected_rows:
        raise ValueError("Native source index contains duplicate fixture IDs")

    pending_assets: dict[Path, tuple[Path, str]] = {}
    pending_removals: set[Path] = set()
    runtime_by_id = dict(old_by_id)
    provenance_rows = []
    sprite = read_json(SPRITE_PATH)
    sprite_entries = sprite["fixtures"]

    for order, (source_record, job, validation) in enumerate(zip(index["records"], jobs, report)):
        fixture_id = int(source_record["id"])
        if int(job.get("fixtureId", -1)) != fixture_id:
            raise ValueError(f"Conversion jobs are not in source-index order at fixture {fixture_id}")
        fixture = master_by_id.get(fixture_id)
        if fixture is None or fixture.get("assetbundleName") != source_record["assetbundleName"]:
            raise ValueError(f"Native source row does not match the pinned master for fixture {fixture_id}")

        _, source_glb, _ = checked_source_record(source_record, cache)
        model_member = next(member for member in source_record["assets"]["model"]["members"]
                            if member["role"] == "model")
        if file_sha256(source_glb) != model_member["sha256"]:
            raise ValueError(f"Native GLB source digest mismatch for fixture {fixture_id}")
        glb = glb_document(source_glb)
        output_directory = Path(job["output"]).resolve()
        output_dir_name = str(job["directory"])
        if output_dir_name != source_record["assetbundleName"]:
            previous = old_by_id.get(fixture_id, {}).get("export", {}).get("directory")
            if output_dir_name != previous:
                raise ValueError(f"Unexpected output directory for fixture {fixture_id}")
        conversion = read_json(output_directory / "conversion.json")
        export = runtime_export(conversion, validation, output_dir_name, glb, baseline["assetVersion"])
        if conversion.get("sourceSha256") != file_sha256(source_glb):
            raise ValueError(f"Conversion receipt source hash mismatch for fixture {fixture_id}")
        if export.get("modelSha256") != conversion["export"]["modelSha256"]:
            raise ValueError(f"Conversion output hash mismatch for fixture {fixture_id}")
        output_files = {export["model"]: export["modelSha256"]}
        for texture in export.get("textures", []):
            filename = texture["file"]
            if Path(filename).name != filename:
                raise ValueError(f"FBXLoader texture must be a flat relative filename: {filename}")
            output_files[filename] = texture["sha256"]
        for filename, digest in output_files.items():
            source_path = output_directory / filename
            verify_file(source_path, digest, label=f"Native fixture {fixture_id} output")
            pending_assets[safe_path(OUTPUT_ROOT / output_dir_name, filename)] = (source_path, digest)

        previous = old_by_id.get(fixture_id)
        prior_files = previous_output_files(previous, OUTPUT_ROOT) if previous else {}
        for filename in set(prior_files) - set(output_files):
            pending_removals.add(safe_path(OUTPUT_ROOT / output_dir_name, filename))

        model_asset = source_record["assets"]["model"]
        model_member = next(member for member in model_asset["members"] if member["role"] == "model")
        source_bundle = canonical_source_bundle(source_record)
        source_root = canonical_model_root(source_record)
        runtime_record = {
            "key": previous["key"] if previous else source_bundle,
            "source": {
                "bundleName": source_bundle,
                "sha256": model_asset["sha256"],
                "sourceType": "canonical-native-glb",
                "assetVersion": baseline["assetVersion"],
                "assetRevision": baseline["assetRevision"],
                "manifestPath": model_asset["path"],
                "manifestFingerprint": model_asset["fingerprint"],
                "modelPath": model_member["path"],
                "modelSha256": model_member["sha256"],
            },
            "export": export,
            "validation": {
                "geometry": "native-glb-fbx-browser-loader; triangle-parity-measured",
                "appearance": "approximate",
                "spatialRules": "provisional",
            },
            "fixtureId": fixture_id,
        }
        runtime_by_id[fixture_id] = runtime_record

        thumbnail_rows = []
        thumbnail_paths = []
        thumbnail_assets = [(asset_key, thumbnail_asset) for asset_key, thumbnail_asset in source_record["assets"].items()
                            if asset_key.startswith("thumbnail_")]
        for asset_key, thumbnail_asset in thumbnail_assets:
            texture_id = int(asset_key.removeprefix("thumbnail_"))
            manifest_path = safe_path(cache, thumbnail_asset["local"])
            verify_file(manifest_path, thumbnail_asset["sha256"], label="Native thumbnail manifest")
            thumbnail_manifest = read_json(manifest_path)
            if thumbnail_manifest.get("fingerprint") != thumbnail_asset["fingerprint"]:
                raise ValueError(f"Thumbnail manifest fingerprint mismatch for fixture {fixture_id}")
            image_member = next(member for member in thumbnail_asset["members"] if member["role"] == "image")
            image_path = safe_path(cache, image_member["local"])
            verify_file(image_path, image_member["sha256"], label="Native thumbnail image")
            filename = f"{source_record['assetbundleName']}_{texture_id}.png"
            target = safe_path(ROOT / "public" / "sprites" / "thumbnails", filename)
            previous_image_sha256 = file_sha256(target) if target.is_file() else None
            pending_assets[target] = (image_path, image_member["sha256"])
            thumbnail_paths.append(f"sprites/thumbnails/{filename}")
            thumbnail_rows.append({
                "textureId": texture_id,
                "manifestPath": thumbnail_asset["path"],
                "manifestSha256": thumbnail_asset["sha256"],
                "manifestFingerprint": thumbnail_asset["fingerprint"],
                "imagePath": image_member["path"],
                "imageSha256": image_member["sha256"],
                "imageBytes": image_member["size"],
                "previousLocalImageSha256": previous_image_sha256,
            })
        thumbnail_paths.sort(key=lambda path: int(Path(path).stem.rsplit("_", 1)[1]))
        if thumbnail_assets:
            first_member = next(member for member in thumbnail_assets[0][1]["members"] if member["role"] == "image")
            width, height = png_dimensions(safe_path(cache, first_member["local"]))
            sprite_entries[source_record["assetbundleName"]] = {
                "mode": "3d",
                "size_px": [width, height],
                "thumbnails": thumbnail_paths,
            }
        elif fixture_id not in set(baseline["fixedSystemObjectIds"]):
            raise ValueError(f"Native catalogue fixture {fixture_id} has no pinned thumbnail")

        prior = None
        if previous:
            prior = {
                "source": previous.get("source"),
                "modelSha256": (previous.get("export") or {}).get("modelSha256"),
                "geometryStatus": previous.get("validation", {}).get("geometry"),
            }
        source_members = model_asset["members"]
        node_maps = compact_native_mappings(conversion, glb)
        provenance_rows.append({
            "fixtureId": fixture_id,
            "assetbundleName": source_record["assetbundleName"],
            "groups": source_record["groups"],
            "previousGeometry": prior,
            "source": {
                "sourceBundleName": source_bundle,
                "modelRoot": source_root,
                "modelManifestPath": model_asset["path"],
                "modelManifestSha256": model_asset["sha256"],
                "modelManifestFingerprint": model_asset["fingerprint"],
                "members": [{key: member[key] for key in ("role", "path", "sha256", "size")}
                            for member in source_members],
                "manifestSources": model_asset["sources"],
                "thumbnails": thumbnail_rows,
            },
            "conversion": {
                "sourceGlbSha256": conversion["sourceSha256"],
                "outputModelSha256": export["modelSha256"],
                "skins": conversion.get("skins", 0),
                "animations": conversion.get("animations", 0),
                "nodeMappings": node_maps["nodes"],
                "materialMappings": node_maps["materials"],
                "imageMappings": node_maps["images"],
                "textureMappings": node_maps["textures"],
                "publishedTextures": export.get("textures", []),
            },
            "validation": {
                "runtimeValid": browser_runtime_valid(validation),
                "runtimeChecks": validation.get("runtimeChecks", {}),
                "fileSizes": validation.get("fileSizes", []),
                "exactTriangleParity": exact_triangle_parity(validation),
                "fullParity": validation["parity"],
                "defaultVisibleParity": validation["visibleParity"],
                "meshCount": validation["meshCount"],
                "bounds": validation["bounds"],
                "hiddenNodes": validation["hiddenNodes"],
                "loadedNodePaths": validation["nodePaths"],
            },
        })

    selected = [row for row in master
                if row.get("mysekaiSettableSiteType") != "room"
                and row.get("mysekaiFixtureType") != "system"]
    catalogue_by_id = {int(row["id"]): row for row in selected}
    if len(selected) != baseline["outdoorCatalogueCount"]:
        raise ValueError("Selected catalogue row count differs from the pinned master baseline")
    if not set(catalogue_by_id).issubset(runtime_by_id):
        raise ValueError("Spatial manifest is missing current catalogue fixture IDs")
    fixed_system_ids = set(baseline["fixedSystemObjectIds"])
    if fixed_system_ids - set(runtime_by_id):
        raise ValueError("Spatial manifest is missing the fixed house or gate model")
    runtime_assets = [runtime_by_id[fixture_id] for fixture_id in sorted(runtime_by_id)]
    catalogue_ids = set(catalogue_by_id)
    geometry_ids = {row["fixtureId"] for row in runtime_assets
                    if row["fixtureId"] in catalogue_ids and row.get("export", {}).get("model")}
    if len(geometry_ids) != 1489:
        raise ValueError(f"Expected 1,489 outdoor native geometry rows, found {len(geometry_ids)}")
    if catalogue_ids - geometry_ids != {432, 433, 434, 437}:
        raise ValueError("The four expected unavailable model exceptions changed")

    tree_rows = {row["id"]: row for row in tree["rows"]}
    normal_roots = {
        tree_rows[fixture_id].get("normalModelRoot")
        for fixture_id in catalogue_ids
        if tree_rows[fixture_id]["modelStatus"] == "normal"
    }
    alternate_roots = {
        next((member["path"].rsplit("/", 1)[0] for member in record["assets"]["model"]["members"]
              if member["role"] == "model"), None)
        for record in index["records"] if "alternate" in record["groups"]
    }
    unique_roots = normal_roots | alternate_roots
    unique_bundle_count = len({row["assetbundleName"] for row in selected})
    if unique_bundle_count != 1476 or len(unique_roots) != 1472:
        raise ValueError("Latest canonical model-root counts differ from the pinned tree inventory")

    exceptions = [
        {"fixtureId": fixture_id,
         "bundleName": f"mysekai/fixture/{catalogue_by_id[fixture_id]['assetbundleName']}",
         "reason": "No exact-name native model exists in the pinned .110 asset tree",
         "status": "missing-source"}
        for fixture_id in (432, 433, 434, 437)
    ]
    old_source = old.get("source", {})
    old_build = old.get("build", {})
    new_manifest = {
        **old,
        "schemaVersion": 3,
        "captureDate": baseline["checkedOn"],
        "catalogue": {
            **old.get("catalogue", {}),
            "masterRevision": baseline["masterRevision"],
            "scope": "outdoor-non-system; fixed houses 1 and 136 are separately included; fixed gate 900002 overlaps the catalogue",
            "assetCompatibility": "mixed-legacy-native-prefab-and-7.1.0.110-native-GLB; appearance-approximate; spatial-rules-provisional",
            "fixtureCount": len(selected),
            "uniqueBundleCount": unique_bundle_count,
            "indexedRootCount": len(unique_roots),
            "convertedRootCount": len(unique_roots),
            "runtimeFixtureCount": len(geometry_ids),
        },
        "source": old_source,
        "nativeModelSource": {
            "appVersion": baseline["appVersion"],
            "assetVersion": baseline["assetVersion"],
            "assetRevision": baseline["assetRevision"],
            "assetTreeRevisionSha256": baseline["assetTreeRevisionSha256"],
            "assetTreeSha256": baseline["assetTreeSha256"],
            "masterRevision": baseline["masterRevision"],
            "sourceIndexPath": baseline["nativeAssetInventory"]["sourceIndex"],
            "sourceIndexSha256": source_index_hash,
            "treeInventoryPath": baseline["nativeAssetInventory"]["treeInventory"],
            "treeInventorySha256": tree_hash,
            "qualificationSha256": qualification_hash,
            "modelRows": len(index["records"]),
            "newCatalogueRows": baseline["nativeAssetInventory"]["newCatalogueModels"],
            "fixedSystemIds": baseline["fixedSystemObjectIds"],
            "fixedSystemCatalogueOverlapIds": baseline["fixedSystemCatalogueOverlapIds"],
            "nativeAlternatePathIds": baseline["nativeAssetInventory"]["nativeAlternatePathIds"],
            "remainingMissingModelIds": baseline["nativeAssetInventory"]["remainingMissingModelIds"],
            "converter": "Blender 4.5.3 LTS Windows x64 build 67807e1800cc",
            "converterArchiveSha256": BLENDER_ZIP_SHA256,
            "outputFormat": "binary FBX with externally loaded flat PNG textures",
            "geometryValidation": "Three.js FBXLoader load, referenced texture, node, finite-bound and size validation; exact full/default-visible triangle/material/UV parity is reported separately",
            "threeVersion": "0.186.1",
            "runtimeValidationRows": len(report),
            "runtimeValidationFailures": sum(1 for row in report if not browser_runtime_valid(row)),
            "exactTriangleParityFailures": len(strict_parity_failures),
            "exactTriangleParityExceptionIds": [
                jobs[i]["fixtureId"] for i, row in enumerate(report)
                if not exact_triangle_parity(row)],
            "exactTriangleParityExceptions": [
                {
                    "fixtureId": int(jobs[i]["fixtureId"]),
                    "assetbundleName": index["records"][i]["assetbundleName"],
                    "reason": {
                        1790: "The FBX export omits 64 coincident duplicate source faces.",
                        1924: "The FBX export omits one near-degenerate source face.",
                        1925: "The FBX export omits one near-degenerate source face.",
                        1926: "The FBX export omits one near-degenerate source face.",
                    }.get(int(jobs[i]["fixtureId"]),
                          "Strict source-to-FBX triangle parity differs; see the recorded measurements."),
                    "fullParity": row.get("parity"),
                    "defaultVisibleParity": row.get("visibleParity"),
                }
                for i, row in enumerate(report) if not exact_triangle_parity(row)],
            "browserLoaderValidationRows": len(report),
            "browserLoaderValidationFailures": len(runtime_failures),
            "legacyModelSource": {
                "appVersion": old_source.get("appVersion"),
                "assetVersion": old_source.get("assetVersion"),
                "assetHash": old_source.get("assetHash"),
                "assetIndexSha256": old_source.get("assetIndexSha256"),
                "retainedFixtureRows": sum(
                    1 for fixture_id, row in runtime_by_id.items()
                    if fixture_id in catalogue_ids and fixture_id not in record_by_id
                    and row.get("export", {}).get("model")),
            },
        },
        "runtimeAssets": runtime_assets,
        "sourceOnly": [],
        "exceptions": exceptions,
        "build": {
            "fixtureCount": len(selected),
            "uniqueRootCount": unique_bundle_count,
            "indexedRootCount": len(unique_roots),
            "convertedRootCount": len(unique_roots),
            "runtimeFixtureCount": len(geometry_ids),
            "missingSourceCount": 4,
            "conversionFailedCount": 0,
            "nativeModelFixtureCount": len(index["records"]),
            "nativeModelUniqueSourceCount": len({canonical_source_bundle(row) for row in index["records"]}),
            "legacyBuild": old_build,
        },
        "provenance": "docs/research/issue-4-native-assets-provenance.json",
    }

    # Publication is preflighted before writing: existing declared assets must still match their
    # recorded digest, and all newly advertised files were checked above.
    for destination, (source, digest) in pending_assets.items():
        if destination.exists():
            current_hash = file_sha256(destination)
            if current_hash != digest:
                old_allowed = False
                if destination.parent == (ROOT / "public" / "sprites" / "thumbnails").resolve():
                    old_allowed = any(
                        destination.name.startswith(row["assetbundleName"] + "_")
                        for row in index["records"])
                for old_record in old_by_id.values():
                    if old_record.get("export", {}).get("directory") != destination.parent.name:
                        continue
                    if any(file.get("file") == destination.name and file.get("sha256") == current_hash
                           for file in old_record.get("export", {}).get("textures", [])):
                        old_allowed = True
                    if (old_record.get("export", {}).get("model") == destination.name
                            and old_record.get("export", {}).get("modelSha256") == current_hash):
                        old_allowed = True
                if not old_allowed:
                    raise ValueError(f"Unrecognized existing file would be overwritten: {destination}")
    for path in pending_removals:
        if path.exists() and path not in pending_assets:
            expected = None
            for old_record in old_by_id.values():
                if old_record.get("export", {}).get("directory") == path.parent.name:
                    expected = next((entry["sha256"] for entry in old_record.get("export", {}).get("textures", [])
                                     if entry.get("file") == path.name), expected)
            if expected is None or file_sha256(path) != expected:
                raise ValueError(f"Unrecognized stale file would be deleted: {path}")

    # The original builder validator expects exactly the filtered catalogue. Validate a shallow
    # view without the separately included fixed system house rows, then check their outputs below.
    validation_view = {**new_manifest,
                       "runtimeAssets": [row for row in runtime_assets if row["fixtureId"] in catalogue_ids]}
    spec = importlib.util.spec_from_file_location(
        "_spatial_build_library", ROOT / "scripts" / "spatial-assets" / "build_library.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("Could not load the established spatial asset output validator")
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)
    old_ids = set(old_by_id)
    old_view = {**old, "runtimeAssets": [old_by_id[fixture_id] for fixture_id in sorted(old_ids & catalogue_ids)]}
    old_selected = [row for row in selected if int(row["id"]) in old_ids]
    builder.validate_manifest_outputs(old_view, old_selected, OUTPUT_ROOT)

    sprite["extracted_at"] = f"{baseline['checkedOn']}T00:00:00Z"
    new_sprite_bytes = (json.dumps(sprite, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    new_manifest_bytes = (json.dumps(new_manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    native_input_count = sum(1 + len(row["assets"]["model"]["members"])
                             + sum(1 + len(asset["members"])
                                   for key, asset in row["assets"].items() if key.startswith("thumbnail_"))
                             for row in index["records"])
    provenance = {
        "schemaVersion": 1,
        "sourceSnapshots": {
            "master": {"revision": baseline["masterRevision"],
                       "fixturesSha256": baseline["files"][0]["sha256"],
                       "fixtureRows": baseline["files"][0]["records"]},
            "nativeModels": {"revision": baseline["assetRevision"],
                             "treeRevisionSha256": baseline["assetTreeRevisionSha256"],
                             "treeSha256": baseline["assetTreeSha256"],
                             "sourceIndexSha256": source_index_hash,
                             "treeInventorySha256": tree_hash,
                             "sourceRecordCount": len(index["records"])},
            "legacyModels": {"appVersion": old_source.get("appVersion"),
                             "assetVersion": old_source.get("assetVersion"),
                             "assetHash": old_source.get("assetHash"),
                             "assetIndexSha256": old_source.get("assetIndexSha256"),
                             "oldBuild": old_build},
        },
        "counts": {
            "outdoorCatalogueRows": len(selected),
            "outdoorCatalogueGeometryRows": len(geometry_ids),
            "newCatalogueNativeModels": baseline["nativeAssetInventory"]["newCatalogueModels"],
            "refreshedOrFixedNativeModels": len(index["records"]) - baseline["nativeAssetInventory"]["newCatalogueModels"],
            "nativeModelSourceRows": len(index["records"]),
            "nativeInputManifestAndMemberRows": native_input_count,
            "nativeThumbnailImages": sum(len([key for key in row["assets"] if key.startswith("thumbnail_")])
                                           for row in index["records"]),
            "remainingMissingModelIds": baseline["nativeAssetInventory"]["remainingMissingModelIds"],
            "fixedSystemIds": baseline["fixedSystemObjectIds"],
            "fixedSystemCatalogueOverlapIds": baseline["fixedSystemCatalogueOverlapIds"],
            "runtimeValidatedModelRows": sum(1 for row in report if browser_runtime_valid(row)),
            "strictTriangleParityFailures": len(strict_parity_failures),
            "strictTriangleParityExceptionIds": [jobs[i]["fixtureId"] for i in strict_parity_failures],
        },
        "converter": {
            "blenderVersion": "4.5.3 LTS Windows x64 build 67807e1800cc",
            "blenderZipSha256": BLENDER_ZIP_SHA256,
            "converterScriptSha256": file_sha256(ROOT / "scripts" / "spatial-assets" / "convert_native_glb.py"),
            "browserCheckScriptSha256": file_sha256(ROOT / "scripts" / "spatial-assets" / "check_native_glb_fbx.py"),
            "browserValidatorScriptSha256": file_sha256(ROOT / "scripts" / "spatial-assets" / "validate.js"),
            "browserQualificationSha256": qualification_hash,
            "threeVersion": "0.186.1",
            "browser": "Microsoft Edge headless",
        },
        "records": provenance_rows,
    }
    provenance_bytes = (json.dumps(provenance, ensure_ascii=False, indent=2) + "\n").encode("utf-8")

    for path, (source, digest) in pending_assets.items():
        if path.exists() and file_sha256(path) == digest:
            continue
        atomic_write(path, source.read_bytes())
    for path in sorted(pending_removals):
        if path.exists():
            path.unlink()
    atomic_write(SPRITE_PATH, new_sprite_bytes)
    atomic_write(SPATIAL_PATH, new_manifest_bytes)
    atomic_write(PROVENANCE_PATH, provenance_bytes)

    builder.validate_manifest_outputs(validation_view, selected, OUTPUT_ROOT)
    for fixture_id in baseline["fixedSystemObjectIds"]:
        system_item = next(row for row in runtime_assets if row["fixtureId"] == fixture_id)
        system_export = system_item["export"]
        verify_file(safe_path(OUTPUT_ROOT / system_export["directory"], system_export["model"]),
                    system_export["modelSha256"], label=f"Fixed system model {fixture_id}")
    print(json.dumps({
        "catalogueRows": len(selected), "geometryRows": len(geometry_ids),
        "runtimeRecordsIncludingFixedSystems": len(runtime_assets),
        "uniqueModelRoots": len(unique_roots), "nativeSources": len(index["records"]),
        "nativeThumbnails": sum(len(row["source"]["thumbnails"]) for row in provenance_rows),
        "missingModelIds": [432, 433, 434, 437],
        "strictTriangleParityFailures": len(strict_parity_failures),
        "strictTriangleParityExceptionIds": [jobs[i]["fixtureId"] for i in strict_parity_failures],
        "provenanceBytes": len(provenance_bytes),
    }, indent=2))


if __name__ == "__main__":
    main()
