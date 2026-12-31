import { timeoutSignal } from '@metro-labs/client/platform';

const ENTRY = /\/_expo\/static\/js\/web\/entry-[a-f0-9]+\.js/;

export async function webUpdateAvailable(): Promise<boolean> {
  const current = Array.from(document.scripts).find((script) => ENTRY.test(script.src));
  const response = await fetch('/', { cache: 'no-store', signal: timeoutSignal(10_000) });
  if (!response.ok) throw new Error(`Metro answered ${String(response.status)}`);
  const latest = ENTRY.exec(await response.text());
  if (current === undefined || latest === null) throw new Error('Missing Metro web bundle');
  return new URL(current.src).pathname !== latest[0];
}
