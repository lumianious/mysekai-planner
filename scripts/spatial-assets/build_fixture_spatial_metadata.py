import argparse
import hashlib
import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / "scripts" / "spatial-assets" / "source-data"
MASTER_PATH = ROOT / "src" / "data" / "snapshot" / "mysekaiFixtures.json"
BASELINE_PATH = ROOT / "src" / "data" / "snapshot" / "baseline.json"
OUTPUT_PATH = ROOT / "src" / "data" / "fixtureSpatialMetadata.json"
ASSET_REVISION = "7.1.0.110-337ea503-35a7-40fb-905b-cd06b48359b7-0610097bb5bc"
ASSET_TREE_REVISION = "a0581667198e822bcac4746ae83378e6b2edaf4c012a036fa9081fe49d3acb6d"
ASSET_TREE_SHA256 = "f6a32316b59daee02ee1f1b1fbdf0eaa7739ab2c6e12a731c6e2fba5fa3902d7"
SUPPORT_MONOSCRIPT_SHA256 = "140e13a365faac727afc05d831ad6881d37d123e7603091c3c450d8044ba5e6b"
MASTER_COMMIT = "100ea878981049c0666a165abd4400df36c5d664"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def runtime_float32(value: float) -> float:
    return struct.unpack("<f", struct.pack("<f", value))[0]


def build_manifest() -> dict:
    baseline = read_json(BASELINE_PATH)
    source_rows = read_json(SOURCE_DIR / "master-source-index.json")
    support_path = SOURCE_DIR / "support-data.json"
    receipts_path = SOURCE_DIR / "support-receipts.json"
    support_bytes = support_path.read_bytes()
    receipts_bytes = receipts_path.read_bytes()
    support_data = json.loads(support_bytes)
    receipts = json.loads(receipts_bytes)
    master_bytes = MASTER_PATH.read_bytes()
    master_rows = json.loads(master_bytes)

    assert len(source_rows) == 6, "Expected the six pinned master source files"
    assert baseline["masterRevision"] == MASTER_COMMIT
    assert baseline["assetRevision"] == ASSET_REVISION
    assert baseline["assetTreeRevisionSha256"] == ASSET_TREE_REVISION
    assert baseline["assetTreeSha256"] == ASSET_TREE_SHA256
    assert baseline["supportMonoScriptSha256"] == SUPPORT_MONOSCRIPT_SHA256
    assert support_data["revision"] == ASSET_REVISION
    assert receipts["revision"] == ASSET_REVISION
    assert receipts["monoScriptSha256"] == SUPPORT_MONOSCRIPT_SHA256

    source_by_name = {row["file"]: row for row in source_rows}
    assert len(source_by_name) == len(source_rows)
    fixture_source = source_by_name["mysekaiFixtures.json"]
    assert fixture_source["url"].endswith(f"/{MASTER_COMMIT}/mysekaiFixtures.json")
    assert fixture_source["records"] == len(master_rows)
    master_sha = sha256_bytes(master_bytes)
    assert master_sha == fixture_source["sha256"]
    assert master_sha == support_data["masterSha256"]

    support_sha = sha256_bytes(support_bytes)
    receipts_sha = sha256_bytes(receipts_bytes)
    assert support_sha == baseline["supportDataSha256"]
    assert receipts_sha == baseline["supportReceiptsSha256"]

    support_rows = support_data["records"]
    assert len(master_rows) == len(support_rows) == 1781
    master_by_id = {row["id"]: row for row in master_rows}
    support_by_id = {row["id"]: row for row in support_rows}
    assert len(master_by_id) == len(master_rows), "Master fixture IDs must be unique"
    assert set(master_by_id) == set(support_by_id), "Support data must cover each master ID exactly once"

    receipt_rows = receipts["records"]
    authenticated = 0
    missing_metadata = 0
    records = {}

    source_fields = (
        "id",
        "assetbundleName",
        "gridSize",
        "mysekaiFixturePutType",
        "mysekaiFixtureType",
        "mysekaiFixtureHandleType",
        "mysekaiSettableSiteType",
        "mysekaiSettableLayoutType",
    )

    for fixture_id in sorted(master_by_id):
        master = master_by_id[fixture_id]
        row = support_by_id[fixture_id]
        for field in source_fields:
            assert row[field] == master[field], f"ID {fixture_id} changed source field {field}"
        assert set(row["gridSize"]) == {"width", "depth", "height"}

        record = {field: row[field] for field in source_fields}
        record["fixtureDirectoryPresent"] = row["fixtureDirectoryPresent"]
        status = row["supportStatus"]
        record["supportStatus"] = status

        if status == "authenticated":
            authenticated += 1
            bundle_name = row["assetbundleName"]
            receipt = receipt_rows.get(bundle_name)
            assert receipt is not None, f"ID {fixture_id} has no bundle receipt"
            height = row["stackHeight"]
            height_f32 = runtime_float32(height)
            assert math.isfinite(height)
            assert receipt["stackHeight"] == height
            assert receipt["stackHeightFloat32"] == height_f32
            assert row["stackHeightFloat32"] == height_f32
            assert receipt["stackEnables"] == row["stackEnables"]
            assert isinstance(row["stackEnables"], list)
            assert all(isinstance(mask_row, list) for mask_row in row["stackEnables"])
            assert all(isinstance(cell, bool) for mask_row in row["stackEnables"] for cell in mask_row)
            record["stackEnables"] = row["stackEnables"]
            record["stackHeight"] = height
            record["stackHeightFloat32"] = height_f32
        elif status == "no_fixture_metadata":
            missing_metadata += 1
            assert not any(field in row for field in ("stackEnables", "stackHeight", "stackHeightFloat32"))
        else:
            raise ValueError(f"ID {fixture_id} has unresolved support status {status!r}")

        records[str(fixture_id)] = record

    assert authenticated == baseline["supportCounts"]["authenticatedIds"] == 1541
    assert missing_metadata == baseline["supportCounts"]["noFixtureMetadataIds"] == 240
    expected_ids = {
        row["id"] for row in master_rows
        if row["mysekaiSettableSiteType"] != "room"
        and row["mysekaiFixtureType"] != "system"
    }
    assert len(expected_ids) == baseline["outdoorCatalogueCount"] == 1493
    assert all(str(fixture_id) in records for fixture_id in expected_ids)

    return {
        "schemaVersion": 1,
        "source": {
            "master": {
                "repository": "Sekai-World/sekai-master-db-diff",
                "commit": MASTER_COMMIT,
                "files": [
                    {
                        "file": row["file"],
                        "url": row["url"],
                        "records": row["records"],
                        "sha256": row["sha256"],
                    }
                    for row in source_rows
                ],
            },
            "asset": {
                "appVersion": baseline["appVersion"],
                "assetVersion": baseline["assetVersion"],
                "revision": ASSET_REVISION,
                "canonicalBase": f"https://storage.pjsk.moe/jp@{ASSET_REVISION}/",
                "treeRevisionSha256": ASSET_TREE_REVISION,
                "treeSha256": ASSET_TREE_SHA256,
            },
            "supportMetadata": {
                "monoScriptSha256": SUPPORT_MONOSCRIPT_SHA256,
                "supportDataPath": "scripts/spatial-assets/source-data/support-data.json",
                "supportDataSha256": support_sha,
                "supportReceiptsPath": "scripts/spatial-assets/source-data/support-receipts.json",
                "supportReceiptsSha256": receipts_sha,
            },
        },
        "counts": {
            "fixtureIds": len(records),
            "authenticatedIds": authenticated,
            "noFixtureMetadataIds": missing_metadata,
            "outdoorCatalogueIds": len(expected_ids),
            "fixedSystemObjectIds": baseline["fixedSystemObjectIds"],
            "catalogueFixedSystemOverlapIds": baseline["fixedSystemCatalogueOverlapIds"],
        },
        "records": records,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the pinned .110 fixture spatial metadata manifest.")
    parser.add_argument("--check", action="store_true", help="verify the checked-in manifest without writing it")
    args = parser.parse_args()

    payload = json.dumps(build_manifest(), ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if not OUTPUT_PATH.is_file():
            raise SystemExit(f"Missing generated manifest: {OUTPUT_PATH}")
        if OUTPUT_PATH.read_bytes() != payload.encode("utf-8"):
            raise SystemExit(f"Generated fixture metadata differs from {OUTPUT_PATH}")
        print("fixture spatial metadata verified")
        return 0

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = OUTPUT_PATH.with_suffix(".json.tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as output:
        output.write(payload)
    temporary.replace(OUTPUT_PATH)
    print(f"wrote {OUTPUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
