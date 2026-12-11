"""Extract hash-pinned MySEKAI fixture prefabs from a local bundle cache.

This module contains the shared native-export routine used by the bulk builder
and the selected offline reproduction command. It never downloads bundles.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import io
import json
import math
import os
import re
import tempfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = ROOT / "src" / "data" / "spatialAssets.json"
DEFAULT_BUNDLE_DIR = Path(r"D:\Personal\.mysekai-model-probe-20261008\bundles")
DEFAULT_OUTPUT = ROOT / "public" / "spatial-assets"
RENDERER_CLASS_IDS = {23, 137}
HIDDEN_NAME_TOKENS = ("shadow", "effect", "particle")
EMPTY_SKIN_ARRAY = re.compile(
    r"(?m)^([ \t]*)(Indexes|Weights): \*0 \{\r?\n([ \t]*)a:\r?\n([ \t]*)\}"
)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def three_ascii(text: str) -> str:
    """Adapt unity-rs 0.5.3 whitespace to Three.js 0.186.1's ASCII reader."""
    lines = [";" + "-" * 200]
    depth = 0
    for line in text.replace("{", "{\n").replace("}", "\n}\n").splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("}"):
            depth -= 1
        lines.append("\t" * depth + line)
        if line.endswith("{"):
            depth += 1
    if depth != 0:
        raise ValueError("Unbalanced FBX braces")
    result = "\n".join(lines) + "\n"

    # Three.js FBXLoader's ASCII parser treats `a:` with no value as an
    # absent array. Empty UnityRs skin clusters therefore crash at
    # rawBone.indices.forEach(). A zero-weight vertex-0 sentinel keeps the
    # cluster structurally parseable and contributes no deformation.
    def serialize_empty_skin_array(match: re.Match) -> str:
        indent, name, array_indent, closing_indent = match.groups()
        return (f"{indent}{name}: *1 {{\n{array_indent}a: 0\n"
                f"{closing_indent}}}")

    return EMPTY_SKIN_ARRAY.sub(serialize_empty_skin_array, result)


def safe_bundle_path(bundle_dir: Path, name: str) -> Path:
    relative = PurePosixPath(name)
    if relative.is_absolute() or not relative.parts or ".." in relative.parts:
        raise ValueError(f"Unsafe bundle name in manifest: {name}")
    path = bundle_dir.joinpath(*relative.parts).resolve()
    if not path.is_relative_to(bundle_dir.resolve()):
        raise ValueError(f"Bundle path escapes bundle directory: {name}")
    return path


def safe_output_path(output_root: Path, relative_name: str) -> Path:
    relative = PurePosixPath(relative_name)
    if relative.is_absolute() or not relative.parts or ".." in relative.parts:
        raise ValueError(f"Unsafe output path: {relative_name}")
    path = output_root.joinpath(*relative.parts)
    if not path.resolve().is_relative_to(output_root.resolve()):
        raise ValueError(f"Output path escapes output directory: {relative_name}")
    return path


def _tree(studio: UnityRs, obj) -> dict:
    return json.loads(studio.read_type_tree_json(obj.file_index, obj.path_id))


def _pointer_object(objects_by_ref: dict, objects_by_path: dict, owner_file: int,
                    pointer: dict):
    path_id = int(pointer.get("m_PathID", 0))
    if not path_id:
        return None
    file_id = int(pointer.get("m_FileID", 0))
    if file_id == 0:
        return objects_by_ref.get((owner_file, path_id))
    # External PPtr file IDs are relative to the serialized bundle. UnityRs
    # already resolved the corresponding objects in the loaded dependency set.
    candidates = objects_by_path.get(path_id, [])
    return candidates[0] if len(candidates) == 1 else None


def _property_map(rows: list[dict]) -> dict:
    return {row["key"]: row["value"] for row in rows}


def _finite_number(value) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _color_string(value: dict | None) -> str | None:
    if not isinstance(value, dict):
        return None
    channels = [_finite_number(value.get(channel)) for channel in ("r", "g", "b", "a")]
    if any(channel is None for channel in channels):
        return None
    rgba = [max(0, min(255, round(channel * 255))) for channel in channels]
    return "#" + "".join(f"{channel:02x}" for channel in rgba[:3])


def _main_texture_entry(material_tree: dict) -> dict | None:
    properties = material_tree.get("m_SavedProperties", {})
    for item in properties.get("m_TexEnvs", []):
        if item.get("key") == "_MainTex":
            return item.get("value", {})
    return None


def _material_record(material_obj, material_tree: dict, texture_names: dict,
                     objects_by_ref: dict, objects_by_path: dict) -> tuple[dict, list[tuple[str, str]]]:
    saved = material_tree.get("m_SavedProperties", {})
    floats = _property_map(saved.get("m_Floats", []))
    colors = _property_map(saved.get("m_Colors", []))
    main_env = _main_texture_entry(material_tree) or {}
    main_pointer = main_env.get("m_Texture", {})
    main_obj = _pointer_object(objects_by_ref, objects_by_path, material_obj.file_index, main_pointer)
    main_file = texture_names.get((main_obj.file_index, main_obj.path_id)) if main_obj else None

    record = {"name": material_obj.name or material_tree.get("m_Name") or str(material_obj.path_id)}
    if main_file:
        record["texture"] = main_file

    color = colors.get("_Color") or colors.get("_BaseColor")
    color_text = _color_string(color)
    if color_text is not None:
        record["color"] = color_text
    opacity = _finite_number(floats.get("_BaseOpacity"))
    if opacity is None and isinstance(color, dict):
        opacity = _finite_number(color.get("a"))
    if opacity is not None:
        record["opacity"] = max(0.0, min(1.0, opacity))

    keywords = set(material_tree.get("m_ValidKeywords", []))
    alpha_clip = _finite_number(floats.get("_UseAlphaClip"))
    alpha_cutout = bool(
        {"_ALPHATEST_ON", "_USE_ALPHA_CLIP", "_ALPHA_TEST_ON"} & keywords
        or (alpha_clip is not None and alpha_clip > 0)
        or (_finite_number(floats.get("_Mode")) == 1)
    )
    if alpha_cutout:
        threshold = _finite_number(floats.get("_AlphaClip"))
        if threshold is None:
            threshold = _finite_number(floats.get("_Cutoff"))
        if threshold is not None:
            record["alphaTest"] = max(0.0, min(1.0, threshold))

    render_queue = _finite_number(material_tree.get("m_CustomRenderQueue"))
    mode = _finite_number(floats.get("_Mode"))
    surface = _finite_number(floats.get("_Surface"))
    transparent = (
        bool({"_ALPHABLEND_ON", "_ALPHAPREMULTIPLY_ON", "_SURFACE_TYPE_TRANSPARENT"} & keywords)
        or (render_queue is not None and render_queue >= 3000)
        or (mode is not None and mode >= 2)
        or (surface is not None and surface > 0)
        or (opacity is not None and opacity < 0.999)
    )
    record["transparent"] = transparent
    cull = _finite_number(floats.get("_Cull"))
    if cull == 0:
        record["side"] = "double"

    texture_refs = []
    texture_roles = {
        "_MainTex": "base-color",
        "_EmissionMap": "emission-unverified",
        "_EmissionTex": "emission-unverified",
    }
    for item in saved.get("m_TexEnvs", []):
        property_name = item.get("key", "")
        pointer = item.get("value", {}).get("m_Texture", {})
        texture_obj = _pointer_object(objects_by_ref, objects_by_path, material_obj.file_index, pointer)
        if texture_obj is None:
            continue
        filename = texture_names.get((texture_obj.file_index, texture_obj.path_id))
        if filename:
            texture_refs.append((filename, texture_roles.get(property_name, "other-unverified")))
    return record, texture_refs


def _vector3(value, *, fallback=None) -> tuple[float, float, float]:
    if isinstance(value, dict):
        raw = (value.get("x"), value.get("y"), value.get("z"))
    elif isinstance(value, (tuple, list)) and len(value) >= 3:
        raw = value[:3]
    else:
        raw = fallback
    if raw is None or len(raw) < 3:
        raise ValueError("Missing native Vector3 value")
    numbers = tuple(_finite_number(component) for component in raw[:3])
    if any(component is None for component in numbers):
        raise ValueError("Native Vector3 contains a non-finite value")
    return numbers


def _quaternion(value) -> tuple[float, float, float, float]:
    if not isinstance(value, (tuple, list)) or len(value) < 4:
        raise ValueError("Missing native Quaternion value")
    result = tuple(_finite_number(component) for component in value[:4])
    if any(component is None for component in result):
        raise ValueError("Native Quaternion contains a non-finite value")
    return result


def _apply_node_transform(point: tuple[float, float, float], node) -> tuple[float, float, float]:
    scale = _vector3(node.local_scale)
    position = _vector3(node.local_position)
    qx, qy, qz, qw = _quaternion(node.local_rotation)
    x, y, z = (point[i] * scale[i] for i in range(3))
    # q * v * q^-1, written as two cross products to avoid another dependency.
    uv = (qy * z - qz * y, qz * x - qx * z, qx * y - qy * x)
    uuv = (qy * uv[2] - qz * uv[1], qz * uv[0] - qx * uv[2], qx * uv[1] - qy * uv[0])
    rotated = tuple((point_value + 2 * (qw * first + second))
                    for point_value, first, second in zip((x, y, z), uv, uuv))
    return tuple(rotated[i] + position[i] for i in range(3))


def _mesh_bounds(mesh_obj, mesh_tree: dict) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
    bounds = mesh_tree.get("m_LocalAABB")
    if not isinstance(bounds, dict):
        raise ValueError(f"Mesh {mesh_obj.name or mesh_obj.path_id} has no native local AABB")
    center = _vector3(bounds.get("m_Center"))
    extent = _vector3(bounds.get("m_Extent"))
    if any(component < 0 for component in extent):
        raise ValueError(f"Mesh {mesh_obj.name or mesh_obj.path_id} has negative native extent")
    return center, extent


def _prefab_path(studio: UnityRs, bundle_obj, bundle_name: str, expected: str | None) -> tuple[str, int]:
    tree = _tree(studio, bundle_obj)
    containers = tree.get("m_Container", [])
    if expected:
        matches = [entry for entry in containers if entry.get("key") == expected]
    else:
        short_name = bundle_name.rsplit("/", 1)[-1]
        folder = f"/ondemand/{bundle_name}/"
        matches = [entry for entry in containers
                   if entry.get("key", "").endswith(f"/{short_name}.prefab")
                   and folder in entry.get("key", "")]
    if len(matches) != 1:
        raise ValueError(f"Expected one exact root prefab container; found {len(matches)}")
    key = matches[0]["key"]
    asset = matches[0]["value"]["asset"]
    if int(asset.get("m_FileID", 0)) != 0:
        raise ValueError("Prefab root references another bundle file")
    return key, int(asset["m_PathID"])


def extract_asset(asset: dict, files: list[tuple[str, bytes]]) -> tuple[dict[str, bytes], dict]:
    """Return selected prefab files and its native hierarchy metadata."""
    from unity_rs import UnityRs

    source = asset["source"]
    bundle_name = source["bundleName"]
    root_bytes = next((data for name, data in files if name == bundle_name), None)
    if root_bytes is None:
        raise ValueError(f"Root bundle is absent from the selected closure: {bundle_name}")

    studio = UnityRs.from_memory_files(files, unity_version="2022.3.21f1")
    bundles = [obj for obj in studio.objects()
               if obj.class_id == 142 and obj.name == bundle_name]
    if len(bundles) != 1:
        raise ValueError(f"Expected one AssetBundle object for {bundle_name}; got {len(bundles)}")
    bundle = bundles[0]
    prefab, root_id = _prefab_path(studio, bundle, bundle_name, source.get("prefab"))
    expected_root = source.get("prefabPathId")
    if expected_root is not None and str(root_id) != str(expected_root):
        raise ValueError(f"Prefab root identity changed: expected {expected_root}, got {root_id}")

    all_objects = list(studio.objects())
    objects_by_ref = {(obj.file_index, obj.path_id): obj for obj in all_objects}
    objects_by_path: dict[int, list] = {}
    for obj in all_objects:
        objects_by_path.setdefault(obj.path_id, []).append(obj)
    scene = {(node.file_index, node.path_id): node for node in studio.scene()}
    root_key = (bundle.file_index, root_id)
    if root_key not in scene:
        raise ValueError("Exact prefab root is missing from the native scene hierarchy")

    tree_cache = {}

    def object_tree(obj):
        key = (obj.file_index, obj.path_id)
        if key not in tree_cache:
            tree_cache[key] = _tree(studio, obj)
        return tree_cache[key]

    records = {}

    def visit(key, parent_path: str, ancestor_active: bool):
        node = scene.get(key)
        if node is None:
            raise ValueError(f"Prefab hierarchy child {key} is missing from the native scene")
        go_obj = objects_by_ref.get(key)
        if go_obj is None or go_obj.class_id != 1:
            raise ValueError(f"Scene node {node.name!r} does not resolve to a GameObject")
        go_tree = object_tree(go_obj)
        active = bool(go_tree.get("m_IsActive", True))
        effective_active = ancestor_active and active
        segment = str(node.name or go_tree.get("m_Name") or key[1]).replace("/", "_")
        path = f"{parent_path}/{segment}" if parent_path else segment

        renderer_objs = []
        for component in go_tree.get("m_Component", []):
            pointer = component.get("component", {})
            component_obj = _pointer_object(objects_by_ref, objects_by_path,
                                            go_obj.file_index, pointer)
            if component_obj and component_obj.class_id in RENDERER_CLASS_IDS:
                renderer_objs.append(component_obj)
        renderer_trees = [object_tree(obj) for obj in renderer_objs]
        enabled_renderers = [tree for tree in renderer_trees if bool(tree.get("m_Enabled", True))]
        mesh_obj = _pointer_object(objects_by_ref, objects_by_path,
                                   node.file_index, {"m_FileID": node.mesh[0],
                                                     "m_PathID": node.mesh[1]}) if node.mesh else None
        records[key] = {
            "node": node,
            "path": path,
            "effectiveActive": effective_active,
            "meshObject": mesh_obj,
            "rendererObjects": renderer_objs,
            "rendererTrees": renderer_trees,
            "visible": bool(mesh_obj and effective_active and enabled_renderers),
            "children": [(child[0], child[1]) for child in node.children],
        }
        for child in node.children:
            child_key = (child[0], child[1])
            visit(child_key, path, effective_active)

    visit(root_key, "", True)

    has_mesh_cache = {}

    def has_mesh_descendant(key):
        if key not in has_mesh_cache:
            record = records[key]
            has_mesh_cache[key] = bool(record["meshObject"] or any(
                has_mesh_descendant(child) for child in record["children"]))
        return has_mesh_cache[key]

    hidden_nodes = []
    visible_meshes = []
    referenced_materials = {}
    for key, record in records.items():
        path = record["path"]
        lower_name = str(record["node"].name or "").casefold()
        special = any(token in lower_name for token in HIDDEN_NAME_TOKENS)
        has_geometry = has_mesh_descendant(key)
        if has_geometry and (not record["effectiveActive"] or special):
            hidden_nodes.append(path)
        elif record["meshObject"] and not record["visible"]:
            hidden_nodes.append(path)

        if record["visible"] and not any(path.startswith(hidden + "/") or path == hidden
                                          for hidden in hidden_nodes):
            visible_meshes.append((key, record))
        for renderer_obj, renderer_tree in zip(record["rendererObjects"], record["rendererTrees"]):
            for pointer in renderer_tree.get("m_Materials", []):
                material_obj = _pointer_object(objects_by_ref, objects_by_path,
                                               renderer_obj.file_index, pointer)
                if material_obj is not None and material_obj.class_id == 21:
                    referenced_materials[(material_obj.file_index, material_obj.path_id)] = material_obj

    if not visible_meshes:
        raise ValueError("Prefab has no active enabled native Renderer meshes")

    bounds_min = [float("inf")] * 3
    bounds_max = [float("-inf")] * 3
    mesh_count = 0
    for key, record in visible_meshes:
        mesh_obj = record["meshObject"]
        mesh_tree = object_tree(mesh_obj)
        center, extent = _mesh_bounds(mesh_obj, mesh_tree)
        node_chain = []
        cursor = key
        while True:
            current = scene.get(cursor)
            if current is None:
                raise ValueError(f"Missing transform in mesh hierarchy at {cursor}")
            node_chain.append(current)
            if cursor == root_key:
                break
            if current.parent is None:
                raise ValueError("Visible mesh is not beneath the exact prefab root")
            cursor = (current.parent[0], current.parent[1])
        for sx in (-1, 1):
            for sy in (-1, 1):
                for sz in (-1, 1):
                    point = (center[0] + sx * extent[0], center[1] + sy * extent[1],
                             center[2] + sz * extent[2])
                    for transform in node_chain:
                        point = _apply_node_transform(point, transform)
                    # UnityRs FBX export reflects X to convert handedness.
                    point = (-point[0], point[1], point[2])
                    if any(not math.isfinite(value) for value in point):
                        raise ValueError("Native transformed mesh bounds are non-finite")
                    for axis in range(3):
                        bounds_min[axis] = min(bounds_min[axis], point[axis])
                        bounds_max[axis] = max(bounds_max[axis], point[axis])
        mesh_count += 1

    if not mesh_count or any(not math.isfinite(value) for value in bounds_min + bounds_max):
        raise ValueError("Prefab bounds are empty or non-finite")

    # Export this exact static prefab before asking unity-rs to inspect its
    # whole bundle for textures. A few source bundles also contain malformed
    # dense-animation metadata that only affects whole-collection inspection.
    fbx = studio.read_game_object_fbx(bundle.file_index, root_id, include_animations=False)
    referenced_textures = {}
    for material_obj in referenced_materials.values():
        material_tree = object_tree(material_obj)
        for item in material_tree.get("m_SavedProperties", {}).get("m_TexEnvs", []):
            pointer = item.get("value", {}).get("m_Texture", {})
            texture_obj = _pointer_object(objects_by_ref, objects_by_path,
                                          material_obj.file_index, pointer)
            if texture_obj is not None and texture_obj.class_id == 28:
                referenced_textures[(texture_obj.file_index, texture_obj.path_id)] = texture_obj

    exported_textures: dict[str, bytes] = {}
    texture_names = {}
    try:
        textured = studio.read_fbx_with_textures(texture_format="png")
        by_texture_stem: dict[str, list] = {}
        for texture in textured.textures:
            prior = exported_textures.get(texture.file_name)
            if prior is not None and prior != texture.data:
                raise ValueError(f"unity-rs returned colliding texture names: {texture.file_name}")
            exported_textures[texture.file_name] = texture.data
            by_texture_stem.setdefault(Path(texture.file_name).stem, []).append(texture)
        for key, obj in referenced_textures.items():
            matches = by_texture_stem.get(obj.name or "", [])
            if len(matches) == 1:
                texture_names[key] = matches[0].file_name
            elif len(matches) > 1 and len({texture.data for texture in matches}) == 1:
                texture_names[key] = matches[0].file_name
    except ValueError as error:
        if "dense animation has an invalid sample rate or begin time" not in str(error):
            raise
        # This fallback still follows exact material Texture2D PPtrs. It does
        # not choose an arbitrary first texture from the bundle.
        from PIL import Image

        for key, obj in referenced_textures.items():
            filename = f"{obj.name or obj.path_id}.png"
            texture = studio.read_texture(obj.file_index, obj.path_id)
            image = Image.frombytes("RGBA", (texture.width, texture.height), texture.rgba)
            encoded = io.BytesIO()
            image.save(encoded, format="PNG")
            data = encoded.getvalue()
            prior = exported_textures.get(filename)
            if prior is not None and prior != data:
                raise ValueError(f"Fallback texture name collision: {filename}")
            exported_textures[filename] = data
            texture_names[key] = filename

    materials = []
    texture_roles: dict[str, str] = {}
    for material_obj in sorted(referenced_materials.values(), key=lambda item: (item.name or "", item.path_id)):
        material_tree = object_tree(material_obj)
        material_record, texture_refs = _material_record(
            material_obj, material_tree, texture_names, objects_by_ref, objects_by_path)
        materials.append(material_record)
        for filename, role in texture_refs:
            previous = texture_roles.get(filename)
            if previous is None or role == "base-color":
                texture_roles[filename] = role
    for material in materials:
        filename = material.get("texture")
        if filename and filename not in exported_textures:
            raise ValueError(f"_MainTex export is missing for material {material['name']}: {filename}")
    for filename in texture_roles:
        if filename not in exported_textures:
            raise ValueError(f"Material texture export is missing: {filename}")

    ascii_fbx = three_ascii(fbx.decode("utf-8"))
    # Keep byte-for-byte Windows line endings for existing table/lamp exports.
    model_bytes = ascii_fbx.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8")
    export = asset.get("export", {})
    directory = export.get("directory") or bundle_name.removeprefix("mysekai/fixture/")
    model_file = export.get("model", "model.fbx")
    outputs = {f"{directory}/{model_file}": model_bytes}
    texture_records = []
    for filename in sorted(texture_roles):
        data = exported_textures[filename]
        outputs[f"{directory}/{filename}"] = data
        texture_records.append({"file": filename, "sha256": sha256(data),
                                "role": texture_roles[filename]})

    expected_model_hash = export.get("modelSha256")
    if expected_model_hash and sha256(model_bytes) != expected_model_hash:
        raise ValueError("Selected model output hash changed")
    expected_texture_records = {item["file"]: item for item in export.get("textures", [])}
    if expected_texture_records:
        actual_texture_records = {item["file"]: item for item in texture_records}
        if set(expected_texture_records) != set(actual_texture_records):
            raise ValueError("Selected texture set changed")
        for filename, expected in expected_texture_records.items():
            if actual_texture_records[filename]["sha256"] != expected["sha256"]:
                raise ValueError(f"Selected texture output hash changed: {filename}")

    material_names = {item["name"] for item in materials}
    record = {
        "prefab": prefab,
        "prefabPathId": str(root_id),
        "modelSha256": sha256(model_bytes),
        "textures": texture_records,
        "materials": materials,
        "hiddenNodes": sorted(set(hidden_nodes)),
        "bounds": {"min": [round(value, 6) for value in bounds_min],
                   "max": [round(value, 6) for value in bounds_max]},
        "meshCount": mesh_count,
        "materialCount": len(material_names),
        "animations": False,
    }
    return outputs, record


def _manifest_dependencies(asset: dict) -> list[dict]:
    dependencies = asset["source"].get("dependencies", [])
    return [item if isinstance(item, dict) else {"bundleName": item, "sha256": None}
            for item in dependencies]


def _selected_files(asset: dict, bundle_dir: Path, shared_dependencies: dict) -> list[tuple[str, bytes]]:
    source = asset["source"]
    dependencies = _manifest_dependencies(asset)
    expected = {source["bundleName"]: source.get("sha256")}
    for item in dependencies:
        expected[item["bundleName"]] = item.get("sha256") or shared_dependencies.get(item["bundleName"])
    if any(not digest for digest in expected.values()):
        raise ValueError(f"Selected source is missing a pinned bundle hash for fixture {asset['fixtureId']}")
    selected = []
    for name, digest in expected.items():
        data = safe_bundle_path(bundle_dir, name).read_bytes()
        actual = sha256(data)
        if actual != digest:
            raise ValueError(f"Source hash mismatch for {name}: {actual}")
        selected.append((name, data))
    return selected


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle-dir", type=Path, default=DEFAULT_BUNDLE_DIR)
    parser.add_argument("--fixture-id", type=int, action="append", required=True,
                        help="Manifest-declared fixture ID; repeat to extract multiple assets.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    runtime_by_id = {asset["fixtureId"]: asset for asset in manifest["runtimeAssets"]}
    if len(args.fixture_id) != len(set(args.fixture_id)):
        parser.error("--fixture-id values must be unique")
    missing = [fixture_id for fixture_id in args.fixture_id
               if fixture_id not in runtime_by_id or not runtime_by_id[fixture_id].get("export")]
    if missing:
        parser.error(f"Fixture IDs have no successful runtime export in the manifest: {missing}")
    version = manifest.get("source", {}).get("unityRsVersion", "0.5.3")
    if importlib.metadata.version("unity-rs") != version:
        raise RuntimeError(f"Install unity-rs=={version}")

    selected = [runtime_by_id[fixture_id] for fixture_id in args.fixture_id]
    shared = {item["bundleName"]: item["sha256"]
              for item in manifest.get("source", {}).get("sharedDependencies", [])}
    all_outputs: dict[str, bytes] = {}
    processed = set()
    for asset in selected:
        root = asset["source"]["bundleName"]
        if root in processed:
            continue
        files = _selected_files(asset, args.bundle_dir, shared)
        outputs, record = extract_asset(asset, files)
        overlap = all_outputs.keys() & outputs.keys()
        if overlap:
            if any(all_outputs[name] != outputs[name] for name in overlap):
                raise ValueError(f"Selected aliases disagree on output bytes: {sorted(overlap)}")
        all_outputs.update(outputs)
        processed.add(root)

    output_root = args.output.resolve()
    output_root.mkdir(parents=True, exist_ok=True)
    for relative, data in all_outputs.items():
        target = safe_output_path(output_root, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    for root in sorted(processed):
        print(f"{root}: reproduced selected native prefab")


if __name__ == "__main__":
    main()
