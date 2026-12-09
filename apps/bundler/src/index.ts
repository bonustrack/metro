import launcher from '../../app/public/preview-launcher.html';
import { fetchMainRuntime, handleBundler } from './bundler.js';

export default {
  fetch: (request: Request): Response | Promise<Response> => handleBundler(request, launcher, { mainRuntime: fetchMainRuntime }),
};
