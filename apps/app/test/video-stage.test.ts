import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ChatFile } from '@metro-labs/core/chat';
import type { Held } from '../src/lib/chat-file-view.ts';
import { clearStage, closeFloating, leaveVideo, placeVideo, setFloatSlot, stageVideo, stagedVideos, videoEnded, videoStarted, type StagedInput } from '../src/lib/video-stage.ts';

interface FakeNode {
  parent: FakeNode | null;
  children: FakeNode[];
  video: { paused: boolean; ended: boolean } | null;
  appendChild: (child: FakeNode) => void;
  remove: () => void;
  querySelector: () => { paused: boolean; ended: boolean } | null;
}

function fakeNode(): FakeNode {
  const node: FakeNode = {
    parent: null,
    children: [],
    video: null,
    appendChild: (child) => {
      child.remove();
      node.children.push(child);
      child.parent = node;
    },
    remove: () => {
      if (node.parent !== null) node.parent.children = node.parent.children.filter((other) => other !== node);
      node.parent = null;
    },
    querySelector: () => node.video,
  };
  return node;
}

const made: FakeNode[] = [];
const element = (node: FakeNode): HTMLElement => node as unknown as HTMLElement;
const nodeOf = (id: string): FakeNode => stagedVideos().find((video) => video.file.id === id)?.node as unknown as FakeNode;
const held = {} as Held;
const noSize = (): void => undefined;
const file = (id: string): ChatFile => ({ id, name: `${id}.mp4`, type: 'video/mp4', size: 10 });
const input = (id: string): StagedInput => ({ file: file(id), held, ratio: 9 / 16, back: '#/stage/chat/one', onVideoSize: noSize });
const play = (id: string): void => {
  nodeOf(id).video = { paused: false, ended: false };
};
const floating = (): string[] => stagedVideos().filter((video) => video.floating).map((video) => video.file.id);

let floatSlot: FakeNode;

beforeEach(() => {
  made.length = 0;
  Object.assign(globalThis, {
    document: {
      createElement: () => {
        const node = fakeNode();
        made.push(node);
        return node;
      },
    },
  });
  floatSlot = fakeNode();
  setFloatSlot(element(floatSlot));
});

afterEach(() => {
  clearStage();
  setFloatSlot(null);
});

describe('the video stage', () => {
  test('a video is one element, put in the place its message gives it', () => {
    const slot = fakeNode();
    placeVideo('a', element(slot));
    stageVideo(input('a'));
    expect(made.length).toBe(1);
    expect(slot.children).toEqual([made[0] as FakeNode]);
    stageVideo(input('a'));
    stageVideo({ ...input('a'), ratio: 1 });
    expect(made.length).toBe(1);
    expect(stagedVideos()[0]?.ratio).toBe(1);
  });

  test('a paused video goes away with its message', () => {
    const slot = fakeNode();
    placeVideo('a', element(slot));
    stageVideo(input('a'));
    leaveVideo('a', element(slot));
    expect(stagedVideos()).toEqual([]);
    expect(slot.children).toEqual([]);
  });

  test('a playing video moves to the floating frame as the same element, and back when its message returns', () => {
    const slot = fakeNode();
    placeVideo('a', element(slot));
    stageVideo(input('a'));
    play('a');
    leaveVideo('a', element(slot));
    expect(floating()).toEqual(['a']);
    expect(floatSlot.children).toEqual([made[0] as FakeNode]);
    const again = fakeNode();
    placeVideo('a', element(again));
    expect(floating()).toEqual([]);
    expect(again.children).toEqual([made[0] as FakeNode]);
    expect(floatSlot.children).toEqual([]);
    expect(made.length).toBe(1);
  });

  test('an older place leaving after the message is back changes nothing', () => {
    const slot = fakeNode();
    const again = fakeNode();
    placeVideo('a', element(slot));
    stageVideo(input('a'));
    play('a');
    placeVideo('a', element(again));
    leaveVideo('a', element(slot));
    expect(floating()).toEqual([]);
    expect(again.children.length).toBe(1);
  });

  test('only one floats: the next one replaces it', () => {
    const first = fakeNode();
    const second = fakeNode();
    placeVideo('a', element(first));
    placeVideo('b', element(second));
    stageVideo(input('a'));
    stageVideo(input('b'));
    play('a');
    play('b');
    leaveVideo('a', element(first));
    leaveVideo('b', element(second));
    expect(floating()).toEqual(['b']);
    expect(stagedVideos().length).toBe(1);
  });

  test('it closes from Close, at its end, and when another video starts, and its own play does not close it', () => {
    const slot = fakeNode();
    const float = (): void => {
      placeVideo('a', element(slot));
      stageVideo(input('a'));
      play('a');
      leaveVideo('a', element(slot));
    };
    float();
    videoStarted('a');
    expect(floating()).toEqual(['a']);
    videoStarted('b');
    expect(stagedVideos()).toEqual([]);
    float();
    videoEnded('b');
    expect(floating()).toEqual(['a']);
    videoEnded('a');
    expect(stagedVideos()).toEqual([]);
    float();
    closeFloating();
    expect(stagedVideos()).toEqual([]);
    expect(floatSlot.children).toEqual([]);
  });

  test('with no floating frame, a playing video goes away with its message', () => {
    setFloatSlot(null);
    const slot = fakeNode();
    placeVideo('a', element(slot));
    stageVideo(input('a'));
    play('a');
    leaveVideo('a', element(slot));
    expect(stagedVideos()).toEqual([]);
  });
});
