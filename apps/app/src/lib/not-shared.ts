import { ForbiddenError } from '@metro-labs/client/api/client';

export const NOT_SHARED_TITLE = 'Nothing is shared with you here yet';

export const NOT_SHARED_TEXT = 'An admin can share it.';

export const NOT_SHARED_NOTE = `${NOT_SHARED_TITLE}. ${NOT_SHARED_TEXT}`;

export const GATEWAY_NOT_SHARED_TITLE = 'The gateway is not shared with you';

export const GATEWAY_NOT_SHARED_TEXT = 'An admin can allow it.';

export const gatewayRefused = (error: unknown): boolean => error instanceof ForbiddenError;
