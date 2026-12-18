const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ST = `${ESC}\\`;
const MAX_ROWS = 2000;
const PENDING_MAX = 4096;
const CSI_RE = /\[([0-?]*)[ -/]*([@-~])/y;
const CSI_PREFIX_RE = /^\[[0-?]*[ -/]*$/;
const THREE_CHAR = '()#%';

interface Cursor {
  row: number;
  col: number;
}

type Numbers = (number | undefined)[];

type Target = (at: Cursor, n: number, nums: Numbers, top: number) => Cursor;

const MOVES: Record<string, Target> = {
  A: (at, n) => ({ row: at.row - n, col: at.col }),
  B: (at, n) => ({ row: at.row + n, col: at.col }),
  C: (at, n) => ({ row: at.row, col: at.col + n }),
  D: (at, n) => ({ row: at.row, col: at.col - n }),
  E: (at, n) => ({ row: at.row + n, col: 0 }),
  F: (at, n) => ({ row: at.row - n, col: 0 }),
  G: (at, n) => ({ row: at.row, col: n - 1 }),
  d: (at, n, _nums, top) => ({ row: top + n - 1, col: at.col }),
  H: (_at, _n, nums, top) => ({ row: top + (nums[0] ?? 1) - 1, col: (nums[1] ?? 1) - 1 }),
  f: (_at, _n, nums, top) => ({ row: top + (nums[0] ?? 1) - 1, col: (nums[1] ?? 1) - 1 }),
};

const numbersOf = (params: string): Numbers => params.split(';').map((part) => (part === '' || !Number.isFinite(Number(part)) ? undefined : Number(part)));

export class Screen {
  private readonly at: Cursor = { row: 0, col: 0 };
  private rows: string[][] = [[]];
  private saved: Cursor = { row: 0, col: 0 };
  private pending = '';

  constructor(
    private readonly cols: number,
    private readonly height: number,
  ) {}

  write(chunk: string): void {
    const text = this.pending + chunk;
    this.pending = '';
    let index = 0;
    while (index < text.length) {
      const next = text[index] === ESC ? this.escape(text, index) : this.char(text, index);
      if (next === -1) {
        this.pending = text.length - index > PENDING_MAX ? '' : text.slice(index);
        return;
      }
      index = next;
    }
  }

  text(): string {
    return this.rows.map((row) => row.join('').trimEnd()).join('\n');
  }

  clear(): void {
    this.rows = [[]];
    this.pending = '';
    this.moveTo(0, 0);
  }

  private top(): number {
    return Math.max(0, this.rows.length - this.height);
  }

  private moveTo(row: number, col: number): void {
    this.at.row = Math.max(0, row);
    this.at.col = Math.min(this.cols, Math.max(0, col));
    while (this.rows.length <= this.at.row) this.rows.push([]);
    const extra = this.rows.length - MAX_ROWS;
    if (extra <= 0) return;
    this.rows.splice(0, extra);
    this.at.row = Math.max(0, this.at.row - extra);
    this.saved.row = Math.max(0, this.saved.row - extra);
  }

  private eraseLine(mode: number): void {
    const line = this.line();
    if (mode === 0) line.length = Math.min(line.length, this.at.col);
    else if (mode === 1) line.fill(' ', 0, Math.min(line.length, this.at.col + 1));
    else line.length = 0;
  }

  private eraseScreen(mode: number): void {
    if (mode === 0) {
      this.eraseLine(0);
      this.rows.length = this.at.row + 1;
      return;
    }
    const from = mode === 1 ? this.top() : 0;
    const to = mode === 1 ? this.at.row : this.rows.length;
    for (let row = from; row < to; row += 1) this.rows[row] = [];
    if (mode === 1) this.eraseLine(1);
  }

  private line(): string[] {
    const line = this.rows[this.at.row];
    if (line !== undefined) return line;
    const made: string[] = [];
    this.rows[this.at.row] = made;
    return made;
  }

  private put(ch: string): void {
    if (this.at.col >= this.cols) return;
    const line = this.line();
    while (line.length < this.at.col) line.push(' ');
    line[this.at.col] = ch;
    this.at.col += 1;
  }

  private char(text: string, index: number): number {
    const ch = text[index] ?? '';
    if (ch === '\r') this.at.col = 0;
    else if (ch === '\n') this.moveTo(this.at.row + 1, this.at.col);
    else if (ch === '\b') this.moveTo(this.at.row, this.at.col - 1);
    else if (ch === '\t') this.moveTo(this.at.row, (Math.floor(this.at.col / 8) + 1) * 8);
    else if (ch >= ' ' && ch !== '\u007f') this.put(ch);
    return index + 1;
  }

  private escape(text: string, index: number): number {
    const kind = text[index + 1];
    if (kind === undefined) return -1;
    if (kind === '[') return this.csi(text, index + 1);
    if (kind === ']') return this.osc(text, index + 2);
    if (THREE_CHAR.includes(kind)) return index + 2 < text.length ? index + 3 : -1;
    if (kind === '7') this.saved = { ...this.at };
    if (kind === '8') this.moveTo(this.saved.row, this.saved.col);
    return index + 2;
  }

  private csi(text: string, start: number): number {
    CSI_RE.lastIndex = start;
    const found = CSI_RE.exec(text);
    if (found === null) return CSI_PREFIX_RE.test(text.slice(start)) ? -1 : start;
    const [all, params = '', final = ''] = found;
    if (!/^[<=>?]/.test(params)) this.control(final, numbersOf(params));
    return start + all.length;
  }

  private control(final: string, nums: Numbers): void {
    if (final === 'K') this.eraseLine(nums[0] ?? 0);
    else if (final === 'J') this.eraseScreen(nums[0] ?? 0);
    const move = MOVES[final];
    if (move === undefined) return;
    const to = move(this.at, Math.max(1, nums[0] ?? 1), nums, this.top());
    this.moveTo(to.row, to.col);
  }

  private osc(text: string, start: number): number {
    const bel = text.indexOf(BEL, start);
    const st = text.indexOf(ST, start);
    if (bel === -1 && st === -1) return -1;
    if (st === -1 || (bel !== -1 && bel < st)) return bel + 1;
    return st + ST.length;
  }
}
