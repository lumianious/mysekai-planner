"""Load every unique published FBX and its referenced textures with Three.js FBXLoader."""
import argparse
import hashlib
import json
import os
import tempfile
import threading
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import DEVNULL, Popen
from threading import Event


ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "src" / "data" / "spatialAssets.json"
OUTPUT_ROOT = ROOT / "public" / "spatial-assets"
DEFAULT_REPORT = ROOT / "docs" / "research" / "issue-4-fbxloader-check.json"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def safe_path(root: Path, relative: str) -> Path:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"Unsafe asset path: {relative}")
    return path


def jobs_for(manifest: dict, output_root: Path) -> tuple[list[dict], dict]:
    jobs_by_output = {}
    file_stats = []
    for record in manifest["runtimeAssets"]:
        export = record.get("export")
        if not export or not export.get("model"):
            continue
        directory = export["directory"]
        model_name = export["model"]
        model_path = safe_path(output_root / directory, model_name)
        if not model_path.is_file() or sha256(model_path) != export["modelSha256"]:
            raise ValueError(f"Model file is missing or has a hash mismatch: {model_path}")
        if model_path.stat().st_size >= 90_000_000:
            raise ValueError(f"Model file is at or above the 90 MB limit: {model_path}")
        for texture in export.get("textures", []):
            texture_path = safe_path(output_root / directory, texture["file"])
            if not texture_path.is_file() or sha256(texture_path) != texture["sha256"]:
                raise ValueError(f"Texture is missing or has a hash mismatch: {texture_path}")
            if texture_path.stat().st_size >= 90_000_000:
                raise ValueError(f"Texture is at or above the 90 MB limit: {texture_path}")
            file_stats.append(texture_path.stat().st_size)
        file_stats.append(model_path.stat().st_size)
        identity = (directory, model_name)
        if identity not in jobs_by_output:
            jobs_by_output[identity] = {
                "fixtureIds": [], "directory": directory, "model": model_name,
                "modelPath": model_path, "materials": export.get("materials", []),
            }
        row = jobs_by_output[identity]
        row["fixtureIds"].append(int(record["fixtureId"]))
        if export.get("materials") != row["materials"]:
            raise ValueError(f"Aliases disagree about material bindings for {directory}/{model_name}")

    jobs = []
    for i, row in enumerate(jobs_by_output.values()):
        directory = row["directory"]
        jobs.append({
            "fixtureIds": sorted(row["fixtureIds"]),
            "directory": directory,
            "model": row["model"],
            "modelPath": str(row["modelPath"]),
            "resourcePath": f"/asset/{i}/",
            "modelUrl": f"/asset/{i}/{urllib.parse.quote(row['model'])}",
            "materials": row["materials"],
        })
    if not jobs:
        raise ValueError("The spatial asset manifest has no exported models")
    summary = {"uniqueModelFiles": len(jobs), "runtimeRows": sum(len(row["fixtureIds"]) for row in jobs),
               "modelAndTextureBytes": sum(file_stats), "maxFileBytes": max(file_stats)}
    return jobs, summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=MANIFEST)
    parser.add_argument("--output-root", type=Path, default=OUTPUT_ROOT)
    parser.add_argument("--three", type=Path, required=True, help="Pinned installed Three.js package directory")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--edge", type=Path,
                        default=Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"))
    parser.add_argument("--timeout", type=int, default=900)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    jobs, summary = jobs_for(manifest, args.output_root.resolve())
    if not args.three.is_dir():
        raise FileNotFoundError(f"Three.js package directory is missing: {args.three}")
    state = {"jobs": jobs, "result": None, "done": Event()}

    class Handler(SimpleHTTPRequestHandler):
        def translate_path(self, url):
            raw = urllib.parse.urlparse(url).path
            for mount, path in mounts.items():
                if raw.startswith(mount):
                    target = (path / urllib.parse.unquote(raw[len(mount):])).resolve()
                    if target.is_relative_to(path):
                        return str(target)
            return str(ROOT / "__missing__")

        def do_GET(self):
            if self.path == "/":
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                page = """<script type=\"importmap\">{\"imports\":{\"three\":\"/three/build/three.module.js\",\"three/addons/\":\"/three/examples/jsm/\"}}</script>
<script>window.JOBS=JOB_PAYLOAD</script>
<script type=\"module\">try{await import('/local/validate_fbx_library.js')}catch(e){await fetch('/results',{method:'POST',body:JSON.stringify({error:String(e),stack:e.stack})})}</script>"""
                page = page.replace("JOB_PAYLOAD", json.dumps(browser_jobs))
                self.wfile.write(page.encode("utf-8"))
            else:
                super().do_GET()

        def do_POST(self):
            if self.path != "/results":
                self.send_error(404)
                return
            state["result"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            state["done"].set()
            self.send_response(204)
            self.end_headers()

        def log_message(self, *_args):
            pass

    mounts = {"/local/": ROOT / "scripts" / "spatial-assets", "/three/": args.three.resolve()}
    for i, job in enumerate(jobs):
        mounts[f"/asset/{i}/"] = safe_path(args.output_root.resolve(), job["directory"])
    browser_jobs = [{key: value for key, value in job.items()
                     if key in ("fixtureIds", "directory", "model", "resourcePath", "modelUrl", "materials")}
                    for job in jobs]
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server, \
            tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        process = Popen([str(args.edge), "--headless", "--disable-gpu", "--disable-extensions",
                         "--disable-background-networking", "--no-first-run", f"--user-data-dir={profile}", url],
                        stdout=DEVNULL, stderr=DEVNULL)
        try:
            if not state["done"].wait(args.timeout):
                raise TimeoutError(f"Edge FBXLoader check timed out after {args.timeout}s")
        finally:
            process.terminate()
            process.wait(timeout=15)
            server.shutdown()

    results = state["result"]
    if isinstance(results, dict):
        raise RuntimeError(f"Browser validation harness failed: {results}")
    if not isinstance(results, list) or len(results) != len(jobs):
        raise RuntimeError("Browser returned an incomplete FBXLoader report")
    passed = sum(1 for row in results if row.get("passed"))
    material_bindings = [binding for row in results for binding in row.get("materials", [])
                         if binding.get("expectedFile")]
    decoded_textures = [texture for row in results for texture in row.get("loadedTextures", [])]
    report = {
        "schemaVersion": 1,
        "checkedOn": manifest["captureDate"],
        "masterRevision": manifest["catalogue"]["masterRevision"],
        "nativeModelRevision": manifest.get("nativeModelSource", {}).get("assetRevision"),
        "threeVersion": json.loads((args.three / "package.json").read_text(encoding="utf-8")).get("version"),
        "scope": summary,
        "checks": {
            "modelsParsed": sum(1 for row in results if row.get("loaded")),
            "finiteBoundModels": sum(1 for row in results if row.get("finiteBounds")),
            "fileLimitBytes": 90_000_000,
            "allFilesWithinLimit": summary["maxFileBytes"] < 90_000_000,
            "modelFetchRetries": sum(max(0, int(row.get("attempts", 1)) - 1) for row in results),
            "materialTextureBindings": len(material_bindings),
            "materialTextureBindingsAssigned": sum(
                1 for binding in material_bindings
                if binding.get("textureLoaded") and binding.get("actualFile") == binding.get("expectedFile")),
            "materialTextureBindingFailures": sum(len(row.get("badTextureBindings", [])) for row in results),
            "decodedTextureImages": sum(1 for texture in decoded_textures if texture.get("loaded")),
            "texturesLoadedFromFbx": sum(1 for texture in decoded_textures if texture.get("source") == "fbx"),
            "texturesLoadedFromManifest": sum(1 for texture in decoded_textures if texture.get("source") == "manifest"),
        },
        "passed": passed,
        "failed": len(results) - passed,
        "records": results,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"uniqueModelFiles": summary["uniqueModelFiles"], "passed": passed,
                      "failed": len(results) - passed, "report": str(args.report)}, indent=2))
    if passed != len(results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
