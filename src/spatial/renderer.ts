import * as THREE from 'three'
import { clone as cloneWithSkeletons } from 'three/addons/utils/SkeletonUtils.js'
import type { Fixture, PlacedEdge, PlacedItem, SceneDocument } from '../types/editor'
import { getEffectiveSize } from '../utils/grid'
import { getFixtureColor } from '../utils/color'
import { getSystemRole } from '../data/fixtures'
import { getGateStyleFixture } from '../data/gateStyles'
import { deriveElevations, getSpatialSpec, WORLD_UNIT } from './scene'
import { disposeObject, loadGameModel } from './gameModels'
import { getFixtureAppearance, getModelRetryVersion } from './modelAvailability'
import { DAYTIME_LIGHTING, installSunnyGrassShader, isClearSupportFixture } from './daytimeMaterials'
import {
  DEFAULT_CAMERA_AZIMUTH_DEGREES,
  fitCameraBounds,
  findNearestEmptyGridAnchor,
  getAngledCameraDirection,
  getBoardMinimumPixelsPerCell,
  getEditingReferencePixelsPerCell,
  getViewBasis,
  getZoomPercent,
  isValidCameraState,
  normalizeCameraAzimuth,
  type CameraBounds,
  type CameraTarget,
  type ViewMode,
} from './camera'
import {
  getCameraDesignIdentity,
  getCameraSystemIdentity,
  loadCameraView,
  saveCameraView,
  type CameraViewState,
} from './cameraView'

const GRASS_TEXTURE_URL = new URL('../assets/grass-texture.png', import.meta.url).href
const GRASS_TEXTURE_CELLS = 16
const BOARD_PADDING = 0.94
const ORBIT_STEP_DURATION_MS = 160
const ORBIT_SPEED = 90 // degrees per second

type RoadConnectionKey = 'R' | 'L' | 'U' | 'D' | 'RU' | 'LU' | 'RD' | 'LD'
type RoadConnections = Record<RoadConnectionKey, boolean>

const ROAD_SLOT_RULES: readonly {
  a: RoadConnectionKey
  b: RoadConnectionKey
  alphaClipDisabled: readonly RoadConnectionKey[]
}[] = [
  { a: 'D', b: 'R', alphaClipDisabled: ['R', 'D', 'RD'] },
  { a: 'L', b: 'D', alphaClipDisabled: ['L', 'D', 'LD'] },
  { a: 'R', b: 'U', alphaClipDisabled: ['R', 'U', 'RU'] },
  { a: 'U', b: 'L', alphaClipDisabled: ['L', 'U', 'LU'] },
]

const ROAD_MATERIAL_CORNERS = ['RD', 'LD', 'RU', 'LU']

interface RoadShaderUniforms {
  worldCenter: THREE.Vector2
  worldConnections: THREE.Vector4
  alphaTransform: THREE.Vector4
}

function installRoadShader(material: THREE.MeshStandardMaterial): RoadShaderUniforms {
  const uniforms: RoadShaderUniforms = {
    worldCenter: new THREE.Vector2(),
    worldConnections: new THREE.Vector4(),
    alphaTransform: new THREE.Vector4(0.5, 0.5, 0, 0),
  }
  const previousOnBeforeCompile = material.onBeforeCompile.bind(material)
  material.onBeforeCompile = (shader, renderer) => {
    previousOnBeforeCompile(shader, renderer)
    shader.uniforms.uRoadCellCenter = { value: uniforms.worldCenter }
    shader.uniforms.uRoadConnections = { value: uniforms.worldConnections }
    shader.uniforms.uRoadAlphaTransform = { value: uniforms.alphaTransform }
    shader.uniforms.uRoadTextureScale = { value: 2.0 }
    shader.uniforms.uRoadShadowColor = {
      value: new THREE.Vector4(
        DAYTIME_LIGHTING.shadowColor.r,
        DAYTIME_LIGHTING.shadowColor.g,
        DAYTIME_LIGHTING.shadowColor.b,
        DAYTIME_LIGHTING.shadowIntensity,
      ),
    }
    shader.uniforms.uRoadShadowIntensity = { value: 0.35 }
    shader.uniforms.uRoadShadowExponent = { value: 3.5 }
    shader.uniforms.uRoadEdgeShadowIntensity = { value: 0.35 }
    shader.uniforms.uRoadEdgeShadowSize = { value: 0.16 }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorldPosition;\nvarying vec2 vRoadRawUv;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vRoadWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
#ifdef USE_MAP
vRoadRawUv = MAP_UV;
#else
vRoadRawUv = vec2(0.0);
#endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vRoadWorldPosition;
varying vec2 vRoadRawUv;
uniform vec2 uRoadCellCenter;
uniform vec4 uRoadConnections;
uniform vec4 uRoadAlphaTransform;
uniform float uRoadTextureScale;
uniform vec4 uRoadShadowColor;
uniform float uRoadShadowIntensity;
uniform float uRoadShadowExponent;
uniform float uRoadEdgeShadowIntensity;
uniform float uRoadEdgeShadowSize;
`,
      )
      .replace(
        '#include <map_fragment>',
        `// Port of Mysekai/Fixture/Road Base fragment (7.1.0.100; see docs/research/issue-3-7.1.1-ground-truth.md).
// Sample continuous RGB in world XZ, sample alpha from the 2x2 quadrant atlas with inset + negative LOD bias
// to prevent cross-quadrant seam bleed, then apply soft drop-shadow tint only along unconnected outer edges.
#ifdef USE_MAP
vec2 roadColorUv = vRoadWorldPosition.xz * uRoadTextureScale;
vec2 roadAlphaUv = clamp(vRoadRawUv, vec2(0.008), vec2(0.992)) * uRoadAlphaTransform.xy + uRoadAlphaTransform.zw;
vec4 roadColorSample = texture2D( map, roadColorUv );
float roadAlphaSample = texture2D( map, roadAlphaUv, -1.5 ).a;
#ifdef DECODE_VIDEO_TEXTURE
roadColorSample = sRGBTransferEOTF( roadColorSample );
#endif
diffuseColor.rgb *= roadColorSample.rgb;
diffuseColor.a *= roadAlphaSample;
#endif
vec2 roadDelta = vRoadWorldPosition.xz - uRoadCellCenter;
vec2 roadEdge = abs(roadDelta * 8.0);
if (uRoadConnections.y > 0.5 && roadDelta.x <= 0.0) roadEdge.x -= 1.0;
if (uRoadConnections.x > 0.5 && roadDelta.x >= 0.0) roadEdge.x -= 1.0;
if (uRoadConnections.w > 0.5 && roadDelta.y <= 0.0) roadEdge.y -= 1.0;
if (uRoadConnections.z > 0.5 && roadDelta.y >= 0.0) roadEdge.y -= 1.0;
roadEdge = clamp(roadEdge, 0.0, 1.0);
float roadEdgeCoverage = pow(max(roadEdge.x, 0.0001), uRoadShadowExponent)
  + pow(max(roadEdge.y, 0.0001), uRoadShadowExponent);
float roadShadow = clamp(1.0 - roadEdgeCoverage * uRoadShadowIntensity, 0.0, 1.0);
float roadEdgeMask = step(roadEdge.x, 1.0 - uRoadEdgeShadowSize)
  * step(roadEdge.y, 1.0 - uRoadEdgeShadowSize);
float roadEdgeAttenuation = roadShadow * mix(1.0 - uRoadEdgeShadowIntensity, 1.0, roadEdgeMask);
vec3 roadShadowed = mix(diffuseColor.rgb, diffuseColor.rgb * uRoadShadowColor.rgb, uRoadShadowColor.a);
diffuseColor.rgb = mix(roadShadowed, diffuseColor.rgb, roadEdgeAttenuation);
`,
      )
  }
  const previousProgramCacheKey = material.customProgramCacheKey.bind(material)
  material.customProgramCacheKey = () => `${previousProgramCacheKey()}|mysekai-road-edge-v1`
  return uniforms
}

function worldRoadConnections(
  rotation: PlacedItem['rotation'],
  connections: RoadConnections,
): { posX: boolean; negX: boolean; posZ: boolean; negZ: boolean } {
  const result = { posX: false, negX: false, posZ: false, negZ: false }
  for (const [key, x, z] of [
    ['R', -1, 0], ['L', 1, 0], ['U', 0, 1], ['D', 0, -1],
  ] as const) {
    const [worldX, worldZ] = rotateGridOffset(rotation, x, z)
    if (worldX > 0) result.posX = connections[key]
    else if (worldX < 0) result.negX = connections[key]
    else if (worldZ > 0) result.posZ = connections[key]
    else result.negZ = connections[key]
  }
  return result
}

function rotateGridOffset(rotation: PlacedItem['rotation'], x: number, z: number): [number, number] {
  switch (rotation) {
    case 90: return [-z, x]
    case 180: return [-x, -z]
    case 270: return [z, -x]
    default: return [x, z]
  }
}

function roadCellWorldCenter(item: PlacedItem, width: number, depth: number, localX: number, localZ: number): [number, number] {
  const [offsetX, offsetZ] = rotateGridOffset(
    item.rotation,
    localX + 0.5 - width / 2,
    localZ + 0.5 - depth / 2,
  )
  return [item.x + width / 2 + offsetX, item.y + depth / 2 + offsetZ]
}

function roadOccupancyKey(x: number, z: number): string { return `${x},${z}` }

function collectRoadOccupancy(document: SceneDocument, fixtures: Map<number, Fixture>): Map<string, Set<number>> {
  const occupancy = new Map<string, Set<number>>()
  for (const item of Object.values(document.placedItems)) {
    const fixture = fixtures.get(item.fixtureId)
    if (fixture?.mysekaiFixtureHandleType !== 'road') continue
    const { width, depth } = fixture.gridSize
    if (width !== 2 || depth !== 2) continue
    for (let localZ = 0; localZ < depth; localZ++) {
      for (let localX = 0; localX < width; localX++) {
        const [centerX, centerZ] = roadCellWorldCenter(item, width, depth, localX, localZ)
        const key = roadOccupancyKey(Math.round(centerX - 0.5), Math.round(centerZ - 0.5))
        const fixtureIds = occupancy.get(key) ?? new Set<number>()
        fixtureIds.add(item.fixtureId)
        occupancy.set(key, fixtureIds)
      }
    }
  }
  return occupancy
}

function getRoadConnections(
  item: PlacedItem,
  worldX: number,
  worldZ: number,
  occupancy: Map<string, Set<number>>,
): RoadConnections {
  const connected = (localX: number, localZ: number): boolean => {
    const [worldDeltaX, worldDeltaZ] = rotateGridOffset(item.rotation, localX, localZ)
    return occupancy.get(roadOccupancyKey(worldX + worldDeltaX, worldZ + worldDeltaZ))?.has(item.fixtureId) ?? false
  }
  return {
    // Published road FBX meshes mirror Unity's local X axis during glTF export: R faces -X, L faces +X.
    R: connected(-1, 0), L: connected(1, 0), U: connected(0, 1), D: connected(0, -1),
    RU: connected(-1, 1), LU: connected(1, 1), RD: connected(-1, -1), LD: connected(1, -1),
  }
}

interface RoadCellMesh {
  mesh: THREE.Mesh
  localX: number
  localZ: number
  materials: THREE.MeshStandardMaterial[]
  shaderUniforms: RoadShaderUniforms[]
}

type FenceDirection = 'east' | 'west' | 'north' | 'south'
type NativeFenceDirection = 'R' | 'L' | 'U' | 'D'

interface FenceVertexDraft {
  key: string
  fixtureId: number
  x: number
  z: number
  edgeIds: Set<string>
  directions: Set<FenceDirection>
  edgesByDirection: Map<FenceDirection, Set<PlacedEdge>>
}

interface FenceVertexAssembly {
  key: string
  kind: 'vertex' | 'return'
  fixtureId: number
  x: number
  z: number
  ownerEdgeId: string
  edgeIds: string[]
  rotationY: number
  connections: Record<NativeFenceDirection, boolean>
  centerPole: boolean
  wings: string[]
  poleVariants: string[]
}

const FENCE_POLE_VARIANTS = ['center', 'center_up', 'center_down', 'right', 'right_up', 'right_down', 'left', 'left_up', 'left_down']
const FENCE_WING_VARIANTS = ['default', 'short_right', 'short_left', 'short_center_up', 'short_center_down', 'short_right_up', 'short_right_down', 'short_left_up', 'short_left_down']
const FENCE_TEMPLATE_NODES = ['mdl_pole_center', 'mdl_wing_long', 'mdl_wing_short']

function getFenceBoundsInRoot(object: THREE.Object3D, rootInverse: THREE.Matrix4): THREE.Box3 {
  const bounds = new THREE.Box3()
  const corner = new THREE.Vector3()
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
    const geometryBounds = node.geometry.boundingBox
    if (!geometryBounds) return
    const relativeMatrix = rootInverse.clone().multiply(node.matrixWorld)
    for (const x of [geometryBounds.min.x, geometryBounds.max.x]) {
      for (const y of [geometryBounds.min.y, geometryBounds.max.y]) {
        for (const z of [geometryBounds.min.z, geometryBounds.max.z]) {
          bounds.expandByPoint(corner.set(x, y, z).applyMatrix4(relativeMatrix))
        }
      }
    }
  })
  return bounds
}

function fitFenceWing(model: THREE.Object3D, name: string, axis: number, rootInverse: THREE.Matrix4): void {
  const variant = model.getObjectByName(name)
  if (!variant) return
  const bounds = getFenceBoundsInRoot(variant, rootInverse)
  const sourceMin = bounds.min.getComponent(axis)
  const sourceMax = bounds.max.getComponent(axis)
  if (sourceMax - sourceMin < 1e-6) return
  let targetMin: number
  let targetMax: number
  if (name === 'default') {
    // At scale 0.5 the long prefab spans one editor cell, centered on its vertex.
    targetMin = -WORLD_UNIT
    targetMax = WORLD_UNIT
  } else {
    // Pin one short-piece endpoint to the vertex and the other to the edge midpoint.
    const originEnd = Math.abs(sourceMin) <= Math.abs(sourceMax) ? sourceMin : sourceMax
    const farEnd = originEnd === sourceMin ? sourceMax : sourceMin
    const direction = Math.sign(farEnd - originEnd)
    if (direction === 0) return
    targetMin = direction < 0 ? -WORLD_UNIT : 0
    targetMax = direction > 0 ? WORLD_UNIT : 0
  }

  const scale = (targetMax - targetMin) / (sourceMax - sourceMin)
  const offset = targetMin - sourceMin * scale
  const rootFit = new THREE.Matrix4().identity()
  rootFit.elements[axis * 5] = scale
  rootFit.elements[12 + axis] = offset
  const parent = variant.parent
  if (!parent) return
  const rootToVariant = rootInverse.clone().multiply(variant.matrixWorld)
  const desiredWorld = model.matrixWorld.clone().multiply(rootFit).multiply(rootToVariant)
  const localMatrix = parent.matrixWorld.clone().invert().multiply(desiredWorld)
  localMatrix.decompose(variant.position, variant.quaternion, variant.scale)
  variant.matrixAutoUpdate = true
  variant.updateMatrix()
  model.updateMatrixWorld(true)
}

function fitFenceWingsToEditorSpans(model: THREE.Object3D): void {
  model.updateMatrixWorld(true)
  const rootInverse = model.matrixWorld.clone().invert()
  const rootAxes = [0, 1, 2].map((axis) => new THREE.Vector3().setFromMatrixColumn(model.matrixWorld, axis).normalize())
  const worldNorth = new THREE.Vector3(0, 0, 1)
  // FBX styles keep side wings on root X; center wings follow the root axis mapped to world north.
  const northAxis = rootAxes.reduce((best, axis, index, axes) =>
    Math.abs(axis.dot(worldNorth)) > Math.abs(axes[best].dot(worldNorth)) ? index : best, 0)
  for (const name of ['default', 'short_right', 'short_left']) fitFenceWing(model, name, 0, rootInverse)
  for (const name of ['short_center_up', 'short_center_down']) fitFenceWing(model, name, northAxis, rootInverse)
  for (const name of ['short_right_up', 'short_right_down', 'short_left_up', 'short_left_down']) {
    fitFenceWing(model, name, northAxis, rootInverse)
  }

  const poleOffsets: Record<string, readonly [number, number]> = {
    center: [0, 0], center_up: [0, 1], center_down: [0, -1],
    right: [-1, 0], right_up: [-1, 1], right_down: [-1, -1],
    left: [1, 0], left_up: [1, 1], left_down: [1, -1],
  }
  const northSign = Math.sign(rootAxes[northAxis].dot(worldNorth)) || 1
  for (const name of FENCE_POLE_VARIANTS) {
    const variant = model.getObjectByName(name)
    const target = poleOffsets[name]
    if (!variant || !target) continue
    const bounds = getFenceBoundsInRoot(variant, rootInverse)
    const center = bounds.getCenter(new THREE.Vector3())
    const delta = new THREE.Vector3()
    delta.x = target[0] * WORLD_UNIT - center.x
    delta.setComponent(northAxis, target[1] * northSign * WORLD_UNIT - center.getComponent(northAxis))
    if (delta.lengthSq() < 1e-12 || !variant.parent) continue
    const rootShift = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z)
    const rootToVariant = rootInverse.clone().multiply(variant.matrixWorld)
    const desiredWorld = model.matrixWorld.clone().multiply(rootShift).multiply(rootToVariant)
    const localMatrix = variant.parent.matrixWorld.clone().invert().multiply(desiredWorld)
    localMatrix.decompose(variant.position, variant.quaternion, variant.scale)
    variant.matrixAutoUpdate = true
    variant.updateMatrix()
    model.updateMatrixWorld(true)
  }
}

function fenceVertexKey(fixtureId: number, x: number, z: number): string { return `${fixtureId}:${x}:${z}` }

function compareIds(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }

const FENCE_DIRECTIONS: readonly FenceDirection[] = ['east', 'west', 'north', 'south']
const FENCE_DIRECTION_STEPS: Record<FenceDirection, readonly [number, number]> = {
  east: [1, 0], west: [-1, 0], north: [0, 1], south: [0, -1],
}
const FENCE_OPPOSITE_DIRECTION: Record<FenceDirection, FenceDirection> = {
  east: 'west', west: 'east', north: 'south', south: 'north',
}

function getReturnDirection(vertex: FenceVertexDraft): FenceDirection | null {
  const directions = [...vertex.directions]
  if (directions.length === 2) {
    const horizontal = directions.filter((direction) => direction === 'east' || direction === 'west')
    const vertical = directions.filter((direction) => direction === 'north' || direction === 'south')
    return horizontal.length === 1 && vertical.length === 1 ? horizontal[0] : null
  }
  if (directions.length === 3) {
    const stem = directions.filter((direction) => !vertex.directions.has(FENCE_OPPOSITE_DIRECTION[direction]))
    return stem.length === 1 ? stem[0] : null
  }
  return null
}

function getFenceLocalAxes(rotationY: number): { x: [number, number]; z: [number, number] } {
  return rotationY === 0 ? { x: [1, 0], z: [0, 1] } : { x: [0, 1], z: [-1, 0] }
}

function dot2(a: readonly [number, number], b: readonly [number, number]): number { return a[0] * b[0] + a[1] * b[1] }

function makeFenceReturnAssembly(vertex: FenceVertexDraft, direction: FenceDirection): FenceVertexAssembly | null {
  const incomingEdges = [...(vertex.edgesByDirection.get(direction) ?? [])].sort((a, b) => compareIds(a.id, b.id))
  const incoming = incomingEdges[0]
  if (!incoming) return null

  const [dx, dz] = FENCE_DIRECTION_STEPS[direction]
  const rotationY = direction === 'east' || direction === 'west' ? 0 : -Math.PI / 2
  const axes = getFenceLocalAxes(rotationY)
  const midpointToJunction: [number, number] = [-dx, -dz]
  const stemSide = dot2(midpointToJunction, axes.x) > 0 ? 'left' : 'right'
  const branches = [...vertex.directions]
    .filter((candidate) => candidate !== direction && candidate !== FENCE_OPPOSITE_DIRECTION[direction])
    .sort((a, b) => FENCE_DIRECTIONS.indexOf(a) - FENCE_DIRECTIONS.indexOf(b))
  const wings = [stemSide === 'left' ? 'short_left' : 'short_right']
  const poleVariants = [stemSide]
  for (const branch of branches) {
    const localSide = dot2(FENCE_DIRECTION_STEPS[branch], axes.z) > 0 ? 'up' : 'down'
    wings.push(`short_${stemSide}_${localSide}`)
    poleVariants.push(`${stemSide}_${localSide}`)
  }

  const edgeIds = [...new Set(branches.concat(direction).flatMap((branch) => [...(vertex.edgesByDirection.get(branch) ?? [])].map((edge) => edge.id)))].sort(compareIds)
  return {
    key: `${vertex.key}:return:${incoming.id}`,
    kind: 'return',
    fixtureId: vertex.fixtureId,
    x: vertex.x + dx / 2,
    z: vertex.z + dz / 2,
    ownerEdgeId: incoming.id,
    edgeIds,
    rotationY,
    connections: { R: false, L: false, U: false, D: false },
    centerPole: false,
    wings,
    poleVariants,
  }
}

function fencePolePosition(assembly: FenceVertexAssembly, variant: string): string {
  const offsets: Record<string, readonly [number, number]> = {
    center: [0, 0], center_up: [0, 0.5], center_down: [0, -0.5],
    right: [-0.5, 0], right_up: [-0.5, 0.5], right_down: [-0.5, -0.5],
    left: [0.5, 0], left_up: [0.5, 0.5], left_down: [0.5, -0.5],
  }
  const [localX, localZ] = offsets[variant] ?? [0, 0]
  const { x, z } = getFenceLocalAxes(assembly.rotationY)
  const worldX = assembly.x + localX * x[0] + localZ * z[0]
  const worldZ = assembly.z + localX * x[1] + localZ * z[1]
  return `${Math.round(worldX * 2)}:${Math.round(worldZ * 2)}`
}

function buildFenceVertexAssemblies(document: SceneDocument): FenceVertexAssembly[] {
  const vertices = new Map<string, FenceVertexDraft>()
  const addEndpoint = (edge: PlacedEdge, x: number, z: number, direction: FenceDirection) => {
    const key = fenceVertexKey(edge.fixtureId, x, z)
    const vertex = vertices.get(key) ?? {
      key, fixtureId: edge.fixtureId, x, z, edgeIds: new Set<string>(),
      directions: new Set<FenceDirection>(), edgesByDirection: new Map<FenceDirection, Set<PlacedEdge>>(),
    }
    vertex.edgeIds.add(edge.id)
    vertex.directions.add(direction)
    const edges = vertex.edgesByDirection.get(direction) ?? new Set<PlacedEdge>()
    edges.add(edge)
    vertex.edgesByDirection.set(direction, edges)
    vertices.set(key, vertex)
  }

  for (const edge of Object.values(document.placedEdges)) {
    if (edge.orientation === 'h') {
      addEndpoint(edge, edge.x, edge.y, 'east')
      addEndpoint(edge, edge.x + 1, edge.y, 'west')
    } else {
      addEndpoint(edge, edge.x, edge.y, 'north')
      addEndpoint(edge, edge.x, edge.y + 1, 'south')
    }
  }

  const assemblies = [...vertices.values()].map((vertex): FenceVertexAssembly => {
    const directions = [...vertex.directions]
    const rotationY = directions.some((direction) => direction === 'east' || direction === 'west') ? 0 : -Math.PI / 2
    const connections: Record<NativeFenceDirection, boolean> = { R: false, L: false, U: false, D: false }
    for (const direction of directions) {
      const [worldX, worldZ] = direction === 'east' ? [1, 0]
        : direction === 'west' ? [-1, 0]
          : direction === 'north' ? [0, 1]
            : [0, -1]
      // The converted prefab's short_right mesh points along local -X and
      // short_left points along local +X; keep native predicates tied to those
      // measured transforms instead of treating their names as world axes.
      const localX = rotationY === 0 ? worldX : worldZ
      const localZ = rotationY === 0 ? worldZ : -worldX
      if (localX < 0) connections.R = true
      if (localX > 0) connections.L = true
      if (localZ > 0) connections.U = true
      if (localZ < 0) connections.D = true
    }
    const centerPole = !(connections.R && connections.L) || connections.U !== connections.D
    const wings: string[] = []
    if (!centerPole) wings.push('default')
    if (connections.U) wings.push('short_center_up')
    if (connections.D) wings.push('short_center_down')
    if (connections.R && (connections.U || connections.D || !connections.L)) wings.push('short_right')
    if (connections.L && (connections.U || connections.D || !connections.R)) wings.push('short_left')
    return {
      key: vertex.key, fixtureId: vertex.fixtureId, x: vertex.x, z: vertex.z,
      ownerEdgeId: [...vertex.edgeIds].sort(compareIds)[0], edgeIds: [...vertex.edgeIds].sort(compareIds),
      kind: 'vertex', rotationY, connections, centerPole, wings,
      poleVariants: centerPole ? ['center'] : [],
    }
  })

  const byKey = new Map(assemblies.map((assembly) => [assembly.key, assembly]))
  for (const vertex of vertices.values()) {
    const direction = getReturnDirection(vertex)
    if (!direction) continue
    const assembly = byKey.get(vertex.key)
    const returned = makeFenceReturnAssembly(vertex, direction)
    if (!assembly || !returned) continue
    assembly.centerPole = false
    assembly.wings = []
    assembly.poleVariants = []
    assemblies.push(returned)
  }

  // Different styles and return assemblies can share a physical pole site.
  // The lowest fixture ID, then stable edge and assembly keys own each site.
  const poleOwners = new Map<string, string>()
  const poleCandidates = assemblies.slice().sort((a, b) =>
    a.fixtureId - b.fixtureId || compareIds(a.ownerEdgeId, b.ownerEdgeId) || compareIds(a.key, b.key))
  for (const assembly of poleCandidates) {
    assembly.poleVariants = assembly.poleVariants.filter((variant) => {
      const key = fencePolePosition(assembly, variant)
      if (poleOwners.has(key)) return false
      poleOwners.set(key, assembly.key)
      return true
    })
    assembly.centerPole = assembly.poleVariants.includes('center')
  }
  return assemblies.sort((a, b) => a.fixtureId - b.fixtureId || a.x - b.x || a.z - b.z || compareIds(a.key, b.key))
}

export interface SpatialHit { x: number; y: number; id: string | null }
export type { ViewMode } from './camera'
export type GroundStyle = 'neutral' | 'grass'

export const PREVIEW_VALID_COLOR = '#38b6ff'
export const PREVIEW_INVALID_COLOR = '#ff6275'
export const SELECTION_COLOR = '#2ea8ee'

function createRoundedRectShape(width: number, depth: number, radius: number): THREE.Shape {
  const hw = width / 2
  const hd = depth / 2
  const r = Math.min(radius, hw, hd)
  const shape = new THREE.Shape()
  shape.moveTo(-hw + r, -hd)
  shape.lineTo(hw - r, -hd)
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r)
  shape.lineTo(hw, hd - r)
  shape.quadraticCurveTo(hw, hd, hw - r, hd)
  shape.lineTo(-hw + r, hd)
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r)
  shape.lineTo(-hw, -hd + r)
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd)
  return shape
}

function createRoundedRectHole(width: number, depth: number, radius: number): THREE.Path {
  const hw = width / 2
  const hd = depth / 2
  const r = Math.min(radius, hw, hd)
  const path = new THREE.Path()
  path.moveTo(-hw + r, -hd)
  path.quadraticCurveTo(-hw, -hd, -hw, -hd + r)
  path.lineTo(-hw, hd - r)
  path.quadraticCurveTo(-hw, hd, -hw + r, hd)
  path.lineTo(hw - r, hd)
  path.quadraticCurveTo(hw, hd, hw, hd - r)
  path.lineTo(hw, -hd + r)
  path.quadraticCurveTo(hw, -hd, hw - r, -hd)
  path.lineTo(-hw + r, -hd)
  return path
}

export interface RendererCameraState extends CameraViewState {
  zoomPercent: number
  azimuthDegrees: number
}

/** Rendering is a projection of the store's document; it never owns editable state. */
export class SpatialRenderer {
  readonly canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 200)
  private items = new Map<string, { signature: string; group: THREE.Group }>()
  private roadCells = new WeakMap<THREE.Object3D, RoadCellMesh[]>()
  private roadOwnedTextures = new WeakMap<THREE.Object3D, THREE.Texture[]>()
  private edges = new THREE.Group()
  private board = new THREE.Group()
  private selection = new THREE.Group()
  private preview = new THREE.Group()
  private previewIds = new Set<string>()
  private document: SceneDocument | null = null
  private fixtures = new Map<number, Fixture>()
  private raycaster = new THREE.Raycaster()
  private observer: ResizeObserver
  private alive = true
  private loadingFrame: number | null = null
  private boardKey = ''
  private boardHeight = 0
  private groundStyle: GroundStyle = 'neutral'
  private grassTexture: THREE.Texture | null = null
  private grassTexturePromise: Promise<THREE.Texture> | null = null
  private grassSurface: THREE.Mesh | null = null
  private boardBase: THREE.Mesh | null = null
  private gridLines: THREE.LineSegments | null = null
  private edgeRecord: SceneDocument['placedEdges'] | null = null
  private edgeRetrySignature = ''
  private view: ViewMode = 'top'
  private azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES
  private orbitStep: { target: number; frame: number; tapDeadline?: number } | null = null
  private pixelsPerCell = 24
  private target = new THREE.Vector3()
  private supportsVisible = true
  private hiddenIds = new Set<string>()
  private selectedId: string | null = null
  private cameraInitialized = false
  private fullBoard = false
  private cameraDesignIdentity: string | null = null
  private cameraSystemIdentity: string | null = null
  private referenceViewportWidth: number

  private container: HTMLElement
  private onAssetError: (message: string) => void
  private onCameraChange?: (state: RendererCameraState) => void
  private handleWindowResize = (): void => {
    if (this.fullBoard && this.frame('board')) return
    this.resize()
  }

  constructor(container: HTMLElement, onAssetError: (message: string) => void, onCameraChange?: (state: RendererCameraState) => void) {
    this.container = container
    this.onAssetError = onAssetError
    this.onCameraChange = onCameraChange
    this.referenceViewportWidth = window.innerWidth
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.shadowMap.enabled = true
    this.canvas = this.renderer.domElement
    this.canvas.setAttribute('aria-label', '空间画布')
    this.canvas.style.touchAction = 'none'
    this.canvas.style.display = 'block'
    container.appendChild(this.canvas)
    this.scene.background = new THREE.Color(DAYTIME_LIGHTING.backgroundColor)
    this.scene.add(this.board, this.edges, this.selection, this.preview)
    this.scene.add(new THREE.HemisphereLight(
      DAYTIME_LIGHTING.hemisphereSkyColor,
      DAYTIME_LIGHTING.hemisphereGroundColor,
      DAYTIME_LIGHTING.hemisphereIntensity,
    ))
    const sun = new THREE.DirectionalLight(DAYTIME_LIGHTING.directionalColor, DAYTIME_LIGHTING.sunIntensity)
    sun.position.copy(DAYTIME_LIGHTING.direction)
    sun.castShadow = true
    sun.shadow.intensity = DAYTIME_LIGHTING.shadowIntensity
    sun.shadow.bias = -0.0002
    sun.shadow.normalBias = 0.015
    sun.shadow.camera.left = sun.shadow.camera.bottom = -16
    sun.shadow.camera.right = sun.shadow.camera.top = 16
    sun.shadow.mapSize.set(1024, 1024)
    this.scene.add(sun)
    this.observer = new ResizeObserver(this.handleWindowResize)
    this.observer.observe(container)
    window.addEventListener('resize', this.handleWindowResize)
    this.resize()
  }

  sync(document: SceneDocument, fixtures: Map<number, Fixture>, selectedId: string | null): void {
    const firstDocument = this.document === null
    const designIdentity = getCameraDesignIdentity(document)
    const systemIdentity = getCameraSystemIdentity(document)
    const systemDesignChanged = !firstDocument && systemIdentity !== null && systemIdentity !== this.cameraSystemIdentity
    const cameraNeedsInitialization = firstDocument && !this.cameraInitialized
    this.document = document
    this.fixtures = fixtures
    this.selectedId = selectedId
    const key = `${document.gridSize.width}:${document.gridSize.depth}`
    if (key !== this.boardKey) {
      this.boardKey = key
      this.rebuildBoard()
    }
    const heights = deriveElevations(document.placedItems)
    for (const [id, entry] of this.items) {
      const item = document.placedItems[id]
      if (!item || this.itemSignature(item) !== entry.signature) {
        this.disposeRendererObject(entry.group)
        this.items.delete(id)
      }
    }
    this.boardHeight = 0
    for (const item of Object.values(document.placedItems)) {
      let entry = this.items.get(item.id)
      if (!entry) {
        const group = this.makeItem(item)
        entry = { signature: this.itemSignature(item), group }
        this.items.set(item.id, entry)
        this.scene.add(group)
      }
      const spec = getSpatialSpec(item.fixtureId)
      this.boardHeight = Math.max(this.boardHeight, (heights[item.id] ?? 0) + spec.height)
      const [w, d] = getEffectiveSize(spec.gridSize, item.rotation)
      entry.group.position.set(
        (item.x + w / 2 - document.gridSize.width / 2) * WORLD_UNIT,
        heights[item.id] ?? 0,
        (item.y + d / 2 - document.gridSize.depth / 2) * WORLD_UNIT,
      )
      entry.group.rotation.y = -item.rotation * Math.PI / 180
    }
    this.updateRoadConnections(document)
    const edgeRetrySignature = Object.values(document.placedEdges)
      .map((edge) => `${edge.id}:${getModelRetryVersion(edge.fixtureId)}`)
      .join('|')
    if (this.edgeRecord !== document.placedEdges || this.edgeRetrySignature !== edgeRetrySignature) {
      this.edgeRecord = document.placedEdges
      this.edgeRetrySignature = edgeRetrySignature
      this.rebuildEdges()
    }
    this.clearGroup(this.selection)
    const selected = selectedId ? document.placedItems[selectedId] : null
    if (selected) this.addFootprint(this.selection, selected, heights[selected.id] ?? 0, SELECTION_COLOR)
    else if (selectedId && document.placedEdges[selectedId]) this.addPreviewEdge(this.selection, document.placedEdges[selectedId], SELECTION_COLOR)
    this.applyVisibility()
    const shouldRestoreOrInitialize = cameraNeedsInitialization || systemDesignChanged
    if (shouldRestoreOrInitialize) {
      this.stopOrbit()
      const savedCamera = loadCameraView(document)
      if (savedCamera && this.applyCameraState(savedCamera)) this.cameraInitialized = true
      else this.initializeCamera(document)
    }
    const identityChanged = designIdentity !== this.cameraDesignIdentity
    this.cameraDesignIdentity = designIdentity
    this.cameraSystemIdentity = systemIdentity
    this.render()
    if (shouldRestoreOrInitialize) this.notifyCameraChange()
    else if (identityChanged && this.cameraInitialized) saveCameraView(document, this.getCameraState())
  }

  setView(view: ViewMode, supportsVisible?: boolean): void {
    const viewChanged = this.view !== view
    this.view = view
    if (supportsVisible !== undefined) this.supportsVisible = supportsVisible
    this.updateSupportVisibility()
    if (viewChanged) {
      this.stopOrbit()
      if (this.fullBoard && this.frame('board')) return
      this.pixelsPerCell = this.clampPixelsPerCell(this.pixelsPerCell)
      this.resize()
      this.notifyCameraChange()
    }
  }

  /** Turn around the field horizontally while keeping the default camera pitch. */
  setAzimuth(azimuthDegrees: number): void {
    if (!Number.isFinite(azimuthDegrees)) return
    this.stopOrbit()
    this.applyAzimuth(azimuthDegrees)
  }

  stepAzimuth(delta: number, held = false): void {
    if (!Number.isFinite(delta) || delta === 0) return
    const start = this.azimuthDegrees
    // Accumulate quick taps, but always start a held turn in the requested direction.
    const pending = this.orbitStep?.tapDeadline === undefined ? this.orbitStep?.target : undefined
    const target = normalizeCameraAzimuth((pending ?? start) + delta)
    this.stopOrbit()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      this.applyAzimuth(target)
      if (!held) return
    }

    const arc = normalizeCameraAzimuth(target - start + 180) - 180
    // The ramp's final slope is 1.5. Match it to the ongoing turn for a seamless first step.
    const duration = held ? 1.5 * Math.abs(delta) * 1000 / ORBIT_SPEED : ORBIT_STEP_DURATION_MS
    const began = performance.now()
    const motion = { target, frame: 0, tapDeadline: held ? began + duration : undefined }
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - began)
      const t = Math.min(1, elapsed / duration)
      if (!held && t === 1) {
        this.orbitStep = null
        this.applyAzimuth(target)
        return
      }
      motion.frame = requestAnimationFrame(tick)
      if (held) {
        const firstStep = reduced ? target : start + delta * t * t * (1.5 - 0.5 * t)
        const continued = Math.max(0, elapsed - duration) * ORBIT_SPEED / 1000
        this.applyAzimuth(firstStep + Math.sign(delta) * continued)
      } else {
        this.applyAzimuth(start + arc * (1 - (1 - t) ** 2))
      }
    }
    this.orbitStep = motion
    motion.frame = requestAnimationFrame(tick)
  }

  releaseOrbit(): void {
    const motion = this.orbitStep
    if (motion?.tapDeadline === undefined) return
    this.stopOrbit()
    if (performance.now() < motion.tapDeadline) this.stepAzimuth(motion.target - this.azimuthDegrees)
  }

  stopOrbit(): void {
    if (this.orbitStep) cancelAnimationFrame(this.orbitStep.frame)
    this.orbitStep = null
  }

  private applyAzimuth(azimuthDegrees: number): void {
    const next = normalizeCameraAzimuth(azimuthDegrees)
    if (next === this.azimuthDegrees) return
    this.azimuthDegrees = next
    if (this.fullBoard && this.frame('board')) return
    this.pixelsPerCell = this.clampPixelsPerCell(this.pixelsPerCell)
    this.resize()
    this.notifyCameraChange()
  }

  setSupportsVisible(visible: boolean): void {
    if (this.supportsVisible === visible) return
    this.supportsVisible = visible
    this.updateSupportVisibility()
  }

  setHiddenIds(ids: ReadonlySet<string>): void {
    const next = new Set(ids)
    if (next.size === this.hiddenIds.size && [...next].every((id) => this.hiddenIds.has(id))) return
    this.hiddenIds = next
    this.updateSupportVisibility()
  }

  async setGroundStyle(style: GroundStyle): Promise<boolean> {
    if (!this.alive) return false
    this.groundStyle = style
    if (style === 'neutral') {
      this.removeGrassSurface()
      this.render()
      return true
    }
    try {
      await this.loadGrassTexture()
    } catch {
      if (this.alive && this.groundStyle === 'grass') {
        this.groundStyle = 'neutral'
        this.removeGrassSurface()
        this.render()
      }
      return false
    }
    if (this.alive && this.groundStyle === 'grass') {
      this.addGrassSurface()
      this.render()
    }
    return true
  }

  /** Focus a selection/subtree, user design, or full field. Returns false when unavailable. */
  frame(mode: 'selection' | 'design' | 'board'): boolean {
    if (!this.document) return false
    const bounds = this.getFrameBounds(mode)
    if (!bounds) return false
    const viewport = mode === 'board' ? this.getBoardViewport() : { ...this.getViewport(), offsetY: 0 }
    const fit = fitCameraBounds(bounds, viewport, this.view, {
      padding: mode === 'board' ? BOARD_PADDING : 0.84,
      maxPixelsPerCell: mode === 'design' ? 48 : 160,
    }, this.azimuthDegrees)
    if (!fit) return false
    this.fullBoard = mode === 'board'
    this.target.fromArray(fit.target)
    this.pixelsPerCell = this.clampPixelsPerCell(fit.pixelsPerCell)
    if (viewport.offsetY) {
      const { up } = getViewBasis(this.view, this.azimuthDegrees)
      this.target.addScaledVector(new THREE.Vector3(...up), viewport.offsetY * WORLD_UNIT / this.pixelsPerCell)
    }
    this.cameraInitialized = true
    this.resize()
    this.notifyCameraChange()
    return true
  }

  getCameraState(): RendererCameraState {
    return {
      target: this.target.toArray() as CameraTarget,
      view: this.view,
      pixelsPerCell: this.pixelsPerCell,
      zoomPercent: getZoomPercent(this.pixelsPerCell, this.referenceViewportWidth),
      azimuthDegrees: this.azimuthDegrees,
      ...(this.fullBoard ? { fullBoard: true } : {}),
    }
  }

  /** Restore UI-only camera state. Invalid state is ignored without touching the scene. */
  setCameraState(state: CameraViewState): boolean {
    if (!isValidCameraState(state)) return false
    if (!this.applyCameraState(state)) return false
    this.notifyCameraChange()
    return true
  }

  private applyCameraState(state: CameraViewState): boolean {
    if (!isValidCameraState(state)) return false
    this.stopOrbit()
    this.target.fromArray(state.target)
    this.view = state.view
    this.azimuthDegrees = state.azimuthDegrees ?? DEFAULT_CAMERA_AZIMUTH_DEGREES
    if (state.fullBoard === true && this.frame('board')) return true
    this.fullBoard = false
    this.pixelsPerCell = state.pixelsPerCell
    this.cameraInitialized = true
    this.resize()
    return true
  }

  /** Zoom while keeping the ground point under the pointer/touch centre stationary. */
  zoomAt(factor: number, clientX?: number, clientY?: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const rect = this.canvas.getBoundingClientRect()
    const x = clientX ?? rect.left + rect.width / 2
    const y = clientY ?? rect.top + rect.height / 2
    const groundBefore = this.groundPointAt(x, y)
    const next = this.clampPixelsPerCell(this.pixelsPerCell * factor)
    if (Math.abs(next - this.pixelsPerCell) < 1e-6) return
    this.fullBoard = false
    this.pixelsPerCell = next
    this.resize()
    const groundAfter = this.groundPointAt(x, y)
    if (groundBefore && groundAfter) {
      this.target.add(groundBefore.sub(groundAfter))
      this.resize()
    }
    this.cameraInitialized = true
    this.notifyCameraChange()
  }

  pan(dx: number, dy: number): void {
    this.fullBoard = false
    const rect = this.canvas.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const center = this.groundPointAt(centerX, centerY)
    const offset = this.groundPointAt(centerX + dx, centerY + dy)
    if (center && offset) {
      const translation = center.sub(offset)
      this.target.x += translation.x
      this.target.z += translation.z
    } else {
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0)
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1)
      const worldPerPixel = WORLD_UNIT / this.pixelsPerCell
      this.target.x += (-right.x * dx + up.x * dy) * worldPerPixel
      this.target.z += (-right.z * dx + up.z * dy) * worldPerPixel
    }
    this.cameraInitialized = true
    this.resize()
    this.notifyCameraChange()
  }

  hit(clientX: number, clientY: number, planeHeight?: number): SpatialHit | null {
    if (!this.document) return null
    const rect = this.canvas.getBoundingClientRect()
    this.raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera)
    const point = new THREE.Vector3()
    let id: string | null = null
    if (planeHeight === undefined) {
      const roots = [...this.items.values()].filter(({ group }) => group.visible).map(({ group }) => group)
      const hits = this.raycaster.intersectObjects([...roots, this.edges], true)
      const hit = hits.find((entry) => {
        let node: THREE.Object3D | null = entry.object
        while (node) { if (!node.visible) return false; node = node.parent }
        return true
      })
      if (hit) {
        point.copy(hit.point)
        let node: THREE.Object3D | null = hit.object
        while (node && !node.userData.instanceId) node = node.parent
        id = node?.userData.instanceId ?? null
      } else if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), point)) return null
    } else if (!this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeHeight), point)) return null
    return {
      x: Math.floor(point.x / WORLD_UNIT + this.document.gridSize.width / 2),
      y: Math.floor(point.z / WORLD_UNIT + this.document.gridSize.depth / 2), id,
    }
  }

  showPreview(item: PlacedItem | null, elevation = 0, valid = true): void {
    this.previewIds.clear()
    this.clearGroup(this.preview)
    this.updateSupportVisibility()
    if (item) this.addFootprint(this.preview, item, elevation, valid ? PREVIEW_VALID_COLOR : PREVIEW_INVALID_COLOR, { showDirection: true })
    this.render()
  }

  /** Render the exact proposed document, including carried children and overwritten removals. */
  showScenePreview(document: SceneDocument | null, affectedIds: string[] = [], valid = true): void {
    this.clearGroup(this.preview)
    this.previewIds = new Set(document ? affectedIds : [])
    this.updateSupportVisibility()
    if (!document || !this.document) { this.render(); return }
    let heights: Record<string, number>
    try { heights = deriveElevations(document.placedItems) } catch { heights = deriveElevations(this.document.placedItems) }
    const oldHeights = deriveElevations(this.document.placedItems)
    for (const id of affectedIds) {
      const proposed = document.placedItems[id]
      const item = proposed ?? this.document.placedItems[id]
      const color = proposed ? (valid ? PREVIEW_VALID_COLOR : PREVIEW_INVALID_COLOR) : PREVIEW_INVALID_COLOR
      if (item) {
        const original = this.items.get(id)?.group
        const group = original ? cloneWithSkeletons(original) as THREE.Group : this.makeItem(item, document)
        group.visible = true
        // Cloned native meshes share resources; isolate the preview before tinting/disposal.
        if (original) group.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.geometry = node.geometry.clone()
            node.material = Array.isArray(node.material) ? node.material.map((material) => material.clone()) : node.material.clone()
          }
        })
        this.tintPreview(group, color)
        group.userData.previewColor = color
        const [w, d] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
        const height = proposed ? heights[id] ?? 0 : oldHeights[id] ?? 0
        group.position.set((item.x + w / 2 - document.gridSize.width / 2) * WORLD_UNIT, height, (item.y + d / 2 - document.gridSize.depth / 2) * WORLD_UNIT)
        group.rotation.y = -item.rotation * Math.PI / 180
        this.preview.add(group)
        this.addFootprint(this.preview, item, height, color, { showDirection: Boolean(proposed), instanceId: id })
      }
      const edge = document.placedEdges[id] ?? this.document.placedEdges[id]
      if (edge) this.addPreviewEdge(this.preview, edge, document.placedEdges[id] && valid ? PREVIEW_VALID_COLOR : PREVIEW_INVALID_COLOR)
    }
    this.applyVisibility()
    this.render()
  }

  private tintPreview(group: THREE.Object3D, color: string): void {
    const isInvalid = color === PREVIEW_INVALID_COLOR
    const tint = new THREE.Color(isInvalid ? '#ff9aa8' : '#c7edff')
    const emissiveTint = new THREE.Color(isInvalid ? '#ff4d66' : '#2ea8ee')
    group.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return
      node.castShadow = false
      const materials = Array.isArray(node.material) ? node.material : [node.material]
      for (const material of materials) {
        if ('color' in material && material.color instanceof THREE.Color) {
          material.color.lerp(tint, isInvalid ? 0.52 : 0.32)
        }
        if ('emissive' in material && material.emissive instanceof THREE.Color) {
          material.emissive.copy(emissiveTint)
          if ('emissiveIntensity' in material && typeof material.emissiveIntensity === 'number') {
            material.emissiveIntensity = isInvalid ? 0.24 : 0.16
          }
        }
        material.transparent = true
        material.opacity = isInvalid ? 0.74 : 0.82
        material.depthWrite = false
      }
    })
  }

  private addPreviewEdge(group: THREE.Group, edge: SceneDocument['placedEdges'][string], color: string): void {
    if (!this.document) return
    const horizontal = edge.orientation === 'h'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? WORLD_UNIT : 0.025, 0.22, horizontal ? 0.025 : WORLD_UNIT), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthTest: false }))
    mesh.userData.instanceId = edge.id
    mesh.position.set((edge.x + (horizontal ? 0.5 : 0) - this.document.gridSize.width / 2) * WORLD_UNIT, 0.11, (edge.y + (horizontal ? 0 : 0.5) - this.document.gridSize.depth / 2) * WORLD_UNIT)
    group.add(mesh)
  }

  private makeItem(item: PlacedItem, configurationDocument = this.document): THREE.Group {
    const spec = getSpatialSpec(item.fixtureId)
    const modelKey = getFixtureAppearance(item.fixtureId).assetKey
    const fixture = this.fixtures.get(item.fixtureId) ?? getGateStyleFixture(item.fixtureId)
    const isFixedHouse = Boolean(modelKey) && (item.fixtureId === 136 || getSystemRole(fixture) === 'house')
    const group = new THREE.Group()
    group.userData.instanceId = item.id
    const colors: Record<number, string> = { 595: '#d6fbff', 616: '#d6fbff', 596: '#e66b6b', 604: '#6395dc', 612: '#f4f2e9', 111: '#a97952', 544: '#d95d62', 560: '#f0efe9' }
    const color = colors[item.fixtureId] ?? getFixtureColor(fixture?.mysekaiFixtureMainGenreId ?? 0, fixture?.colorCode)
    const clearSupport = isClearSupportFixture(item.fixtureId)
    const height = spec.underlay || isFixedHouse ? 0.008 : spec.height
    const placeholder = new THREE.Mesh(
      new THREE.BoxGeometry(spec.gridSize.width * WORLD_UNIT * 0.94, height, spec.gridSize.depth * WORLD_UNIT * 0.94),
      new THREE.MeshStandardMaterial({
        color: modelKey ? '#b6c5ce' : color,
        transparent: clearSupport || isFixedHouse,
        opacity: clearSupport || isFixedHouse ? 0.35 : 1,
        depthWrite: !clearSupport && !isFixedHouse,
        roughness: 1,
      }),
    )
    placeholder.position.y = height / 2
    placeholder.castShadow = !spec.underlay && !clearSupport && !isFixedHouse
    placeholder.receiveShadow = true
    group.add(placeholder)
    if (modelKey) {
      void loadGameModel(modelKey).then((model) => {
        if (!this.alive || (this.items.get(item.id)?.group !== group && group.parent !== this.preview)) return
        disposeObject(placeholder)
        const preview = group.parent === this.preview
        model.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return
          if (preview) node.geometry = node.geometry.clone()
          if (preview || clearSupport) {
            const materials = Array.isArray(node.material) ? node.material : [node.material]
            const instances = materials.map((material) => material.clone())
            node.material = Array.isArray(node.material) ? instances : instances[0]
            if (clearSupport) {
              // Preserve the editor's established translucent clear-support treatment; native shader alpha is not a verified glass opacity.
              instances.forEach((material) => {
                material.transparent = true
                material.opacity = 0.35
                material.depthWrite = false
                material.needsUpdate = true
              })
              node.castShadow = false
            }
          }
        })
        if (preview) {
          this.tintPreview(model, group.userData.previewColor)
        }
        const fixture = this.fixtures.get(item.fixtureId)
        if (fixture?.mysekaiFixtureHandleType === 'road') {
          this.prepareRoadModel(item, model)
        }
        group.add(model)
        group.userData.modelLoaded = true
        if (this.roadCells.has(model)) {
          const roadDocument = preview ? configurationDocument : this.document ?? configurationDocument
          if (roadDocument) this.applyRoadConnections(item, model, collectRoadOccupancy(roadDocument, this.fixtures), roadDocument)
        }
        this.renderLoadedModels()
      }).catch(() => {
        if (this.alive && this.items.get(item.id)?.group === group) this.onAssetError('模型加载失败：当前显示占位体，请刷新重试。')
      })
    }
    return group
  }

  private itemSignature(item: PlacedItem): string {
    const spec = getSpatialSpec(item.fixtureId)
    const fixture = this.fixtures.get(item.fixtureId)
    return `${item.fixtureId}:${spec.gridSize.width}:${spec.gridSize.depth}:${spec.height}:${fixture?.colorCode ?? ''}:${getModelRetryVersion(item.fixtureId)}`
  }

  private prepareRoadModel(item: PlacedItem, model: THREE.Object3D): void {
    if (this.roadCells.has(model)) return
    const fixture = this.fixtures.get(item.fixtureId)
    if (fixture?.mysekaiFixtureHandleType !== 'road' || fixture.gridSize.width !== 2 || fixture.gridSize.depth !== 2) return

    model.updateMatrixWorld(true)
    const parentInverse = model.parent ? model.parent.matrixWorld.clone().invert() : new THREE.Matrix4()
    const candidates: { mesh: THREE.Mesh; materials: THREE.MeshStandardMaterial[]; localX: number; localZ: number }[] = []
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !Array.isArray(node.material) || node.material.length !== 4) return
      const materials = node.material as THREE.MeshStandardMaterial[]
      const suffixes = materials.map((material) => material.name.split(/[_/]/).pop())
      if (suffixes.some((suffix, index) => suffix !== ROAD_MATERIAL_CORNERS[index])) return
      // Measure cell offsets in model's horizontal XZ plane so FBX root X rotation stays applied.
      const localCenter = node.getWorldPosition(new THREE.Vector3()).applyMatrix4(parentInverse).sub(model.position)
      const localX = Math.round(localCenter.x / WORLD_UNIT + 0.5)
      const localZ = Math.round(localCenter.z / WORLD_UNIT + 0.5)
      if (localX < 0 || localX > 1 || localZ < 0 || localZ > 1) return
      candidates.push({ mesh: node, materials, localX, localZ })
    })
    if (candidates.length !== 4 || new Set(candidates.map(({ localX, localZ }) => `${localX},${localZ}`)).size !== 4) return

    const ownedTextures: THREE.Texture[] = []
    const cells = candidates.map(({ mesh, materials: sourceMaterials, localX, localZ }) => {
      const shaderUniforms: RoadShaderUniforms[] = []
      const materials = sourceMaterials.map((source, slot) => {
        const material = source.clone() as THREE.MeshStandardMaterial
        // Three's Material.clone() does not copy compile hooks, so retain the authored
        // callback and cache key before composing the road-specific patch.
        material.onBeforeCompile = source.onBeforeCompile
        material.customProgramCacheKey = source.customProgramCacheKey
        if (source.map) {
          const map = source.map.clone()
          map.wrapS = THREE.RepeatWrapping
          map.wrapT = THREE.RepeatWrapping
          map.repeat.set(0.5, 0.5)
          map.needsUpdate = true
          material.map = map
          ownedTextures.push(map)
        }
        material.userData.roadLocalCell = [localX, localZ]
        material.userData.roadAtlasSlot = ROAD_MATERIAL_CORNERS[slot]
        shaderUniforms.push(installRoadShader(material))
        return material
      })
      mesh.material = materials
      mesh.userData.roadLocalCell = [localX, localZ]
      return { mesh, localX, localZ, materials, shaderUniforms }
    })
    this.roadCells.set(model, cells)
    this.roadOwnedTextures.set(model, ownedTextures)
  }

  private applyRoadConnections(
    item: PlacedItem,
    model: THREE.Object3D,
    occupancy: Map<string, Set<number>>,
    document: SceneDocument,
  ): void {
    const cells = this.roadCells.get(model)
    const fixture = this.fixtures.get(item.fixtureId)
    if (!cells || fixture?.mysekaiFixtureHandleType !== 'road') return
    const { width, depth } = fixture.gridSize
    for (const cell of cells) {
      const [centerX, centerZ] = roadCellWorldCenter(item, width, depth, cell.localX, cell.localZ)
      const worldX = Math.round(centerX - 0.5)
      const worldZ = Math.round(centerZ - 0.5)
      const connections = getRoadConnections(item, worldX, worldZ, occupancy)
      const shaderConnections = worldRoadConnections(item.rotation, connections)
      const worldPosition: [number, number] = [
        (centerX - document.gridSize.width / 2) * WORLD_UNIT,
        (centerZ - document.gridSize.depth / 2) * WORLD_UNIT,
      ]
      for (const [slot, material] of cell.materials.entries()) {
        const rule = ROAD_SLOT_RULES[slot]
        const a = connections[rule.a]
        const b = connections[rule.b]
        const map = material.map
        const offsetX = b ? 0.5 : 0
        const offsetY = a !== b ? 0.5 : 0
        if (map) {
          map.offset.set(offsetX, offsetY)
        }
        const alphaTest = rule.alphaClipDisabled.every((key) => connections[key]) ? 0 : 0.5
        if (material.alphaTest !== alphaTest) {
          material.alphaTest = alphaTest
          material.needsUpdate = true
        }
        const shaderUniforms = cell.shaderUniforms[slot]
        shaderUniforms.worldCenter.set(...worldPosition)
        shaderUniforms.worldConnections.set(
          shaderConnections.posX ? 1 : 0,
          shaderConnections.negX ? 1 : 0,
          shaderConnections.posZ ? 1 : 0,
          shaderConnections.negZ ? 1 : 0,
        )
        shaderUniforms.alphaTransform.set(0.5, 0.5, offsetX, offsetY)
        material.userData.roadConnections = connections
        material.userData.roadWorldPosition = worldPosition
        material.userData.roadAtlasState = { a, b, offset: map?.offset.toArray() ?? [0, 0], alphaTest }
      }
    }
  }

  private updateRoadConnections(document: SceneDocument): void {
    const occupancy = collectRoadOccupancy(document, this.fixtures)
    for (const item of Object.values(document.placedItems)) {
      const group = this.items.get(item.id)?.group
      if (!group) continue
      group.traverse((node) => {
        if (this.roadCells.has(node)) this.applyRoadConnections(item, node, occupancy, document)
      })
    }
  }

  private initializeCamera(document: SceneDocument): void {
    this.fullBoard = false
    this.view = 'top'
    this.azimuthDegrees = DEFAULT_CAMERA_AZIMUTH_DEGREES
    this.pixelsPerCell = getEditingReferencePixelsPerCell(this.referenceViewportWidth)
    const contentBounds = this.getFrameBounds('design', document)
    if (contentBounds) {
      const fit = fitCameraBounds(contentBounds, this.getViewport(), this.view, { padding: 0.84, maxPixelsPerCell: 48 }, this.azimuthDegrees)
      if (fit) {
        this.target.fromArray(fit.target)
        this.pixelsPerCell = this.clampPixelsPerCell(fit.pixelsPerCell)
      }
    } else {
      const [x, z] = this.findEmptyEditingTarget(document)
      this.target.set(x, 0, z)
      this.pixelsPerCell = getEditingReferencePixelsPerCell(this.referenceViewportWidth)
    }
    this.cameraInitialized = true
    this.resize()
  }

  private findEmptyEditingTarget(document: SceneDocument): [number, number] {
    const { width, depth } = document.gridSize
    const occupied = Object.values(document.placedItems).filter((item) => item.isSystem).map((item) => {
      const [itemWidth, itemDepth] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
      return { x: item.x, y: item.y, width: itemWidth, depth: itemDepth }
    })
    const target = findNearestEmptyGridAnchor(width, depth, 2, 2, occupied)
    const cellX = target?.[0] ?? Math.max(0, Math.floor((width - 2) / 2))
    const cellY = target?.[1] ?? Math.max(0, Math.floor((depth - 2) / 2))
    return [(cellX + 1 - width / 2) * WORLD_UNIT, (cellY + 1 - depth / 2) * WORLD_UNIT]
  }

  private getFrameBounds(mode: 'selection' | 'design' | 'board', document = this.document): CameraBounds | null {
    if (!document) return null
    if (mode === 'board') {
      return {
        minX: -document.gridSize.width * WORLD_UNIT / 2,
        maxX: document.gridSize.width * WORLD_UNIT / 2,
        minY: -0.04,
        maxY: this.view === 'top' ? 0 : this.boardHeight,
        minZ: -document.gridSize.depth * WORLD_UNIT / 2,
        maxZ: document.gridSize.depth * WORLD_UNIT / 2,
      }
    }

    const heights = deriveElevations(document.placedItems)
    let selectedItems: PlacedItem[] = []
    let edgeIds: string[] = []
    if (mode === 'selection') {
      const selected = this.selectedId ? document.placedItems[this.selectedId] : undefined
      if (selected) {
        const included = new Set([selected.id])
        let changed = true
        while (changed) {
          changed = false
          for (const item of Object.values(document.placedItems)) {
            if (item.supportId && included.has(item.supportId) && !included.has(item.id)) {
              included.add(item.id)
              changed = true
            }
          }
        }
        selectedItems = Object.values(document.placedItems).filter((item) => included.has(item.id))
      } else if (this.selectedId && document.placedEdges[this.selectedId]) {
        edgeIds = [this.selectedId]
      } else return null
    } else {
      selectedItems = Object.values(document.placedItems).filter((item) => !item.isSystem)
      edgeIds = Object.keys(document.placedEdges)
    }

    const bounds: CameraBounds[] = selectedItems.map((item) => this.getItemBounds(item, heights[item.id] ?? 0, document))
    for (const id of edgeIds) {
      const edge = document.placedEdges[id]
      if (edge) bounds.push(this.getEdgeBounds(edge, document))
    }
    return this.unionBounds(bounds)
  }

  private getItemBounds(item: PlacedItem, elevation: number, document: SceneDocument): CameraBounds {
    const [width, depth] = getEffectiveSize(getSpatialSpec(item.fixtureId).gridSize, item.rotation)
    const spec = getSpatialSpec(item.fixtureId)
    return {
      minX: (item.x - document.gridSize.width / 2) * WORLD_UNIT,
      maxX: (item.x + width - document.gridSize.width / 2) * WORLD_UNIT,
      minY: elevation,
      maxY: elevation + spec.height,
      minZ: (item.y - document.gridSize.depth / 2) * WORLD_UNIT,
      maxZ: (item.y + depth - document.gridSize.depth / 2) * WORLD_UNIT,
    }
  }

  private getEdgeBounds(edge: SceneDocument['placedEdges'][string], document: SceneDocument): CameraBounds {
    const x = edge.x - document.gridSize.width / 2
    const y = edge.y - document.gridSize.depth / 2
    const halfThickness = 0.0125
    return edge.orientation === 'h'
      ? { minX: x * WORLD_UNIT, maxX: (x + 1) * WORLD_UNIT, minY: 0, maxY: 0.2, minZ: y * WORLD_UNIT - halfThickness, maxZ: y * WORLD_UNIT + halfThickness }
      : { minX: x * WORLD_UNIT - halfThickness, maxX: x * WORLD_UNIT + halfThickness, minY: 0, maxY: 0.2, minZ: y * WORLD_UNIT, maxZ: (y + 1) * WORLD_UNIT }
  }

  private unionBounds(bounds: CameraBounds[]): CameraBounds | null {
    if (!bounds.length) return null
    return bounds.reduce((all, item) => ({
      minX: Math.min(all.minX, item.minX), maxX: Math.max(all.maxX, item.maxX),
      minY: Math.min(all.minY, item.minY), maxY: Math.max(all.maxY, item.maxY),
      minZ: Math.min(all.minZ, item.minZ), maxZ: Math.max(all.maxZ, item.maxZ),
    }))
  }

  private getViewport(): { width: number; height: number } {
    return { width: Math.max(1, this.container.clientWidth), height: Math.max(1, this.container.clientHeight) }
  }

  /** Leave the gate visible above the floating tools when framing the entire field. */
  private getBoardViewport() {
    const { width, height } = this.getViewport()
    const shell = this.container.closest('.workspace-shell')
    const top = shell?.querySelector('[data-top-rail]')?.getBoundingClientRect().bottom ?? 0
    const bottom = Math.min(
      shell?.querySelector('[data-bottom-dock]')?.getBoundingClientRect().top ?? height,
      shell?.querySelector('[data-view-dock]')?.getBoundingClientRect().top ?? height,
    )
    if (bottom <= top) return { width, height, offsetY: 0 }
    return { width, height: bottom - top, offsetY: (top + bottom - height) / 2 }
  }

  private clampPixelsPerCell(pixelsPerCell: number): number {
    const viewport = this.getBoardViewport()
    const board = this.document?.gridSize ?? { width: 100, depth: 100 }
    const min = getBoardMinimumPixelsPerCell(board.width, board.depth, viewport, this.view, BOARD_PADDING, this.azimuthDegrees, this.boardHeight)
    const max = Math.min(160, Math.max(48, Math.min(viewport.width, viewport.height) * 0.45))
    return Math.max(Math.min(min, max), Math.min(max, pixelsPerCell))
  }

  private groundPointAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    this.raycaster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera)
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3()) ?? null
  }

  private updateSupportVisibility(): void {
    this.applyVisibility()
    this.render()
  }

  private applyVisibility(): void {
    for (const [id, { group }] of this.items) {
      const item = this.document?.placedItems[id]
      group.visible = !this.hiddenIds.has(id) && !this.previewIds.has(id) && (this.supportsVisible || !item || !isClearSupportFixture(item.fixtureId))
    }
    for (const edge of this.edges.children) {
      const id = edge.userData.instanceId
      edge.visible = !this.hiddenIds.has(id) && !this.previewIds.has(id)
    }
    this.selection.visible = !this.selectedId || (!this.hiddenIds.has(this.selectedId) && !this.previewIds.has(this.selectedId))
    for (const object of this.preview.children) {
      const id = object.userData.instanceId
      if (typeof id === 'string') object.visible = !this.hiddenIds.has(id)
    }
  }

  private notifyCameraChange(): void {
    const state = this.getCameraState()
    if (this.document) saveCameraView(this.document, state)
    this.onCameraChange?.(state)
  }

  private addFootprint(
    group: THREE.Group,
    item: PlacedItem,
    elevation: number,
    color: string,
    options?: { showDirection?: boolean; instanceId?: string },
  ): void {
    if (!this.document) return
    const spec = getSpatialSpec(item.fixtureId)
    const [w, d] = getEffectiveSize(spec.gridSize, item.rotation)
    const specW = spec.gridSize.width * WORLD_UNIT
    const specD = spec.gridSize.depth * WORLD_UNIT
    const isInvalid = color === PREVIEW_INVALID_COLOR
    const fillColor = isInvalid ? '#ff9aa8' : '#bfeaff'
    const borderColor = isInvalid ? '#ff5a70' : '#2ea8ee'
    const radius = Math.min(0.032, specW * 0.16, specD * 0.16)
    const border = Math.min(0.022, specW * 0.14, specD * 0.14)
    const innerW = Math.max(0.06, specW - 2 * border)
    const innerD = Math.max(0.06, specD - 2 * border)
    const innerRadius = Math.max(0.006, Math.min(radius - border * 0.6, innerW / 2, innerD / 2))

    const footprint = new THREE.Group()
    footprint.userData.footprint = true
    footprint.position.set(
      (item.x + w / 2 - this.document.gridSize.width / 2) * WORLD_UNIT,
      elevation + 0.014,
      (item.y + d / 2 - this.document.gridSize.depth / 2) * WORLD_UNIT,
    )
    if (options?.instanceId) footprint.userData.instanceId = options.instanceId
    footprint.rotation.y = -item.rotation * Math.PI / 180

    const makeFlatMesh = (shape: THREE.Shape, hex: string, opacity: number, renderOrder: number) => {
      const mesh = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity,
          depthWrite: false,
          depthTest: true,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          side: THREE.DoubleSide,
        }),
      )
      mesh.rotation.x = -Math.PI / 2
      mesh.renderOrder = renderOrder
      return mesh
    }

    const padShape = createRoundedRectShape(specW, specD, radius)
    footprint.add(makeFlatMesh(padShape, fillColor, isInvalid ? 0.30 : 0.24, 3))

    const haloShape = createRoundedRectShape(specW + 0.016, specD + 0.016, radius + 0.008)
    haloShape.holes.push(createRoundedRectHole(Math.max(0.06, specW - 0.004), Math.max(0.06, specD - 0.004), Math.max(0.006, radius - 0.002)))
    footprint.add(makeFlatMesh(haloShape, '#ffffff', 0.90, 4))

    const borderShape = createRoundedRectShape(specW, specD, radius)
    borderShape.holes.push(createRoundedRectHole(innerW, innerD, innerRadius))
    footprint.add(makeFlatMesh(borderShape, borderColor, 0.95, 5))

    if (options?.showDirection) {
      const arrowWidth = Math.min(0.11, specW * 0.42)
      const arrowHeight = Math.min(0.052, 0.045)
      const baseY = -(specD / 2 + 0.014)

      const arrowHalo = new THREE.Shape()
      arrowHalo.moveTo(-arrowWidth / 2 - 0.012, baseY + 0.006)
      arrowHalo.lineTo(0, baseY - arrowHeight - 0.012)
      arrowHalo.lineTo(arrowWidth / 2 + 0.012, baseY + 0.006)
      arrowHalo.closePath()
      footprint.add(makeFlatMesh(arrowHalo, '#ffffff', 0.92, 4))

      const arrowShape = new THREE.Shape()
      arrowShape.moveTo(-arrowWidth / 2, baseY)
      arrowShape.lineTo(0, baseY - arrowHeight)
      arrowShape.lineTo(arrowWidth / 2, baseY)
      arrowShape.closePath()
      footprint.add(makeFlatMesh(arrowShape, borderColor, 0.96, 5))
    }

    group.add(footprint)
  }

  private rebuildBoard(): void {
    if (!this.document) return
    this.grassSurface = null
    this.boardBase = null
    this.gridLines = null
    this.clearGroup(this.board)
    const { width, depth } = this.document.gridSize
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width * WORLD_UNIT, 0.04, depth * WORLD_UNIT),
      new THREE.MeshStandardMaterial({ color: DAYTIME_LIGHTING.neutralBaseColor, roughness: 1, metalness: 0 }),
    )
    mesh.position.y = -0.024
    mesh.receiveShadow = true
    this.boardBase = mesh
    this.board.add(mesh)
    const points: number[] = []
    for (let x = 0; x <= width; x++) points.push((x - width / 2) * WORLD_UNIT, 0.002, -depth * WORLD_UNIT / 2, (x - width / 2) * WORLD_UNIT, 0.002, depth * WORLD_UNIT / 2)
    for (let z = 0; z <= depth; z++) points.push(-width * WORLD_UNIT / 2, 0.002, (z - depth / 2) * WORLD_UNIT, width * WORLD_UNIT / 2, 0.002, (z - depth / 2) * WORLD_UNIT)
    const grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)),
      new THREE.LineBasicMaterial({ color: DAYTIME_LIGHTING.neutralGridColor, transparent: true, opacity: DAYTIME_LIGHTING.neutralGridOpacity }),
    )
    this.gridLines = grid
    this.board.add(grid)
    if (this.groundStyle === 'grass' && this.grassTexture) this.addGrassSurface()
    this.applyGroundAtmosphere()
    this.edgeRecord = null
  }

  private loadGrassTexture(): Promise<THREE.Texture> {
    if (this.grassTexture) return Promise.resolve(this.grassTexture)
    if (!this.grassTexturePromise) {
      const loading = new THREE.TextureLoader().loadAsync(GRASS_TEXTURE_URL).then((texture) => {
        if (!this.alive) {
          texture.dispose()
          throw new Error('Renderer disposed while loading grass texture')
        }
        texture.colorSpace = THREE.SRGBColorSpace
        texture.wrapS = THREE.RepeatWrapping
        texture.wrapT = THREE.RepeatWrapping
        texture.needsUpdate = true
        this.grassTexture = texture
        return texture
      }).catch((error: unknown) => {
        if (this.grassTexturePromise === loading) this.grassTexturePromise = null
        throw error
      })
      this.grassTexturePromise = loading
    }
    return this.grassTexturePromise
  }

  private addGrassSurface(): void {
    if (!this.document || !this.grassTexture || this.grassSurface || this.groundStyle !== 'grass') return
    const { width, depth } = this.document.gridSize
    const texture = this.grassTexture
    texture.repeat.set(width / GRASS_TEXTURE_CELLS, depth / GRASS_TEXTURE_CELLS)
    const material = new THREE.MeshStandardMaterial({ map: texture, color: '#ffffff', roughness: 1, metalness: 0 })
    installSunnyGrassShader(material)
    const surface = new THREE.Mesh(new THREE.PlaneGeometry(width * WORLD_UNIT, depth * WORLD_UNIT), material)
    surface.rotation.x = -Math.PI / 2
    surface.position.y = -0.0025
    surface.receiveShadow = true
    surface.userData.groundStyle = 'grass'
    this.grassSurface = surface
    this.board.add(surface)
    this.applyGroundAtmosphere()
  }

  private removeGrassSurface(): void {
    if (this.grassSurface) {
      disposeObject(this.grassSurface)
      this.grassSurface = null
    }
    this.applyGroundAtmosphere()
  }

  private applyGroundAtmosphere(): void {
    const sunnyGrass = this.groundStyle === 'grass' && this.grassSurface !== null
    this.scene.background = new THREE.Color(
      sunnyGrass ? DAYTIME_LIGHTING.sunnySkyBackgroundColor : DAYTIME_LIGHTING.backgroundColor,
    )
    if (this.boardBase) {
      const baseMaterial = this.boardBase.material as THREE.MeshStandardMaterial
      baseMaterial.color.set(
        sunnyGrass ? DAYTIME_LIGHTING.sunnyGrassBaseEdgeColor : DAYTIME_LIGHTING.neutralBaseColor,
      )
    }
    if (this.gridLines) {
      const gridMaterial = this.gridLines.material as THREE.LineBasicMaterial
      gridMaterial.color.set(
        sunnyGrass ? DAYTIME_LIGHTING.sunnyGrassGridColor : DAYTIME_LIGHTING.neutralGridColor,
      )
      gridMaterial.opacity = sunnyGrass
        ? DAYTIME_LIGHTING.sunnyGrassGridOpacity
        : DAYTIME_LIGHTING.neutralGridOpacity
    }
  }

  private rebuildEdges(): void {
    if (!this.document) return
    this.clearGroup(this.edges)
    const edgeGroups = new Map<string, THREE.Group>()
    for (const edge of Object.values(this.document.placedEdges).sort((a, b) => compareIds(a.id, b.id))) {
      const group = new THREE.Group()
      group.userData.instanceId = edge.id
      group.userData.requiredVertexKeys = new Set<string>()
      group.userData.loadedVertexKeys = new Set<string>()
      const hitTarget = new THREE.Mesh(
        new THREE.BoxGeometry(edge.orientation === 'h' ? WORLD_UNIT : 0.025, 0.22, edge.orientation === 'v' ? WORLD_UNIT : 0.025),
        new THREE.MeshBasicMaterial({ color: '#ffffff', colorWrite: false, depthTest: false, depthWrite: false, transparent: true, opacity: 0 }),
      )
      hitTarget.position.set(
        (edge.x + (edge.orientation === 'h' ? 0.5 : 0) - this.document.gridSize.width / 2) * WORLD_UNIT,
        0.11,
        (edge.y + (edge.orientation === 'v' ? 0.5 : 0) - this.document.gridSize.depth / 2) * WORLD_UNIT,
      )
      hitTarget.userData.hitTarget = true
      group.add(hitTarget)
      const placeholder = new THREE.Mesh(
        new THREE.BoxGeometry(edge.orientation === 'h' ? WORLD_UNIT : 0.025, 0.2, edge.orientation === 'v' ? WORLD_UNIT : 0.025),
        new THREE.MeshStandardMaterial({ color: '#53626f' }),
      )
      placeholder.position.copy(hitTarget.position)
      placeholder.position.y = 0.1
      placeholder.userData.fallback = true
      group.add(placeholder)
      this.edges.add(group)
      edgeGroups.set(edge.id, group)
    }

    const assemblies = buildFenceVertexAssemblies(this.document)
    for (const assembly of assemblies) {
      for (const edgeId of assembly.edgeIds) {
        const group = edgeGroups.get(edgeId)
        if (group) (group.userData.requiredVertexKeys as Set<string>).add(assembly.key)
      }
      const ownerGroup = edgeGroups.get(assembly.ownerEdgeId)
      if (!ownerGroup) continue
      const vertexGroup = new THREE.Group()
      vertexGroup.userData.fenceVertexKey = assembly.key
      vertexGroup.userData.assemblyKind = assembly.kind
      vertexGroup.userData.fenceFixtureId = assembly.fixtureId
      vertexGroup.userData.vertexX = assembly.x
      vertexGroup.userData.vertexZ = assembly.z
      vertexGroup.userData.anchorX = assembly.x
      vertexGroup.userData.anchorZ = assembly.z
      vertexGroup.userData.ownerEdgeId = assembly.ownerEdgeId
      vertexGroup.userData.fenceConnections = { ...assembly.connections }
      vertexGroup.userData.activeWings = [...assembly.wings]
      vertexGroup.userData.activePoles = [...assembly.poleVariants]
      vertexGroup.position.set(
        (assembly.x - this.document.gridSize.width / 2) * WORLD_UNIT,
        0,
        (assembly.z - this.document.gridSize.depth / 2) * WORLD_UNIT,
      )
      vertexGroup.rotation.y = assembly.rotationY
      ownerGroup.add(vertexGroup)
      const modelKey = getFixtureAppearance(assembly.fixtureId).assetKey
      if (!modelKey) continue
      void loadGameModel(modelKey).then((model) => {
        if (!this.alive || vertexGroup.parent !== ownerGroup || ownerGroup.parent !== this.edges) {
          this.disposeRendererObject(model)
          return
        }
        model.scale.setScalar(0.5)
        fitFenceWingsToEditorSpans(model)
        const visibility = new Map<string, boolean>([
          ...FENCE_POLE_VARIANTS.map((name) => [name, false] as [string, boolean]),
          ...FENCE_WING_VARIANTS.map((name) => [name, false] as [string, boolean]),
          ...FENCE_TEMPLATE_NODES.map((name) => [name, false] as [string, boolean]),
        ])
        for (const pole of assembly.poleVariants) visibility.set(pole, true)
        for (const wing of assembly.wings) visibility.set(wing, true)
        model.traverse((node) => {
          const visible = visibility.get(node.name)
          if (visible !== undefined) node.visible = visible
        })
        model.userData.fenceConnections = { ...assembly.connections }
        model.userData.fenceWings = [...assembly.wings]
        model.userData.fencePoles = [...assembly.poleVariants]
        vertexGroup.add(model)
        vertexGroup.userData.modelLoaded = true
        for (const edgeId of assembly.edgeIds) {
          const edgeGroup = edgeGroups.get(edgeId)
          if (!edgeGroup) continue
          ;(edgeGroup.userData.loadedVertexKeys as Set<string>).add(assembly.key)
          this.updateFenceFallback(edgeGroup)
        }
        this.renderLoadedModels()
      }).catch(() => {
        // Keep the schematic spans visible when a native style cannot load.
      })
    }
  }

  private updateFenceFallback(group: THREE.Group): void {
    const required = group.userData.requiredVertexKeys as Set<string>
    const loaded = group.userData.loadedVertexKeys as Set<string>
    if (![...required].every((key) => loaded.has(key))) return
    const fallback = group.children.find((child) => child.userData.fallback)
    if (fallback) this.disposeRendererObject(fallback)
  }

  private resize(): void {
    if (!this.alive) return
    const referenceChanged = (this.referenceViewportWidth <= 760) !== (window.innerWidth <= 760)
    if (referenceChanged) this.referenceViewportWidth = window.innerWidth
    const { width, height } = this.getViewport()
    // Three resets the canvas backing buffer on every setSize, even during a turn.
    if (this.canvas.style.width !== `${width}px` || this.canvas.style.height !== `${height}px`) {
      this.renderer.setSize(width, height)
    }
    const worldPerPixel = WORLD_UNIT / this.pixelsPerCell
    const halfWidth = width * worldPerPixel / 2
    const halfHeight = height * worldPerPixel / 2
    this.camera.left = -halfWidth
    this.camera.right = halfWidth
    this.camera.top = halfHeight
    this.camera.bottom = -halfHeight
    const cameraDistance = Math.max(30, Math.hypot(halfWidth, halfHeight) * 2 + Math.abs(this.target.y))
    if (this.view === 'top') {
      this.camera.position.copy(this.target).add(new THREE.Vector3(0, cameraDistance, 0.001))
      this.camera.up.set(0, 0, -1)
    } else {
      this.camera.position.copy(this.target).add(new THREE.Vector3(...getAngledCameraDirection(this.azimuthDegrees)).multiplyScalar(cameraDistance))
      this.camera.up.set(0, 1, 0)
    }
    this.camera.lookAt(this.target)
    this.camera.far = Math.max(200, cameraDistance * 5)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.render()
    if (referenceChanged) this.notifyCameraChange()
  }

  private clearGroup(group: THREE.Group): void { [...group.children].forEach((child) => this.disposeRendererObject(child)) }

  private disposeRendererObject(root: THREE.Object3D): void {
    root.traverse((node) => {
      const textures = this.roadOwnedTextures.get(node)
      if (!textures) return
      textures.forEach((texture) => texture.dispose())
      this.roadOwnedTextures.delete(node)
      this.roadCells.delete(node)
    })
    disposeObject(root)
  }

  // Repeated tiles and hedge segments resolve together from a shared model.
  private renderLoadedModels(): void {
    if (this.loadingFrame !== null) return
    this.loadingFrame = requestAnimationFrame(() => {
      this.loadingFrame = null
      this.render()
    })
  }

  private render(): void { if (this.alive) this.renderer.render(this.scene, this.camera) }
  dispose(): void {
    if (!this.alive) return
    this.alive = false
    this.stopOrbit()
    if (this.loadingFrame !== null) cancelAnimationFrame(this.loadingFrame)
    this.observer.disconnect()
    window.removeEventListener('resize', this.handleWindowResize)
    this.disposeRendererObject(this.scene)
    this.grassTexture?.dispose()
    this.grassTexture = null
    this.renderer.dispose()
    this.canvas.remove()
  }
}
