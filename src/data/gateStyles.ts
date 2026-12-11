import type { Fixture } from '../types/editor'
import snapshot from './snapshot/mysekaiFixtures.json'

export interface GateStyleDefinition {
  id: number
  unit: string
  name: string
  assetbundleName: string
}

/** Unit and shuffle gates pinned from 7.1.1 master mysekaiGates.json (`100ea878`). */
export const GATE_STYLE_DEFINITIONS: readonly GateStyleDefinition[] = [
  { id: 900002, unit: 'light_sound', name: '教室のセカイとのゲート', assetbundleName: 'mdl_non0006_gate_lon1' },
  { id: 900003, unit: 'idol', name: 'ステージのセカイとのゲート', assetbundleName: 'mdl_non0006_gate_mmj1' },
  { id: 900004, unit: 'street', name: 'ストリートのセカイとのゲート', assetbundleName: 'mdl_non0006_gate_vbs1' },
  { id: 900005, unit: 'theme_park', name: 'ワンダーランドのセカイとのゲート', assetbundleName: 'mdl_non0006_gate_wns1' },
  { id: 900006, unit: 'school_refusal', name: '誰もいないセカイとのゲート', assetbundleName: 'mdl_non0006_gate_nig1' },
  { id: 900007, unit: 'none', name: '交わるセカイのゲート', assetbundleName: 'mdl_non0006_gate_sff1' },
]

export const GATE_VARIANT_IDS = new Set([900003, 900004, 900005, 900006, 900007])

export function isGateVariantFixtureId(id: number): boolean {
  return GATE_VARIANT_IDS.has(id)
}

const baseGateRecord = (snapshot as Fixture[]).find((fixture) => fixture.id === 900002)

function buildGateFixture(definition: GateStyleDefinition): Fixture {
  if (baseGateRecord) {
    return {
      ...baseGateRecord,
      id: definition.id,
      name: definition.name,
      assetbundleName: definition.assetbundleName,
    }
  }
  return {
    id: definition.id,
    name: definition.name,
    pronunciation: 'げーと',
    assetbundleName: definition.assetbundleName,
    gridSize: { width: 8, depth: 2 },
    colorCode: '',
    mysekaiFixtureType: 'gate',
    mysekaiFixtureMainGenreId: 30,
    mysekaiFixtureSubGenreId: 0,
    mysekaiFixtureHandleType: 'none',
    mysekaiSettableSiteType: 'home',
    mysekaiSettableLayoutType: 'floor',
    mysekaiFixturePutType: 'none',
    firstPutCost: 0,
  }
}

export const GATE_STYLE_FIXTURES: readonly Fixture[] = GATE_STYLE_DEFINITIONS.map(buildGateFixture)

const gateStyleMap = new Map<number, Fixture>(
  GATE_STYLE_FIXTURES.map((fixture) => [fixture.id, fixture]),
)

export function getGateStyleFixture(id: number): Fixture | undefined {
  return gateStyleMap.get(id)
}
