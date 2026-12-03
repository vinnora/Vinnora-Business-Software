/**
 * Formula language (Excel-like) used by formula fields, validation rules, workflow criteria and
 * default values. Parsed to an AST and interpreted — never `eval`.
 *
 *   Literals    12.5   "text" or 'text'   TRUE  FALSE  NULL
 *   Fields      amount   customer.name (via resolver)   $Org.State   $User.Name
 *   Operators   + - * / ^   & (join text)   = == != <>  < <= > >=   && ||  !
 *   Dates       "YYYY-MM-DD" values; date ± number = days; date - date = days between
 */

export type Value = number | string | boolean | null | string[];

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'null' }
  | { k: 'ref'; name: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

export class FormulaError extends Error {}

/* ------------------------------------------------------------------ */
/* Tokenizer + parser                                                  */
/* ------------------------------------------------------------------ */

type Tok = { t: 'num' | 'str' | 'id' | 'op' | '(' | ')' | ','; v: string; pos: number };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^[0-9]*\.?[0-9]+(e[+-]?[0-9]+)?/i.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) {
          const n = src[j + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new FormulaError(`Text starting at position ${i + 1} is missing its closing quote`);
      out.push({ t: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$.]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>', '==', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/^&=<>!'.includes(c)) {
      out.push({ t: 'op', v: c, pos: i });
      i++;
      continue;
    }
    if (c === '(' || c === ')' || c === ',') {
      out.push({ t: c, v: c, pos: i });
      i++;
      continue;
    }
    throw new FormulaError(`Unexpected character "${c}" at position ${i + 1}`);
  }
  return out;
}

const BIN_PREC: Record<string, number> = { '||': 1, '&&': 2, '=': 3, '==': 3, '!=': 3, '<>': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '&': 5, '+': 6, '-': 6, '*': 7, '/': 7, '^': 8 };

export function parseFormula(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const expect = (t: Tok['t']) => {
    const tok = toks[p];
    if (!tok || tok.t !== t) throw new FormulaError(tok ? `Expected "${t}" near "${tok.v}" (position ${tok.pos + 1})` : `Expected "${t}" at the end`);
    p++;
    return tok;
  };

  const primary = (): Node => {
    const tok = toks[p++];
    if (!tok) throw new FormulaError('The formula ends too early');
    if (tok.t === 'num') return { k: 'num', v: Number(tok.v) };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === '(') {
      const e = expr(0);
      expect(')');
      return e;
    }
    if (tok.t === 'op' && (tok.v === '-' || tok.v === '+' || tok.v === '!')) return { k: 'un', op: tok.v, a: unary() };
    if (tok.t === 'id') {
      const up = tok.v.toUpperCase();
      if (up === 'TRUE') return { k: 'bool', v: true };
      if (up === 'FALSE') return { k: 'bool', v: false };
      if (up === 'NULL') return { k: 'null' };
      if (peek()?.t === '(') {
        p++;
        const args: Node[] = [];
        if (peek()?.t !== ')') {
          do args.push(expr(0));
          while (peek()?.t === ',' && p++);
        }
        expect(')');
        return { k: 'call', fn: up, args };
      }
      return { k: 'ref', name: tok.v };
    }
    throw new FormulaError(`Unexpected "${tok.v}" at position ${tok.pos + 1}`);
  };
  const unary = (): Node => {
    const tok = peek();
    if (tok?.t === 'op' && (tok.v === '-' || tok.v === '+' || tok.v === '!')) {
      p++;
      return { k: 'un', op: tok.v, a: unary() };
    }
    return primary();
  };
  const expr = (minPrec: number): Node => {
    let left = unary();
    for (;;) {
      const tok = peek();
      if (!tok || tok.t !== 'op' || !(tok.v in BIN_PREC)) break;
      const prec = BIN_PREC[tok.v];
      if (prec < minPrec) break;
      p++;
      const right = expr(tok.v === '^' ? prec : prec + 1);
      left = { k: 'bin', op: tok.v, a: left, b: right };
    }
    return left;
  };

  if (!toks.length) throw new FormulaError('The formula is empty');
  const node = expr(0);
  if (p < toks.length) throw new FormulaError(`Unexpected "${toks[p].v}" at position ${toks[p].pos + 1}`);
  return node;
}

/** Field names a formula refers to (for dependency checks and the editor). */
export function referencedFields(node: Node, out = new Set<string>()): Set<string> {
  if (node.k === 'ref') out.add(node.name);
  else if (node.k === 'un') referencedFields(node.a, out);
  else if (node.k === 'bin') {
    referencedFields(node.a, out);
    referencedFields(node.b, out);
  } else if (node.k === 'call') node.args.forEach((a) => referencedFields(a, out));
  return out;
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export interface FormulaContext {
  /** Value of a field (or $Org.x / $User.x global) by name. */
  get(name: string): Value | undefined;
  /** Previous value, for ISCHANGED / PRIORVALUE in validation rules and workflows. */
  prior?(name: string): Value | undefined;
  isNew?: boolean;
  now?: Date;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: Value | undefined): v is string => typeof v === 'string' && DATE_RE.test(v);
const isBlankV = (v: Value | undefined) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function num(v: Value | undefined): number {
  if (isBlankV(v)) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
const str = (v: Value | undefined) => (isBlankV(v) ? '' : Array.isArray(v) ? v.join(';') : String(v));
const bool = (v: Value | undefined) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? v.toLowerCase() === 'true' : false);

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const fromDate = (d: Date) => d.toISOString().slice(0, 10);
const istToday = (now: Date) => fromDate(new Date(now.getTime() + 5.5 * 3600 * 1000));

function addDays(s: string, n: number) {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + Math.trunc(n));
  return fromDate(d);
}
function addMonths(s: string, n: number) {
  const d = toDate(s);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + Math.trunc(n));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return fromDate(d);
}

function eq(a: Value | undefined, b: Value | undefined) {
  if (isBlankV(a) && isBlankV(b)) return true;
  if (typeof a === 'number' || typeof b === 'number') return num(a) === num(b);
  if (typeof a === 'boolean' || typeof b === 'boolean') return bool(a) === bool(b);
  return str(a) === str(b);
}
function cmp(a: Value | undefined, b: Value | undefined) {
  if (typeof a === 'string' && typeof b === 'string' && !(Number.isFinite(Number(a)) && Number.isFinite(Number(b)))) return a < b ? -1 : a > b ? 1 : 0;
  return num(a) - num(b);
}

export function evaluate(node: Node, ctx: FormulaContext): Value {
  const now = ctx.now || new Date();
  const ev = (n: Node): Value => evaluate(n, ctx);
  switch (node.k) {
    case 'num':
      return node.v;
    case 'str':
      return node.v;
    case 'bool':
      return node.v;
    case 'null':
      return null;
    case 'ref': {
      const v = ctx.get(node.name);
      return v === undefined ? null : v;
    }
    case 'un': {
      const a = ev(node.a);
      if (node.op === '!') return !bool(a);
      return node.op === '-' ? -num(a) : num(a);
    }
    case 'bin': {
      if (node.op === '&&') return bool(ev(node.a)) && bool(ev(node.b));
      if (node.op === '||') return bool(ev(node.a)) || bool(ev(node.b));
      const a = ev(node.a);
      const b = ev(node.b);
      switch (node.op) {
        case '+':
          if (isDate(a) && !isDate(b)) return addDays(a, num(b));
          if (isDate(b) && !isDate(a)) return addDays(b, num(a));
          return num(a) + num(b);
        case '-':
          if (isDate(a) && isDate(b)) return Math.round((toDate(a).getTime() - toDate(b).getTime()) / 86400000);
          if (isDate(a)) return addDays(a, -num(b));
          return num(a) - num(b);
        case '*':
          return num(a) * num(b);
        case '/':
          if (num(b) === 0) return null;
          return num(a) / num(b);
        case '^':
          return num(a) ** num(b);
        case '&':
          return str(a) + str(b);
        case '=':
        case '==':
          return eq(a, b);
        case '!=':
        case '<>':
          return !eq(a, b);
        case '<':
          return cmp(a, b) < 0;
        case '<=':
          return cmp(a, b) <= 0;
        case '>':
          return cmp(a, b) > 0;
        case '>=':
          return cmp(a, b) >= 0;
      }
      throw new FormulaError(`Unknown operator ${node.op}`);
    }
    case 'call':
      return callFn(node.fn, node.args, ctx, ev, now);
  }
}

function arity(fn: string, args: Node[], min: number, max = min) {
  if (args.length < min || args.length > max) {
    throw new FormulaError(`${fn} needs ${min === max ? min : `${min}–${max === Infinity ? 'any number of' : max}`} argument${max === 1 ? '' : 's'}`);
  }
}

function callFn(fn: string, args: Node[], ctx: FormulaContext, ev: (n: Node) => Value, now: Date): Value {
  const A = (i: number) => ev(args[i]);
  switch (fn) {
    /* Logic */
    case 'IF':
      arity(fn, args, 2, 3);
      return bool(A(0)) ? A(1) : args[2] ? A(2) : null;
    case 'AND':
      return args.every((a) => bool(ev(a)));
    case 'OR':
      return args.some((a) => bool(ev(a)));
    case 'NOT':
      arity(fn, args, 1);
      return !bool(A(0));
    case 'CASE': {
      if (args.length < 3) throw new FormulaError('CASE needs a value, then value/result pairs, then a default');
      const v = A(0);
      for (let i = 1; i + 1 < args.length; i += 2) if (eq(v, ev(args[i]))) return ev(args[i + 1]);
      return args.length % 2 === 0 ? A(args.length - 1) : null;
    }
    case 'ISBLANK':
    case 'ISNULL':
      arity(fn, args, 1);
      return isBlankV(A(0));
    case 'BLANKVALUE':
    case 'NULLVALUE': {
      arity(fn, args, 2);
      const v = A(0);
      return isBlankV(v) ? A(1) : v;
    }
    case 'ISNUMBER':
      arity(fn, args, 1);
      return Number.isFinite(Number(A(0))) && !isBlankV(A(0));
    case 'ISPICKVAL':
      arity(fn, args, 2);
      return str(A(0)) === str(A(1));
    case 'INCLUDES': {
      arity(fn, args, 2);
      const v = A(0);
      const list = Array.isArray(v) ? v : str(v).split(';');
      return list.includes(str(A(1)));
    }
    case 'ISNEW':
      return Boolean(ctx.isNew);
    case 'ISCHANGED': {
      arity(fn, args, 1);
      if (ctx.isNew || !ctx.prior || args[0].k !== 'ref') return false;
      return !eq(ctx.prior(args[0].name) ?? null, A(0));
    }
    case 'PRIORVALUE':
      arity(fn, args, 1);
      if (!ctx.prior || args[0].k !== 'ref') return null;
      return ctx.prior(args[0].name) ?? null;

    /* Math */
    case 'ROUND': {
      arity(fn, args, 1, 2);
      const d = args[1] ? num(A(1)) : 0;
      const p = 10 ** d;
      return Math.round((num(A(0)) + Number.EPSILON) * p) / p;
    }
    case 'ABS':
      return Math.abs(num(A(0)));
    case 'CEILING':
      return Math.ceil(num(A(0)));
    case 'FLOOR':
      return Math.floor(num(A(0)));
    case 'SQRT':
      return Math.sqrt(num(A(0)));
    case 'MOD':
      arity(fn, args, 2);
      return num(A(1)) === 0 ? null : num(A(0)) % num(A(1));
    case 'MAX':
      return Math.max(...args.map((a) => num(ev(a))));
    case 'MIN':
      return Math.min(...args.map((a) => num(ev(a))));
    case 'VALUE': {
      arity(fn, args, 1);
      const n = Number(str(A(0)).replace(/[,₹%\s]/g, ''));
      return Number.isFinite(n) ? n : null;
    }

    /* Text */
    case 'TEXT': {
      arity(fn, args, 1);
      const v = A(0);
      return typeof v === 'number' ? String(v) : str(v);
    }
    case 'LEN':
      return str(A(0)).length;
    case 'LEFT':
      return str(A(0)).slice(0, Math.max(0, num(A(1))));
    case 'RIGHT': {
      const s = str(A(0));
      const n = Math.max(0, num(A(1)));
      return n ? s.slice(-n) : '';
    }
    case 'MID':
      arity(fn, args, 3);
      return str(A(0)).substr(Math.max(0, num(A(1)) - 1), Math.max(0, num(A(2))));
    case 'UPPER':
      return str(A(0)).toUpperCase();
    case 'LOWER':
      return str(A(0)).toLowerCase();
    case 'TRIM':
      return str(A(0)).trim();
    case 'CONTAINS':
      arity(fn, args, 2);
      return str(A(0)).includes(str(A(1)));
    case 'BEGINS':
      arity(fn, args, 2);
      return str(A(0)).startsWith(str(A(1)));
    case 'SUBSTITUTE':
      arity(fn, args, 3);
      return str(A(0)).split(str(A(1))).join(str(A(2)));
    case 'REGEX': {
      arity(fn, args, 2);
      const pattern = str(A(1));
      if (pattern.length > 300) throw new FormulaError('REGEX pattern is too long');
      try {
        return new RegExp(`^(?:${pattern})$`).test(str(A(0)));
      } catch {
        throw new FormulaError('REGEX pattern is not valid');
      }
    }
    case 'HYPERLINK':
      return str(A(0));

    /* Dates (IST) */
    case 'TODAY':
      return istToday(now);
    case 'NOW':
      return now.toISOString();
    case 'DATE': {
      arity(fn, args, 3);
      const d = new Date(Date.UTC(num(A(0)), num(A(1)) - 1, num(A(2))));
      return Number.isNaN(d.getTime()) ? null : fromDate(d);
    }
    case 'DATEVALUE': {
      const v = str(A(0));
      if (!v) return null;
      const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v);
      return Number.isNaN(d.getTime()) ? null : fromDate(new Date(d.getTime() + (v.length === 10 ? 0 : 5.5 * 3600 * 1000)));
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
    case 'WEEKDAY': {
      const v = str(A(0));
      if (!v) return null;
      const d = toDate(v.slice(0, 10));
      if (Number.isNaN(d.getTime())) return null;
      return fn === 'YEAR' ? d.getUTCFullYear() : fn === 'MONTH' ? d.getUTCMonth() + 1 : fn === 'DAY' ? d.getUTCDate() : d.getUTCDay() + 1;
    }
    case 'ADDMONTHS': {
      arity(fn, args, 2);
      const v = str(A(0));
      return v ? addMonths(v.slice(0, 10), num(A(1))) : null;
    }
    /** Indian financial year of a date, e.g. "2026-27". */
    case 'FISCALYEAR': {
      const v = str(A(0));
      if (!v) return null;
      const d = toDate(v.slice(0, 10));
      const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
      return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
    }
  }
  throw new FormulaError(`Unknown function ${fn}`);
}

/** Functions listed in the formula editor. */
export const FORMULA_FUNCTIONS: { name: string; syntax: string; group: string; help: string }[] = [
  { name: 'IF', syntax: 'IF(condition, value_if_true, value_if_false)', group: 'Logic', help: 'Returns one value or another.' },
  { name: 'AND', syntax: 'AND(a, b, …)', group: 'Logic', help: 'TRUE when every condition is true.' },
  { name: 'OR', syntax: 'OR(a, b, …)', group: 'Logic', help: 'TRUE when any condition is true.' },
  { name: 'NOT', syntax: 'NOT(condition)', group: 'Logic', help: 'Reverses TRUE and FALSE.' },
  { name: 'CASE', syntax: 'CASE(field, value1, result1, …, default)', group: 'Logic', help: 'Picks a result by matching a value.' },
  { name: 'ISBLANK', syntax: 'ISBLANK(field)', group: 'Logic', help: 'TRUE when the field is empty.' },
  { name: 'BLANKVALUE', syntax: 'BLANKVALUE(field, substitute)', group: 'Logic', help: 'Uses the substitute when the field is empty.' },
  { name: 'ISPICKVAL', syntax: 'ISPICKVAL(dropdown, "Value")', group: 'Logic', help: 'TRUE when a dropdown has that value.' },
  { name: 'INCLUDES', syntax: 'INCLUDES(multiSelect, "Value")', group: 'Logic', help: 'TRUE when a multi-select includes the value.' },
  { name: 'ISNEW', syntax: 'ISNEW()', group: 'Logic', help: 'TRUE while a record is being created.' },
  { name: 'ISCHANGED', syntax: 'ISCHANGED(field)', group: 'Logic', help: 'TRUE when the field changed in this save.' },
  { name: 'PRIORVALUE', syntax: 'PRIORVALUE(field)', group: 'Logic', help: 'The field’s value before this save.' },
  { name: 'ROUND', syntax: 'ROUND(number, decimals)', group: 'Math', help: 'Rounds to the given decimal places.' },
  { name: 'ABS', syntax: 'ABS(number)', group: 'Math', help: 'Absolute value.' },
  { name: 'CEILING', syntax: 'CEILING(number)', group: 'Math', help: 'Rounds up.' },
  { name: 'FLOOR', syntax: 'FLOOR(number)', group: 'Math', help: 'Rounds down.' },
  { name: 'MAX', syntax: 'MAX(a, b, …)', group: 'Math', help: 'Largest value.' },
  { name: 'MIN', syntax: 'MIN(a, b, …)', group: 'Math', help: 'Smallest value.' },
  { name: 'MOD', syntax: 'MOD(number, divisor)', group: 'Math', help: 'Remainder after division.' },
  { name: 'VALUE', syntax: 'VALUE(text)', group: 'Math', help: 'Converts text to a number.' },
  { name: 'TEXT', syntax: 'TEXT(value)', group: 'Text', help: 'Converts a value to text.' },
  { name: 'LEN', syntax: 'LEN(text)', group: 'Text', help: 'Number of characters.' },
  { name: 'LEFT', syntax: 'LEFT(text, n)', group: 'Text', help: 'First n characters.' },
  { name: 'RIGHT', syntax: 'RIGHT(text, n)', group: 'Text', help: 'Last n characters.' },
  { name: 'MID', syntax: 'MID(text, start, n)', group: 'Text', help: 'n characters from position start.' },
  { name: 'UPPER', syntax: 'UPPER(text)', group: 'Text', help: 'Capital letters.' },
  { name: 'LOWER', syntax: 'LOWER(text)', group: 'Text', help: 'Small letters.' },
  { name: 'TRIM', syntax: 'TRIM(text)', group: 'Text', help: 'Removes spaces at the ends.' },
  { name: 'CONTAINS', syntax: 'CONTAINS(text, part)', group: 'Text', help: 'TRUE when text contains part.' },
  { name: 'BEGINS', syntax: 'BEGINS(text, start)', group: 'Text', help: 'TRUE when text starts with start.' },
  { name: 'SUBSTITUTE', syntax: 'SUBSTITUTE(text, old, new)', group: 'Text', help: 'Replaces text.' },
  { name: 'REGEX', syntax: 'REGEX(text, pattern)', group: 'Text', help: 'TRUE when the whole text matches a pattern.' },
  { name: 'TODAY', syntax: 'TODAY()', group: 'Date', help: 'Today’s date (IST).' },
  { name: 'NOW', syntax: 'NOW()', group: 'Date', help: 'Current date and time.' },
  { name: 'DATE', syntax: 'DATE(year, month, day)', group: 'Date', help: 'Builds a date.' },
  { name: 'DATEVALUE', syntax: 'DATEVALUE(dateTime)', group: 'Date', help: 'Date part of a date/time.' },
  { name: 'YEAR', syntax: 'YEAR(date)', group: 'Date', help: 'Year of a date.' },
  { name: 'MONTH', syntax: 'MONTH(date)', group: 'Date', help: 'Month (1–12).' },
  { name: 'DAY', syntax: 'DAY(date)', group: 'Date', help: 'Day of the month.' },
  { name: 'WEEKDAY', syntax: 'WEEKDAY(date)', group: 'Date', help: 'Day of week (1 = Sunday).' },
  { name: 'ADDMONTHS', syntax: 'ADDMONTHS(date, n)', group: 'Date', help: 'Adds n months.' },
  { name: 'FISCALYEAR', syntax: 'FISCALYEAR(date)', group: 'Date', help: 'Indian financial year (April–March), e.g. "2026-27".' },
];

/** Parse with a small cache (formulas are re-evaluated for every record shown). */
const parsed = new Map<string, Node>();
export function compile(src: string): Node {
  let n = parsed.get(src);
  if (!n) {
    n = parseFormula(src);
    if (parsed.size > 2000) parsed.clear();
    parsed.set(src, n);
  }
  return n;
}
