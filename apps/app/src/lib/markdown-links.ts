import { MarkdownIt } from 'react-native-markdown-display';

export function linkingMarkdown(): MarkdownIt {
  const parser = MarkdownIt({ typographer: true, linkify: true });
  parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false }).add('ftp:', null).add('//', null);
  return parser;
}
