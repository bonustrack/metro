export function dropOldest<K>(held: Map<K, unknown> | Set<K>, max: number): void {
  while (held.size > max) {
    const oldest = held.keys().next();
    if (oldest.done === true) return;
    held.delete(oldest.value);
  }
}

export function putNewest<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  dropOldest(map, max);
}
