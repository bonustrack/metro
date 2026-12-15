const BROWSER_OWN = 'a, img, video, audio, input, textarea';

interface Closest {
  closest: (selector: string) => unknown;
}

const hasClosest = (value: unknown): value is Closest => typeof value === 'object' && value !== null && 'closest' in value && typeof value.closest === 'function';

export const browserMenuWins = (target: unknown, selected: string): boolean => selected.trim() !== '' || (hasClosest(target) && target.closest(BROWSER_OWN) !== null);

let selectedAtPress = '';

export const noteSelection = (selected: string): void => {
  selectedAtPress = selected;
};

export const selectionAtPress = (): string => selectedAtPress;
