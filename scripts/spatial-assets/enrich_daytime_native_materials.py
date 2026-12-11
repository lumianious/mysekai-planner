"""Apply pinned .110 authored material properties to legacy spatial model exports."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import struct
import tempfile
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
BASELINE_PATH = ROOT / "src" / "data" / "snapshot" / "baseline.json"
SPATIAL_PATH = ROOT / "src" / "data" / "spatialAssets.json"
DEFAULT_REPORT_PATH = ROOT / "docs" / "research" / "daytime-material-coverage.json"
DAYTIME_FLOAT_PROPERTIES = (
    "_AlphaClip", "_BaseOpacity", "_BrightPhenomenaEmission", "_Cull",
    "_DarkPhenomenaEmission", "_DstBlend", "_EmissionIntensity",
    "_EmissionUVSelection", "_LocalEdgeSmoothness", "_LocalEdgeThreshold",
    "_LocalShadingIntensity", "_OverrideShadingParameter",
    "_PhenomenaEmissionOverrideMode", "_ReceiveShadow", "_SrcBlend",
    "_UseAlphaClip", "_UseEmissionColorPicker", "_UsePhenomenaLighting",
    "_UseVertexAlphaOpacity", "_UseVertexColorBlend",
    "_ZTest", "_ZWrite",
)
DAYTIME_FLOAT_DEFAULTS = {
    "_AlphaClip": 0.5, "_BaseOpacity": 1.0, "_BrightPhenomenaEmission": 0.0,
    "_Cull": 2.0, "_DarkPhenomenaEmission": 0.0, "_DstBlend": 0.0,
    "_EmissionIntensity": 1.0, "_EmissionUVSelection": 0.0,
    "_LocalEdgeSmoothness": 0.04, "_LocalEdgeThreshold": 0.65,
    "_LocalShadingIntensity": 1.0, "_OverrideShadingParameter": 0.0,
    "_PhenomenaEmissionOverrideMode": 0.0, "_ReceiveShadow": 0.0,
    "_SrcBlend": 1.0, "_UseAlphaClip": 0.0, "_UseEmissionColorPicker": 0.0,
    "_UsePhenomenaLighting": 1.0, "_UseVertexAlphaOpacity": 0.0,
    "_UseVertexColorBlend": 0.0, "_ZTest": 4.0, "_ZWrite": 1.0,
}
DAYTIME_KEYWORDS = {"_USE_ALPHA_CLIP", "_RECEIVE_SHADOWS_OFF"}
MAX_ASSET_BYTES = 90_000_000


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def pinned_inventory() -> tuple[dict, dict]:
    baseline = read_json(BASELINE_PATH)
    inventory_path = ROOT / baseline["nativeAssetInventory"]["treeInventory"]
    inventory_bytes = inventory_path.read_bytes()
    if sha256(inventory_bytes) != baseline["nativeAssetInventory"]["treeInventorySha256"]:
        raise ValueError("The canonical .110 tree inventory failed its pinned digest")
    inventory = json.loads(inventory_bytes)
    if inventory.get("version") != baseline.get("assetRevision"):
        raise ValueError("The canonical tree inventory is pinned to another asset revision")
    return baseline, inventory


def safe_relative_path(value: str) -> PurePosixPath:
    path = PurePosixPath(value)
    if path.is_absolute() or any(part in ("", ".", "..") for part in path.parts):
        raise ValueError(f"Unsafe canonical asset path: {value}")
    if "\\" in value:
        raise ValueError(f"Unexpected path separator in canonical asset path: {value}")
    return path


def cache_file(cache: Path, remote_path: str) -> Path:
    relative = safe_relative_path(remote_path)
    path = cache.joinpath(*relative.parts).resolve()
    if not path.is_relative_to(cache.resolve()):
        raise ValueError(f"Asset path escapes the source cache: {remote_path}")
    return path


def glb_document(path: Path, expected_size: int | None = None) -> dict:
    data = path.read_bytes()
    if expected_size is not None and len(data) != expected_size:
        raise ValueError(f"GLB size mismatch at {path}: {len(data)} != {expected_size}")
    if len(data) < 20:
        raise ValueError(f"GLB is truncated: {path}")
    magic, version, length, json_length, chunk_type = struct.unpack_from("<4sIIII", data)
    if (magic, version, length, chunk_type) != (b"glTF", 2, len(data), 0x4E4F534A):
        raise ValueError(f"Invalid source GLB header: {path}")
    return json.loads(data[20:20 + json_length])


def manifest_member(manifest: dict, role: str) -> dict | None:
    return next((member for member in manifest.get("members", []) if member.get("role") == role), None)


def verify_asset_manifest(row: dict, manifest_path: Path, model_path: Path) -> tuple[dict, dict]:
    expected_manifest_size = row["modelManifest"]["size"]
    if manifest_path.stat().st_size != expected_manifest_size:
        raise ValueError(f"Manifest size mismatch for fixture {row['id']}")
    manifest = read_json(manifest_path)
    expected_name = row["modelManifest"]["path"][:-len(".asset.json")]
    if manifest.get("name") != expected_name or manifest.get("form") != "fixture-model":
        raise ValueError(f"Unexpected .110 model manifest for fixture {row['id']}")
    model_member = manifest_member(manifest, "model")
    if not model_member or model_member.get("extension") != "glb":
        raise ValueError(f"Missing model GLB member for fixture {row['id']}")
    expected_model_size = row["model"]["size"]
    if model_member.get("size") != expected_model_size or model_path.stat().st_size != expected_model_size:
        raise ValueError(f"Model size mismatch for fixture {row['id']}")
    actual_hash = file_sha256(model_path)
    if actual_hash != model_member.get("sha256"):
        raise ValueError(f"Model SHA-256 mismatch for fixture {row['id']}")
    return manifest, model_member


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(data)
    os.replace(temporary, path)


class Downloader:
    def __init__(self, base: str, cache: Path, interval: float = 0.1):
        self.base = base
        self.cache = cache
        self.interval = interval
        self.lock = threading.Lock()
        self.last_request = 0.0

    def read(self, remote_path: str, expected_size: int) -> bytes:
        target = cache_file(self.cache, remote_path)
        if target.is_file():
            data = target.read_bytes()
            if len(data) == expected_size:
                return data
            raise ValueError(f"Cached source has the wrong size: {target}")

        if expected_size >= MAX_ASSET_BYTES:
            raise ValueError(f"Refusing an asset at or above 90 MB: {remote_path}")
        with self.lock:
            delay = self.last_request + self.interval - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            self.last_request = time.monotonic()

        request = Request(self.base + remote_path, headers={"User-Agent": "mysekai-planner-daytime-assets/1"})
        last_error: Exception | None = None
        for attempt in range(4):
            try:
                with urlopen(request, timeout=60) as response:
                    data = response.read(expected_size + 1)
                if len(data) != expected_size:
                    raise ValueError(f"Published size mismatch for {remote_path}: {len(data)} != {expected_size}")
                target.parent.mkdir(parents=True, exist_ok=True)
                atomic_write(target, data)
                return data
            except HTTPError as error:
                if error.code == 404:
                    raise FileNotFoundError(f"Canonical asset is absent: {remote_path}") from error
                last_error = error
            except (URLError, TimeoutError, OSError) as error:
                last_error = error
            if attempt < 3:
                time.sleep(2 ** attempt)
        raise RuntimeError(f"Could not fetch {remote_path}: {last_error}")

    def fetch_model_row(self, row: dict) -> tuple[str, str]:
        manifest_path = row["modelManifest"]["path"]
        model_path = row["model"]["path"]
        manifest_data = self.read(manifest_path, row["modelManifest"]["size"])
        target_manifest = cache_file(self.cache, manifest_path)
        manifest = json.loads(manifest_data)
        model_member = manifest_member(manifest, "model")
        if not model_member:
            raise ValueError(f"Manifest has no model member: {manifest_path}")
        if model_member.get("size") != row["model"]["size"]:
            raise ValueError(f"Manifest model size differs from tree inventory: {model_path}")
        self.read(model_path, row["model"]["size"])
        return str(target_manifest), str(cache_file(self.cache, model_path))


def unique_model_rows(inventory: dict) -> tuple[list[dict], dict[str, list[int]]]:
    by_path: dict[str, dict] = {}
    ids_by_path: dict[str, list[int]] = {}
    for row in inventory["rows"]:
        model = row.get("model")
        if not model or row.get("modelStatus") not in ("normal", "alternate"):
            continue
        path = model["path"]
        previous = by_path.get(path)
        if previous and (previous["modelManifest"] != row["modelManifest"] or previous["model"] != model):
            raise ValueError(f"Shared model path has conflicting source rows: {path}")
        by_path[path] = row
        ids_by_path.setdefault(path, []).append(int(row["id"]))
    return [by_path[path] for path in sorted(by_path)], ids_by_path


def seed_from_issue4(seed_index_path: Path, seed_root: Path) -> dict[str, tuple[Path, Path]]:
    """Allow the already authenticated #4 cache to cover the overlapping 115 source models."""
    index = read_json(seed_index_path)
    result = {}
    for record in index.get("records", []):
        model = record.get("assets", {}).get("model") or {}
        model_member = next((member for member in model.get("members", [])
                             if member.get("role") == "model"), None)
        model_path = model_member.get("path") if model_member else None
        if not model_path:
            continue
        manifest_path = seed_root / str(record["id"]) / "model.asset.json"
        glb_path = seed_root / str(record["id"]) / "model.glb"
        if not manifest_path.is_file() or not glb_path.is_file():
            continue
        if manifest_path.stat().st_size != model.get("size") or file_sha256(manifest_path) != model.get("sha256"):
            continue
        result[model_path] = (manifest_path, glb_path)
    return result


def normalize_basename(name: str) -> str:
    return PurePosixPath(name.replace("\\", "/")).name.casefold()


def source_image_hashes(glb: dict, manifest: dict) -> tuple[dict[int, dict], list[dict]]:
    members_by_uri = {}
    for member in manifest.get("members", []):
        role = member.get("role", "")
        if not role.startswith("texture/"):
            continue
        members_by_uri[f"{role}.{member.get('extension', '')}"] = member
    images = {}
    missing = []
    for index, image in enumerate(glb.get("images", [])):
        uri = image.get("uri")
        member = members_by_uri.get(uri) if isinstance(uri, str) else None
        images[index] = {
            "name": image.get("name") or (PurePosixPath(uri).stem if uri else None),
            "uri": uri,
            "sha256": member.get("sha256") if member else None,
        }
        if not member:
            missing.append({"imageIndex": index, "name": images[index]["name"], "uri": uri,
                            "reason": "canonical texture member is absent from the asset manifest"})
    textures = {index: images.get(texture.get("source"))
                for index, texture in enumerate(glb.get("textures", []))}
    return textures, missing


def resolve_legacy_texture(
    source_image: dict | None,
    legacy_textures: dict[str, dict], preferred_file: str | None,
) -> tuple[str | None, dict | None]:
    if source_image is None:
        return None, None
    source_name = source_image.get("name")
    source_name_with_png = f"{source_name}.png" if source_name else None
    candidate_names = {normalize_basename(value) for value in (source_name, source_name_with_png) if value}
    preferred = legacy_textures.get(preferred_file) if preferred_file else None
    if preferred and normalize_basename(preferred["file"]) in candidate_names:
        candidate = preferred
    else:
        by_name = [texture for texture in legacy_textures.values()
                   if normalize_basename(texture["file"]) in candidate_names]
        if len(by_name) == 1:
            candidate = by_name[0]
        elif len(by_name) > 1:
            return None, {"reason": "multiple legacy textures share the native image name"}
        else:
            by_hash = [texture for texture in legacy_textures.values()
                       if source_image.get("sha256") and texture.get("sha256") == source_image["sha256"]]
            if len(by_hash) != 1:
                return None, {"reason": "native image has no unique legacy texture name or SHA-256 match"}
            candidate = by_hash[0]
    return candidate["file"], {
        "nativeName": source_name,
        "nativeSha256": source_image.get("sha256"),
        "legacyFile": candidate["file"],
        "legacySha256": candidate.get("sha256"),
        "sha256Match": bool(source_image.get("sha256") and source_image.get("sha256") == candidate.get("sha256")),
    }


def compact_native_material(
    gltf_material: dict, texture_images: dict[int, dict], legacy_material: dict,
    legacy_textures: dict[str, dict], fixture_id: int, exceptions: list[dict],
    texture_counts: dict | None = None,
) -> dict | None:
    unity = ((gltf_material.get("extras") or {}).get("unity") or {})
    if not unity or not unity.get("shader"):
        exceptions.append({"fixtureId": fixture_id, "materialName": legacy_material["name"],
                           "reason": "canonical GLB material has no Unity shader extras"})
        return None
    if unity.get("shader") == "Mysekai/Fixture/Road":
        exceptions.append({"fixtureId": fixture_id, "materialName": legacy_material["name"],
                           "reason": "road material is owned by the road shader adapter"})
        return None

    image_by_property = {}
    for property_name in ("_MainTex", "_EmissionMaskTex"):
        texture = (unity.get("textures") or {}).get(property_name) or {}
        texture_index = texture.get("texture")
        image = texture_images.get(texture_index) if isinstance(texture_index, int) else None
        if image:
            image_by_property[property_name] = (texture, image)

    native_textures = {}
    texture_hash_exceptions = []
    for property_name, preferred_file in (
        ("_MainTex", legacy_material.get("texture")),
        ("_EmissionMaskTex", None),
    ):
        pair = image_by_property.get(property_name)
        if not pair:
            continue
        texture, image = pair
        legacy_file, comparison = resolve_legacy_texture(
            image, legacy_textures, preferred_file,
        )
        if not legacy_file:
            exceptions.append({"fixtureId": fixture_id, "materialName": legacy_material["name"],
                               "property": property_name, **(comparison or {})})
            continue
        if texture_counts is not None:
            key = "sourceTextureHashMatches" if comparison["sha256Match"] else "sourceTextureHashMismatches"
            texture_counts[key] += 1
        native_textures[property_name] = {
            "file": legacy_file,
        }
        scale = texture.get("scale", [1.0, 1.0])
        offset = texture.get("offset", [0.0, 0.0])
        channel = texture.get("texCoord")
        if property_name == "_MainTex":
            base_texture = ((gltf_material.get("pbrMetallicRoughness") or {}).get("baseColorTexture") or {})
            transform = (base_texture.get("extensions") or {}).get("KHR_texture_transform") or {}
            if isinstance(transform.get("texCoord"), int):
                channel = transform["texCoord"]
            elif isinstance(base_texture.get("texCoord"), int):
                channel = base_texture["texCoord"]
        if list(scale) != [1.0, 1.0]:
            native_textures[property_name]["scale"] = scale
        if list(offset) != [0.0, 0.0]:
            native_textures[property_name]["offset"] = offset
        if isinstance(channel, int) and channel != 0:
            native_textures[property_name]["channel"] = channel
        if not comparison["sha256Match"]:
            texture_hash_exceptions.append({"fixtureId": fixture_id, "materialName": legacy_material["name"],
                                            "property": property_name, **comparison,
                                            "reason": "native and retained legacy texture SHA-256 differ; legacy image retained"})
        if property_name == "_MainTex" and legacy_material.get("texture") == legacy_file \
                and "scale" not in native_textures[property_name] and "offset" not in native_textures[property_name] \
                and "channel" not in native_textures[property_name]:
            del native_textures[property_name]

    if texture_hash_exceptions:
        exceptions.extend(texture_hash_exceptions)
    floats = unity.get("floats") or {}
    valid_keywords = (unity.get("keywords") or {}).get("valid") or []
    compact = {"shader": unity["shader"]}
    if isinstance(unity.get("renderQueue"), int):
        compact["renderQueue"] = unity["renderQueue"]
    keywords = [keyword for keyword in valid_keywords if keyword in DAYTIME_KEYWORDS]
    if keywords:
        compact["validKeywords"] = keywords
    if native_textures:
        compact["textureBindings"] = native_textures
    relevant_floats = {
        name: floats[name] for name in DAYTIME_FLOAT_PROPERTIES
        if name in floats and floats[name] != DAYTIME_FLOAT_DEFAULTS[name]
    }
    if relevant_floats:
        compact["floats"] = relevant_floats
    unity_colors = unity.get("colors") or {}
    native_color = unity_colors.get("_Color")
    if isinstance(native_color, list) and len(native_color) >= 3:
        legacy_color = (legacy_material.get("color") or "").lower()
        if native_color[:4] != [1.0, 1.0, 1.0, 1.0] or legacy_color not in ("#ffffff", "#ffffffff"):
            compact.setdefault("colors", {})["_Color"] = native_color
    if floats.get("_UseEmissionColorPicker") == 1:
        emission_color = unity_colors.get("_EmissionColor")
        if isinstance(emission_color, list) and len(emission_color) >= 3:
            compact.setdefault("colors", {})["_EmissionColor"] = emission_color
        else:
            exceptions.append({"fixtureId": fixture_id, "materialName": legacy_material["name"],
                               "property": "_EmissionColor",
                               "reason": "emission color picker is active but the authored color is missing"})
    return compact


def enrich(spatial: dict, inventory: dict, cache: Path, seed: dict[str, tuple[Path, Path]],
           cache_paths: dict[str, tuple[Path, Path]], tree_hash: str, baseline: dict) -> tuple[dict, dict]:
    rows, ids_by_path = unique_model_rows(inventory)
    runtime = {int(row["fixtureId"]): row for row in spatial["runtimeAssets"]}
    inventory_by_id = {int(row["id"]): row for row in inventory["rows"]}
    report_exceptions = []
    counts = {
        "canonicalModelRows": len([row for row in inventory["rows"] if row.get("model")]),
        "uniqueModelPaths": len(rows),
        "runtimeModelRows": 0,
        "runtimeMaterials": 0,
        "matchedMaterials": 0,
        "unmatchedMaterials": 0,
        "sourceTextureHashMatches": 0,
        "sourceTextureHashMismatches": 0,
        "missingCanonicalModels": 0,
        "legacyRowsUpdated": 0,
        "alreadyNative110Rows": 0,
    }
    processed_paths = {}

    for source_row in rows:
        model_remote = source_row["model"]["path"]
        manifest_remote = source_row["modelManifest"]["path"]
        if model_remote in cache_paths:
            manifest_path, model_path = cache_paths[model_remote]
        elif model_remote in seed:
            manifest_path, model_path = seed[model_remote]
        else:
            manifest_path = cache_file(cache, manifest_remote)
            model_path = cache_file(cache, model_remote)
        if not manifest_path.is_file() or not model_path.is_file():
            raise FileNotFoundError(f"Canonical .110 source is missing for {model_remote}; run with --fetch")
        manifest, model_member = verify_asset_manifest(source_row, manifest_path, model_path)
        glb = glb_document(model_path, source_row["model"]["size"])
        texture_images, missing_source_images = source_image_hashes(glb, manifest)
        processed_paths[model_remote] = {
            "manifest": manifest,
            "manifestPath": manifest_remote,
            "modelSha256": model_member["sha256"],
            "gltf": glb,
            "textureImages": texture_images,
            "missingImages": missing_source_images,
        }

    for fixture_id, record in runtime.items():
        source_row = inventory_by_id.get(fixture_id)
        export = record.get("export") or {}
        materials = export.get("materials") or []
        if not export.get("model") or not materials:
            continue
        if record.get("source", {}).get("assetVersion") == baseline["assetVersion"] and all(
            binding.get("native", {}).get("source", {}).get("assetVersion") == baseline["assetVersion"]
            for binding in materials
        ):
            counts["alreadyNative110Rows"] += 1
            continue
        counts["runtimeModelRows"] += 1
        counts["runtimeMaterials"] += len(materials)
        if not source_row or not source_row.get("model"):
            counts["missingCanonicalModels"] += 1
            for binding in materials:
                report_exceptions.append({"fixtureId": fixture_id, "materialName": binding.get("name"),
                                          "reason": "no canonical .110 model exists in the pinned tree"})
            continue
        remote_path = source_row["model"]["path"]
        source = processed_paths[remote_path]
        gltf = source["gltf"]
        gltf_materials: dict[str, list[dict]] = {}
        for gltf_material in gltf.get("materials", []):
            name = gltf_material.get("name")
            if isinstance(name, str):
                gltf_materials.setdefault(name, []).append(gltf_material)
        texture_images = source["textureImages"]
        legacy_textures = {texture["file"]: texture for texture in export.get("textures", [])
                           if isinstance(texture.get("file"), str)}
        updated_any = False
        for legacy_material in materials:
            name = legacy_material.get("name")
            candidates = gltf_materials.get(name, [])
            if len(candidates) != 1:
                counts["unmatchedMaterials"] += 1
                report_exceptions.append({"fixtureId": fixture_id, "materialName": name,
                                          "reason": "canonical GLB material name is missing or ambiguous",
                                          "candidateCount": len(candidates)})
                continue
            compact = compact_native_material(candidates[0], texture_images, legacy_material,
                                              legacy_textures, fixture_id, report_exceptions, counts)
            if compact is None:
                counts["unmatchedMaterials"] += 1
                continue
            legacy_material["native"] = compact
            counts["matchedMaterials"] += 1
            updated_any = True
        if updated_any and source_row["modelStatus"] != "normal":
            report_exceptions.append({"fixtureId": fixture_id,
                                      "reason": f"canonical source uses modelStatus={source_row['modelStatus']}"})
        if updated_any:
            export["nativeMaterialSource"] = {
                "assetVersion": baseline["assetVersion"],
                "modelPath": remote_path,
                "modelSha256": source["modelSha256"],
                "manifestFingerprint": source["manifest"].get("fingerprint"),
                "treeInventorySha256": tree_hash,
            }
            counts["legacyRowsUpdated"] += 1
        for missing in source["missingImages"]:
            report_exceptions.append({"fixtureId": fixture_id,
                                      "reason": "canonical GLB source image lacks a manifest texture hash",
                                      **missing})

    coverage = {
        "schemaVersion": 1,
        "assetVersion": baseline["assetVersion"],
        "assetRevision": baseline["assetRevision"],
        "canonicalTreeSha256": inventory["canonicalTreeSha256"],
        "treeInventoryPath": str(baseline["nativeAssetInventory"]["treeInventory"]).replace("\\", "/"),
        "treeInventorySha256": tree_hash,
        "mapping": {
            "model": "fixture ID to pinned canonical .110 model path; shared GLB paths are deduplicated",
            "material": "exact unique material name in the legacy export and canonical GLB",
            "texture": "GLB Unity texture property to exact legacy texture name, with manifest SHA-256 comparison",
            "texturePolicy": "legacy exported texture bytes remain unchanged; SHA mismatches are listed per material and binding even when the redundant MainTex binding is omitted from runtime metadata",
            "fields": "shader, render queue, alpha/blend/depth/cull/shadow, toon, emission, source linear colors, and texture-role properties used by the daytime adapter",
            "compactProjection": "shader defaults are omitted; unchanged MainTex references stay in the legacy texture field; picker emission keeps authored color while mask emission keeps its exact legacy texture name and UV channel",
        },
        "daytimePreview": {
            "staticSource": "Serialized 7.1.0.110 global SUNNY and home-site angle parameters",
            "historicalGpuStateVerified": False,
            "previewChoices": {
                "edgeThreshold": {"value": 0.65, "basis": "Basic material shader default; historic global value unavailable"},
                "edgeSmoothness": {"value": 0.04, "basis": "Basic material shader default; historic global value unavailable"},
                "emissionGain": {"value": 0.12, "basis": "Editor preview gain; game emission attachment composite unavailable"},
            },
        },
        "counts": counts,
        "exceptions": report_exceptions,
    }
    return spatial, coverage


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True, help="External source cache for canonical .110 model inputs")
    parser.add_argument("--fetch", action="store_true", help="Download missing canonical manifests and GLBs")
    parser.add_argument("--seed-index", type=Path, help="Optional already acquired #4 index.json to reuse authenticated models")
    parser.add_argument("--seed-cache", type=Path, help="Cache directory paired with --seed-index")
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--write", action="store_true", help="Write runtime metadata and the coverage report")
    args = parser.parse_args()
    if args.workers < 1 or args.workers > 16:
        parser.error("--workers must be between 1 and 16")

    cache = args.cache.resolve()
    if cache.is_relative_to(ROOT.resolve()):
        parser.error("--cache must be outside the repository; source models stay in the external cache")
    cache.mkdir(parents=True, exist_ok=True)
    baseline, inventory = pinned_inventory()
    tree_hash = baseline["nativeAssetInventory"]["treeInventorySha256"]
    rows, _ = unique_model_rows(inventory)
    seed = {}
    if args.seed_index or args.seed_cache:
        if not args.seed_index or not args.seed_cache:
            parser.error("--seed-index and --seed-cache must be provided together")
        seed = seed_from_issue4(args.seed_index.resolve(), args.seed_cache.resolve())

    cache_paths: dict[str, tuple[Path, Path]] = {}
    downloader = Downloader(inventory["base"], cache)
    if args.fetch:
        pending = [row for row in rows if row["model"]["path"] not in seed]
        failures = []
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futures = {pool.submit(downloader.fetch_model_row, row): row for row in pending}
            for index, future in enumerate(as_completed(futures), 1):
                row = futures[future]
                try:
                    manifest_path, model_path = future.result()
                    cache_paths[row["model"]["path"]] = (Path(manifest_path), Path(model_path))
                except Exception as error:  # collect all unavailable rows before stopping
                    failures.append({"fixtureId": row["id"], "modelPath": row["model"]["path"], "error": str(error)})
                if index % 50 == 0 or index == len(pending):
                    print(f"Fetched {index}/{len(pending)} unique canonical models", flush=True)
        if failures:
            raise RuntimeError(json.dumps({"failedModelCount": len(failures), "failures": failures[:25]}, indent=2))

    for row in rows:
        remote = row["model"]["path"]
        if remote in cache_paths or remote in seed:
            continue
        manifest_path = cache_file(cache, row["modelManifest"]["path"])
        model_path = cache_file(cache, remote)
        if manifest_path.is_file() and model_path.is_file():
            cache_paths[remote] = (manifest_path, model_path)

    spatial = read_json(SPATIAL_PATH)
    enriched, coverage = enrich(spatial, inventory, cache, seed, cache_paths, tree_hash, baseline)
    coverage["counts"]["seededSourceModels"] = len(seed)
    coverage["counts"]["cachedSourceModels"] = len(cache_paths)
    report_text = json.dumps(coverage, ensure_ascii=False, indent=2) + "\n"
    if args.write:
        atomic_write(SPATIAL_PATH, (json.dumps(enriched, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        atomic_write(DEFAULT_REPORT_PATH, report_text.encode("utf-8"))
    print(json.dumps({"write": args.write, "cache": str(cache), **coverage["counts"]}, indent=2))


if __name__ == "__main__":
    main()
