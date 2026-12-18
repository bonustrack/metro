import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { cors } from './api-http.js';

export interface EventSink {
  readonly closed: boolean;
  readonly gone: Promise<null>;
  send: (data: string, id?: string, event?: string) => void;
  comment: (text: string) => void;
  end: () => void;
}

const LINE_BREAK = /\r\n|\r|\n/;

const field = (name: string, value: string): string => (LINE_BREAK.test(value) ? '' : `${name}: ${value}\n`);

export function eventFrame(data: string, id?: string, event?: string): string {
  const head = `${event === undefined ? '' : field('event', event)}${id === undefined ? '' : field('id', id)}`;
  return `${head}${data.split(LINE_BREAK).map((line) => `data: ${line}\n`).join('')}\n`;
}

export function openEventStream(req: IncomingMessage, res: ServerResponse, label: string): EventSink {
  let closed = false;
  let left: (gone: null) => void = () => undefined;
  const gone = new Promise<null>((resolve) => {
    left = resolve;
  });
  const end = (): void => {
    if (closed) return;
    closed = true;
    left(null);
    try {
      res.end();
    } catch (err) {
      log.debug({ err: errMsg(err) }, `${label}: closing the event stream failed`);
    }
  };
  const write = (chunk: string): void => {
    if (closed) return;
    if (res.destroyed || res.writableEnded) {
      end();
      return;
    }
    try {
      res.write(chunk);
    } catch (err) {
      log.debug({ err: errMsg(err) }, `${label}: writing to the event stream failed`);
      end();
    }
  };
  res.on('close', end);
  res.on('error', end);
  res.writeHead(200, { ...cors(req), 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  return {
    get closed() {
      return closed;
    },
    gone,
    send: (data, id, event) => {
      write(eventFrame(data, id, event));
    },
    comment: (text) => {
      write(`: ${text.replace(/[\r\n]/g, ' ')}\n\n`);
    },
    end,
  };
}
