import nacl from 'tweetnacl';
import { handleCall } from '../src/actions.ts';
import { bytesToHex, callbackMac, open, seal } from '../src/crypto.ts';
import { decode } from '../src/messages.ts';

export { captureTrain as capture } from '../../core/test/train-capture.ts';

export const gateway = nacl.box.keyPair();
export const alice = nacl.box.keyPair();
export const SECRET = 's3cret';

export const call = (action: string, args: Record<string, unknown>): Promise<void> => handleCall({ op: 'call', id: 'c1', action, args });

export const inboundFrom = (from: string, plain: Uint8Array, messageId = 'aaaaaaaaaaaaaaaa'): Record<string, unknown> => {
  const { nonce, box } = seal(plain, gateway.publicKey, { publicKey: alice.publicKey, secretKey: alice.secretKey });
  const fields = { from, to: '*METRO01', messageId, date: '1700000000', nonce: bytesToHex(nonce), box: bytesToHex(box) };
  return { account: 't0', ...fields, mac: callbackMac(SECRET, fields), nickname: 'Alice' };
};

export const openedTo = (form: URLSearchParams): ReturnType<typeof decode> =>
  decode(open(new Uint8Array(Buffer.from(form.get('box') ?? '', 'hex')), new Uint8Array(Buffer.from(form.get('nonce') ?? '', 'hex')), gateway.publicKey, alice) ?? new Uint8Array());
