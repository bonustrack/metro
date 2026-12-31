import { listAgentFiles, readAgentFile } from './files.js';
import { setKeyMap } from './keys.js';

export interface LocalAgent {
  id: string;
  name: string;
}

let agent: LocalAgent | null = null;

export const soleAgent = (): LocalAgent | null => agent;

export function setSoleAgent(next: LocalAgent | null): void {
  agent = next;
}

export function loadAgent(dir?: string): LocalAgent | null {
  const file = listAgentFiles(dir).map(readAgentFile)[0];
  setKeyMap(file === undefined || file.key === null ? [] : [{ key: file.key, agentId: file.id }]);
  setSoleAgent(file === undefined ? null : { id: file.id, name: file.name ?? file.id });
  return agent;
}
