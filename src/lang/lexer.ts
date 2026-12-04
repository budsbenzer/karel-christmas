import { LangError, type Span } from './errors';

export type TokenKind = 'word' | 'num' | 'lparen' | 'rparen' | 'eof';

export interface Token {
  kind: TokenKind;
  /** As written in the source. */
  text: string;
  /** Normalized: upper case, umlauts spelled out (ZURÜCK → ZURUECK). */
  norm: string;
  span: Span;
}

export function normalize(word: string): string {
  return word
    .toUpperCase()
    .replace(/Ä/g, 'AE')
    .replace(/Ö/g, 'OE')
    .replace(/Ü/g, 'UE')
    .replace(/ẞ|ß/g, 'SS');
}

const WORD_START = /[A-Za-zÄÖÜäöüß_]/;
const WORD_CHAR = /[A-Za-z0-9ÄÖÜäöüß_]/;

/**
 * Splits source text into tokens. Whitespace, semicolons and comments (`--` or `//` to end of line)
 * are skipped, so commands may be on one line or many.
 */
export function lex(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const span = (from: number, to: number): Span => ({ from, to, line, col: from - lineStart + 1 });

  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') {
      i++;
      line++;
      lineStart = i;
    } else if (/\s/.test(ch) || ch === ';') {
      i++;
    } else if ((ch === '-' && src[i + 1] === '-') || (ch === '/' && src[i + 1] === '/')) {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (WORD_START.test(ch)) {
      const from = i;
      while (i < src.length && WORD_CHAR.test(src[i])) i++;
      const text = src.slice(from, i);
      tokens.push({ kind: 'word', text, norm: normalize(text), span: span(from, i) });
    } else if (/[0-9]/.test(ch)) {
      const from = i;
      while (i < src.length && /[0-9]/.test(src[i])) i++;
      if (i < src.length && WORD_START.test(src[i])) {
        while (i < src.length && WORD_CHAR.test(src[i])) i++;
        throw new LangError(
          `„${src.slice(from, i)}“ verstehe ich nicht. Zwischen Zahl und Wort gehört ein Leerzeichen.`,
          span(from, i),
        );
      }
      const text = src.slice(from, i);
      tokens.push({ kind: 'num', text, norm: text, span: span(from, i) });
    } else if (ch === '(' || ch === ')') {
      tokens.push({ kind: ch === '(' ? 'lparen' : 'rparen', text: ch, norm: ch, span: span(i, i + 1) });
      i++;
    } else {
      throw new LangError(`Das Zeichen „${ch}“ verstehe ich nicht.`, span(i, i + 1));
    }
  }
  tokens.push({ kind: 'eof', text: '', norm: '', span: span(i, i) });
  return tokens;
}
