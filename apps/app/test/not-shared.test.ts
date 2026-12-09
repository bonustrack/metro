import { expect, test } from 'bun:test';
import { ForbiddenError, HttpError, NotFoundError } from '@metro-labs/client/api/client';
import { gatewayRefused, NOT_SHARED_NOTE } from '../src/lib/not-shared.ts';

test('only a 403 on a gateway read means the gateway is not shared; any other failure stays an error', () => {
  expect(gatewayRefused(new ForbiddenError('The gateway is not shared with you. An admin can allow it.'))).toBe(true);
  expect(gatewayRefused(new NotFoundError('not found'))).toBe(false);
  expect(gatewayRefused(new HttpError('boom', 500))).toBe(false);
  expect(gatewayRefused(null)).toBe(false);
  expect(NOT_SHARED_NOTE).toBe('Nothing is shared with you here yet. An admin can share it.');
});
