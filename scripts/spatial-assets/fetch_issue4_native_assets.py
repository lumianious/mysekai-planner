"""Fetch the pinned .110 native fixture manifests and their exact members."""
import argparse
import hashlib
import json
import os
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[2]
INDEX = ROOT / "scripts" / "spatial-assets" / "source-data" / "issue4-native-source-index.json"
BASELINE = ROOT / "src" / "data" / "snapshot" / "baseline.json"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_local(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"Unsafe local path in source index: {relative}")
    return path


def fetch(url: str) -> bytes:
    last_error = None
    for attempt in range(3):
        try:
            request = Request(url, headers={"User-Agent": "mysekai-planner/issue-4 native asset builder"})
            with urlopen(request, timeout=45) as response:
                if response.status != 200:
                    raise OSError(f"HTTP {response.status}: {url}")
                return response.read()
        except (HTTPError, URLError, TimeoutError, OSError) as error:
            last_error = error
            if attempt < 2:
                time.sleep(1 + attempt)
    raise RuntimeError(f"Could not fetch {url}: {last_error}")


def verify_or_fetch(base: str, root: Path, member: dict, *, verify_only: bool) -> None:
    path = safe_local(root, member["local"])
    expected_hash, expected_size = member["sha256"], int(member["size"])
    if path.is_file():
        data = path.read_bytes()
        if len(data) == expected_size and sha256(data) == expected_hash:
            return
        if verify_only:
            raise ValueError(f"Cached source member failed its pinned size or SHA-256: {path}")
    elif verify_only:
        raise FileNotFoundError(f"Missing source member: {path}")

    data = fetch(base + member["path"])
    if len(data) != expected_size or sha256(data) != expected_hash:
        raise ValueError(f"Downloaded source member failed its pinned size or SHA-256: {member['path']}")
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(data)
    os.replace(temporary, path)


def authenticate_index(index_path: Path, baseline_path: Path) -> tuple[dict, str]:
    raw = index_path.read_bytes()
    index = json.loads(raw)
    baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    expected = baseline["nativeAssetInventory"]["sourceIndexSha256"]
    if sha256(raw) != expected:
        raise ValueError("Native source index differs from the pinned baseline digest")
    if index["masterCommit"] != baseline["masterRevision"]:
        raise ValueError("Native source index and master snapshot revisions differ")
    if index["base"] != f"https://storage.pjsk.moe/jp@{baseline['assetRevision']}/":
        raise ValueError("Native source index and baseline asset revisions differ")
    records = index.get("records", [])
    if len(records) != baseline["nativeAssetInventory"]["nativeModelRecords"]:
        raise ValueError("Native source index record count differs from the pinned baseline")
    if len({record["id"] for record in records}) != len(records):
        raise ValueError("Native source index contains duplicate fixture IDs")
    return index, index["base"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=INDEX)
    parser.add_argument("--baseline", type=Path, default=BASELINE)
    parser.add_argument("--output", type=Path, required=True, help="External source cache directory")
    parser.add_argument("--verify-only", action="store_true", help="Validate cache files without network access")
    args = parser.parse_args()

    index, base = authenticate_index(args.index, args.baseline)
    cache = args.output.resolve()
    verified = 0
    for record in index["records"]:
        for entry in record["assets"].values():
            manifest_member = {key: entry[key] for key in ("path", "local", "sha256", "size")}
            verify_or_fetch(base, cache, manifest_member, verify_only=args.verify_only)
            manifest_path = safe_local(cache, entry["local"])
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            if manifest.get("fingerprint") != entry["fingerprint"]:
                raise ValueError(f"Native manifest fingerprint mismatch: {entry['path']}")
            indexed_members = entry.get("members", [])
            actual_members = manifest.get("members", [])
            for member in indexed_members:
                exact = next((candidate for candidate in actual_members
                              if candidate.get("role") == member["role"]), None)
                compared = ("sha256", "size", "extension", "media_type")
                if exact is None or any(exact.get(key) != member.get(key)
                                        for key in compared if key in member):
                    raise ValueError(f"Native member does not match its .110 manifest: {member['path']}")
                verify_or_fetch(base, cache, member, verify_only=args.verify_only)
            if len(indexed_members) != len(actual_members):
                raise ValueError(f"Native manifest member count mismatch: {entry['path']}")
            verified += 1 + len(indexed_members)
    print(f"Verified {len(index['records'])} native fixture records and {verified} manifests/members")


if __name__ == "__main__":
    main()
