import {
  PLAN_COLUMN_WIDTH,
  PLAN_ROW_HEIGHT,
  placePlanNodes,
} from '../playbookPlanPlacement';

const start = { x: 100, y: 200 };

describe('placePlanNodes', () => {
  it('lays a chain out left to right on one row', () => {
    const positions = placePlanNodes(
      [
        { id: 'a', stepType: 'notify' },
        { id: 'b', stepType: 'notify' },
        { id: 'c', stepType: 'notify' },
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
      start
    );

    expect(positions.a).toEqual({ x: 100, y: 200 });
    expect(positions.b).toEqual({ x: 100 + PLAN_COLUMN_WIDTH, y: 200 });
    expect(positions.c).toEqual({ x: 100 + 2 * PLAN_COLUMN_WIDTH, y: 200 });
  });

  it('fans two branches out into rows in the same column', () => {
    const positions = placePlanNodes(
      [
        { id: 'root', stepType: 'notify' },
        { id: 'left', stepType: 'notify' },
        { id: 'right', stepType: 'notify' },
      ],
      [
        { from: 'root', to: 'left' },
        { from: 'root', to: 'right' },
      ],
      start
    );

    expect(positions.left.x).toBe(positions.right.x);
    expect(positions.right.y).toBe(positions.left.y + PLAN_ROW_HEIGHT);
  });

  it('terminates on a cycle instead of looping', () => {
    const positions = placePlanNodes(
      [
        { id: 'a', stepType: 'notify' },
        { id: 'b', stepType: 'notify' },
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
      start
    );

    expect(Object.keys(positions).sort()).toEqual(['a', 'b']);
  });
});
