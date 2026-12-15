import { describe, expect, test } from 'bun:test';
import { boxOf, movedSpot, resizedSpot, spotOf, type Area, type Spot } from '../src/lib/floating-box.ts';

const AREA: Area = { width: 1470, height: 779 };
const TALL = 9 / 16;
const WIDE = 16 / 9;
const START: Spot = { right: 24, bottom: 24, side: 320 };

describe('the box of the floating video', () => {
  test('it starts at the bottom right, 320 px on its long side, in the shape of the video', () => {
    expect(boxOf(START, TALL, AREA)).toEqual({ left: 1266, top: 435, width: 180, height: 320 });
    expect(boxOf(START, WIDE, AREA)).toEqual({ left: 1126, top: 575, width: 320, height: 180 });
  });

  test('a drag moves it by the same distance and keeps its size', () => {
    const box = boxOf(START, TALL, AREA);
    expect(boxOf(movedSpot(box, -300, -100, AREA), TALL, AREA)).toEqual({ left: 966, top: 335, width: 180, height: 320 });
  });

  test('it never leaves the window, however far it is dragged', () => {
    const box = boxOf(START, TALL, AREA);
    expect(boxOf(movedSpot(box, 5000, 5000, AREA), TALL, AREA)).toEqual({ left: 1282, top: 451, width: 180, height: 320 });
    expect(boxOf(movedSpot(box, -5000, -5000, AREA), TALL, AREA)).toEqual({ left: 8, top: 8, width: 180, height: 320 });
  });

  test('a corner resizes it in the shape of the video, and the opposite corner stays put', () => {
    const box = { left: 600, top: 200, width: 180, height: 320 };
    const grown = boxOf(resizedSpot(box, 'se', 90, 0, AREA), TALL, AREA);
    expect(grown).toEqual({ left: 600, top: 200, width: 270, height: 480 });
    const fromTopLeft = boxOf(resizedSpot(box, 'nw', -90, 0, AREA), TALL, AREA);
    expect(fromTopLeft).toEqual({ left: 510, top: 40, width: 270, height: 480 });
    expect(fromTopLeft.left + fromTopLeft.width).toBe(box.left + box.width);
    expect(fromTopLeft.top + fromTopLeft.height).toBe(box.top + box.height);
  });

  test('the larger pull of the two directions decides the size', () => {
    const box = { left: 600, top: 200, width: 320, height: 180 };
    expect(boxOf(resizedSpot(box, 'se', 10, 90, AREA), WIDE, AREA)).toEqual({ left: 600, top: 200, width: 480, height: 270 });
  });

  test('it is never smaller than 200 px on its long side, and never larger than the window', () => {
    const box = { left: 600, top: 200, width: 180, height: 320 };
    const tiny = boxOf(resizedSpot(box, 'se', -2000, -2000, AREA), TALL, AREA);
    expect([tiny.width, tiny.height]).toEqual([113, 200]);
    const huge = boxOf(resizedSpot(box, 'se', 5000, 5000, AREA), TALL, AREA);
    expect(huge.height).toBe(763);
    expect(huge.top).toBe(8);
  });

  test('a smaller window keeps it inside, at its corner', () => {
    const spot = spotOf({ left: 1126, top: 575, width: 320, height: 180 }, AREA);
    expect(boxOf(spot, WIDE, { width: 300, height: 400 })).toEqual({ left: 8, top: 216, width: 284, height: 160 });
  });
});
