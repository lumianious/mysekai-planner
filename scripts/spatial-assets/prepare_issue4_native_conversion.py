"""Verify cached .110 inputs and write Blender jobs for the pinned native source index."""
import argparse
import hashlib
import json
import os
import struct
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / "scripts" / "spatial-assets" / "source-data" / "issue4-native-source-index.json"
BASELINE = ROOT / "src" / "data" / "snapshot" / "baseline.json"
MANIFEST = ROOT / "src" / "data" / "spatialAssets.json"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def safe_local(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"Unsafe local path in source index: {relative}")
    return path


def verify_member(cache: Path, member: dict) -> Path:
    path = safe_local(cache, member["local"])
    if not path.is_file() or path.stat().st_size != int(member["size"]):
        raise ValueError(f"Missing or wrong-sized native source member: {path}")
    if sha256(path) != member["sha256"]:
        raise ValueError(f"Native source member SHA-256 mismatch: {path}")
    return path


def check_glb_images(path: Path, record: dict) -> None:
    data = path.read_bytes()
    magic, version, length, json_length, chunk_type = struct.unpack_from("<4sIIII", data)
    if (magic, version, length, chunk_type) != (b"glTF", 2, len(data), 0x4E4F534A):
        raise ValueError(f"Invalid GLB header: {path}")
    document = json.loads(data[20:20 + json_length])
    uris = [image["uri"] for image in document.get("images", [])]
    if uris != record.get("glbImageUris", []):
        raise ValueError(f"GLB external image URI list differs from pinned receipt: {path}")
    texture_members = {member["role"]: member for member in record["assets"]["model"]["members"]
                       if member["role"].startswith("texture/")}
    for image in document.get("images", []):
        role = f"texture/{Path(image['uri']).stem}"
        if role not in texture_members:
            raise ValueError(f"GLB references an unpinned native image: {image['uri']}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=INDEX)
    parser.add_argument("--baseline", type=Path, default=BASELINE)
    parser.add_argument("--manifest", type=Path, default=MANIFEST)
    parser.add_argument("--cache", type=Path, required=True, help="Authenticated source cache")
    parser.add_argument("--output", type=Path, required=True, help="Conversion output root")
    parser.add_argument("--jobs", type=Path, required=True, help="Write Blender jobs JSON here")
    args = parser.parse_args()

    index_bytes = args.index.read_bytes()
    index = json.loads(index_bytes)
    baseline = json.loads(args.baseline.read_text(encoding="utf-8"))
    if hashlib.sha256(index_bytes).hexdigest() != baseline["nativeAssetInventory"]["sourceIndexSha256"]:
        raise ValueError("Native source index differs from the pinned baseline digest")
    if index["masterCommit"] != baseline["masterRevision"]:
        raise ValueError("Native source index is not pinned to the current master snapshot")
    if index["base"] != f"https://storage.pjsk.moe/jp@{baseline['assetRevision']}/":
        raise ValueError("Native source index asset revision differs from the pinned baseline")
    old = json.loads(args.manifest.read_text(encoding="utf-8"))
    old_by_id = {str(row["fixtureId"]): row for row in old["runtimeAssets"]}
    cache, output = args.cache.resolve(), args.output.resolve()
    jobs = []
    for record in index["records"]:
        model = record["assets"]["model"]
        source_member = next((member for member in model["members"] if member["role"] == "model"), None)
        if source_member is None:
            raise ValueError(f"Native model member missing for fixture {record['id']}")
        source = verify_member(cache, source_member)
        for member in model["members"]:
            verify_member(cache, member)
        check_glb_images(source, record)
        for key, entry in record["assets"].items():
            verify_member(cache, {**entry, "local": entry["local"]})
        prior = old_by_id.get(str(record["id"]))
        directory = (prior or {}).get("export", {}).get("directory") or record["assetbundleName"]
        jobs.append({"source": str(source), "output": str((output / directory).resolve()),
                     "directory": directory, "fixtureId": record["id"]})
    expected = baseline["nativeAssetInventory"]["nativeModelRecords"]
    if len(jobs) != expected or len({job["fixtureId"] for job in jobs}) != expected:
        raise ValueError(f"Expected {expected} distinct native models, found {len(jobs)}")
    args.jobs.parent.mkdir(parents=True, exist_ok=True)
    args.jobs.write_text(json.dumps(jobs, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {len(jobs)} authenticated native model conversion jobs")


if __name__ == "__main__":
    main()
