import type { CommandName, Cond, Procedure, Program, SensorName, Stmt } from './ast';
import { LangError, suggest, type Span } from './errors';
import { lex, type Token } from './lexer';

/*
 * Grammar (keywords case-insensitive, ZURÜCK = ZURUECK):
 *
 *   program   := (procedure | stmt)*
 *   procedure := ANWEISUNG name stmt* ENDE
 *   stmt      := command | name
 *              | WENN cond DANN stmt* [SONST stmt*] ENDE
 *              | SOLANGE cond MACHE stmt* ENDE
 *              | WIEDERHOLE number MAL stmt* ENDE
 *              | WIEDERHOLE IMMER stmt* ENDE
 *   command   := VOR | ZURUECK | LINKS | RECHTS | NIMM | LEGE AB | BAUE | ABBAU | JUBEL | STOP
 *   cond      := and (ODER and)*
 *   and       := not (UND not)*
 *   not       := NICHT not | ( cond ) | sensor
 *   sensor    := FREI (VORN|LINKS|RECHTS) | ETWAS AUF [DEM] BODEN | ETWAS IN [DER] TASCHE
 *              | TASCHE LEER | WAND VORN | KISTE VORN | ZIEL ERREICHT
 *              | BLICK NACH (NORDEN|OSTEN|SUEDEN|WESTEN)
 */

const SIMPLE_COMMANDS: Record<string, CommandName> = {
  VOR: 'VOR',
  ZURUECK: 'ZURUECK',
  LINKS: 'LINKS',
  RECHTS: 'RECHTS',
  NIMM: 'NIMM',
  BAUE: 'BAUE',
  ABBAU: 'ABBAU',
  ABBAUEN: 'ABBAU',
  JUBEL: 'JUBEL',
  JUBLE: 'JUBEL',
  STOP: 'STOP',
  STOPP: 'STOP',
};

/** Words that start a condition: used for the "this is a question, not a command" hint. */
const SENSOR_STARTS = new Set(['FREI', 'ETWAS', 'TASCHE', 'WAND', 'KISTE', 'ZIEL', 'BLICK', 'NICHT']);

const STRUCTURE = ['WENN', 'DANN', 'SONST', 'SOLANGE', 'MACHE', 'WIEDERHOLE', 'MAL', 'IMMER', 'ENDE', 'ANWEISUNG', 'UND', 'ODER'];

/** All reserved words; procedures may not use them as names. */
export const KEYWORDS = new Set([
  ...Object.keys(SIMPLE_COMMANDS),
  'LEGE',
  'AB',
  ...SENSOR_STARTS,
  ...STRUCTURE,
  'VORN',
  'AUF',
  'DEM',
  'BODEN',
  'IN',
  'DER',
  'LEER',
  'ERREICHT',
  'NACH',
  'NORDEN',
  'OSTEN',
  'SUEDEN',
  'WESTEN',
]);

/** Words offered as "Meintest du …?" for statements. */
const STATEMENT_WORDS = [...Object.keys(SIMPLE_COMMANDS), 'LEGE AB', 'WENN', 'SOLANGE', 'WIEDERHOLE', 'ANWEISUNG'];

export function join(a: Span, b: Span): Span {
  return { from: a.from, to: b.to, line: a.line, col: a.col };
}

/** How a block opener is shown in messages. */
const OPENER_NAME: Record<string, string> = {
  WENN: 'WENN',
  SOLANGE: 'SOLANGE',
  WIEDERHOLE: 'WIEDERHOLE',
  ANWEISUNG: 'die ANWEISUNG',
};

class Parser {
  private pos = 0;
  private readonly calls: { name: string; span: Span }[] = [];
  private readonly procedures = new Map<string, Procedure>();

  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.pos++;
    return t;
  }

  private isWord(norm: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.kind === 'word' && t.norm === norm;
  }

  /** Consume the given word or fail with `message`. */
  private expect(norm: string, message: string): Token {
    if (!this.isWord(norm)) throw new LangError(message, this.where());
    return this.next();
  }

  /** Span of the current token; at the end of the text, the span of the last real token. */
  private where(): Span {
    const t = this.peek();
    if (t.kind === 'eof' && this.pos > 0) return this.tokens[this.pos - 1].span;
    return t.span;
  }

  private describe(t: Token): string {
    return t.kind === 'eof' ? 'das Ende des Programms' : `„${t.text}“`;
  }

  parseProgram(): Program {
    const main: Stmt[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.isWord('ANWEISUNG')) this.parseProcedure();
      else main.push(this.parseStmt());
    }
    this.checkCalls();
    return { procedures: this.procedures, main };
  }

  private parseProcedure(): void {
    const kw = this.next();
    const nameTok = this.peek();
    if (nameTok.kind !== 'word')
      throw new LangError('Nach ANWEISUNG kommt der Name der neuen Anweisung, z. B. ANWEISUNG UMDREHEN.', this.where());
    if (KEYWORDS.has(nameTok.norm))
      throw new LangError(`„${nameTok.text}“ ist schon ein Wort der Roboter-Sprache. Wähle einen anderen Namen.`, nameTok.span);
    if (this.procedures.has(nameTok.norm))
      throw new LangError(
        `Die Anweisung „${nameTok.text}“ gibt es schon (Zeile ${this.procedures.get(nameTok.norm)!.span.line}).`,
        nameTok.span,
      );
    this.next();
    const body = this.parseBlock(['ENDE'], kw);
    const end = this.next();
    this.procedures.set(nameTok.norm, { name: nameTok.norm, display: nameTok.text, body, span: join(kw.span, end.span) });
  }

  /** Statements until one of `terminators` (not consumed). Fails at the end of text with a hint at the opener. */
  private parseBlock(terminators: string[], opener: Token): Stmt[] {
    const stmts: Stmt[] = [];
    for (;;) {
      const t = this.peek();
      if (t.kind === 'eof')
        throw new LangError(`Zu ${OPENER_NAME[opener.norm] ?? opener.text} in Zeile ${opener.span.line} fehlt das ENDE.`, opener.span);
      if (t.kind === 'word' && terminators.includes(t.norm)) return stmts;
      if (t.kind === 'word' && t.norm === 'ANWEISUNG')
        throw new LangError('Eine ANWEISUNG darf nur ganz außen stehen, nicht innerhalb von WENN, SOLANGE oder WIEDERHOLE.', t.span);
      stmts.push(this.parseStmt());
    }
  }

  private parseStmt(): Stmt {
    const t = this.peek();
    if (t.kind === 'num') throw new LangError(`Was soll die Zahl ${t.text} hier? Meintest du WIEDERHOLE ${t.text} MAL?`, t.span);
    if (t.kind === 'lparen' || t.kind === 'rparen') throw new LangError('Klammern gibt es nur in Bedingungen.', t.span);
    if (t.kind !== 'word') throw new LangError('Hier erwarte ich eine Anweisung.', this.where());

    switch (t.norm) {
      case 'WENN':
        return this.parseIf();
      case 'SOLANGE':
        return this.parseWhile();
      case 'WIEDERHOLE':
        return this.parseRepeat();
      case 'LEGE': {
        this.next();
        const ab = this.expect('AB', 'Meintest du LEGE AB?');
        return { type: 'command', name: 'LEGE AB', span: join(t.span, ab.span) };
      }
      case 'ENDE':
        throw new LangError('Dieses ENDE gehört zu nichts. Vielleicht ist es eins zu viel?', t.span);
      case 'SONST':
        throw new LangError('SONST gibt es nur innerhalb von WENN … DANN … ENDE (und nur einmal).', t.span);
    }
    if (t.norm in SIMPLE_COMMANDS) {
      this.next();
      return { type: 'command', name: SIMPLE_COMMANDS[t.norm], span: t.span };
    }
    if (SENSOR_STARTS.has(t.norm))
      throw new LangError(`„${t.text}“ ist eine Frage (Bedingung). Sie gehört hinter WENN oder SOLANGE.`, t.span);
    if (KEYWORDS.has(t.norm)) throw new LangError(`„${t.text}“ steht hier an der falschen Stelle.`, t.span);

    // A user-defined procedure; checked after parsing so it may be defined further down.
    this.next();
    this.calls.push({ name: t.norm, span: t.span });
    return { type: 'call', name: t.norm, span: t.span };
  }

  private parseIf(): Stmt {
    const kw = this.next();
    const cond = this.parseCond(kw);
    this.expect('DANN', `Nach der Bedingung von WENN fehlt DANN (statt ${this.describe(this.peek())}).`);
    const then = this.parseBlock(['SONST', 'ENDE'], kw);
    let otherwise: Stmt[] | null = null;
    if (this.isWord('SONST')) {
      this.next();
      otherwise = this.parseBlock(['ENDE'], kw);
    }
    const end = this.next();
    return { type: 'if', cond, then, else: otherwise, span: join(kw.span, end.span) };
  }

  private parseWhile(): Stmt {
    const kw = this.next();
    const cond = this.parseCond(kw);
    this.expect('MACHE', `Nach der Bedingung von SOLANGE fehlt MACHE (statt ${this.describe(this.peek())}).`);
    const body = this.parseBlock(['ENDE'], kw);
    const end = this.next();
    return { type: 'while', cond, body, span: join(kw.span, end.span) };
  }

  private parseRepeat(): Stmt {
    const kw = this.next();
    const t = this.peek();
    if (t.kind === 'word' && t.norm === 'IMMER') {
      this.next();
      const body = this.parseBlock(['ENDE'], kw);
      const end = this.next();
      return { type: 'forever', body, span: join(kw.span, end.span) };
    }
    if (t.kind !== 'num')
      throw new LangError('Nach WIEDERHOLE kommt eine Zahl (z. B. WIEDERHOLE 3 MAL) oder IMMER.', this.where());
    this.next();
    const count = Number(t.text);
    if (count > 1000) throw new LangError(`${t.text} Mal ist mir zu viel. Höchstens 1000 Mal, bitte.`, t.span);
    this.expect('MAL', `Nach WIEDERHOLE ${t.text} fehlt das Wort MAL.`);
    const body = this.parseBlock(['ENDE'], kw);
    const end = this.next();
    return { type: 'repeat', count, body, span: join(kw.span, end.span) };
  }

  // ---- Conditions ----

  private parseCond(opener: Token): Cond {
    let left = this.parseAnd(opener);
    while (this.isWord('ODER')) {
      this.next();
      const right = this.parseAnd(opener);
      left = { type: 'or', left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseAnd(opener: Token): Cond {
    let left = this.parseNot(opener);
    while (this.isWord('UND')) {
      this.next();
      const right = this.parseNot(opener);
      left = { type: 'and', left, right, span: join(left.span, right.span) };
    }
    return left;
  }

  private parseNot(opener: Token): Cond {
    const t = this.peek();
    if (t.kind === 'word' && t.norm === 'NICHT') {
      this.next();
      const arg = this.parseNot(opener);
      return { type: 'not', arg, span: join(t.span, arg.span) };
    }
    if (t.kind === 'lparen') {
      this.next();
      const inner = this.parseCond(opener);
      if (this.peek().kind !== 'rparen') throw new LangError('Hier fehlt eine schließende Klammer „)“.', this.where());
      const close = this.next();
      return { ...inner, span: join(t.span, close.span) };
    }
    return this.parseSensor(opener);
  }

  private parseSensor(opener: Token): Cond {
    const t = this.peek();
    const fail = (): never => {
      throw new LangError(
        `Nach ${opener.norm} erwarte ich eine Bedingung wie FREI VORN oder ETWAS AUF BODEN, nicht ${this.describe(t)}.`,
        t.kind === 'eof' ? this.where() : t.span,
      );
    };
    if (t.kind !== 'word') return fail();
    const sensor = (name: SensorName, last: Token): Cond => ({ type: 'sensor', name, span: join(t.span, last.span) });
    const oneOf = (options: string[], message: string): Token => {
      const n = this.peek();
      if (n.kind !== 'word' || !options.includes(n.norm)) throw new LangError(message, this.where());
      return this.next();
    };

    switch (t.norm) {
      case 'FREI': {
        this.next();
        const d = oneOf(['VORN', 'LINKS', 'RECHTS'], 'Nach FREI kommt VORN, LINKS oder RECHTS.');
        return sensor(`FREI ${d.norm}` as SensorName, d);
      }
      case 'ETWAS': {
        this.next();
        const w = oneOf(['AUF', 'IN'], 'Meintest du ETWAS AUF BODEN oder ETWAS IN TASCHE?');
        if (w.norm === 'AUF') {
          if (this.isWord('DEM')) this.next();
          return sensor('ETWAS AUF BODEN', this.expect('BODEN', 'Meintest du ETWAS AUF BODEN?'));
        }
        if (this.isWord('DER')) this.next();
        return sensor('ETWAS IN TASCHE', this.expect('TASCHE', 'Meintest du ETWAS IN TASCHE?'));
      }
      case 'TASCHE':
        this.next();
        return sensor('TASCHE LEER', this.expect('LEER', 'Meintest du TASCHE LEER?'));
      case 'WAND':
        this.next();
        return sensor('WAND VORN', this.expect('VORN', 'Meintest du WAND VORN?'));
      case 'KISTE':
        this.next();
        return sensor('KISTE VORN', this.expect('VORN', 'Meintest du KISTE VORN?'));
      case 'ZIEL':
        this.next();
        return sensor('ZIEL ERREICHT', this.expect('ERREICHT', 'Meintest du ZIEL ERREICHT?'));
      case 'BLICK': {
        this.next();
        this.expect('NACH', 'Meintest du BLICK NACH NORDEN (oder OSTEN, SÜDEN, WESTEN)?');
        const d = oneOf(['NORDEN', 'OSTEN', 'SUEDEN', 'WESTEN'], 'Nach BLICK NACH kommt NORDEN, OSTEN, SÜDEN oder WESTEN.');
        return sensor(`BLICK NACH ${d.norm}` as SensorName, d);
      }
    }
    return fail();
  }

  private checkCalls(): void {
    for (const c of this.calls) {
      if (this.procedures.has(c.name)) continue;
      const tok = this.tokens.find((t) => t.span.from === c.span.from)!;
      const options = [...STATEMENT_WORDS, ...[...this.procedures.values()].map((p) => p.name)];
      const hint = suggest(c.name, options);
      const display = hint ? (this.procedures.get(hint)?.display ?? hint) : null;
      throw new LangError(
        `Das Wort „${tok.text}“ kenne ich nicht.${display ? ` Meintest du ${display}?` : ' Mit ANWEISUNG kannst du es mir beibringen.'}`,
        c.span,
      );
    }
  }
}

export function parse(src: string): Program {
  return new Parser(lex(src)).parseProgram();
}
