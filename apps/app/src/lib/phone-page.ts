import { requireOptionalNativeModule } from 'expo';
import type { Capture, CaptureAsk } from '@metro-labs/client/phone/shots';

interface Listening {
  remove: () => void;
}

interface PhonePage {
  supported: boolean;
  guard: (page: number, person: boolean) => Promise<boolean>;
  capture: (page: number, ask: CaptureAsk) => Promise<Capture | null>;
  touch: (page: number, path: { x: number; y: number }[], holdMs: number) => Promise<boolean>;
  clear: () => Promise<void>;
  addListener: ((event: 'onBlocked', listener: (event: { tag: number }) => void) => Listening) & ((event: 'onTight', listener: () => void) => Listening);
}

const native = requireOptionalNativeModule<PhonePage>('PhonePage');

export const phonePage = native?.supported === true ? native : null;
