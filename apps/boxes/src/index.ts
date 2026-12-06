import { handleRelay, type Env } from './relay.js';

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handleRelay(request, env),
};
