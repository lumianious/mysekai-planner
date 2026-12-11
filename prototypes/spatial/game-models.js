import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const MODEL_ASSETS = Object.freeze({
  table: Object.freeze({
    modelUrl: new URL('./assets/table1/model.fbx', import.meta.url),
    textureUrl: new URL('./assets/table1/tex_mis0001_fixture_table1_1.png', import.meta.url),
    mainMeshName: 'mdl_mis0001_fixture_table1',
  }),
  lamp: Object.freeze({
    modelUrl: new URL('./assets/lamp1/model.fbx', import.meta.url),
    textureUrl: new URL('./assets/lamp1/tex_mis0001_fixture_lamp1_1.png', import.meta.url),
    mainMeshName: 'mdl_mis0001_fixture_lamp1',
  }),
});

const modelPromises = new Map();
const modelTemplates = new Map();
const sharedGeometry = new WeakSet();
const sharedMaterials = new WeakSet();

const isShadowPass = (object) => {
  for (let current = object; current; current = current.parent) {
    if (current.name?.toLowerCase().includes('mdl_shadow')) return true;
  }
  return false;
};

const roundBounds = (bounds) => ({
  min: { x: bounds.min.x, y: bounds.min.y, z: bounds.min.z },
  max: { x: bounds.max.x, y: bounds.max.y, z: bounds.max.z },
});

const loadModel = async (key) => {
  const asset = MODEL_ASSETS[key];
  if (!asset) throw new Error(`Unknown spatial model: ${key}`);

  const [root, texture] = await Promise.all([
    new FBXLoader().loadAsync(asset.modelUrl.href),
    new THREE.TextureLoader().loadAsync(asset.textureUrl.href),
  ]);

  texture.colorSpace = THREE.SRGBColorSpace;
  const meshes = [];
  root.traverse((object) => {
    if (object.name?.toLowerCase().includes('mdl_shadow')) object.visible = false;
    if (!object.isMesh || isShadowPass(object)) return;
    meshes.push(object);
    object.castShadow = true;
    object.receiveShadow = true;
  });

  const mainMesh = meshes.find((mesh) => mesh.name === asset.mainMeshName);
  if (!mainMesh) throw new Error(`Missing main mesh ${asset.mainMeshName}`);

  const previousMaterials = Array.isArray(mainMesh.material) ? mainMesh.material : [mainMesh.material];
  mainMesh.material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: texture,
    roughness: 1,
    metalness: 0,
    vertexColors: false,
  });
  previousMaterials.forEach((material) => material?.dispose());

  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(mainMesh);
  const position = mainMesh.geometry.getAttribute('position');
  const triangles = mainMesh.geometry.index
    ? mainMesh.geometry.index.count / 3
    : position.count / 3;

  root.traverse((object) => {
    if (!object.isMesh) return;
    if (object.geometry) sharedGeometry.add(object.geometry);
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      if (material) sharedMaterials.add(material);
    });
  });

  return {
    root,
    info: {
      triangles,
      bounds: roundBounds(bounds),
    },
  };
};

export const loadSpatialModel = (key) => {
  if (!modelPromises.has(key)) {
    const promise = loadModel(key).then((model) => {
      modelTemplates.set(key, model);
      return model.root;
    });
    modelPromises.set(key, promise);
  }
  return modelPromises.get(key);
};

export const cloneSpatialModel = (key) => modelTemplates.get(key)?.root.clone(true) ?? null;

export const getSpatialModelInfo = () => Object.fromEntries(
  Object.keys(MODEL_ASSETS).map((key) => [key, modelTemplates.get(key)?.info ?? null]),
);

export const isCachedSpatialModelResource = (resource) => (
  sharedGeometry.has(resource) || sharedMaterials.has(resource)
);
