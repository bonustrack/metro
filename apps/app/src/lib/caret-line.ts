export type CaretEdge = 'first' | 'last';

export const caretOnLine: (field: unknown, edge: CaretEdge) => boolean = () => false;
