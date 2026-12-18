type Row = Record<string, unknown>;

export function captureTrain(): { responses: Row[]; events: Row[]; restore: () => void } {
  const responses: Row[] = [];
  const events: Row[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    for (const line of String(chunk).split('\n')) {
      if (!line.trim()) continue;
      const parsed = JSON.parse(line) as Row;
      if (parsed.op === 'response') responses.push(parsed);
      else if (parsed.op !== 'log') events.push(parsed);
    }
    return true;
  }) as typeof process.stdout.write;
  return { responses, events, restore: () => void (process.stdout.write = orig) };
}
