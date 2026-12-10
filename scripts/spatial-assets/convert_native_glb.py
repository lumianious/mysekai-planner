"""Convert authenticated canonical GLBs using Blender 4.5.3. Run in an isolated output directory."""
import hashlib
import json
import copy
from contextlib import ExitStack
from datetime import datetime
from functools import partial
from unittest.mock import patch
from pathlib import Path
import re
import shutil
import struct
import sys
import tempfile
import time
import traceback
from urllib.parse import unquote

import bpy


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_glb(path):
    data = path.read_bytes()
    magic, version, length, size, kind = struct.unpack_from('<4sIIII', data)
    if (magic, version, length, kind) != (b'glTF', 2, len(data), 0x4E4F534A):
        raise ValueError(f'Invalid GLB file: {path}')
    return json.loads(data[20:20+size]), data[20+size:]


def stage_glb(path, model, chunks):
    doc = json.dumps(model, separators=(',', ':')).encode()
    doc += b' ' * (-len(doc) % 4)
    path.write_bytes(struct.pack('<4sIIII', b'glTF', 2, 20+len(doc)+len(chunks), len(doc), 0x4E4F534A) + doc + chunks)


def unique_names(nodes, prefix):
    used = set()
    names = []
    for i, node in enumerate(nodes):
        native = node.get('name') or f'{prefix}_{i}'
        # Use ASCII Three-compatible labels and preserve short unique canonical names.
        preferred = re.sub(r'[^a-zA-Z0-9_-]', '_', native)[:58] or prefix
        label = preferred
        while label in used:
            label = f'{preferred[:47]}__{i}_{len(used)}' if label == preferred else label + '_'
        used.add(label)
        names.append({'index':i, 'name':native, 'fbxName':label})
        node['name'] = label
    return names


def convert(job):
    source, output = (Path(job[k]).resolve() for k in ('source', 'output'))
    output.mkdir(parents=True, exist_ok=True)
    model, chunks = load_glb(source)
    nodes = model.get('nodes', [])
    native_nodes = [
        {'index': i, 'name': node.get('name'), 'extras': copy.deepcopy(node.get('extras', {}))}
        for i, node in enumerate(nodes)
    ]
    node_names = unique_names(nodes, 'node')
    mats = model.get('materials', [])
    native_materials = [
        {'index': i, 'native': copy.deepcopy(material)}
        for i, material in enumerate(mats)
    ]
    mat_names = unique_names(mats, 'material')
    for native, named in zip(native_materials, mat_names):
        native['fbxName'] = named['fbxName']
    for native, named in zip(native_nodes, node_names):
        native['fbxName'] = named['fbxName']
    for native, row in zip(nodes, node_names):
        row['inactive'] = native.get('extras', {}).get('active') is False
        row['mesh'] = native.get('mesh')
        native.pop('extras', None)
    textures = []
    for i, image in enumerate(model.get('images', [])):
        uri = image['uri']
        src = (source.parent / unquote(uri)).resolve()
        if not src.is_relative_to(source.parent) or not src.is_file():
            raise ValueError(f'Missing or invalid external texture {uri}')
        file = f'texture_{i}{src.suffix.lower()}'
        dst = output / file
        shutil.copyfile(src, dst)
        textures.append({'file':file, 'sourceUri':uri, 'name':image.get('name'), 'sha256':sha(dst), 'role':'other-unverified'})
        image['uri'] = file
    materials = []
    for mat, row in zip(mats, mat_names):
        pbr = mat.get('pbrMetallicRoughness', {})
        rgba = pbr.get('baseColorFactor', [1,1,1,1])
        record = {'name':row['fbxName'], 'opacity':rgba[3], 'transparent':mat.get('alphaMode') == 'BLEND'}
        if mat.get('alphaMode') == 'MASK':
            record['alphaTest'] = mat.get('alphaCutoff', .5)
        if mat.get('doubleSided'):
            record['side'] = 'double'
        if 'baseColorTexture' in pbr:
            texture = textures[model['textures'][pbr['baseColorTexture']['index']]['source']]
            texture['role'] = 'base-color'
            record['texture'] = texture['file']
        def srgb(linear):
            return max(0,min(255,round((12.92*linear if linear < .0031308 else 1.055*linear**(1/2.4)-.055)*255)))
        record['color'] = '#' + ''.join(f'{srgb(v):02x}' for v in rgba[:3])
        materials.append(record)
        mat['extras'] = {'plannerMaterialIndex':row['index']}

    bpy.ops.wm.read_factory_settings(use_empty=True)
    with tempfile.NamedTemporaryFile(dir=output, suffix='.glb', delete=False) as f:
        staged = Path(f.name)
    try:
        stage_glb(staged, model, chunks)
        if 'FINISHED' not in bpy.ops.import_scene.gltf(filepath=str(staged), import_pack_images=False, merge_vertices=False, disable_bone_shape=True):
            raise ValueError('glTF import failed')
        # glTF's color-attribute variants may cause duplicate Blender materials.
        # FBX stores mesh vertex colors separately. Retain the canonical material slot name.
        for material in list(bpy.data.materials):
            idx = material.get('plannerMaterialIndex')
            if idx is not None:
                canonical = bpy.data.materials.get(materials[idx]['name'])
                if canonical is not None and canonical != material:
                    material.user_remap(canonical)
        # Blender's glTF importer can route base color through extra math nodes, which
        # its FBX exporter does not resolve. Write the known source slot directly.
        for binding in materials:
            if 'texture' not in binding:
                continue
            material = bpy.data.materials.get(binding['name'])
            if material is None:  # The source can include unused materials.
                continue
            material.use_nodes = True
            tree = material.node_tree
            shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
            img = tree.nodes.new('ShaderNodeTexImage')
            img.image = bpy.data.images.load(str(output / binding['texture']), check_existing=True)
            tree.links.new(img.outputs['Color'], shader.inputs['Base Color'])
        destination = output / 'model.fbx'
        # The pinned exporter records a machine-local absolute image path even in
        # STRIP mode. Serialize the same flat relative file in both FBX image fields.
        # Pass the exporter's supported timestamp argument for repeatable headers.
        from io_scene_fbx import export_fbx_bin
        with ExitStack() as stack:
            stack.enter_context(patch.object(export_fbx_bin, '_gen_vid_path',
                lambda image, scene: (Path(image.filepath).name, Path(image.filepath).name)))
            stack.enter_context(patch.object(export_fbx_bin, 'fbx_header_elements',
                partial(export_fbx_bin.fbx_header_elements, time=datetime(1970,1,1))))
            result = bpy.ops.export_scene.fbx(filepath=str(destination), object_types={'MESH','EMPTY','ARMATURE'},
                axis_forward='-Z', axis_up='Y', global_scale=1.0, apply_unit_scale=True,
                apply_scale_options='FBX_SCALE_UNITS', bake_space_transform=False, add_leaf_bones=False,
                bake_anim=bool(model.get('animations')), path_mode='STRIP', embed_textures=False,
                use_custom_props=False, use_mesh_modifiers=True)
        if 'FINISHED' not in result:
            raise ValueError('FBX export failed')
    finally:
        staged.unlink(missing_ok=True)
    receipt = {'sourceSha256':sha(source),'nodes':node_names, 'materials':mat_names,
        'nativeNodeMappings':native_nodes,
        'nativeMaterialMappings':native_materials,
        'nativeImageMappings':[{'index': i, 'sourceUri': image['sourceUri'], 'file': image['file'],
                                'sha256': image['sha256']} for i, image in enumerate(textures)],
        'skins':len(model.get('skins', [])), 'animations':len(model.get('animations', [])),
        'export':{'model':'model.fbx','modelSha256':sha(destination),'textures':textures,'materials':materials}}
    (output/'conversion.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2),encoding='utf-8')


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--')+1:]
    jobs = json.loads(Path(args[0]).read_text(encoding='utf-8-sig'))
    errors = []
    for job in jobs:
        started = time.monotonic()
        try:
            convert(job)
            print(f'CONVERTED {job["source"]} in {time.monotonic()-started:.3f}s',flush=True)
        except Exception:
            errors.append(job['source'])
            traceback.print_exc()
    if errors:
        raise RuntimeError(f'Failed {len(errors)}/{len(jobs)} jobs: {errors}')



\n
