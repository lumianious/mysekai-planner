/** Human-readable Chinese guidance for rejected placement and saved-scene rules. */
export function spatialErrorMessage(error: string): string {
  const message = error.toLowerCase()
  if (/capacity|putcost|placement cost|容量不足|放置容量/.test(message)) {
    return '放置容量不足，请删除物品或提高场地等级。'
  }
  if (/system item|system fixture|system placement/.test(message)) {
    return '系统物品及其承托物品不能移动、删除或覆盖。'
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
    return '物品位置或标识无效。请重新选择位置后再试。'
  }
  return '无法完成此操作。场景内容和撤销记录均未更改，请调整位置或承托关系后重试。'
}
