// ======== 应用解码后的蓝图到 store ========
// INPUT: DecodedBlueprint
// OUTPUT: store setState 副作用 + 清空 undo 历史
// POS: src/persistence/applyBlueprint.ts — 被 ShareButton 的 import 流程和 useImportFromURL 调用

import { useEditorStore } from '../stores/editorStore'
import { getGridSize } from '../data/areaLevels'
import type { DecodedBlueprint } from './decodeBlueprint'
import { validateSceneDocument, type SceneDocument, type SpatialValidationIssue } from '../spatial/scene'
import { spatialErrorMessage } from '../spatial/sceneErrors'

export type BlueprintApplyResult =
  | { ok: true }
  | { ok: false; error: string; issue: SpatialValidationIssue }

export function applyBlueprint(payload: DecodedBlueprint): BlueprintApplyResult {
  const document: SceneDocument = {
    placedItems: payload.placedItems,
    placedEdges: payload.placedEdges,
    areaLevel: payload.areaLevel,
    gridSize: getGridSize(payload.areaLevel),
  }
  const validation = validateSceneDocument(document)
  if (!validation.valid) {
    return {
      ok: false,
      error: spatialErrorMessage(validation.issue),
      issue: validation.issue,
    }
  }
  useEditorStore.setState({
    ...document,
    selectedItemId: null,
    isEditorReady: true,
    sceneError: null,
  })
  // 导入后清空 undo 历史 —— 用户不应能 undo 跨越导入边界
  useEditorStore.temporal.getState().clear()
  return { ok: true }
}
