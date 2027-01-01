export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PagePlace {
  atX: number;
  atY: number;
}

export interface PageSpot extends PagePlace {
  x: number;
  y: number;
  name: string;
  label: string;
  final: boolean;
  payment: boolean;
  frame: boolean;
  script: boolean;
}

export interface PageView {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PageShot {
  doc: string;
  time: number;
  view: PageView;
}

export interface PageMeasure extends PageShot {
  content: boolean;
  drawn: boolean;
  secrets: PageBox[];
  marks: (PageBox & { ref: string; text: string })[];
}

interface Call<A, R> {
  args: A;
  result: R;
}
type None = Record<string, never>;

export interface PageCalls {
  page: Call<None, string>;
  part: Call<{ ref?: string; interactive: boolean }, string>;
  read: Call<None, string>;
  find: Call<{ text: string }, string>;
  measure: Call<{ marks: boolean }, PageMeasure>;
  target: Call<{ ref: string }, PageSpot>;
  targetAt: Call<{ x: number; y: number; shot: PageShot }, PageSpot>;
  place: Call<{ ref: string }, PagePlace>;
  still: Call<{ shot: PageShot }, string>;
  enter: Call<None, PageSpot>;
  click: Call<{ x: number; y: number; hold: number }, string>;
  drag: Call<{ x: number; y: number; toX: number; toY: number }, string>;
  landed: Call<None, boolean>;
  type: Call<{ ref: string; text: string; clear: boolean }, string>;
  set: Call<{ ref: string; value: string }, string>;
  key: Call<{ key: string }, string>;
  scroll: Call<{ direction: string; pixels?: number }, string>;
  reveal: Call<{ ref: string }, string>;
  mark: Call<None, string>;
  settle: Call<{ idle: number }, string>;
  changes: Call<None, string>;
  wait: Call<{ text: string; ms: number }, boolean>;
}

export type PageRequest = { [K in keyof PageCalls]: { nonce: string; id: number; next: number; host: string; method: K; args: PageCalls[K]['args'] } }[keyof PageCalls];
