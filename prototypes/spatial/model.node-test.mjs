import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOARD,
  FIXTURES,
  addObject,
  attachObject,
  canPlace,
  createObject,
  createPreset,
  emptyScene,
  listValidSupports,
  removeObject,
  rotateObject,
  sceneSnapshot,
  translateObject,
  validateScene,
} from './model.js';

test('all bounded demo presets are valid and use the verified fixture ids', () => {
  for (const name of ['all', 'corner', 'mosaic', 'steps', 'table']) {
    const scene = createPreset(name);
    assert.equal(validateScene(scene).valid, true, name);
    assert.ok(scene.objects.length > 0, name);
    assert.ok(scene.objects.every((object) => FIXTURES[object.fixtureId]), name);
  }
});

test('support heights are derived through the table and tabletop lamp chain', () => {
  const scene = createPreset('table');
  const table = scene.objects.find((object) => object.fixtureId === 7);
  const lamp = scene.objects.find((object) => object.fixtureId === 15);
  assert.equal(table.y, 0, 'the tile is a visual underlay, not a support parent');
  assert.equal(lamp.y, 0.35, 'lamp sits on the table');
  assert.equal(lamp.supportId, table.id);
});

test('furniture may share cells with a tile underlay without inheriting its height', () => {
  const tileResult = addObject(emptyScene(), 560, 4, 4);
  const tableResult = addObject(tileResult.scene, 7, 4, 4);
  assert.equal(tileResult.ok, true);
  assert.equal(tableResult.ok, true);
  assert.equal(tableResult.object.supportId, null);
  assert.equal(tableResult.object.y, 0);
});

test('a lamp may stand on ground or on a block as well as on a table', () => {
  const ground = addObject(emptyScene(), 15, 1, 1);
  assert.equal(ground.ok, true);
  assert.equal(ground.object.supportId, null);
  const block = addObject(emptyScene(), 596, 3, 3);
  const lamp = addObject(block.scene, 15, 3, 3);
  assert.equal(lamp.ok, true);
  assert.equal(lamp.object.supportId, block.object.id);
  assert.equal(lamp.object.y, 0.25);
});

test('moving a support carries every descendant and keeps heights valid', () => {
  const scene = createPreset('table');
  const table = scene.objects.find((object) => object.fixtureId === 7);
  const moved = translateObject(scene, table.id, 2, -1);
  assert.equal(moved.ok, true);
  const movedTable = moved.scene.objects.find((object) => object.fixtureId === 7);
  const movedLamp = moved.scene.objects.find((object) => object.fixtureId === 15);
  assert.deepEqual([movedTable.x, movedTable.z], [10, 5]);
  assert.deepEqual([movedLamp.x, movedLamp.z], [10, 5]);
  assert.equal(movedLamp.y, 0.35);
});

test('rotating a support carries descendant anchors around its footprint', () => {
  const scene = emptyScene();
  const table = addObject(scene, 7, 5, 5).scene;
  const lamp = addObject(table, 15, 6, 6).scene;
  const result = rotateObject(lamp, 'fixture-1', 90);
  assert.equal(result.ok, true);
  const rotatedLamp = result.scene.objects.find((object) => object.fixtureId === 15);
  assert.equal(rotatedLamp.rotation, 90);
  assert.deepEqual([rotatedLamp.x, rotatedLamp.z], [5, 6]);
  let roundTrip = result.scene;
  for (let index = 0; index < 3; index += 1) {
    const next = rotateObject(roundTrip, 'fixture-1', 90);
    assert.equal(next.ok, true);
    roundTrip = next.scene;
  }
  const restoredLamp = roundTrip.objects.find((object) => object.fixtureId === 15);
  assert.deepEqual([restoredLamp.x, restoredLamp.z], [6, 6]);
  assert.equal(restoredLamp.rotation, 0);
});

test('rejects out-of-bounds placements, collisions, overhangs, and table-on-block', () => {
  const out = canPlace(emptyScene(), 111, BOARD.width - 1, 0);
  assert.equal(out.valid, false);
  assert.ok(out.errors.some((error) => error.code === 'out-of-bounds'));

  const road = addObject(emptyScene(), 111, 2, 2);
  const secondRoad = canPlace(road.scene, 111, 3, 3);
  assert.equal(secondRoad.valid, false);
  assert.ok(secondRoad.errors.some((error) => error.code === 'overlap'));

  const block = addObject(emptyScene(), 596, 8, 8);
  const tableOnBlock = canPlace(block.scene, 7, 8, 8);
  assert.equal(tableOnBlock.valid, false);
  assert.ok(tableOnBlock.errors.some((error) => error.code === 'overlap' || error.code === 'unsupported'));

});

test('rejects support cycles and unsupported overhangs', () => {
  const scene = emptyScene();
  const first = addObject(scene, 596, 2, 2).scene;
  const second = addObject(first, 604, 2, 2, { supportId: 'fixture-1' }).scene;
  const cycle = attachObject(second, 'fixture-1', 'fixture-2');
  assert.equal(cycle.ok, false);
  assert.ok(cycle.errors.some((error) => error.code === 'cycle'));

  const overhangScene = {
    nextId: 3,
    objects: [
      createObject(596, 'base', 2, 2),
      createObject(596, 'child', 2, 2, { supportId: 'base' }),
    ],
  };
  overhangScene.objects[1].x = 3;
  const invalid = validateScene(overhangScene);
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((error) => error.code === 'unsupported-overhang'));
});

test('support choices only expose valid supports, and delete cascades', () => {
  const scene = createPreset('table');
  const lamp = scene.objects.find((object) => object.fixtureId === 15);
  const table = scene.objects.find((object) => object.fixtureId === 7);
  const supports = listValidSupports(scene, lamp.id);
  assert.deepEqual(supports.map((support) => support.id), [table.id]);

  const removed = removeObject(scene, table.id);
  assert.equal(removed.ok, true);
  assert.equal(removed.removed.length, 2);
  assert.equal(removed.scene.objects.some((object) => object.fixtureId === 15), false);
});

test('scene snapshots clone state; clear support remains a fixture state only', () => {
  const scene = createPreset('steps');
  const snapshot = sceneSnapshot(scene);
  snapshot.objects[0].x = 99;
  assert.notEqual(scene.objects[0].x, 99);
  assert.equal(FIXTURES[595].clear, true);
  assert.equal(scene.objects.find((object) => object.fixtureId === 595).fixtureId, 595);
});

