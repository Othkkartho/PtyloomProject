import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampMarqueeRect,
  computeClickSelection,
  computeMarqueeSelection,
  rectsIntersect,
  resolveContextMenuTargets,
} from '../src/utils/fileSelection.ts';

const ordered = ['/a.txt', '/b.txt', '/c.txt', '/d.txt', '/e.txt'];
const entries = ordered.map((p) => ({ path: p, name: p.slice(1), is_dir: false }));

test('computeClickSelection handles single click, Shift range, and Ctrl toggle', () => {
  const step1 = computeClickSelection(ordered, new Set(), null, '/b.txt', {});
  assert.deepEqual([...step1.selected], ['/b.txt']);
  assert.equal(step1.anchor, '/b.txt');

  const step2 = computeClickSelection(
    ordered,
    step1.selected,
    step1.anchor,
    '/d.txt',
    { shiftKey: true }
  );
  assert.deepEqual([...step2.selected], ['/b.txt', '/c.txt', '/d.txt']);
  assert.equal(step2.anchor, '/b.txt');

  // Ctrl+click toggles individual items without dropping others
  const step3 = computeClickSelection(
    ordered,
    step2.selected,
    step2.anchor,
    '/c.txt',
    { ctrlOrMetaKey: true }
  );
  assert.deepEqual([...step3.selected], ['/b.txt', '/d.txt']);

  const step4 = computeClickSelection(
    ordered,
    step3.selected,
    step3.anchor,
    '/e.txt',
    { ctrlOrMetaKey: true }
  );
  assert.deepEqual([...step4.selected], ['/b.txt', '/d.txt', '/e.txt']);
});

test('resolveContextMenuTargets preserves multi-selection or resets to clicked row', () => {
  const multi = resolveContextMenuTargets(
    entries,
    new Set(['/d.txt', '/b.txt']),
    entries[1]
  );
  assert.deepEqual(
    multi.targets.map((e) => e.path),
    ['/b.txt', '/d.txt']
  );
  assert.equal(multi.nextSelected.size, 2);

  const single = resolveContextMenuTargets(
    entries,
    new Set(['/d.txt', '/b.txt']),
    entries[0]
  );
  assert.deepEqual(
    single.targets.map((e) => e.path),
    ['/a.txt']
  );
  assert.deepEqual([...single.nextSelected], ['/a.txt']);
});

test('marquee selection computes intersecting rows and supports additive selection', () => {
  assert.equal(
    rectsIntersect(
      { left: 0, top: 0, right: 50, bottom: 20 },
      { left: 10, top: 15, right: 80, bottom: 40 }
    ),
    true
  );
  assert.equal(
    rectsIntersect(
      { left: 0, top: 0, right: 50, bottom: 20 },
      { left: 0, top: 20, right: 50, bottom: 40 }
    ),
    false
  );

  const items = [
    { path: '/a.txt', rect: { left: 0, top: 0, right: 200, bottom: 24 } },
    { path: '/b.txt', rect: { left: 0, top: 24, right: 200, bottom: 48 } },
    { path: '/c.txt', rect: { left: 0, top: 48, right: 200, bottom: 72 } },
  ];
  const selected = computeMarqueeSelection(
    items,
    { left: 10, top: 26, right: 120, bottom: 60 },
    false,
    new Set(['/a.txt'])
  );
  assert.deepEqual([...selected], ['/b.txt', '/c.txt']);

  const additive = computeMarqueeSelection(
    items,
    { left: 10, top: 26, right: 120, bottom: 40 },
    true,
    new Set(['/a.txt'])
  );
  assert.deepEqual([...additive], ['/a.txt', '/b.txt']);

  // Marquee drag initiated strictly in right-hand non-name columns still selects full-width rows
  const fullRows = [
    { path: '/a.txt', rect: { left: 0, top: 0, right: 600, bottom: 24 } },
    { path: '/b.txt', rect: { left: 0, top: 24, right: 600, bottom: 48 } },
    { path: '/c.txt', rect: { left: 0, top: 48, right: 600, bottom: 72 } },
  ];
  const rightColMarquee = computeMarqueeSelection(
    fullRows,
    { left: 320, top: 5, right: 480, bottom: 52 },
    false,
    new Set()
  );
  assert.deepEqual([...rightColMarquee], ['/a.txt', '/b.txt', '/c.txt']);
});

test('clampMarqueeRect prevents dragging past container bounds', () => {
  const clamped = clampMarqueeRect(100, 120, 9999, 9999, 500, 400);
  assert.deepEqual(clamped, {
    left: 100,
    top: 120,
    right: 500,
    bottom: 400,
    width: 400,
    height: 280,
  });

  const negative = clampMarqueeRect(50, 60, -200, -150, 500, 400);
  assert.deepEqual(negative, {
    left: 0,
    top: 0,
    right: 50,
    bottom: 60,
    width: 50,
    height: 60,
  });
});
