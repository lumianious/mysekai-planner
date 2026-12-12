import type { SpatialValidationIssue } from './scene'

const HOUSE_UNDERLAY_GUIDANCE = '住宅占地内不能铺设道路、地毯或色块。请移开住宅或地面铺装。'

const ISSUE_GUIDANCE: Record<string, string> = {
  unsupported: '该物品不能直接放在户外地面，请选择有效承托物，或改放其他物品。',
  'not-a-put-target': '该物品不能叠放在其他家具上。请改为地面放置，或选择允许叠放的物品。',
  'not-a-put-base': '目标家具没有可用承托面。请选择带有效承托格的家具。',
  'unsupported-relation': '该物品没有完全落在有效承托格上。请调整位置或旋转，或选择地面。',
  'underlay-support': '地面铺设物品必须直接放在地面，请选择地面目的地。',
  'house-underlay-overlap': HOUSE_UNDERLAY_GUIDANCE,
  'site-height-limit': '叠放后的家具超出户外场地 Y=0–14 的可用高度，请降低叠放层数或改为地面放置。',
  'shared-support-removal': '该承托物还支撑着跨越多个承托面的物品。请先移动或删除跨越物品，再移除承托物。',
  'invalid-edge-fixture': '该物品不是可用于户外围栏的已知围栏，请重新选择围栏目录项。',
  'grid-size-mismatch': '保存的场地尺寸与场地等级不匹配。请恢复原始保存或备份后开始新设计。',
}

/** Human-readable Chinese guidance for rejected placement and saved-scene rules. */
export function spatialErrorMessage(error: string | SpatialValidationIssue): string {
  if (typeof error !== 'string') {
    const guidance = ISSUE_GUIDANCE[error.code]
    if (guidance) return guidance
  }

  const message = (typeof error === 'string' ? error : error.message).toLowerCase()
  if (/capacity|putcost|placement cost|容量不足|放置容量/.test(message)) {
    return '放置容量不足，请删除物品或提高场地等级。'
  }
  if (/matching house or gate styles/.test(message)) {
    return '只能更换同类型建筑的外观款式。'
  }
  if (/system item|system fixture|system placement/.test(message)) {
    return '系统物品不能删除或覆盖。'
  }
  if (/site-height|height limit|exceeds the outdoor site|vertical grid size/.test(message)) {
    return '叠放后的家具超出户外场地 Y=0–14 的可用高度，请降低叠放层数或改为地面放置。'
  }
  if (/support graph|support cycle|self/.test(message)) {
    return '承托关系无效或形成循环，请重新选择有效承托物。'
  }
  if (/missing support|references missing support/.test(message)) {
    return '承托物已不存在，请重新选择承托物或改为地面放置。'
  }
  if (/house.*overlaps underlay|house-underlay-overlap/.test(message)) {
    return HOUSE_UNDERLAY_GUIDANCE
  }
  if (/put target|put base|support surface|support mask|supported under every|cannot rest on|unsupported|underlay-support/.test(message)) {
    return '承托面不完整或不支持该物品。请将占地完全放在可承托格上，或选择地面。'
  }
  if (/underlay.*overlap|overlaps/.test(message)) {
    return '地面外观与其他地面外观占用了相同格子，请移开其中一项。'
  }
  if (/volume-overlap|occupy the same|edge-collision|intersects placed edge/.test(message)) {
    return '家具与已有物品或围栏占用了相同空间，请移动其中一项。'
  }
  if (/out of bounds|outside the grid|edge-out-of-bounds/.test(message)) {
    return '物品超出当前场地边界，请移入场地范围内。'
  }
  if (/fixture metadata|metadata.*missing|pinned spatial metadata/.test(message)) {
    return '缺少该物品的 7.1.1 空间规则数据，无法安全放置或导入。请备份原设计并更新规则数据。'
  }
  if (/indoor-only|outdoor site/.test(message)) {
    return '该物品仅适用于室内，不能放在户外场地。'
  }
  if (/footprint|grid dimensions|invalid grid|invalid area/.test(message)) {
    return '物品占地或场地网格数据无效，请检查设计文件或重新选择场地。'
  }
  if (/coordinates|position|rotation|invalid id|duplicate id|does not exist|already exists/.test(message)) {
    if (/coordinates must be nonnegative integers/.test(message)) {
      return '坐标必须为不小于 0 的整数。'
    }
    return '物品位置或标识无效。请重新选择位置后再试。'
  }
  return '无法完成此操作。场景内容和撤销记录均未更改，请调整位置或承托关系后重试。'
}
