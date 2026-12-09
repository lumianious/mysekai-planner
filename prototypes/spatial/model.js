/*
 * The spatial prototype deliberately keeps the placement model independent of
 * Three.js.  Coordinates are grid anchors (top-left cell), while `y` is the
 * derived world-space elevation of the object's bottom edge.
 */

export const BOARD = Object.freeze({
  width: 20,
  depth: 16,
  unit: 0.25,
  maxStackHeight: 6,
});

export const PROTOTYPE_NOTES = Object.freeze([
  'Table and lamp use extracted game meshes; the other eight fixtures use schematic primitives.',
  'Lighting uses the prototype scene lights; the lamp emission texture is not applied.',
  'Road and colour-tile surfaces are visual underlays; their exact in-game placement rules remain provisional.',
  'This prototype has no live-game writeback and caps block stacks at six levels.',
]);

const freezeFixture = (fixture) => Object.freeze({
  ...fixture,
  size: Object.freeze({ ...fixture.size }),
  color: fixture.color,
});

export const FIXTURES = Object.freeze({
  7: freezeFixture({
    id: 7,
    key: 'table',
    name: 'きらめく流星のテーブル',
    kind: 'table',
    size: { x: 2, z: 2 },
    height: 0.35,
    color: '#8c6040',
    supportKinds: ['ground'],
    canSupportKinds: ['lamp'],
  }),
  15: freezeFixture({
    id: 15,
    key: 'lamp',
    name: 'きらめく流星のテーブルライト',
    kind: 'lamp',
    size: { x: 1, z: 1 },
    height: 0.30512085557,
    color: '#ffe9a8',
    supportKinds: ['ground', 'table', 'block'],
  }),
  111: freezeFixture({
    id: 111,
    key: 'dirt-road',
    name: '土の道',
    kind: 'road',
    size: { x: 2, z: 2 },
    height: 0.08,
    color: '#a97952',
    supportKinds: ['ground'],
    canSupportKinds: ['table'],
    underlay: true,
  }),
  116: freezeFixture({
    id: 116,
    key: 'iron-fence',
    name: 'アイアンのガーデニングフェンス',
    kind: 'fence',
    size: { x: 2, z: 2 },
    height: 0.55,
    color: '#53626f',
    supportKinds: ['ground'],
  }),
  544: freezeFixture({
    id: 544,
    key: 'red-tile',
    name: 'カラータイル/レッド',
    kind: 'tile',
    size: { x: 2, z: 2 },
    height: 0.08,
    color: '#d95d62',
    supportKinds: ['ground'],
    underlay: true,
  }),
  560: freezeFixture({
    id: 560,
    key: 'white-tile',
    name: 'カラータイル/ホワイト',
    kind: 'tile',
    size: { x: 2, z: 2 },
    height: 0.08,
    color: '#f0efe9',
    supportKinds: ['ground'],
    underlay: true,
  }),
  595: freezeFixture({
    id: 595,
    key: 'clear-block',
    name: 'カラーブロック/クリア 1x1',
    kind: 'block',
    size: { x: 1, z: 1 },
    height: 0.25,
    color: '#d6fbff',
    supportKinds: ['ground', 'block'],
    canSupportKinds: ['block', 'lamp'],
    clear: true,
  }),
  596: freezeFixture({
    id: 596,
    key: 'red-block',
    name: 'カラーブロック/レッド 1x1',
    kind: 'block',
    size: { x: 1, z: 1 },
    height: 0.25,
    color: '#e66b6b',
    supportKinds: ['ground', 'block'],
    canSupportKinds: ['block', 'lamp'],
  }),
  604: freezeFixture({
    id: 604,
    key: 'blue-block',
    name: 'カラーブロック/ブルー 1x1',
    kind: 'block',
    size: { x: 1, z: 1 },
    height: 0.25,
    color: '#6395dc',
    supportKinds: ['ground', 'block'],
    canSupportKinds: ['block', 'lamp'],
  }),
  612: freezeFixture({
    id: 612,
    key: 'white-block',
    name: 'カラーブロック/ホワイト 1x1',
    kind: 'block',
    size: { x: 1, z: 1 },
    height: 0.25,
    color: '#f4f2e9',
    supportKinds: ['ground', 'block'],
    canSupportKinds: ['block', 'lamp'],
  }),
});

export const FIXTURE_LIST = Object.freeze(Object.values(FIXTURES));

export const PRESET_NAMES = Object.freeze(['all', 'corner', 'mosaic', 'steps', 'table']);

const clone = (value) => JSON.parse(JSON.stringify(value));

const fixtureFor = (objectOrFixture) => {
  const fixtureId = typeof objectOrFixture === 'object' ? objectOrFixture.fixtureId : objectOrFixture;
  return FIXTURES[fixtureId] ?? null;
};

const roundRotation = (rotation = 0) => ((rotation % 360) + 360) % 360;

export const rotatedSize = (objectOrFixture, rotation = objectOrFixture?.rotation ?? 0) => {
  const fixture = fixtureFor(objectOrFixture);
  if (!fixture) return { x: 0, z: 0 };
  return roundRotation(rotation) % 180 === 0
    ? { ...fixture.size }
    : { x: fixture.size.z, z: fixture.size.x };
};

export const footprintCells = (object) => {
  const size = rotatedSize(object);
  const cells = [];
  for (let z = object.z; z < object.z + size.z; z += 1) {
    for (let x = object.x; x < object.x + size.x; x += 1) cells.push(`${x},${z}`);
  }
  return cells;
};

const objectKind = (object) => fixtureFor(object)?.kind ?? 'unknown';
const isUnderlay = (object) => Boolean(fixtureFor(object)?.underlay);

export const createObject = (fixtureId, id, x = 0, z = 0, options = {}) => {
  const fixture = fixtureFor(fixtureId);
  if (!fixture) throw new Error(`Unknown fixture ${fixtureId}`);
  return {
    id: String(id),
    fixtureId: fixture.id,
    key: fixture.key,
    name: fixture.name,
    kind: fixture.kind,
    x: Math.trunc(x),
    z: Math.trunc(z),
    rotation: roundRotation(options.rotation),
    supportId: options.supportId == null ? null : String(options.supportId),
    y: Number.isFinite(options.y) ? options.y : 0,
    height: fixture.height,
  };
};

export const emptyScene = () => ({
  nextId: 1,
  objects: [],
});

const nextObjectId = (scene) => {
  const id = `fixture-${scene.nextId}`;
  scene.nextId += 1;
  return id;
};

const addRaw = (scene, fixtureId, x, z, options = {}) => {
  const object = createObject(fixtureId, nextObjectId(scene), x, z, options);
  scene.objects.push(object);
  return object;
};

const mapById = (scene) => new Map(scene.objects.map((object) => [String(object.id), object]));

const subtreeIds = (scene, rootId) => {
  const ids = new Set([String(rootId)]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const object of scene.objects) {
      if (!ids.has(String(object.id)) && object.supportId && ids.has(String(object.supportId))) {
        ids.add(String(object.id));
        changed = true;
      }
    }
  }
  return ids;
};

export const deriveHeights = (scene) => {
  const next = clone(scene);
  const byId = mapById(next);
  const visiting = new Set();
  const visited = new Set();

  const visit = (object) => {
    const id = String(object.id);
    if (visited.has(id)) return object.y;
    if (visiting.has(id)) throw new Error(`Support cycle at ${id}`);
    visiting.add(id);
    const support = object.supportId ? byId.get(String(object.supportId)) : null;
    if (support) {
      visit(support);
      object.y = Number((support.y + support.height).toFixed(4));
    } else {
      object.y = 0;
    }
    visiting.delete(id);
    visited.add(id);
    return object.y;
  };

  next.objects.forEach(visit);
  return next;
};

const withinBoard = (object) => {
  const size = rotatedSize(object);
  return object.x >= 0 && object.z >= 0 && object.x + size.x <= BOARD.width && object.z + size.z <= BOARD.depth;
};

const intersects = (left, right) => {
  const a = rotatedSize(left);
  const b = rotatedSize(right);
  return left.x < right.x + b.x && left.x + a.x > right.x && left.z < right.z + b.z && left.z + a.z > right.z;
};

const contains = (outer, inner) => {
  const a = rotatedSize(outer);
  const b = rotatedSize(inner);
  return inner.x >= outer.x && inner.z >= outer.z && inner.x + b.x <= outer.x + a.x && inner.z + b.z <= outer.z + a.z;
};

const groundSupport = (object) => fixtureFor(object)?.supportKinds?.includes('ground');

const supportRelationAllowed = (object, support) => {
  const fixture = fixtureFor(object);
  const supportFixture = fixtureFor(support);
  if (!fixture || !supportFixture) return false;
  if (!fixture.supportKinds?.includes(supportFixture.kind)) return false;
  if (!contains(support, object)) return false;
  return supportFixture.canSupportKinds?.includes(fixture.kind) === true;
};

const automaticSupportFor = (scene, candidate) => scene.objects.find((support) => {
  return intersects(candidate, support) && supportRelationAllowed(candidate, support);
});

const unsupportedReason = (object, support, byId) => {
  const fixture = fixtureFor(object);
  if (!fixture) return 'unknown-fixture';
  if (object.supportId && !support) return 'missing-support';
  if (!support) return groundSupport(object) ? null : 'unsupported';
  if (!byId.has(String(support.id))) return 'missing-support';
  if (String(support.id) === String(object.id)) return 'cycle';
  if (!supportRelationAllowed(object, support)) return 'unsupported';
  return null;
};

export const validateScene = (inputScene) => {
  let scene;
  try {
    scene = deriveHeights(inputScene);
  } catch (error) {
    return { valid: false, errors: [{ code: 'cycle', message: error.message }] };
  }
  const errors = [];
  const byId = mapById(scene);
  const seen = new Set();

  for (const object of scene.objects) {
    const id = String(object.id);
    if (seen.has(id)) errors.push({ code: 'duplicate-id', id, message: `Duplicate object id ${id}` });
    seen.add(id);
    if (!fixtureFor(object)) errors.push({ code: 'unknown-fixture', id, message: `Unknown fixture ${object.fixtureId}` });
    if (!withinBoard(object)) errors.push({ code: 'out-of-bounds', id, message: `${object.name ?? id} is outside the board` });
    if (object.y / 0.25 >= BOARD.maxStackHeight - 0.001) {
      errors.push({ code: 'height-cap', id, message: `${object.name ?? id} exceeds the prototype stack cap` });
    }
    const support = object.supportId ? byId.get(String(object.supportId)) : null;
    const reason = unsupportedReason(object, support, byId);
    if (reason) errors.push({ code: reason, id, message: `${object.name ?? id} has no valid support` });
  }

  for (const object of scene.objects) {
    const support = object.supportId ? byId.get(String(object.supportId)) : null;
    if (support && !contains(support, object)) {
      errors.push({ code: 'unsupported-overhang', id: String(object.id), message: `${object.name} overhangs its support` });
    }
    for (const other of scene.objects) {
      if (String(other.id) <= String(object.id) || !intersects(object, other)) continue;
      const parentChild = object.supportId === String(other.id) || other.supportId === String(object.id);
      if (parentChild) continue;
      if (isUnderlay(object) && isUnderlay(other)) {
        errors.push({ code: 'overlap', id: String(object.id), with: String(other.id), message: 'Ground pieces overlap' });
      } else if (isUnderlay(object) || isUnderlay(other)) {
        // Roads and colour tiles are visual underlays.  They do not become
        // support parents and may share cells with furniture or blocks.
      } else if (object.y === other.y) {
        errors.push({ code: 'overlap', id: String(object.id), with: String(other.id), message: 'Objects overlap' });
      }
    }
  }

  for (const object of scene.objects) {
    const seenSupports = new Set();
    let current = object;
    while (current?.supportId) {
      const supportId = String(current.supportId);
      if (seenSupports.has(supportId) || supportId === String(object.id)) {
        errors.push({ code: 'cycle', id: String(object.id), message: 'Support graph contains a cycle' });
        break;
      }
      seenSupports.add(supportId);
      current = byId.get(supportId);
    }
  }

  return { valid: errors.length === 0, errors, scene };
};

export const canPlace = (scene, fixtureId, x, z, options = {}) => {
  const candidate = createObject(fixtureId, options.id ?? '__candidate__', x, z, options);
  if (candidate.supportId == null) {
    const automaticSupport = automaticSupportFor(scene, candidate);
    if (automaticSupport) candidate.supportId = String(automaticSupport.id);
  }
  const next = clone(scene);
  next.objects.push(candidate);
  const result = validateScene(next);
  const candidateErrors = result.errors.filter((error) => error.id === candidate.id || error.with === candidate.id);
  return { valid: candidateErrors.length === 0, errors: candidateErrors, candidate };
};

export const addObject = (scene, fixtureId, x, z, options = {}) => {
  const next = clone(scene);
  const id = options.id ?? nextObjectId(next);
  const candidate = createObject(fixtureId, id, x, z, options);
  if (candidate.supportId == null) {
    const automaticSupport = automaticSupportFor(next, candidate);
    if (automaticSupport) candidate.supportId = String(automaticSupport.id);
  }
  next.objects.push(candidate);
  const result = validateScene(next);
  if (!result.valid) return { scene: clone(scene), object: null, errors: result.errors, ok: false };
  return { scene: result.scene, object: result.scene.objects.find((object) => object.id === String(id)), errors: [], ok: true };
};

const withUpdatedObject = (scene, objectId, updater) => {
  const next = clone(scene);
  const object = next.objects.find((entry) => String(entry.id) === String(objectId));
  if (!object) return { scene: clone(scene), errors: [{ code: 'missing-object', message: `Unknown object ${objectId}` }], ok: false };
  updater(object, next);
  const result = validateScene(next);
  if (!result.valid) return { scene: clone(scene), errors: result.errors, ok: false };
  return { scene: result.scene, errors: [], ok: true };
};

export const translateObject = (scene, objectId, dx, dz) => {
  const ids = subtreeIds(scene, objectId);
  return withUpdatedObject(scene, objectId, (object, next) => {
    for (const entry of next.objects) {
      if (ids.has(String(entry.id))) {
        entry.x += Math.trunc(dx);
        entry.z += Math.trunc(dz);
      }
    }
  });
};

export const rotateObject = (scene, objectId, direction = 90) => {
  const root = scene.objects.find((object) => String(object.id) === String(objectId));
  if (!root) return { scene: clone(scene), errors: [{ code: 'missing-object', message: `Unknown object ${objectId}` }], ok: false };
  const ids = subtreeIds(scene, objectId);
  const rootSize = rotatedSize(root);
  const turn = direction < 0 ? -90 : 90;
  return withUpdatedObject(scene, objectId, (object, next) => {
    for (const entry of next.objects) {
      if (!ids.has(String(entry.id))) continue;
      const relativeX = entry.x - root.x;
      const relativeZ = entry.z - root.z;
      const entrySize = rotatedSize(entry);
      if (turn > 0) {
        // Rotate top-left anchors around the root footprint.  The subtraction
        // by the child's depth keeps its whole footprint inside the turn.
        entry.x = root.x + rootSize.z - relativeZ - entrySize.z;
        entry.z = root.z + relativeX;
      } else {
        entry.x = root.x + relativeZ;
        entry.z = root.z + rootSize.x - relativeX - entrySize.x;
      }
      entry.rotation = roundRotation(entry.rotation + turn);
    }
  });
};

export const attachObject = (scene, objectId, supportId) => withUpdatedObject(scene, objectId, (object) => {
  object.supportId = supportId == null ? null : String(supportId);
});

export const listValidSupports = (scene, objectId) => {
  const object = scene.objects.find((entry) => String(entry.id) === String(objectId));
  if (!object) return [];
  const descendants = subtreeIds(scene, objectId);
  return scene.objects.filter((support) => {
    if (descendants.has(String(support.id))) return false;
    const candidate = attachObject(scene, objectId, support.id);
    return candidate.ok;
  }).map((support) => ({
    id: String(support.id),
    name: support.name,
    fixtureId: support.fixtureId,
  }));
};

export const removeObject = (scene, objectId) => {
  const ids = subtreeIds(scene, objectId);
  const removed = scene.objects.filter((object) => ids.has(String(object.id)));
  if (!removed.length) return { scene: clone(scene), removed: [], ok: false, errors: [{ code: 'missing-object', message: `Unknown object ${objectId}` }] };
  const next = clone(scene);
  next.objects = next.objects.filter((object) => !ids.has(String(object.id)));
  return { scene: next, removed: clone(removed), ok: true, errors: [] };
};

const preset = (name) => {
  const scene = emptyScene();
  if (name === 'corner') {
    addRaw(scene, 111, 7, 6);
    addRaw(scene, 111, 9, 6);
    addRaw(scene, 111, 9, 8);
    addRaw(scene, 116, 7, 4, { rotation: 0 });
    addRaw(scene, 116, 9, 4, { rotation: 270 });
  } else if (name === 'mosaic') {
    for (let z = 4; z < 12; z += 2) {
      for (let x = 6; x < 14; x += 2) addRaw(scene, (x / 2 + z / 2) % 2 === 0 ? 544 : 560, x, z);
    }
  } else if (name === 'steps') {
    addRaw(scene, 595, 7, 7);
    addRaw(scene, 596, 7, 7, { supportId: 'fixture-1' });
    addRaw(scene, 604, 7, 7, { supportId: 'fixture-2' });
    addRaw(scene, 612, 8, 7);
    addRaw(scene, 596, 8, 7, { supportId: 'fixture-4' });
    addRaw(scene, 612, 8, 8);
  } else if (name === 'table') {
    addRaw(scene, 560, 8, 6);
    addRaw(scene, 7, 8, 6);
    addRaw(scene, 15, 8, 6, { supportId: 'fixture-2' });
  } else if (name === 'all') {
    const sources = [
      { scene: preset('corner'), offsetX: -6, offsetZ: -4 },
      { scene: preset('mosaic'), offsetX: 3, offsetZ: -3 },
      { scene: preset('steps'), offsetX: -3, offsetZ: 3 },
      { scene: preset('table'), offsetX: 5, offsetZ: 3 },
    ];
    for (const source of sources) {
      const ids = new Map();
      for (const object of source.scene.objects) ids.set(object.id, nextObjectId(scene));
      for (const object of source.scene.objects) {
        scene.objects.push({
          ...clone(object),
          id: ids.get(object.id),
          x: object.x + source.offsetX,
          z: object.z + source.offsetZ,
          supportId: object.supportId ? ids.get(object.supportId) : null,
        });
      }
    }
  }
  const result = validateScene(scene);
  if (!result.valid) throw new Error(`Invalid ${name} preset: ${result.errors.map((error) => error.message).join('; ')}`);
  return result.scene;
};

export const createPreset = (name = 'all') => {
  if (!PRESET_NAMES.includes(name)) throw new Error(`Unknown preset ${name}`);
  return preset(name);
};

export const sceneSnapshot = (scene) => clone(deriveHeights(scene));

