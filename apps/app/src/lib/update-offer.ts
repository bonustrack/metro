import { useEffect, useState } from 'react';
import { isEnabled, useUpdates } from 'expo-updates';
import { isDevClient } from './app-kind.js';
import { followNewApk } from './dev-client.js';
import { WEB } from './style.js';

export type UpdateKind = 'install' | 'restart';

export interface UpdateOffer {
  kind: UpdateKind;
  dismiss: () => void;
}

function usePhoneOffer(): UpdateOffer | null {
  const { isUpdatePending } = useUpdates();
  const [newApk, setNewApk] = useState(false);
  const [dismissed, setDismissed] = useState<UpdateKind | null>(null);
  useEffect(() => followNewApk(() => { setNewApk(true); }), []);
  const ready = isUpdatePending && isEnabled && !isDevClient();
  const kind = newApk ? 'install' : ready ? 'restart' : null;
  if (kind === null || kind === dismissed) return null;
  return { kind, dismiss: () => { setDismissed(kind); } };
}

export const useUpdateOffer: () => UpdateOffer | null = WEB ? () => null : usePhoneOffer;
