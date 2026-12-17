declare module 'markdown-it' {
  interface Linkify {
    set(options: { fuzzyLink?: boolean; fuzzyEmail?: boolean }): Linkify;
    add(scheme: string, rule: null): Linkify;
  }

  interface MarkdownIt {
    linkify: Linkify;
    renderInline(text: string): string;
    disable(rules: string | string[], ignoreInvalid?: boolean): MarkdownIt;
  }

  function MarkdownIt(options?: { html?: boolean; typographer?: boolean; linkify?: boolean }): MarkdownIt;

  export default MarkdownIt;
}
