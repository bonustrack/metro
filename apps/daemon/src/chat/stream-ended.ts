let ended: (stream: string) => void = () => undefined;

export function setStreamEnded(next: (stream: string) => void): void {
  ended = next;
}

export const streamEnded = (stream: string): void => { ended(stream); };
