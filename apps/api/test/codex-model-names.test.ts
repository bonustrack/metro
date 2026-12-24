import { describe, expect, test } from 'bun:test';
import type { CodexSecret } from '@metro-labs/connectors/model-secret';
import { codexModels } from '@metro-labs/connectors/provider-lists';

const BACKEND = 'https://chatgpt.com/backend-api/codex/models?client_version=0.157.1';
const PUBLIC = 'https://api.openai.com/v1/models';
const CODE: CodexSecret = { kind: 'codex', method: 'code', accessToken: 'ACCESS', refreshToken: 'REFRESH', expiresAt: 0, accountId: 'acct-1' };
const CHATGPT: CodexSecret = { kind: 'codex', method: 'chatgpt', accessToken: 'ACCESS', refreshToken: 'REFRESH', expiresAt: 0, clientId: 'oaiapp_client', subject: 'user-sub' };

function answering(models: unknown[]): { asked: string[]; fetch: (url: string) => Promise<Response> } {
  const asked: string[] = [];
  return {
    asked,
    fetch: (url) => {
      asked.push(url);
      return Promise.resolve(Response.json({ models }));
    },
  };
}

describe('the Codex model list', () => {
  test('a model is named as OpenAI names it, and by its id when OpenAI sends no name', async () => {
    const openai = answering([
      { slug: 'gpt-6.2-astra', display_name: 'GPT-6.2-Astra', visibility: 'list' },
      { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra' },
      { slug: 'gpt-5.5', visibility: 'list' },
      { slug: 'gpt-5.4', display_name: '  ', visibility: 'list' },
      { slug: 'gpt-5.3', display_name: 42, visibility: 'list' },
      { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide' },
      { display_name: 'No id', visibility: 'list' },
      'gpt-text',
    ]);
    expect(await codexModels(CODE, '0.157.1', openai.fetch)).toEqual([
      { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
      { id: 'gpt-5.5', name: 'gpt-5.5' },
      { id: 'gpt-5.4', name: 'gpt-5.4' },
      { id: 'gpt-5.3', name: 'gpt-5.3' },
    ]);
    expect(openai.asked).toEqual([BACKEND]);
  });

  test('Continue with ChatGPT reads the same fields from the public API', async () => {
    const openai = answering([{ slug: 'gpt-6.2-astra', display_name: 'GPT-6.2-Astra' }, { slug: 'gpt-5.5' }]);
    expect(await codexModels(CHATGPT, '', openai.fetch)).toEqual([
      { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' },
      { id: 'gpt-5.5', name: 'gpt-5.5' },
    ]);
    expect(openai.asked).toEqual([PUBLIC]);
  });
});
