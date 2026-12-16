export const SWIPE_START = 10;
export const SWIPE_UP_DOWN = 14;
const PART = 0.2;
const FAST = 450;

export const swipeLeaves = (moved: number, speed: number, width: number): boolean => moved > SWIPE_START && (moved > width * PART || speed > FAST);
