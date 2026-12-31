import { memo, type ReactNode, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import RNMarkdown, { type ASTNode, type RenderRules } from 'react-native-markdown-display';
import { useKitPalette, useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import { markdownStyles } from '@stage-labs/kit/markdown-styles';
import { FONT_SIZE, fontName } from '@stage-labs/kit/tokens';
import { messageOfUrl } from '@metro-labs/core/chat-links';
import { routeHash } from '@metro-labs/client/route';
import { linkedChat } from '../lib/chat-link-text.js';
import { imageLink } from '../lib/chat-words.js';
import { outLinkProps, pageLinkProps } from '../lib/link-props.js';
import { linkingMarkdown } from '../lib/markdown-links.js';
import { linkedMessage } from '../lib/message-link.js';
import { MENTION_HREF } from '../lib/mention-menu.js';
import { useMentionColor } from '../lib/theme.js';
import { WEB } from '../lib/style.js';
import { CopyMark } from './CopyMark.js';

interface MarkdownBlockProps {
  text: string;
  size?: number;
  lineHeight?: number;
  resolveLink?: ResolveLink;
  plainLink?: PlainLink;
  color?: string;
  linkImages?: boolean;
  codeBackground?: string;
}

const PARSER = linkingMarkdown();
const BLOCK_GAP = 8;
const HEADINGS = ['heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'] as const;

const LIST_CONTENT = { flex: 0, flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0 };

const FRAME_KEYS = ['backgroundColor', 'borderWidth', 'borderColor', 'borderRadius', 'marginTop', 'marginBottom'];
const PLAIN_KEYS = ['color', 'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'textDecorationLine'];
const CODE_PAD = 10;
const COPY_ROOM = 36;

interface CodeStyle {
  frame: object;
  words: object;
  copy: object;
}

interface Styles {
  styles: Record<string, object>;
  code: CodeStyle;
}

const pick = (style: object | undefined, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => keys.includes(key)));

function useStyles(size: number, lineHeight: number, color: string | undefined, codeBackground: string | undefined): Styles {
  const palette = useKitPalette();
  const behind = codeBackground ?? palette.border;
  const dark = useKitScheme() === 'dark';
  const fg = color ?? palette.text;
  return useMemo(() => {
    const base = markdownStyles({ fg, dark, link: palette.link, fontSize: size, lineHeight });
    base.code_inline = { ...base.code_inline, fontFamily: fontName.sans, fontSize: size, backgroundColor: behind };
    for (const key of HEADINGS) base[key] = { ...base[key], color: palette.link };
    base.body = { ...base.body, fontFamily: fontName.sans, marginBottom: -BLOCK_GAP };
    base.bullet_list_content = LIST_CONTENT;
    base.ordered_list_content = LIST_CONTENT;
    base.link = { ...base.link, color: palette.link, textDecorationLine: 'underline' };
    const code = {
      frame: { ...pick(base.fence, FRAME_KEYS), backgroundColor: behind, borderColor: behind },
      words: { fontFamily: fontName.sans, fontSize: size, lineHeight, color: fg, padding: CODE_PAD, paddingRight: COPY_ROOM },
      copy: { position: 'absolute', top: 0, right: 0, width: COPY_ROOM, height: lineHeight + CODE_PAD * 2, alignItems: 'center', justifyContent: 'center' },
    };
    return { styles: base, code };
  }, [fg, palette.link, behind, dark, size, lineHeight]);
}

function CodeBlock({ text, code }: { text: string; code: CodeStyle }): ReactNode {
  const [over, setOver] = useState(false);
  return (
    <View style={code.frame} onPointerEnter={() => { setOver(true); }} onPointerLeave={() => { setOver(false); }}>
      <Text selectable style={code.words}>{text}</Text>
      {WEB && !over ? null : <View style={code.copy}><CopyMark text={text} label="Copy text" /></View>}
    </View>
  );
}

function codeRules(code: CodeStyle): RenderRules {
  const block = (node: ASTNode): ReactNode => <CodeBlock key={node.key} text={node.content.replace(/\n$/, '')} code={code} />;
  return { fence: block, code_block: block };
}

const attribute = (node: ASTNode, name: string): string => {
  const value: unknown = node.attributes[name];
  return typeof value === 'string' ? value : '';
};

const LAST_ROW = { borderBottomWidth: 0 };

function lastRow(node: ASTNode, parent: ASTNode[]): boolean {
  const [section, table] = parent;
  if (section === undefined || node.index !== section.children.length - 1) return false;
  return section.type === 'tbody' || table?.children.at(-1) === section;
}

const tableRules: RenderRules = {
  tr: (node: ASTNode, children: ReactNode[], parent: ASTNode[], styles: Record<string, object>) => (
    <View key={node.key} style={lastRow(node, parent) ? [styles._VIEW_SAFE_tr, LAST_ROW] : styles._VIEW_SAFE_tr}>
      {children}
    </View>
  ),
};

function imageAsLink(styles: Record<string, object>): RenderRules {
  return {
    image: (node: ASTNode) => {
      const { text, href } = imageLink(attribute(node, 'src'), attribute(node, 'alt'));
      if (href === null) return <Text key={node.key} style={styles.body}>{text}</Text>;
      return (
        <Text key={node.key} style={[styles.body, styles.link]} accessibilityRole="link" {...outLinkProps(href)}>
          {text}
        </Text>
      );
    },
  };
}

type ResolveLink = (href: string) => string | null;
type PlainLink = (href: string) => boolean;

const plainText = (node: ASTNode): string => node.children.map((child) => child.content).join('');

const allText = (node: ASTNode): string => (node.children.length === 0 ? node.content : node.children.map(allText).join(''));

const aroundStyle = (parent: ASTNode[], styles: Record<string, object>): object => parent.reduceRight<object>((style, node) => ({ ...style, ...pick(styles[node.type], PLAIN_KEYS) }), {});

function linkRules(resolveLink: ResolveLink | undefined, plainLink: PlainLink | undefined, mention: object): RenderRules {
  return {
    link: (node: ASTNode, children: ReactNode[], parent: ASTNode[], styles: Record<string, object>) => {
      const href = attribute(node, 'href');
      if (href.startsWith(MENTION_HREF)) return <Text key={node.key} style={[aroundStyle(parent, styles), mention]}>{plainText(node)}</Text>;
      const words = allText(node);
      const chat = linkedChat(href, words);
      if (chat !== null) return <Text key={node.key} style={[aroundStyle(parent, styles), mention]} accessibilityRole="link" {...pageLinkProps(routeHash({ kind: 'chat', id: chat, message: messageOfUrl(href) ?? undefined }))}>{words}</Text>;
      if (plainLink?.(href) === true) return <Text key={node.key} style={aroundStyle(parent, styles)}>{words}</Text>;
      const inApp = resolveLink?.(href) ?? linkedMessage(href);
      return (
        <Text key={node.key} style={styles.link} accessibilityRole="link" {...(inApp === null ? outLinkProps(href) : pageLinkProps(inApp))}>
          {children}
        </Text>
      );
    },
  };
}

export const MarkdownBlock = memo(function MarkdownBlock({ text, size = FONT_SIZE.lg, lineHeight = 23, resolveLink, plainLink, color, linkImages = false, codeBackground }: MarkdownBlockProps): ReactNode {
  const { styles, code } = useStyles(size, lineHeight, color, codeBackground);
  const mentionColor = useMentionColor();
  const rules = useMemo(() => ({ ...tableRules, ...codeRules(code), ...linkRules(resolveLink, plainLink, { color: mentionColor }), ...(linkImages ? imageAsLink(styles) : {}) }), [linkImages, styles, code, resolveLink, plainLink, mentionColor]);
  return (
    <RNMarkdown style={styles} rules={rules} markdownit={PARSER}>
      {text}
    </RNMarkdown>
  );
});
