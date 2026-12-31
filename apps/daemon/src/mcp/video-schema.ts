import { APPROVAL_PROPERTY } from '@metro-labs/http/approval-rules';
import type { ToolDef } from './tool-def.js';

export const VIDEO_DEFAULTS = { model: 'bytedance/seedance-2.6', duration: 4, resolution: '720p', aspect_ratio: '16:9' };
const FRAME = { type: 'string', description: 'Absolute path on the agent machine to a PNG, JPEG or WebP image, up to 3.75 MB.' };

export const VIDEO_TOOL: ToolDef = {
  name: 'generate_video', group: 'write',
  description: 'Generate one MP4 through OpenRouter. Metro checks live options and shows the price for approval. On needs_approval stop and wait. After approval repeat the same arguments with the approval id once. The job runs in the background and posts to this chat. Defaults: Seedance 2.6, 4 seconds, 720p, 16:9, audio off when selectable.',
  inputSchema: {
    type: 'object', required: ['prompt'], additionalProperties: false,
    properties: {
      prompt: { type: 'string', minLength: 1, maxLength: 16000 }, model: { type: 'string', default: VIDEO_DEFAULTS.model },
      duration: { type: 'integer', minimum: 1, default: VIDEO_DEFAULTS.duration, description: 'Whole seconds.' },
      resolution: { type: 'string', default: VIDEO_DEFAULTS.resolution }, aspect_ratio: { type: 'string', default: VIDEO_DEFAULTS.aspect_ratio },
      generate_audio: { type: 'boolean' }, seed: { type: 'integer' }, first_frame: FRAME, last_frame: FRAME, approval: APPROVAL_PROPERTY,
    },
  },
};
