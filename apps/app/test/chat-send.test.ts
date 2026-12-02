import { describe, expect, test } from 'bun:test';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { isOutgoing, outboxView, outgoingMessage, outgoingOf, sendDraft, sendOutgoing, settleOutgoing, type Draft } from '../src/lib/chat-outbox.ts';
import type { PickedFile } from '../src/lib/chat-files.ts';
import { previewOf } from '../src/lib/chat-uploads.ts';

const stored = (id: string, text = 'hi', extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, seq: 1, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: 1, text, files: [], reply: null, ...extra });

const picked = (name: string, preview: string | null): PickedFile => ({ key: name, name, type: preview === null ? 'application/pdf' : 'image/png', size: 10, preview, body: () => Promise.resolve(new Blob()) });

const later = <T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (err: Error) => void } => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (err: Error) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

const rows = (messages: ChatMessage[], chat: string): string[] => {
  const view = outboxView(messages, outgoingOf(chat));
  return view.messages.map((m) => `${m.id}@${view.keyOf(m.id)}`);
};

describe('a message sent from the composer', () => {
  test('shows at once at the end of the chat, as the signed-in person, with the picked files', async () => {
    const answer = later<ChatMessage>();
    const files = [picked('shot.png', 'blob:shot'), picked('lease.pdf', null)];
    const message = outgoingMessage('ann', 'Look at these', files, 5);
    const sent = sendOutgoing('chatSEND001', message, files, () => answer.promise);
    const shown = outboxView([stored('msgOLD00001')], outgoingOf('chatSEND001')).messages;
    expect(shown.map((m) => m.id)).toEqual(['msgOLD00001', message.id]);
    expect(isOutgoing(message.id)).toBe(true);
    expect(isOutgoing('msgOLD00001')).toBe(false);
    expect(shown.at(-1)).toMatchObject({ role: 'user', author: 'ann', text: 'Look at these', at: 5 });
    expect(message.files.map((f) => [f.name, f.type, f.size])).toEqual([['shot.png', 'image/png', 10], ['lease.pdf', 'application/pdf', 10]]);
    expect(previewOf(message.files[0]?.id ?? '')).toBe('blob:shot');
    answer.resolve(stored('msgREAL0001', 'Look at these'));
    await sent;
  });

  test('is replaced in place by the real message, under the same row, with no gap in between', async () => {
    const files = [picked('shot.png', 'blob:kept')];
    const message = outgoingMessage('ann', 'hello', files, 5);
    await sendOutgoing('chatSEND002', message, files, () => Promise.resolve(stored('msgREAL0002', 'hello')));
    expect(previewOf(message.files[0]?.id ?? '')).toBe('blob:kept');
    const before = [stored('msgOLD00002')];
    expect(rows(before, 'chatSEND002')).toEqual(['msgOLD00002@msgOLD00002', `${message.id}@${message.id}`]);
    const after = [...before, stored('msgREAL0002', 'hello')];
    expect(rows(after, 'chatSEND002')).toEqual(['msgOLD00002@msgOLD00002', `msgREAL0002@${message.id}`]);
    settleOutgoing('chatSEND002', before);
    expect(outgoingOf('chatSEND002').length).toBe(1);
    settleOutgoing('chatSEND002', after);
    expect(outgoingOf('chatSEND002')).toEqual([]);
    expect(previewOf(message.files[0]?.id ?? '')).toBeNull();
    expect(rows(after, 'chatSEND002')).toEqual(['msgOLD00002@msgOLD00002', `msgREAL0002@${message.id}`]);
  });

  test('a refresh that brings the real message before the send answers shows it once, in the same row', async () => {
    const answer = later<ChatMessage>();
    const files = [picked('shot.png', 'blob:early')];
    const message = outgoingMessage('ann', 'hello', files, 10_000);
    const sent = sendOutgoing('chatSEND004', message, files, () => answer.promise);
    const real = stored('msgREAL0004', 'hello', { at: 10_400, files: [{ id: 'fileREAL001', name: 'shot.png', type: 'image/png', size: 10 }] });
    const refreshed = [stored('msgOLD00004'), real];
    expect(rows(refreshed, 'chatSEND004')).toEqual(['msgOLD00004@msgOLD00004', `msgREAL0004@${message.id}`]);
    const early = outboxView(refreshed, outgoingOf('chatSEND004')).messages.at(-1);
    expect(early?.files.map((f) => previewOf(f.id))).toEqual(['blob:early']);
    answer.resolve(real);
    await sent;
    expect(rows(refreshed, 'chatSEND004')).toEqual(['msgOLD00004@msgOLD00004', `msgREAL0004@${message.id}`]);
    expect(outboxView(refreshed, outgoingOf('chatSEND004')).messages.at(-1)?.files.map((f) => f.id)).toEqual(['fileREAL001']);
    settleOutgoing('chatSEND004', refreshed);
    expect(outgoingOf('chatSEND004')).toEqual([]);
    expect(rows(refreshed, 'chatSEND004')).toEqual(['msgOLD00004@msgOLD00004', `msgREAL0004@${message.id}`]);
  });

  test('only the same person, text and file count from 1 s before to 30 s after counts as the real message', async () => {
    const answer = later<ChatMessage>();
    const message = outgoingMessage('ann', 'ok', [], 50_000);
    const sent = sendOutgoing('chatSEND005', message, [], () => answer.promise);
    const others = [
      stored('msgBOB00005', 'ok', { at: 50_100, author: 'bob' }),
      stored('msgTXT00005', 'ok!', { at: 50_100 }),
      stored('msgFIL00005', 'ok', { at: 50_100, files: [{ id: 'fileOTHER01', name: 'a.pdf', type: 'application/pdf', size: 1 }] }),
      stored('msgOLD00005', 'ok', { at: 48_900 }),
      stored('msgLAT00005', 'ok', { at: 80_000 }),
    ];
    expect(outboxView(others, outgoingOf('chatSEND005')).messages.at(-1)?.id).toBe(message.id);
    expect(outboxView([...others, stored('msgNEW00005', 'ok', { at: 49_100 })], outgoingOf('chatSEND005')).messages.at(-1)?.id).toBe('msgNEW00005');
    answer.resolve(stored('msgNEW00005', 'ok', { at: 49_100 }));
    await sent;
  });

  test('a real message already taken by one pending message is never taken by a second one', async () => {
    const first = outgoingMessage('ann', 'ok', [], 60_000);
    await sendOutgoing('chatSEND006', first, [], () => Promise.resolve(stored('msgONE00006', 'ok', { at: 60_100 })));
    const answer = later<ChatMessage>();
    const second = outgoingMessage('ann', 'ok', [], 60_500);
    const sent = sendOutgoing('chatSEND006', second, [], () => answer.promise);
    expect(rows([stored('msgONE00006', 'ok', { at: 60_100 })], 'chatSEND006')).toEqual([`msgONE00006@${first.id}`, `${second.id}@${second.id}`]);
    answer.resolve(stored('msgTWO00006', 'ok', { at: 60_600 }));
    await sent;
  });

  test('a failed send takes the message away and passes the error on', async () => {
    const files = [picked('shot.png', 'blob:failed')];
    const message = outgoingMessage('ann', 'hello', files, 5);
    const failure = sendOutgoing('chatSEND003', message, files, () => Promise.reject(new Error('metro.box did not answer')));
    expect(outgoingOf('chatSEND003').map((item) => item.message.id)).toEqual([message.id]);
    let error: unknown = null;
    await failure.catch((err: unknown) => { error = err; });
    expect(error).toBeInstanceOf(Error);
    expect(outgoingOf('chatSEND003')).toEqual([]);
    expect(rows([stored('msgOLD00003')], 'chatSEND003')).toEqual(['msgOLD00003@msgOLD00003']);
    expect(previewOf(message.files[0]?.id ?? '')).toBeNull();
  });

});

function composer(): { current: () => Draft; put: (draft: Draft) => void } {
  let now: Draft = { text: '', files: [] };
  return { current: () => now, put: (draft) => { now = draft; } };
}

describe('the composer around a send', () => {
  const files = [picked('shot.png', 'blob:back')];
  const typed: Draft = { text: 'hello ', files };

  test('empties at once, and stays empty when the send works', async () => {
    const box = composer();
    box.put(typed);
    const answer = later<undefined>();
    const send = sendDraft({ keep: false, draft: typed, current: box.current, put: box.put, run: () => answer.promise });
    expect(box.current()).toEqual({ text: '', files: [] });
    answer.resolve(undefined);
    await send;
    expect(box.current()).toEqual({ text: '', files: [] });
  });

  test('a failed send puts the text and files back while the composer is still empty', async () => {
    const box = composer();
    box.put(typed);
    await sendDraft({ keep: false, draft: typed, current: box.current, put: box.put, run: () => Promise.reject(new Error('down')) }).catch(() => undefined);
    expect(box.current()).toBe(typed);
  });

  test('a failed send never overwrites what was typed since', async () => {
    const box = composer();
    box.put(typed);
    const answer = later<undefined>();
    const send = sendDraft({ keep: false, draft: typed, current: box.current, put: box.put, run: () => answer.promise });
    box.put({ text: 'next one', files: [] });
    answer.reject(new Error('down'));
    await send.catch(() => undefined);
    expect(box.current()).toEqual({ text: 'next one', files: [] });
  });

  test('a new chat keeps its text until the chat exists, and keeps it when that fails', async () => {
    const box = composer();
    box.put(typed);
    const answer = later<undefined>();
    const send = sendDraft({ keep: true, draft: typed, current: box.current, put: box.put, run: () => answer.promise });
    expect(box.current()).toBe(typed);
    answer.resolve(undefined);
    await send;
    expect(box.current()).toEqual({ text: '', files: [] });
    box.put(typed);
    await sendDraft({ keep: true, draft: typed, current: box.current, put: box.put, run: () => Promise.reject(new Error('down')) }).catch(() => undefined);
    expect(box.current()).toBe(typed);
  });
});
