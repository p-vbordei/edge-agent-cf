export interface RunResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

type TokenType = 'num' | 'str' | 'ident' | 'op';

interface Token {
  t: TokenType;
  v: string;
}

const FORBIDDEN_KEYS = new Set(['constructor', '__proto__', 'prototype', 'then']);

function isCallable(value: unknown): value is { fn: (...args: unknown[]) => unknown; thisArg: unknown } {
  return typeof value === 'object' && value !== null && 'fn' in value && 'thisArg' in value;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      if (i >= n) throw new Error('unterminated block comment');
      i += 2;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let raw = '';
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        raw = source.slice(i, i + 2);
        i += 2;
        while (i < n && /[0-9a-fA-F]/.test(source[i])) {
          raw += source[i];
          i += 1;
        }
      } else {
        while (i < n && /[0-9.eE]/.test(source[i])) {
          if ((source[i] === 'e' || source[i] === 'E') && (source[i + 1] === '+' || source[i + 1] === '-')) {
            raw += source[i] + source[i + 1];
            i += 2;
            continue;
          }
          raw += source[i];
          i += 1;
        }
      }
      if (Number.isNaN(Number(raw))) throw new Error(`invalid number "${raw}"`);
      tokens.push({ t: 'num', v: raw });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let raw = '';
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') {
          const next = source[i + 1];
          if (next === 'n') raw += '\n';
          else if (next === 't') raw += '\t';
          else if (next === 'r') raw += '\r';
          else if (next === '\\') raw += '\\';
          else if (next === quote) raw += quote;
          else raw += next ?? source[i];
          i += 2;
          continue;
        }
        raw += source[i];
        i += 1;
      }
      if (i >= n) throw new Error('unterminated string');
      i += 1;
      tokens.push({ t: 'str', v: raw });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let raw = '';
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) {
        raw += source[i];
        i += 1;
      }
      tokens.push({ t: 'ident', v: raw });
      continue;
    }
    const three = source.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '>>>') {
      tokens.push({ t: 'op', v: three });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<=' || two === '>='
      || two === '&&' || two === '||' || two === '??' || two === '**'
      || two === '<<' || two === '>>') {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>!&|^~?()[]{}.,:;='.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i += 1;
      continue;
    }
    throw new Error(`unexpected character "${ch}"`);
  }
  return tokens;
}

class Parser {
  private pos = 0;
  private readonly tokens: Token[];
  private readonly env: Record<string, unknown>;

  constructor(tokens: Token[], env: Record<string, unknown>) {
    this.tokens = tokens;
    this.env = env;
  }

  parse(): unknown {
    let value: unknown;
    let hasExpression = false;
    for (;;) {
      while (this.peek()?.v === ';') this.pos += 1;
      if (this.pos >= this.tokens.length) break;
      if (this.peek()?.t === 'ident' && this.peek()?.v === 'return') {
        this.pos += 1;
      }
      while (this.peek()?.v === ';') this.pos += 1;
      if (this.pos >= this.tokens.length) break;
      value = this.parseExpression();
      hasExpression = true;
      while (this.peek()?.v === ';') this.pos += 1;
      if (this.pos >= this.tokens.length) break;
    }
    if (!hasExpression) throw new Error('expected an expression');
    return value;
  }

  private peek(): Token | null {
    return this.tokens[this.pos] ?? null;
  }

  private eat(): Token | null {
    return this.tokens[this.pos++] ?? null;
  }

  private matchOp(v: string): boolean {
    const current = this.peek();
    if (current && current.t === 'op' && current.v === v) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  private expectOp(v: string): void {
    if (!this.matchOp(v)) throw new Error(`expected "${v}"`);
  }

  private parseExpression(): unknown {
    let value = this.parseBinary(0);
    if (this.matchOp('?')) {
      const consequent = this.parseExpression();
      this.expectOp(':');
      const alternate = this.parseExpression();
      return Boolean(this.deref(value)) ? consequent : alternate;
    }
    return value;
  }

  private prec(op: string): number {
    switch (op) {
      case '||': return 1;
      case '??': return 2;
      case '&&': return 3;
      case '|': return 4;
      case '^': return 5;
      case '&': return 6;
      case '==': case '===': case '!=': case '!==': return 7;
      case '<': case '<=': case '>': case '>=': return 8;
      case '<<': case '>>': case '>>>': return 9;
      case '+': case '-': return 10;
      case '*': case '/': case '%': return 11;
      case '**': return 12;
      default: return -1;
    }
  }

  private parseBinary(minPrec: number): unknown {
    let left = this.parseUnary();
    for (;;) {
      const op = this.peek();
      if (!op || op.t !== 'op') break;
      const p = this.prec(op.v);
      if (p < minPrec) break;
      this.pos += 1;
      const rightAssoc = op.v === '**' || op.v === '??';
      const right = this.parseBinary(p + (rightAssoc ? 0 : 1));
      const a = this.deref(left);
      const b = this.deref(right);
      switch (op.v) {
        case '+': left = (a as number) + (b as number); break;
        case '-': left = (a as number) - (b as number); break;
        case '*': left = (a as number) * (b as number); break;
        case '/': left = (a as number) / (b as number); break;
        case '%': left = (a as number) % (b as number); break;
        case '<<': left = (a as number) << (b as number); break;
        case '>>': left = (a as number) >> (b as number); break;
        case '>>>': left = (a as number) >>> (b as number); break;
        case '**': left = Math.pow(a as number, b as number); break;
        case '==': left = a == b; break;
        case '===': left = a === b; break;
        case '!=': left = a != b; break;
        case '!==': left = a !== b; break;
        case '<': left = (a as number) < (b as number); break;
        case '<=': left = (a as number) <= (b as number); break;
        case '>': left = (a as number) > (b as number); break;
        case '>=': left = (a as number) >= (b as number); break;
        case '&&': left = a ? b : a; break;
        case '||': left = a ? a : b; break;
        case '??': left = a === null || a === undefined ? b : a; break;
        case '&': left = (a as number) & (b as number); break;
        case '|': left = (a as number) | (b as number); break;
        case '^': left = (a as number) ^ (b as number); break;
        default: throw new Error(`unsupported operator "${op.v}"`);
      }
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.matchOp('-')) return -(this.deref(this.parseUnary()) as number);
    if (this.matchOp('+')) return +(this.deref(this.parseUnary()) as number);
    if (this.matchOp('!')) return !this.deref(this.parseUnary());
    if (this.matchOp('~')) return ~(this.deref(this.parseUnary()) as number);
    if (this.peek()?.t === 'ident' && this.peek()?.v === 'typeof') {
      this.pos += 1;
      const val = this.deref(this.parseUnary());
      return typeof val;
    }
    return this.parsePostfix();
  }

  private parsePostfix(): unknown {
    let value = this.parsePrimary();
    for (;;) {
      const next = this.peek();
      if (!next || next.t !== 'op') break;
      if (next.v === '.') {
        this.pos += 1;
        const name = this.eat();
        if (!name || name.t !== 'ident') throw new Error('expected property name after "."');
        value = this.member(value, name.v);
      } else if (next.v === '[') {
        this.pos += 1;
        const key = this.deref(this.parseExpression());
        this.expectOp(']');
        if (typeof key !== 'string' && typeof key !== 'number') throw new Error('property key must be a string or number');
        value = this.member(value, key);
      } else if (next.v === '(') {
        this.pos += 1;
        const args: unknown[] = [];
        if (!this.matchOp(')')) {
          for (;;) {
            args.push(this.parseExpression());
            if (this.matchOp(')')) break;
            this.expectOp(',');
          }
        }
        value = this.apply(value, args);
      } else {
        break;
      }
    }
    return value;
  }

  private parsePrimary(): unknown {
    const token = this.eat();
    if (!token) throw new Error('unexpected end of expression');
    if (token.t === 'num') return Number(token.v);
    if (token.t === 'str') return token.v;
    if (token.t === 'ident') {
      if (token.v === 'true') return true;
      if (token.v === 'false') return false;
      if (token.v === 'null') return null;
      if (token.v === 'undefined') return undefined;
      if (token.v === 'input') return this.env.input;
      if (token.v === 'Math') return Math;
      if (token.v === 'JSON') return JSON;
      if (token.v === 'Number') return Number;
      if (token.v === 'String') return String;
      if (token.v === 'Boolean') return Boolean;
      if (token.v === 'Array') return Array;
      if (token.v === 'Object') return Object;
      throw new Error(`unknown identifier "${token.v}"`);
    }
    if (token.v === '(') {
      const value = this.parseExpression();
      this.expectOp(')');
      return value;
    }
    if (token.v === '[') {
      const items: unknown[] = [];
      if (!this.matchOp(']')) {
        for (;;) {
          items.push(this.deref(this.parseExpression()));
          if (this.matchOp(']')) break;
          this.expectOp(',');
          if (this.matchOp(']')) break;
        }
      }
      return items;
    }
    if (token.v === '{') {
      const obj: Record<string, unknown> = {};
      if (!this.matchOp('}')) {
        for (;;) {
          const keyToken = this.eat();
          if (!keyToken) throw new Error('unexpected end of object literal');
          let key: string;
          if (keyToken.t === 'ident' || keyToken.t === 'str' || keyToken.t === 'num') {
            key = keyToken.v;
          } else {
            throw new Error(`invalid object key "${keyToken.v}"`);
          }
          if (FORBIDDEN_KEYS.has(key)) {
            throw new Error(`property "${key}" is not allowed`);
          }
          if (this.matchOp(':')) {
            obj[key] = this.deref(this.parseExpression());
          } else if (keyToken.t === 'ident') {
            if (key === 'input') {
              obj[key] = this.env.input;
            } else if (key === 'true') {
              obj[key] = true;
            } else if (key === 'false') {
              obj[key] = false;
            } else if (key === 'null') {
              obj[key] = null;
            } else if (key === 'undefined') {
              obj[key] = undefined;
            } else {
              throw new Error(`unknown identifier "${key}"`);
            }
          } else {
            throw new Error(`expected ":" after property "${key}"`);
          }
          if (this.matchOp('}')) break;
          this.expectOp(',');
          if (this.matchOp('}')) break;
        }
      }
      return obj;
    }
    throw new Error(`unexpected token "${token.v}"`);
  }

  private member(base: unknown, key: string | number): unknown {
    if (typeof key === 'string' && FORBIDDEN_KEYS.has(key)) {
      throw new Error(`property "${key}" is not allowed`);
    }
    if (base === null || base === undefined) throw new Error('cannot read a property of null/undefined');
    const boxed = typeof base === 'object' || typeof base === 'function' ? base : Object(base);
    const value = (boxed as Record<string | number, unknown>)[key];
    if (typeof value === 'function') {
      return { fn: value as (...args: unknown[]) => unknown, thisArg: boxed };
    }
    return value;
  }

  private apply(callee: unknown, args: unknown[]): unknown {
    if (isCallable(callee)) {
      return callee.fn.apply(callee.thisArg, args.map(arg => this.deref(arg)));
    }
    if (typeof callee === 'function') {
      return (callee as (...args: unknown[]) => unknown)(...args.map(arg => this.deref(arg)));
    }
    throw new Error('called value is not a function');
  }

  private deref(value: unknown): unknown {
    return isCallable(value) ? value.fn : value;
  }
}

export function runRestricted(code: string, input: Record<string, unknown>): RunResult {
  try {
    const tokens = tokenize(code);
    const parser = new Parser(tokens, { input });
    const value = parser.parse();
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
