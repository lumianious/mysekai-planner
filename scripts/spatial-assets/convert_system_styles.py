"""Fetch, convert, Edge-validate, and publish the 22 missing houses and 5 missing unit gates."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parents[1]
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from publish_issue4_native_assets import (  # noqa: E402
    browser_runtime_valid,
    file_sha256,
    glb_document,
    runtime_export,
)

BASELINE_PATH = ROOT / "src" / "data" / "snapshot" / "baseline.json"
FIXTURES_PATH = ROOT / "src" / "data" / "snapshot" / "mysekaiFixtures.json"
SPATIAL_ASSETS_PATH = ROOT / "src" / "data" / "spatialAssets.json"
OUTPUT_ROOT = ROOT / "public" / "spatial-assets"
BLENDER_EXE = Path(r"C:\tools\blender-4.5.3-windows-x64\blender.exe")
CONVERT_SCRIPT = SCRIPT_DIR / "convert_native_glb.py"
CHECK_SCRIPT = SCRIPT_DIR / "check_native_glb_fbx.py"
THREE_DIR = ROOT / "node_modules" / "three"

UNIT_GATES: list[tuple[int, str, str]] = [
    (900003, "ステージのセカイとのゲート", "mdl_non0006_gate_mmj1"),
    (900004, "ストリートのセカイとのゲート", "mdl_non0006_gate_vbs1"),
    (900005, "ワンダーランドのセカイとのゲート", "mdl_non0006_gate_wns1"),
    (900006, "誰もいないセカイとのゲート", "mdl_non0006_gate_nig1"),
    (900007, "交わるセカイのゲート", "mdl_non0006_gate_sff1"),
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch_bytes(url: str) -> bytes:
    last_error: Exception | None = None
    for attempt in range(4):
        try:
            req = Request(url, headers={"User-Agent": "mysekai-planner-system-styles/1"})
            with urlopen(req, timeout=45) as response:
                if response.status != 200:
                    raise OSError(f"HTTP {response.status}: {url}")
                return response.read()
        except (HTTPError, URLError, TimeoutError, OSError) as error:
            last_error = error
            if attempt < 3:
                time.sleep(0.8 * (attempt + 1))
    raise RuntimeError(f"Could not fetch {url}: {last_error}")


def download_verified(base: str, cache_dir: Path, remote_path: str, expected_size: int | None = None, expected_sha: str | None = None) -> Path:
    target = (cache_dir / remote_path).resolve()
    if not target.is_relative_to(cache_dir.resolve()):
        raise ValueError(f"Unsafe path: {remote_path}")
    if target.is_file():
        data = target.read_bytes()
        size_ok = expected_size is None or len(data) == expected_size
        hash_ok = expected_sha is None or sha256_bytes(data) == expected_sha
        if size_ok and hash_ok:
            return target
    data = fetch_bytes(base + remote_path)
    if expected_size is not None and len(data) != expected_size:
        raise ValueError(f"Size mismatch for {remote_path}: {len(data)} != {expected_size}")
    if expected_sha is not None and sha256_bytes(data) != expected_sha:
        raise ValueError(f"SHA-256 mismatch for {remote_path}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=f".{target.name}.", delete=False) as tmp:
        tmp_path = Path(tmp.name)
        tmp.write(data)
    os.replace(tmp_path, target)
    return target


def target_bundles() -> list[tuple[int, str, str]]:
    fixtures = json.loads(FIXTURES_PATH.read_text(encoding="utf-8"))
    houses = [
        (int(row["id"]), str(row["name"]), str(row["assetbundleName"]))
        for row in fixtures
        if row.get("mysekaiFixtureMainGenreId") == 11 and int(row["id"]) not in (1, 136)
    ]
    houses.sort(key=lambda entry: entry[0])
    return houses + UNIT_GATES


def main() -> None:
    if not BLENDER_EXE.is_file():
        raise FileNotFoundError(f"Blender not found at {BLENDER_EXE}")
    baseline = json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    asset_revision = baseline["assetRevision"]
    asset_version = baseline["assetVersion"]
    base_url = f"https://storage.pjsk.moe/jp@{asset_revision}/"

    work_dir = Path(tempfile.gettempdir()) / "mysekai-system-styles"
    cache_dir = work_dir / "cache"
    converted_dir = work_dir / "converted"
    jobs_path = work_dir / "jobs.json"
    report_path = work_dir / "qualification.json"
    work_dir.mkdir(parents=True, exist_ok=True)
    cache_dir.mkdir(parents=True, exist_ok=True)
    converted_dir.mkdir(parents=True, exist_ok=True)

    targets = target_bundles()
    print(f"Fetching {len(targets)} system style bundles from {base_url}...")

    jobs = []
    sources: dict[int, dict] = {}
    for fixture_id, name, bundle in targets:
        manifest_rel = f"mysekai/fixture/{bundle}/{bundle}.asset.json"
        manifest_file = download_verified(base_url, cache_dir, manifest_rel)
        manifest_bytes = manifest_file.read_bytes()
        manifest_sha = sha256_bytes(manifest_bytes)
        manifest = json.loads(manifest_bytes)
        manifest_name = str(manifest["name"])
        model_member = None
        for member in manifest.get("members", []):
            role = str(member["role"])
            if role != "model" and not role.startswith("texture/"):
                continue
            member_rel = f"{manifest_name}/{role}.{member['extension']}"
            member_path = download_verified(
                base_url,
                cache_dir,
                member_rel,
                expected_size=int(member["size"]),
                expected_sha=member["sha256"],
            )
            if role == "model":
                model_member = (member_rel, member, member_path)
        if model_member is None:
            raise ValueError(f"No model GLB member for {fixture_id} ({bundle})")
        model_rel, member_meta, source_glb = model_member
        jobs.append({
            "source": str(source_glb),
            "output": str((converted_dir / bundle).resolve()),
            "directory": bundle,
            "fixtureId": fixture_id,
        })
        sources[fixture_id] = {
            "bundleName": f"mysekai/fixture/{bundle}",
            "sha256": manifest_sha,
            "sourceType": "canonical-native-glb",
            "assetVersion": asset_version,
            "assetRevision": asset_revision,
            "manifestPath": manifest_rel,
            "manifestFingerprint": manifest["fingerprint"],
            "modelPath": model_rel,
            "modelSha256": member_meta["sha256"],
            "glbPath": source_glb,
        }
        print(f"  [{fixture_id}] {name} ({bundle}) -> verified")

    jobs_path.write_text(json.dumps(jobs, indent=2) + "\n", encoding="utf-8")

    env = dict(os.environ)
    env["PYTHONHASHSEED"] = "0"
    print("Running Blender 4.5.3 GLB -> FBX conversion...")
    subprocess.run(
        [
            str(BLENDER_EXE),
            "-b",
            "-t",
            "2",
            "-noaudio",
            "--factory-startup",
            "--python-use-system-env",
            "--python-exit-code",
            "1",
            "-P",
            str(CONVERT_SCRIPT),
            "--",
            str(jobs_path),
        ],
        check=True,
        env=env,
        cwd=str(ROOT),
    )

    print("Running headless Edge FBXLoader validation...")
    subprocess.run(
        [
            sys.executable,
            str(CHECK_SCRIPT),
            str(jobs_path),
            str(report_path),
            "--three",
            str(THREE_DIR),
            "--runtime-acceptance",
            "--write-exports",
        ],
        check=True,
        cwd=str(ROOT),
    )

    report = json.loads(report_path.read_text(encoding="utf-8"))
    if len(report) != len(jobs):
        raise ValueError(f"Expected {len(jobs)} validation rows, got {len(report)}")

    manifest_doc = json.loads(SPATIAL_ASSETS_PATH.read_text(encoding="utf-8"))
    by_fixture_id = {int(row["fixtureId"]): row for row in manifest_doc["runtimeAssets"]}

    for job, validation in zip(jobs, report):
        fixture_id = int(job["fixtureId"])
        bundle = str(job["directory"])
        out_dir = Path(job["output"])
        if not browser_runtime_valid(validation):
            raise ValueError(f"Runtime validation failed for {fixture_id} ({bundle}): {validation}")
        conversion = json.loads((out_dir / "conversion.json").read_text(encoding="utf-8"))
        src = sources[fixture_id]
        glb = glb_document(src["glbPath"])
        if conversion.get("sourceSha256") != file_sha256(src["glbPath"]):
            raise ValueError(f"Source SHA mismatch for {fixture_id}")

        export = runtime_export(conversion, validation, bundle, glb, asset_version)
        dest_dir = OUTPUT_ROOT / bundle
        dest_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_dir / export["model"], dest_dir / export["model"])
        for tex in export.get("textures", []):
            shutil.copy2(out_dir / tex["file"], dest_dir / tex["file"])

        record = {
            "key": src["bundleName"],
            "source": {
                "bundleName": src["bundleName"],
                "sha256": src["sha256"],
                "sourceType": src["sourceType"],
                "assetVersion": src["assetVersion"],
                "assetRevision": src["assetRevision"],
                "manifestPath": src["manifestPath"],
                "manifestFingerprint": src["manifestFingerprint"],
                "modelPath": src["modelPath"],
                "modelSha256": src["modelSha256"],
            },
            "export": export,
            "validation": {
                "geometry": "native-glb-fbx-browser-loader; triangle-parity-measured",
                "appearance": "approximate",
                "spatialRules": "provisional",
            },
            "fixtureId": fixture_id,
        }
        by_fixture_id[fixture_id] = record

    manifest_doc["runtimeAssets"] = [by_fixture_id[fid] for fid in sorted(by_fixture_id)]
    SPATIAL_ASSETS_PATH.write_text(json.dumps(manifest_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Published {len(jobs)} system styles cleanly! Total runtimeAssets = {len(manifest_doc['runtimeAssets'])}")


if __name__ == "__main__":
    main()
