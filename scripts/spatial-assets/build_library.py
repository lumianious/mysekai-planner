"""Build the pinned static native fixture library from a local bundle cache.

The default operation is fully offline. Pass --download to fetch only the
transitive dependency closure already declared by the pinned asset index.
No master, index, version, or account endpoints are queried or refreshed.
"""

import argparse
import hashlib
import importlib.metadata
import io
import json
import os
import importlib.util
import math
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from copy import deepcopy
from pathlib import Path, PurePosixPath

import extract_selected


ROOT = Path(__file__).resolve().parents[2]
PROBE_ROOT = Path(r"D:\Personal\.mysekai-model-probe-20261008")
DEFAULT_BUNDLE_DIR = PROBE_ROOT / "bundles"
INDEX_PATH = PROBE_ROOT / "asset-index.json"
VERSIONS_PATH = PROBE_ROOT / "versions.json"
GAME_VERSION_PATH = PROBE_ROOT / "game-version.json"
DEFAULT_MANIFEST_PATH = ROOT / "src" / "data" / "spatialAssets.json"
DEFAULT_OUTPUT_ROOT = ROOT / "public" / "spatial-assets"
DEFAULT_STATE_PATH = PROBE_ROOT / "phase3-bulk-build-state.json"
DEFAULT_ACQUISITION_REPORT = PROBE_ROOT / "phase3-bulk-acquisition.json"
SCOPE = "outdoor-non-system"
_UNITYFS_VALIDATOR = None


def validate_unityfs_file(path: Path) -> None:
    """Use the existing sekai-assets-updater stored-bundle validator."""
    global _UNITYFS_VALIDATOR
    if _UNITYFS_VALIDATOR is not None:
        _UNITYFS_VALIDATOR.validate_unityfs_bundle(path, path.stat().st_size)
        return
    validator_path = PROBE_ROOT / "sekai-assets-updater" / "updater" / "net" / "integrity.py"
    spec = importlib.util.spec_from_file_location("_spatial_asset_integrity", validator_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load existing UnityFS validator: {validator_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.validate_unityfs_bundle(path, path.stat().st_size)
    _UNITYFS_VALIDATOR = module


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def bytes_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(data)
    os.replace(temporary, path)


def bundle_name_candidates(assetbundle_name: str) -> list[str]:
    if assetbundle_name.startswith("mysekai/fixture/"):
        return [assetbundle_name]
    return [assetbundle_name, f"mysekai/fixture/{assetbundle_name}"]


def selected_fixtures(snapshot: list[dict]) -> list[dict]:
    return [fixture for fixture in snapshot
            if fixture.get("mysekaiSettableSiteType") != "room"
            and fixture.get("mysekaiFixtureType") != "system"]


def fixture_root_map(fixtures: list[dict], index: dict) -> tuple[dict[str, list[dict]], dict[int, str]]:
    roots: dict[str, list[dict]] = {}
    by_id = {}
    for fixture in fixtures:
        assetbundle_name = fixture.get("assetbundleName")
        resolved = next((name for name in bundle_name_candidates(assetbundle_name)
                         if name in index["bundles"]), None)
        # For missing roots, preserve the canonical path expected in the index.
        root = resolved or next((name for name in bundle_name_candidates(assetbundle_name)
                                 if name.startswith("mysekai/fixture/")), assetbundle_name)
        roots.setdefault(root, []).append(fixture)
        by_id[int(fixture["id"])] = root
    return roots, by_id


def transitive_closure(root: str, index: dict) -> list[str]:
    result = set()
    pending = [root]
    while pending:
        name = pending.pop()
        if name in result:
            continue
        entry = index["bundles"].get(name)
        if entry is None:
            raise KeyError(name)
        result.add(name)
        pending.extend(entry.get("dependencies", []))
    return sorted(result)


def validate_pinned_sources(manifest: dict, index_bytes: bytes, index: dict,
                            versions: dict, game_version: dict) -> None:
    source = manifest["source"]
    index_hash = bytes_sha256(index_bytes)
    if index_hash != source["assetIndexSha256"]:
        raise ValueError(f"Pinned asset index hash mismatch: {index_hash}")
    if versions.get("appVersion") != source["appVersion"]:
        raise ValueError("Cached app version does not match spatial asset manifest")
    if versions.get("assetVersion") != source["assetVersion"]:
        raise ValueError("Cached asset version does not match spatial asset manifest")
    if versions.get("assetHash") != source["assetHash"]:
        raise ValueError("Cached asset hash does not match spatial asset manifest")
    if source.get("appHash") and versions.get("appHash") != source["appHash"]:
        raise ValueError("Cached app hash does not match spatial asset manifest")
    if game_version.get("assetbundleHostHash") != source["assetHostHash"]:
        raise ValueError("Cached asset host does not match spatial asset manifest")
    if index.get("version") != source["assetVersion"] or index.get("os") != source["targetPlatform"]:
        raise ValueError("Asset index version/platform differs from the pinned manifest")


def closure_for_catalogue(root_map: dict[str, list[dict]], index: dict) -> tuple[list[str], dict[str, list[str]]]:
    closure_by_root = {}
    all_bundles = set()
    for root in sorted(root_map):
        if root not in index["bundles"]:
            continue
        closure = transitive_closure(root, index)
        closure_by_root[root] = closure
        all_bundles.update(closure)
    return sorted(all_bundles), closure_by_root


def _bundle_local_path(bundle_dir: Path, bundle_name: str) -> Path:
    return extract_selected.safe_bundle_path(bundle_dir, bundle_name)


def _pinned_index_entry(bundle_name: str, index: dict) -> dict:
    entry = index["bundles"].get(bundle_name)
    if entry is None:
        raise KeyError(f"Bundle is not declared in the pinned asset index: {bundle_name}")
    return entry


def download_closure(bundle_names: list[str], *, bundle_dir: Path, index: dict,
                     versions: dict, game_version: dict, max_workers: int,
                     report_path: Path) -> dict:
    """Download exact indexed decoded bundles; only callers pass --download."""
    from http.cookies import SimpleCookie
    import requests
    from sssekai.abcache import (AbCache, AbCacheConfig, AbCacheIndex,
                                 SekaiGameVersionData, fromdict)
    from sssekai.crypto.AssetBundle import decrypt_iter

    config = AbCacheConfig(
        "jp", versions["appVersion"], "android", versions["appHash"],
        asset_version=versions["assetVersion"], asset_hash=versions["assetHash"])
    cache = AbCache(config)
    cache.database.sekai_gameversion_data = fromdict(
        SekaiGameVersionData, game_version, warn_missing_fields=False)
    cache.database.sekai_abcache_index = fromdict(
        AbCacheIndex, index, warn_missing_fields=False)

    signing_session = requests.Session()
    signature = signing_session.post(cache.SEKAI_ISSUE_SIGNATURE_ENDPOINT, timeout=30)
    signature.raise_for_status()
    cookie = SimpleCookie()
    for header in signature.raw.headers.getlist("Set-Cookie"):
        cookie.load(header)
    cookie_header = "; ".join(f"{name}={item.value}" for name, item in cookie.items() if item.value)
    if not cookie_header:
        raise RuntimeError("Pinned CDN signature endpoint returned no usable cookies")

    bundle_dir.mkdir(parents=True, exist_ok=True)
    already_cached = []
    to_download = []
    for name in bundle_names:
        _pinned_index_entry(name, index)
        path = _bundle_local_path(bundle_dir, name)
        if path.is_file():
            try:
                validate_unityfs_file(path)
                already_cached.append(name)
                continue
            except Exception:
                pass
        to_download.append(name)

    results = []

    def download_one(name: str) -> dict:
        entry = _pinned_index_entry(name, index)
        cached_entry = cache.get_entry_by_bundle_name(name)
        if cached_entry is None:
            raise KeyError(f"AbCache could not resolve pinned index entry: {name}")
        url = cache.get_entry_download_url(cached_entry)
        with requests.Session() as session:
            response = session.get(url, headers={"Cookie": cookie_header}, timeout=(20, 120))
            response.raise_for_status()
            encrypted = response.content
            content_length = response.headers.get("Content-Length")
            if content_length is not None and int(content_length) != len(encrypted):
                raise ValueError(f"HTTP Content-Length mismatch for {name}")
        decoded = b"".join(bytes(chunk) for chunk in decrypt_iter(io.BytesIO(encrypted).read))
        destination = _bundle_local_path(bundle_dir, name)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=f".{destination.name}.", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(decoded)
        try:
            validate_unityfs_file(temporary)
            os.replace(temporary, destination)
        finally:
            if temporary.exists():
                temporary.unlink()
        return {"bundleName": name, "decodedBytes": len(decoded), "sha256": bytes_sha256(decoded),
                "indexedDecodedBytes": int(entry["fileSize"]),
                "indexedSizeMatches": len(decoded) == int(entry["fileSize"]), "status": "downloaded"}

    completed = 0
    failures = []
    with ThreadPoolExecutor(max_workers=max(1, min(max_workers, 6))) as pool:
        futures = {pool.submit(download_one, name): name for name in to_download}
        for future in as_completed(futures):
            name = futures[future]
            try:
                result = future.result()
                results.append(result)
            except Exception as error:  # retain exact per-bundle failure and continue the closure
                failures.append({"bundleName": name, "status": "download-failed",
                                 "reason": f"{type(error).__name__}: {error}"})
            completed += 1
            if completed % 50 == 0 or completed == len(to_download):
                print(f"Downloaded {completed}/{len(to_download)} missing bundles", flush=True)

    report = {
        "assetVersion": versions["assetVersion"],
        "indexSha256": bytes_sha256(INDEX_PATH.read_bytes()),
        "closureCount": len(bundle_names),
        "closureDecodedBytes": sum(_pinned_index_entry(name, index)["fileSize"] for name in bundle_names),
        "alreadyCachedCount": len(already_cached),
        "downloadedCount": len(results),
        "failures": failures,
        "bundles": sorted(results + [
            {"bundleName": name,
             "decodedBytes": _bundle_local_path(bundle_dir, name).stat().st_size,
             "indexedDecodedBytes": _pinned_index_entry(name, index)["fileSize"],
             "indexedSizeMatches": _bundle_local_path(bundle_dir, name).stat().st_size == _pinned_index_entry(name, index)["fileSize"],
             "sha256": file_sha256(_bundle_local_path(bundle_dir, name)),
             "status": "cached"}
            for name in already_cached
        ], key=lambda item: item["bundleName"]),
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    signing_session.close()
    if failures:
        raise RuntimeError(f"Bundle acquisition had {len(failures)} failures; see {report_path}")
    return report


def _state_matches(state: dict, pins: dict) -> bool:
    return state.get("pins") == pins


def _load_state(path: Path, pins: dict) -> dict:
    if not path.is_file():
        return {"pins": pins, "completed": {}}
    state = json.loads(path.read_text(encoding="utf-8"))
    if not _state_matches(state, pins):
        return {"pins": pins, "completed": {}}
    state.setdefault("completed", {})
    return state


def _cached_result_is_valid(result: dict, bundle_dir: Path, output_root: Path) -> bool:
    try:
        for name, digest in result.get("inputHashes", {}).items():
            path = _bundle_local_path(bundle_dir, name)
            if not path.is_file() or file_sha256(path) != digest:
                return False
        for relative, digest in result["outputHashes"].items():
            path = extract_selected.safe_output_path(output_root, relative)
            if not path.is_file() or file_sha256(path) != digest:
                return False
        return True
    except (KeyError, OSError, ValueError):
        return False


def build_library(*, manifest: dict, snapshot: list[dict], index: dict, versions: dict,
                   bundle_dir: Path,
                   output_root: Path, state_path: Path, manifest_path: Path,
                   provenance_path: Path, progress_every: int = 50,
                   refresh_roots: set[str] | None = None) -> dict:
    fixtures = selected_fixtures(snapshot)
    root_map, _ = fixture_root_map(fixtures, index)
    closure, closure_by_root = closure_for_catalogue(root_map, index)
    source = manifest["source"]
    pins = {
        "masterRevision": manifest["catalogue"]["masterRevision"],
        "assetVersion": source["assetVersion"],
        "assetHash": source["assetHash"],
        "assetIndexSha256": source["assetIndexSha256"],
    }
    state = _load_state(state_path, pins)
    bundle_hashes: dict[str, str] = {}

    def checked_bundle(name: str) -> tuple[Path, bytes, str]:
        path = _bundle_local_path(bundle_dir, name)
        _pinned_index_entry(name, index)
        if not path.is_file():
            raise FileNotFoundError(f"Pinned bundle is missing from cache: {name}")
        validate_unityfs_file(path)
        data = path.read_bytes()
        digest = bundle_hashes.get(name)
        if digest is None:
            digest = bytes_sha256(data)
            bundle_hashes[name] = digest
        return path, data, digest

    root_exports: dict[str, dict] = {}
    errors_by_root: dict[str, tuple[str, str]] = {}
    processed = 0
    successful_roots = 0
    for root in sorted(root_map):
        fixture_group = root_map[root]
        if root not in index["bundles"]:
            errors_by_root[root] = ("missing-source", "Bundle root is absent from the pinned asset index")
            processed += 1
            continue

        saved = state["completed"].get(root)
        if root not in (refresh_roots or set()) and saved and _cached_result_is_valid(saved, bundle_dir, output_root):
            root_exports[root] = saved["asset"]
            for name, digest in saved.get("inputHashes", {}).items():
                bundle_hashes[name] = digest
            processed += 1
            successful_roots += 1
            if processed % progress_every == 0 or processed == len(root_map):
                print(f"Converted {processed}/{len(root_map)} unique roots; {successful_roots} exports reused/generated", flush=True)
            continue

        files = []
        dependencies = closure_by_root[root]
        input_hashes = {}
        try:
            for name in dependencies:
                _, data, digest = checked_bundle(name)
                input_hashes[name] = digest
                files.append((name, data))
            root_fixture = fixture_group[0]
            directory = root_fixture["assetbundleName"]
            if PurePosixPath(directory).name != directory or directory in {".", ".."}:
                raise ValueError(f"Unsafe assetbundleName for output: {directory}")
            asset_for_export = {
                "fixtureId": int(root_fixture["id"]),
                "key": _runtime_key(root),
                "source": {
                    "bundleName": root,
                    "sha256": input_hashes[root],
                    "dependencies": [
                        {"bundleName": name, "sha256": input_hashes[name]}
                        for name in dependencies if name != root
                    ],
                },
                "export": {"directory": directory, "model": "model.fbx"},
            }
            outputs, native = extract_selected.extract_asset(asset_for_export, files)
            for relative, data in outputs.items():
                destination = extract_selected.safe_output_path(output_root, relative)
                if destination.is_file() and file_sha256(destination) == bytes_sha256(data):
                    continue
                atomic_write(destination, data)
            export = {
                "directory": directory,
                "model": "model.fbx",
                "modelSha256": native["modelSha256"],
                "textures": native["textures"],
                "materials": native["materials"],
                "hiddenNodes": native["hiddenNodes"],
                "bounds": native["bounds"],
                "meshCount": native["meshCount"],
            }
            asset_record = {
                "key": _runtime_key(root),
                "source": {
                    "bundleName": root,
                    "sha256": input_hashes[root],
                    "prefab": native["prefab"],
                    "prefabPathId": native["prefabPathId"],
                    "dependencies": [
                        {"bundleName": name, "sha256": input_hashes[name]}
                        for name in dependencies if name != root
                    ],
                },
                "export": export,
                "validation": {
                    "geometry": "native-corners-verified" if root in {
                        "mysekai/fixture/mdl_mis0001_fixture_table1",
                        "mysekai/fixture/mdl_mis0001_fixture_lamp1",
                    } else "static-export-checked",
                    "appearance": "approximate",
                    "spatialRules": "provisional",
                },
            }
            output_hashes = {relative: bytes_sha256(data) for relative, data in outputs.items()}
            root_exports[root] = asset_record
            state["completed"][root] = {
                "asset": asset_record,
                "inputHashes": input_hashes,
                "outputHashes": output_hashes,
            }
            successful_roots += 1
        except FileNotFoundError as error:
            errors_by_root[root] = ("missing-source", str(error))
        except Exception as error:
            errors_by_root[root] = ("conversion-failed", f"{type(error).__name__}: {error}")

        processed += 1
        if processed % progress_every == 0 or processed == len(root_map):
            state_path.parent.mkdir(parents=True, exist_ok=True)
            state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"Converted {processed}/{len(root_map)} unique roots; {successful_roots} exports available", flush=True)

    # Restore shared dependency records from the source cache only after every
    # root has been processed. Each runtime fixture still carries its own closure.
    for name in closure:
        if name not in bundle_hashes:
            try:
                _, _, digest = checked_bundle(name)
                bundle_hashes[name] = digest
            except Exception:
                continue

    runtime_assets = []
    exceptions = []
    for fixture in fixtures:
        fixture_id = int(fixture["id"])
        root = next((candidate for candidate in root_map
                     if fixture in root_map[candidate]), None)
        asset = root_exports.get(root)
        if asset is not None:
            instance = deepcopy(asset)
            instance["fixtureId"] = fixture_id
            instance["key"] = _runtime_key(root)
            runtime_assets.append(instance)
            continue
        status, reason = errors_by_root.get(root, ("conversion-failed", "Root conversion did not produce an export"))
        entry = index["bundles"].get(root)
        record = {
            "key": _runtime_key(root),
            "fixtureId": fixture_id,
            "source": {"bundleName": root},
            "validation": {"geometry": status, "appearance": "approximate",
                           "spatialRules": "provisional"},
        }
        if entry is not None:
            record["source"]["sha256"] = bundle_hashes.get(root)
            record["source"]["dependencies"] = [
                {"bundleName": name, "sha256": bundle_hashes.get(name)}
                for name in closure_by_root.get(root, []) if name != root
            ]
            if status == "conversion-failed":
                record["source"]["sha256"] = bundle_hashes.get(root)
        runtime_assets.append(record)
        exceptions.append({"fixtureId": fixture_id, "bundleName": root,
                           "reason": reason, "status": status})

    source_bundle_names = set(root_map)
    shared_dependencies = [
        {"bundleName": name, "sha256": bundle_hashes[name]}
        for name in sorted(set(closure) - source_bundle_names)
        if name in bundle_hashes
    ]
    output_paths = set()
    for root in root_exports:
        output_paths.update(state["completed"].get(root, {}).get("outputHashes", {}))
    total_exported_bytes = sum(
        extract_selected.safe_output_path(output_root, relative).stat().st_size
        for relative in output_paths
        if extract_selected.safe_output_path(output_root, relative).is_file())
    completed_fixture_count = sum(1 for item in runtime_assets if item.get("export"))
    completed_root_count = len(root_exports)
    manifest_out = deepcopy(manifest)
    manifest_out["schemaVersion"] = 2
    manifest_out["captureDate"] = source.get("captureDate", manifest.get("captureDate", "2026-10-09"))
    manifest_out["catalogue"] = {
        **manifest.get("catalogue", {}),
        "scope": SCOPE,
        "fixtureCount": len(fixtures),
        "uniqueBundleCount": len(root_map),
        "indexedRootCount": sum(1 for name in root_map if name in index["bundles"]),
        "convertedRootCount": completed_root_count,
        "runtimeFixtureCount": completed_fixture_count,
        "assetCompatibility": "pinned-asset-index-and-native-prefab; appearance-approximate; spatial-rules-provisional",
    }
    manifest_out["source"] = {
        **source,
        "unityVersion": "2022.3.21f1",
        "unityRsVersion": "0.5.3",
        "assetIndexSha256": bytes_sha256(INDEX_PATH.read_bytes()),
        "appHash": versions.get("appHash"),
        "sharedDependencies": shared_dependencies,
    }
    manifest_out["acceptance"] = {
        "appearance": "Approximate native geometry and static material textures are accepted for the usable catalogue; shader and lighting differences are improvement items.",
        "spatialRules": "Placement, rotation, road connection, fence variant, stacking, and collision rules remain provisional.",
    }
    manifest_out["runtimeAssets"] = runtime_assets
    manifest_out["sourceOnly"] = []
    manifest_out["exceptions"] = exceptions
    manifest_out["build"] = {
        "fixtureCount": len(fixtures),
        "uniqueRootCount": len(root_map),
        "indexedRootCount": len(closure_by_root),
        "convertedRootCount": completed_root_count,
        "runtimeFixtureCount": completed_fixture_count,
        "missingSourceCount": sum(1 for item in exceptions if item["status"] == "missing-source"),
        "conversionFailedCount": sum(1 for item in exceptions if item["status"] == "conversion-failed"),
        "dependencyClosureCount": len(closure),
        "dependencyClosureDecodedBytes": sum(
            _bundle_local_path(bundle_dir, name).stat().st_size for name in closure
            if _bundle_local_path(bundle_dir, name).is_file()),
        "dependencyClosureIndexedBytes": sum(index["bundles"][name]["fileSize"] for name in closure),
        "exportedBytes": total_exported_bytes,
    }
    validate_manifest_outputs(manifest_out, fixtures, output_root)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest_out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    provenance = {
        "schemaVersion": 1,
        "catalogue": manifest_out["catalogue"],
        "source": {key: manifest_out["source"].get(key) for key in (
            "appVersion", "appHash", "assetVersion", "targetPlatform", "assetHash", "assetHostHash",
            "unityVersion", "unityRsVersion", "assetIndexSha256")},
        "bundleHashes": [
            {"bundleName": name,
             "decodedBytes": _bundle_local_path(bundle_dir, name).stat().st_size,
             "indexedDecodedBytes": index["bundles"][name]["fileSize"],
             "indexedSizeMatches": _bundle_local_path(bundle_dir, name).stat().st_size == index["bundles"][name]["fileSize"],
             "sha256": bundle_hashes.get(name)}
            for name in sorted(closure)
        ],
        "build": manifest_out["build"],
        "exceptions": exceptions,
    }
    provenance_path.parent.mkdir(parents=True, exist_ok=True)
    provenance_path.write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest_out


def validate_manifest_outputs(manifest: dict, fixtures: list[dict], output_root: Path) -> None:
    """Fail publication if any manifest-advertised static export is incomplete."""
    runtime_assets = manifest["runtimeAssets"]
    expected_ids = {int(fixture["id"]) for fixture in fixtures}
    actual_ids = {int(asset["fixtureId"]) for asset in runtime_assets}
    if len(runtime_assets) != len(expected_ids) or actual_ids != expected_ids:
        raise ValueError("Runtime manifest must account for every selected fixture ID exactly once")
    for asset in runtime_assets:
        export = asset.get("export")
        if not export:
            if asset.get("validation", {}).get("geometry") not in {"missing-source", "conversion-failed"}:
                raise ValueError(f"Unavailable fixture {asset['fixtureId']} has no explicit geometry status")
            continue
        directory = export["directory"]
        model = export.get("model", "model.fbx")
        relative_model = f"{directory}/{model}"
        model_path = extract_selected.safe_output_path(output_root, relative_model)
        if not model_path.is_file() or file_sha256(model_path) != export["modelSha256"]:
            raise ValueError(f"Advertised model is missing or has a hash mismatch: {relative_model}")
        texture_files = {}
        for texture in export.get("textures", []):
            filename = texture["file"]
            if filename in texture_files:
                raise ValueError(f"Duplicate texture record for fixture {asset['fixtureId']}: {filename}")
            texture_files[filename] = texture
            relative = f"{directory}/{filename}"
            path = extract_selected.safe_output_path(output_root, relative)
            if not path.is_file() or file_sha256(path) != texture["sha256"]:
                raise ValueError(f"Advertised texture is missing or has a hash mismatch: {relative}")
        for material in export.get("materials", []):
            filename = material.get("texture")
            if filename and filename not in texture_files:
                raise ValueError(f"Material {material['name']} references an unadvertised texture")
        bounds = export.get("bounds", {})
        low, high = bounds.get("min", []), bounds.get("max", [])
        if len(low) != 3 or len(high) != 3:
            raise ValueError(f"Fixture {asset['fixtureId']} has incomplete prefab bounds")
        if any(not isinstance(value, (int, float)) or not math.isfinite(value)
               for value in low + high):
            raise ValueError(f"Fixture {asset['fixtureId']} has non-finite prefab bounds")
        if any(low[axis] > high[axis] for axis in range(3)):
            raise ValueError(f"Fixture {asset['fixtureId']} has inverted prefab bounds")


def _runtime_key(bundle_name: str) -> str:
    short_name = bundle_name.rsplit("/", 1)[-1]
    if short_name == "mdl_mis0001_fixture_table1":
        return "table"
    if short_name == "mdl_mis0001_fixture_lamp1":
        return "lamp"
    return bundle_name


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle-dir", type=Path, default=DEFAULT_BUNDLE_DIR)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST_PATH)
    parser.add_argument("--output-root", type=Path, default=DEFAULT_OUTPUT_ROOT)
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE_PATH)
    parser.add_argument("--provenance", type=Path,
                        default=DEFAULT_OUTPUT_ROOT / "provenance.json")
    parser.add_argument("--download", action="store_true",
                        help="Fetch only the pinned catalogue dependency closure before conversion.")
    parser.add_argument("--workers", type=int, default=6,
                        help="Concurrent bundle downloads, capped at six.")
    parser.add_argument("--refresh-fixture-id", type=int, action="append", default=[],
                        help="Re-export a fixture's shared root instead of reusing its checkpoint.")
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    unity_rs_version = manifest.get("source", {}).get("unityRsVersion", "0.5.3")
    if importlib.metadata.version("unity-rs") != unity_rs_version:
        raise RuntimeError(f"Install unity-rs=={unity_rs_version}")
    snapshot_path = ROOT / "src" / "data" / "snapshot" / "mysekaiFixtures.json"
    snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
    index_bytes = INDEX_PATH.read_bytes()
    index = json.loads(index_bytes)
    versions = json.loads(VERSIONS_PATH.read_text(encoding="utf-8"))
    game_version = json.loads(GAME_VERSION_PATH.read_text(encoding="utf-8"))
    validate_pinned_sources(manifest, index_bytes, index, versions, game_version)
    fixtures = selected_fixtures(snapshot)
    root_map, root_by_fixture_id = fixture_root_map(fixtures, index)
    closure, _ = closure_for_catalogue(root_map, index)
    print(f"Pinned scope: {len(fixtures)} fixtures, {len(root_map)} roots, "
          f"{len(closure)} closure bundles", flush=True)

    if args.download:
        report = download_closure(
            closure, bundle_dir=args.bundle_dir, index=index, versions=versions,
            game_version=game_version, max_workers=args.workers,
            report_path=DEFAULT_ACQUISITION_REPORT)
        print(f"Acquisition complete: {report['downloadedCount']} new bundles, "
              f"{report['alreadyCachedCount']} cached", flush=True)
    result = build_library(
        manifest=manifest, snapshot=snapshot, index=index, versions=versions,
        bundle_dir=args.bundle_dir, output_root=args.output_root,
        state_path=args.state, manifest_path=args.manifest,
        provenance_path=args.provenance,
        refresh_roots={root_by_fixture_id[fixture_id] for fixture_id in args.refresh_fixture_id
                       if fixture_id in root_by_fixture_id})
    print(json.dumps(result["build"], indent=2), flush=True)


if __name__ == "__main__":
    main()
