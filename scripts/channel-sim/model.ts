import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

export interface ModelCall {
  agent: string;
  kind: 'answer' | 'heard' | 'recheck';
  chars: number;
}

export interface Mind {
  agent: string;
  speaks: string | null;
  latencyMs: number;
  called: (call: ModelCall) => void;
}

interface Heard {
  kind?: string;
  text?: string;
}

interface TurnLine {
  t?: string;
  id?: string;
  prompt?: string;
  quiet?: boolean;
  asides?: Heard[];
}

export class FakeModel extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  pid: number | undefined = undefined;
  private readonly draft: string;
  private last: Promise<void> = Promise.resolve();
  private over = false;
  private waiting = 0;

  constructor(private readonly mind: Mind) {
    super();
    this.draft = mind.speaks ?? '';
    let rest = '';
    this.stdin.on('data', (chunk: Buffer) => {
      const lines = `${rest}${chunk.toString()}`.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines.filter(Boolean)) this.take(JSON.parse(line) as TurnLine);
    });
  }

  vanish(): void {
    this.over = true;
  }

  kill(): boolean {
    this.exit();
    return true;
  }

  private exit(): void {
    if (this.over) return;
    this.over = true;
    setTimeout(() => {
      this.stdout.end();
      this.emit('exit', 0);
    }, 1);
  }

  private say(value: unknown): void {
    if (!this.over) this.stdout.write(`${JSON.stringify(value)}\n`);
  }

  private take(line: TurnLine): void {
    if (line.t === 'end' || line.t === 'stop') return this.exit();
    const { id } = line;
    if (line.t !== 'turn' || id === undefined) return;
    this.waiting += 1;
    this.last = this.last.then(async () => {
      const { kind, text } = this.think(line);
      if (this.over) return;
      this.mind.called({ agent: this.mind.agent, kind, chars: (line.prompt ?? '').length + JSON.stringify(line.asides ?? []).length });
      await Bun.sleep(this.mind.latencyMs);
      this.say({ t: 'part', r: id, n: 0, part: { type: 'text', text } });
      this.say({ t: 'done', r: id, state: 'done', error: null });
      this.waiting -= 1;
      if (this.waiting === 0) this.say({ t: 'idle' });
    });
  }

  private think({ prompt = '', quiet, asides = [] }: TurnLine): { kind: ModelCall['kind']; text: string } {
    if (quiet !== true) return { kind: 'answer', text: 'Here is my answer.' };
    const said = asides.some((one) => this.draft !== '' && one.text?.includes(this.draft) === true);
    if (prompt.startsWith('Metro: your answer is not posted yet')) return { kind: 'recheck', text: said ? '[pass]' : '[post]' };
    const asked = asides.some((one) => one.kind === 'heard' && one.text?.startsWith('Question') === true);
    return { kind: 'heard', text: asked && !said && this.draft !== '' ? this.draft : '[pass]' };
  }
}
