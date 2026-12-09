import * as THREE from 'three';
import {
  cloneSpatialModel,
  getSpatialModelInfo,
  isCachedSpatialModelResource,
  loadSpatialModel,
} from './game-models.js';

import {
  BOARD,
  FIXTURES,
  addObject,
  attachObject,
  createPreset,
  listValidSupports,
  removeObject,
  rotateObject,
  rotatedSize,
  sceneSnapshot,
  translateObject,
} from './model.js';

const BOARD_WORLD = {
  width: BOARD.width * BOARD.unit,
  depth: BOARD.depth * BOARD.unit,
};

const byId = (id) => document.getElementById(id);
const byAll = (selector) => [...document.querySelectorAll(selector)];

const PALETTE_FIXTURES = Object.freeze({
  road: 111,
  fence: 116,
  'tile-red': 544,
  'tile-white': 560,
  'block-red': 596,
  'block-blue': 604,
  'block-white': 612,
  'block-clear': 595,
  table: 7,
  lamp: 15,
});

const SCENE_NAMES = Object.freeze({
  all: '综合样例',
  corner: '道路转角',
  mosaic: '彩色拼图',
  steps: '阶梯积木',
  table: '桌面摆放',
});

const ERROR_COPY = Object.freeze({
  'out-of-bounds': '位置超出场地范围',
  overlap: '与其他对象重叠',
  unsupported: '当前支撑关系不成立',
  'unsupported-overhang': '超出支撑范围',
  'missing-support': '找不到指定支撑',
  cycle: '支撑关系出现循环',
  'height-cap': '超过试作版六层高度上限',
  'missing-object': '找不到目标对象',
});

const disposeGroup = (group) => {
  group.traverse((child) => {
    if (!child.isMesh && !child.isLineSegments) return;
    if (child.geometry && !isCachedSpatialModelResource(child.geometry)) child.geometry.dispose();
    if (Array.isArray(child.material)) {
      child.material.forEach((material) => {
        if (!isCachedSpatialModelResource(material)) material.dispose();
      });
    } else if (child.material && !isCachedSpatialModelResource(child.material)) {
      child.material.dispose();
    }
  });
};

const material = (color, options = {}) => new THREE.MeshStandardMaterial({
  color,
  roughness: 0.82,
  metalness: 0.04,
  ...options,
});

const box = (width, height, depth, color, options = {}) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material(color, options));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

const fixtureWorldPosition = (object) => {
  const size = rotatedSize(object);
  const width = size.x * BOARD.unit;
  const depth = size.z * BOARD.unit;
  return {
    x: (object.x * BOARD.unit) + width / 2 - BOARD_WORLD.width / 2,
    y: object.y,
    z: (object.z * BOARD.unit) + depth / 2 - BOARD_WORLD.depth / 2,
  };
};

const fixtureRenderY = (object) => FIXTURES[object.fixtureId]?.underlay ? -0.05 : object.y;

const makeFence = (fixture) => {
  const group = new THREE.Group();
  const width = fixture.size.x * BOARD.unit;
  const depth = fixture.size.z * BOARD.unit;
  const post = 0.055;
  const rail = 0.045;
  const fenceMaterial = material(fixture.color, { metalness: 0.55, roughness: 0.45 });
  const postGeometry = new THREE.BoxGeometry(post, fixture.height, post);
  const railGeometry = new THREE.BoxGeometry(width - post, rail, rail);
  const fenceLineZ = -depth / 2 + post / 2;
  for (const x of [-width / 2 + post / 2, width / 2 - post / 2]) {
    const mesh = new THREE.Mesh(postGeometry, fenceMaterial);
    mesh.position.set(x, fixture.height / 2, fenceLineZ);
    mesh.castShadow = true;
    group.add(mesh);
  }
  for (const y of [fixture.height * 0.35, fixture.height * 0.72]) {
    const mesh = new THREE.Mesh(railGeometry, fenceMaterial);
    mesh.position.set(0, y, fenceLineZ);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
};

const makeTable = (fixture) => {
  const group = new THREE.Group();
  const width = fixture.size.x * BOARD.unit;
  const depth = fixture.size.z * BOARD.unit;
  const topHeight = 0.075;
  const tabletop = box(width, topHeight, depth, fixture.color);
  tabletop.position.y = fixture.height - topHeight / 2;
  group.add(tabletop);
  const legMaterial = material('#66442e');
  const legGeometry = new THREE.BoxGeometry(0.055, fixture.height - topHeight, 0.055);
  for (const x of [-width * 0.37, width * 0.37]) {
    for (const z of [-depth * 0.37, depth * 0.37]) {
      const leg = new THREE.Mesh(legGeometry, legMaterial);
      leg.position.set(x, (fixture.height - topHeight) / 2, z);
      leg.castShadow = true;
      group.add(leg);
    }
  }
  return group;
};

const makeLamp = (fixture) => {
  const group = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.1, 0.035, 16),
    material('#977744', { metalness: 0.3 }),
  );
  base.position.y = 0.02;
  base.castShadow = true;
  group.add(base);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.105, 12), material('#806337'));
  stem.position.y = 0.09;
  stem.castShadow = true;
  group.add(stem);
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.105, 0.12, 16, 1, false),
    material(fixture.color, { emissive: '#9b6d25', emissiveIntensity: 0.15 }),
  );
  shade.position.y = 0.19;
  shade.castShadow = true;
  group.add(shade);
  return group;
};

const makeFixtureGroup = (object, supportsVisible, selected) => {
  const fixture = FIXTURES[object.fixtureId];
  const group = new THREE.Group();
  const size = fixture.size;
  const width = size.x * BOARD.unit;
  const depth = size.z * BOARD.unit;
  group.userData.spatialObjectId = String(object.id);
  group.userData.provisionalGeometry = true;
  // The board uses +X right / +Z down in the top view, so clockwise grid
  // turns use a negative Three.js Y yaw.
  group.rotation.y = -THREE.MathUtils.degToRad(object.rotation);

  if (fixture.clear && !supportsVisible) group.visible = false;

  const gameModel = fixture.kind === 'table' || fixture.kind === 'lamp'
    ? cloneSpatialModel(fixture.key)
    : null;
  if (gameModel) {
    group.userData.provisionalGeometry = false;
    group.userData.gameModel = fixture.key;
    group.add(gameModel);
  } else if (fixture.kind === 'fence') {
    group.add(makeFence(fixture));
  } else if (fixture.kind === 'table') {
    group.add(makeTable(fixture));
  } else if (fixture.kind === 'lamp') {
    group.add(makeLamp(fixture));
  } else {
    const blockHeight = Math.max(fixture.height, 0.06);
    const options = fixture.clear
      ? { transparent: true, opacity: 0.2, roughness: 0.35, depthWrite: false }
      : {};
    const body = box(width * 0.94, blockHeight, depth * 0.94, fixture.color, options);
    body.position.y = blockHeight / 2;
    group.add(body);
    if (fixture.kind === 'road' || fixture.kind === 'tile') {
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(width * 0.96, 0.012, depth * 0.96)),
        new THREE.LineBasicMaterial({ color: fixture.kind === 'road' ? '#704a35' : '#ffffff', transparent: true, opacity: 0.5 }),
      );
      edge.position.y = blockHeight + 0.008;
      group.add(edge);
    }
  }

  if (selected && group.visible) {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(width * 1.06, Math.max(fixture.height, 0.1) * 1.08, depth * 1.06)),
      new THREE.LineBasicMaterial({ color: '#ffcf67', transparent: true, opacity: 0.9 }),
    );
    outline.position.y = Math.max(fixture.height, 0.1) / 2;
    outline.userData.spatialObjectId = String(object.id);
    group.add(outline);
  }

  const position = fixtureWorldPosition(object);
  group.position.set(position.x, fixtureRenderY(object), position.z);
  return group;
};

const getPointer = (event, element) => {
  const rect = element.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
    y: -((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1,
  };
};

const cloneJson = (value) => JSON.parse(JSON.stringify(value));

export const createSpatialDemo = (root = document.body) => {
  if (!root) return null;
  const viewport = byId('viewport');
  if (!viewport) return null;
  let canvas = viewport.querySelector('canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'spatial-canvas';
    canvas.setAttribute('aria-label', 'MySEKAI 2.5D spatial preview');
    viewport.append(canvas);
  }

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const threeScene = new THREE.Scene();
  threeScene.background = new THREE.Color('#eff5f4');
  const objectLayer = new THREE.Group();
  threeScene.add(objectLayer);
  threeScene.add(new THREE.HemisphereLight('#fff9ed', '#9eb7c1', 2.1));
  const sun = new THREE.DirectionalLight('#fff6de', 2.4);
  sun.position.set(5, 12, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -8;
  sun.shadow.camera.right = 8;
  sun.shadow.camera.top = 8;
  sun.shadow.camera.bottom = -8;
  threeScene.add(sun);

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(BOARD_WORLD.width, 0.04, BOARD_WORLD.depth),
    material('#d9e5df', { roughness: 1 }),
  );
  board.position.y = -0.035;
  board.receiveShadow = true;
  threeScene.add(board);
  const gridPoints = [];
  for (let x = 0; x <= BOARD.width; x += 1) {
    const worldX = -BOARD_WORLD.width / 2 + x * BOARD.unit;
    gridPoints.push(worldX, -0.005, -BOARD_WORLD.depth / 2, worldX, -0.005, BOARD_WORLD.depth / 2);
  }
  for (let z = 0; z <= BOARD.depth; z += 1) {
    const worldZ = -BOARD_WORLD.depth / 2 + z * BOARD.unit;
    gridPoints.push(-BOARD_WORLD.width / 2, -0.005, worldZ, BOARD_WORLD.width / 2, -0.005, worldZ);
  }
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3)),
    new THREE.LineBasicMaterial({ color: '#b6c9c3', transparent: true, opacity: 0.72 }),
  );
  threeScene.add(grid);

  const cameraTop = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  cameraTop.position.set(0, 18, 0.001);
  cameraTop.up.set(0, 0, -1);
  const cameraAngled = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  cameraAngled.position.set(10.5, 10.5, 12.5);
  const cameraTarget = new THREE.Vector3(0, 0, 0);
  const cameraTopOffset = new THREE.Vector3(0, 18, 0.001);
  const cameraAngledOffset = new THREE.Vector3(10.5, 10.5, 12.5);
  cameraTop.lookAt(cameraTarget);
  cameraAngled.lookAt(cameraTarget);

  let modelScene = createPreset('all');
  let currentPreset = 'all';
  let selectedId = null;
  let activeView = 'angled';
  let supportsVisible = false;
  let placingFixtureId = null;
  let toolMode = 'select';
  let history = [];
  let renderedGeometry = [];
  let modelAssetStatus = 'loading';
  let disposed = false;
  let observer = null;
  let frameMode = 'scene';
  let cameraSpan = 1;
  const cameraViewport = { width: 1, height: 1 };

  const statusElement = byId('status');
  const sceneCaptionElement = byId('scene-caption');
  const objectCountElement = byId('object-count');
  const selectionNameElement = byId('selection-name');
  const selectionInfoElement = byId('selection-info');
  const heightValueElement = byId('height-value');
  const supportElement = byId('support-choice');
  const supportApplyElement = byId('apply-support');
  const showSupportsElement = byId('show-supports');
  const viewTopElement = byId('view-top');
  const viewAngleElement = byId('view-angle');
  const toolSelectElement = byId('tool-select');
  const toolPlaceElement = byId('tool-place');
  const frameSceneElement = byId('frame-scene');
  const frameBoardElement = byId('frame-board');
  supportsVisible = Boolean(showSupportsElement?.checked);

  const setStatus = (message) => {
    if (statusElement) statusElement.textContent = message;
  };

  const errorCopy = (error) => ERROR_COPY[error?.code] ?? '无法完成操作';

  const selectedObject = () => modelScene.objects.find((object) => String(object.id) === String(selectedId)) ?? null;

  const activeCamera = () => activeView === 'top' ? cameraTop : cameraAngled;

  const frameBounds = () => {
    if (frameMode === 'board' || modelScene.objects.length === 0) {
      return new THREE.Box3(
        new THREE.Vector3(-BOARD_WORLD.width / 2, 0, -BOARD_WORLD.depth / 2),
        new THREE.Vector3(BOARD_WORLD.width / 2, 0.8, BOARD_WORLD.depth / 2),
      );
    }
    const bounds = new THREE.Box3();
    for (const object of modelScene.objects) {
      const fixture = FIXTURES[object.fixtureId];
      const size = rotatedSize(object);
      const position = fixtureWorldPosition(object);
      const halfWidth = size.x * BOARD.unit / 2;
      const halfDepth = size.z * BOARD.unit / 2;
      bounds.expandByPoint(new THREE.Vector3(position.x - halfWidth, object.y, position.z - halfDepth));
      bounds.expandByPoint(new THREE.Vector3(position.x + halfWidth, object.y + fixture.height, position.z + halfDepth));
    }
    const margin = new THREE.Vector3(0.65, 0.2, 0.65);
    bounds.min.sub(margin);
    bounds.max.add(margin);
    return bounds;
  };

  const frameCorners = (bounds) => {
    const points = [];
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) points.push(new THREE.Vector3(x, y, z));
      }
    }
    return points;
  };

  const setCameraPose = (target) => {
    cameraTarget.copy(target);
    cameraTop.position.copy(cameraTarget).add(cameraTopOffset);
    cameraAngled.position.copy(cameraTarget).add(cameraAngledOffset);
    cameraTop.lookAt(cameraTarget);
    cameraAngled.lookAt(cameraTarget);
    cameraTop.updateMatrixWorld(true);
    cameraAngled.updateMatrixWorld(true);
  };

  const projectedSpan = (camera, points, aspect) => {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      const relative = point.clone().sub(cameraTarget);
      const x = relative.dot(right);
      const y = relative.dot(up);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return Math.max(maxY - minY, (maxX - minX) / aspect);
  };

  const fitCameras = () => {
    const rect = viewport.getBoundingClientRect();
    const width = Math.max(viewport.clientWidth, Math.round(rect.width), 1);
    const height = Math.max(viewport.clientHeight, Math.round(rect.height), 1);
    const aspect = width / height;
    const bounds = frameBounds();
    const center = bounds.getCenter(new THREE.Vector3());
    setCameraPose(new THREE.Vector3(center.x, 0, center.z));
    const points = frameCorners(bounds);
    cameraSpan = Math.max(projectedSpan(cameraTop, points, aspect), projectedSpan(cameraAngled, points, aspect), 1.5) * 1.16;
    for (const camera of [cameraTop, cameraAngled]) {
      camera.left = (-cameraSpan * aspect) / 2;
      camera.right = (cameraSpan * aspect) / 2;
      camera.top = cameraSpan / 2;
      camera.bottom = -cameraSpan / 2;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    cameraViewport.width = width;
    cameraViewport.height = height;
    renderer.setSize(width, height, false);
  };

  const renderObjects = () => {
    for (const child of [...objectLayer.children]) {
      objectLayer.remove(child);
      disposeGroup(child);
    }
    renderedGeometry = [];
    for (const object of modelScene.objects) {
      const group = makeFixtureGroup(object, supportsVisible, String(object.id) === String(selectedId));
      objectLayer.add(group);
      const world = fixtureWorldPosition(object);
      renderedGeometry.push({
        id: String(object.id),
        fixtureId: object.fixtureId,
        provisional: group.userData.provisionalGeometry,
        model: group.userData.gameModel ?? null,
        position: { ...world, y: fixtureRenderY(object) },
        rotation: object.rotation,
        visible: group.visible,
      });
    }
  };

  const render = () => {
    renderObjects();
    renderer.render(threeScene, activeCamera());
    updateInspector();
  };

  const updateInspector = () => {
    const object = selectedObject();
    if (!object) {
      if (selectionNameElement) selectionNameElement.textContent = '未选择';
      if (selectionInfoElement) selectionInfoElement.textContent = '请在顶视图或斜视图选择对象';
      if (heightValueElement) heightValueElement.textContent = '—';
    } else {
      const fixture = FIXTURES[object.fixtureId];
      const support = object.supportId ? modelScene.objects.find((entry) => entry.id === object.supportId) : null;
      if (selectionNameElement) selectionNameElement.textContent = fixture.name;
      if (selectionInfoElement) selectionInfoElement.textContent = `ID ${object.fixtureId} · ${fixture.size.x}×${fixture.size.z}格 · 坐标 (${object.x}, ${object.z}) · 方向 ${object.rotation}° · 支撑 ${support?.name ?? '地面'}`;
      if (heightValueElement) heightValueElement.textContent = object.y.toFixed(2);
    }
    updateSupportOptions();
    updateControlState();
  };

  const updateSupportOptions = () => {
    if (!supportElement) return;
    const object = selectedObject();
    const previous = supportElement.value;
    supportElement.replaceChildren();
    if (!object) {
      supportElement.disabled = true;
      return;
    }
    supportElement.disabled = false;
    const groundResult = attachObject(modelScene, object.id, null);
    if (groundResult.ok) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '地面';
      supportElement.append(option);
    }
    for (const support of listValidSupports(modelScene, object.id)) {
      const option = document.createElement('option');
      option.value = support.id;
      option.textContent = support.name;
      supportElement.append(option);
    }
    supportElement.value = [...supportElement.options].some((option) => option.value === (object.supportId ?? ''))
      ? (object.supportId ?? '')
      : previous;
  };

  const updateControlState = () => {
    const hasSelection = Boolean(selectedObject());
    for (const id of ['rotate', 'raise', 'lower', 'delete', 'move-n', 'move-s', 'move-w', 'move-e']) {
      const button = byId(id);
      if (button) button.disabled = !hasSelection;
    }
    if (supportApplyElement) supportApplyElement.disabled = !hasSelection || !supportElement || supportElement.options.length === 0;
    if (supportElement) supportElement.disabled = !hasSelection;
    const undoButton = byId('undo');
    if (undoButton) undoButton.disabled = history.length === 0;
    for (const button of byAll('[data-scene]')) {
      const selected = button.dataset.scene === currentPreset;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    if (objectCountElement) objectCountElement.textContent = `${modelScene.objects.length}个`;
    if (sceneCaptionElement) sceneCaptionElement.textContent = `${SCENE_NAMES[currentPreset]} · ${activeView === 'top' ? '顶视图' : '斜视图'} · 同一份空间布局`;
  };

  const commit = (result, successMessage) => {
    if (!result.ok) {
      setStatus(errorCopy(result.errors?.[0]));
      return false;
    }
    history.push({ scene: sceneSnapshot(modelScene), preset: currentPreset });
    modelScene = result.scene;
    render();
    setStatus(successMessage);
    return true;
  };

  const selectObject = (id) => {
    selectedId = id == null ? null : String(id);
    render();
  };

  const loadPreset = (name) => {
    try {
      history.push({ scene: sceneSnapshot(modelScene), preset: currentPreset });
      modelScene = createPreset(name);
      currentPreset = name;
      frameMode = 'scene';
      selectedId = null;
      placingFixtureId = null;
      setToolMode('select');
      fitCameras();
      render();
      setStatus(`${SCENE_NAMES[name]}场景`);
    } catch {
      setStatus('无法加载场景');
    }
  };

  const undo = () => {
    const previous = history.pop();
    if (!previous) {
      setStatus('没有可撤销的操作');
      return;
    }
    modelScene = previous.scene;
    currentPreset = previous.preset;
    selectedId = null;
    render();
    setStatus('已撤销上一步操作');
  };

  const pointerToBoard = (event) => {
    const pointer = getPointer(event, renderer.domElement);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, cameraTop);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const point = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, point)) return null;
    const gridX = (point.x + BOARD_WORLD.width / 2) / BOARD.unit;
    const gridZ = (point.z + BOARD_WORLD.depth / 2) / BOARD.unit;
    return { x: Math.floor(gridX), z: Math.floor(gridZ) };
  };

  const pickObject = (event) => {
    const pointer = getPointer(event, renderer.domElement);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, activeCamera());
    const hits = raycaster.intersectObjects(objectLayer.children, true);
    const isPickVisible = (object) => {
      let current = object;
      while (current && current !== objectLayer) {
        if (!current.visible) return false;
        current = current.parent;
      }
      return true;
    };
    for (const hit of hits) {
      // Decorative edges use Three's generous line hit radius; only visible
      // surfaces should determine which stacked object receives the click.
      if (!hit.object.isMesh) continue;
      let node = hit.object;
      while (node && node !== objectLayer && !node.userData.spatialObjectId) node = node.parent;
      if (node?.userData.spatialObjectId && isPickVisible(hit.object)) return String(node.userData.spatialObjectId);
    }
    return null;
  };

  const placeAtPointer = (event) => {
    if (activeView !== 'top') {
      setStatus('请先切换到顶视图再放置');
      return;
    }
    const point = pointerToBoard(event);
    if (!point || !placingFixtureId) return;
    const fixture = FIXTURES[placingFixtureId];
    const result = addObject(modelScene, placingFixtureId, point.x, point.z);
    if (commit(result, `${fixture.name}已放置`)) {
      selectedId = result.object.id;
      updateModeButtons();
      render();
    }
  };

  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (activeView === 'angled') {
      selectObject(pickObject(event));
      return;
    }
    if (toolMode === 'place') {
      if (!placingFixtureId) return setStatus('请选择要放置的道具');
      placeAtPointer(event);
      return;
    }
    selectObject(pickObject(event));
  });

  const setView = (view) => {
    if (view !== 'top' && view !== 'angled') return;
    activeView = view;
    for (const [button, selected] of [[viewTopElement, view === 'top'], [viewAngleElement, view === 'angled']]) {
      if (!button) continue;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    render();
    setStatus(view === 'top' ? '顶视图' : '斜视图');
  };

  const updateModeButtons = () => {
    for (const [button, selected] of [[toolSelectElement, toolMode === 'select'], [toolPlaceElement, toolMode === 'place']]) {
      if (!button) continue;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    for (const button of byAll('[data-kind]')) {
      const selected = Number(PALETTE_FIXTURES[button.dataset.kind]) === placingFixtureId;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  };

  const setToolMode = (mode) => {
    toolMode = mode;
    if (mode === 'select') placingFixtureId = null;
    updateModeButtons();
    if (mode === 'place' && !placingFixtureId) setStatus('请选择要放置的道具');
  };

  const setPaletteKind = (kind) => {
    const fixtureId = PALETTE_FIXTURES[kind];
    if (!fixtureId) return;
    placingFixtureId = fixtureId;
    setToolMode('place');
    setView('top');
    setStatus(`${FIXTURES[fixtureId].name}已选中 · 请在顶视图点击放置`);
  };

  viewTopElement?.addEventListener('click', () => setView('top'));
  viewAngleElement?.addEventListener('click', () => setView('angled'));
  frameSceneElement?.addEventListener('click', () => {
    frameMode = 'scene';
    fitCameras();
    render();
    setStatus('已聚焦当前场景');
  });
  frameBoardElement?.addEventListener('click', () => {
    frameMode = 'board';
    fitCameras();
    render();
    setStatus('已显示20×16场地');
  });
  byAll('[data-scene]').forEach((button) => button.addEventListener('click', () => loadPreset(button.dataset.scene)));
  byAll('[data-kind]').forEach((button) => button.addEventListener('click', () => setPaletteKind(button.dataset.kind)));
  toolSelectElement?.addEventListener('click', () => setToolMode('select'));
  toolPlaceElement?.addEventListener('click', () => setToolMode('place'));

  byId('rotate')?.addEventListener('click', () => {
    if (!selectedId) return setStatus('请选择要旋转的对象');
    commit(rotateObject(modelScene, selectedId, 90), '已旋转90°');
  });
  byId('raise')?.addEventListener('click', () => {
    const object = selectedObject();
    if (!object) return setStatus('请选择要抬升的对象');
    const support = listValidSupports(modelScene, object.id).find((entry) => entry.id !== object.supportId);
    if (!support) return setStatus('没有可用的支撑');
    commit(attachObject(modelScene, object.id, support.id), `已移动到${support.name}上方`);
  });
  byId('lower')?.addEventListener('click', () => {
    const object = selectedObject();
    if (!object) return setStatus('请选择要降下的对象');
    commit(attachObject(modelScene, object.id, null), '已降到地面');
  });
  byId('delete')?.addEventListener('click', () => {
    if (!selectedId) return setStatus('请选择要删除的对象');
    const result = removeObject(modelScene, selectedId);
    if (commit(result, `已删除${result.removed.length}个对象`)) selectedId = null;
    render();
  });
  byId('undo')?.addEventListener('click', undo);
  byId('reset')?.addEventListener('click', () => loadPreset(currentPreset));
  supportApplyElement?.addEventListener('click', () => {
    const object = selectedObject();
    if (!object) return;
    commit(attachObject(modelScene, object.id, supportElement.value || null), '支撑关系已更新');
  });
  showSupportsElement?.addEventListener('change', () => {
    supportsVisible = Boolean(showSupportsElement.checked);
    render();
    setStatus(supportsVisible ? '透明支撑已显示' : '透明支撑已隐藏');
  });
  const compassButtons = [['north', 'move-n'], ['south', 'move-s'], ['west', 'move-w'], ['east', 'move-e']];
  for (const [direction, buttonId] of compassButtons) {
    byId(buttonId)?.addEventListener('click', () => {
      const object = selectedObject();
      if (!object) return setStatus('请选择要移动的对象');
      const delta = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[direction];
      commit(translateObject(modelScene, object.id, delta[0], delta[1]), '已移动1格');
    });
  }
  setView('angled');
  setToolMode('select');

  const resize = () => {
    fitCameras();
    render();
  };
  if (globalThis.ResizeObserver) {
    observer = new ResizeObserver(resize);
    observer.observe(canvas.parentElement ?? canvas);
  } else {
    globalThis.addEventListener?.('resize', resize);
  }
  fitCameras();
  render();
  setStatus('正在加载桌子与台灯的游戏模型…');
  Promise.allSettled([loadSpatialModel('table'), loadSpatialModel('lamp')]).then((results) => {
    if (disposed) return;
    const failed = results.flatMap((result, index) => (
      result.status === 'rejected' ? [['桌子', '台灯'][index]] : []
    ));
    modelAssetStatus = failed.length === 0 ? 'loaded' : failed.length === 2 ? 'failed' : 'partial';
    render();
    setStatus(failed.length === 0
      ? '桌子与台灯的游戏模型已载入，贴图映射仍待校准'
      : `${failed.join('、')}模型加载失败，已保留简化示意`);
  });

  const inspect = () => cloneJson({
    board: BOARD,
    view: activeView,
    selectedId,
    supportsVisible,
    placingFixtureId,
    preset: currentPreset,
    camera: {
      frame: frameMode,
      span: cameraSpan,
      target: { x: cameraTarget.x, y: cameraTarget.y, z: cameraTarget.z },
      viewport: { ...cameraViewport },
    },
    objects: sceneSnapshot(modelScene).objects,
    geometry: renderedGeometry,
    modelAssets: {
      status: modelAssetStatus,
      models: getSpatialModelInfo(),
    },
  });
  const screenPoint = (x, z, y = 0) => {
    const world = new THREE.Vector3(
      x * BOARD.unit + BOARD.unit / 2 - BOARD_WORLD.width / 2,
      y,
      z * BOARD.unit + BOARD.unit / 2 - BOARD_WORLD.depth / 2,
    );
    world.project(activeCamera());
    const rect = canvas.getBoundingClientRect();
    return cloneJson({ x: (world.x + 1) * rect.width / 2, y: (1 - world.y) * rect.height / 2, visible: world.z >= -1 && world.z <= 1 });
  };

  return Object.freeze({
    inspect,
    screenPoint,
    dispose() {
      disposed = true;
      observer?.disconnect();
      renderer.dispose();
      for (const child of [...objectLayer.children]) disposeGroup(child);
    },
  });
};

const boot = () => {
  const api = createSpatialDemo(document.body);
  if (!api || !globalThis.window) return;
  try {
    Object.defineProperty(globalThis.window, 'spatialDemo', { value: Object.freeze({ inspect: api.inspect, screenPoint: api.screenPoint }), writable: false, configurable: false });
  } catch {
    // A host page may already expose a read-only QA handle.
  }
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}

