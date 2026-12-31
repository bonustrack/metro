import { describe, expect, test } from 'bun:test';
import { pictureText } from '../src/lib/live-browser.ts';
import { cursorLayer } from '../src/lib/live-cursor.ts';

const viewport = { width: 1280, height: 800 };
const cursor = { kind: 'click', x: 640, y: 200, ...viewport };

function tip(area: { width: number; height: number }) {
  const { left, top, scale } = cursorLayer(viewport, area);
  return { x: left + cursor.x * scale, y: top + cursor.y * scale };
}

describe('the cursor drawn over the live browser picture', () => {
  test('it lands on the same point of the picture in the card, with bars at the sides and with bars above', () => {
    expect(cursorLayer(viewport, { width: 640, height: 400 })).toEqual({ width: 640, height: 400, left: 0, top: 0, scale: 0.5 });
    expect(tip({ width: 640, height: 400 })).toEqual({ x: 320, y: 100 });
    expect(cursorLayer(viewport, { width: 1000, height: 400 })).toEqual({ width: 640, height: 400, left: 180, top: 0, scale: 0.5 });
    expect(tip({ width: 1000, height: 400 })).toEqual({ x: 500, y: 100 });
    expect(cursorLayer(viewport, { width: 320, height: 800 })).toEqual({ width: 320, height: 200, left: 0, top: 300, scale: 0.25 });
    expect(tip({ width: 320, height: 800 })).toEqual({ x: 160, y: 350 });
  });

  test('a cursor leaves the title alone, and a box that sends none leaves no cursor', () => {
    expect(pictureText(JSON.stringify({ cursor }))).toEqual({ cursor });
    expect(pictureText('{"title":"Example","url":"https://example.com/"}')).toEqual({ title: 'Example', url: 'https://example.com/' });
    for (const other of ['{}', '[]', 'null', '{"later":1}', '{"cursor":null}', '{"cursor":{"kind":"drag","x":1,"y":1,"width":1,"height":1}}']) expect(pictureText(other)).toEqual({});
  });
});
