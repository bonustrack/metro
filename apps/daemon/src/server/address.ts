export const localPort = (): number => Number(process.env.METRO_WEBHOOK_PORT) || 8420;

export function publicBaseUrl(): string | null {
  const env = process.env.METRO_PUBLIC_URL?.trim();
  return env ? env.replace(/\/+$/, '') : null;
}
