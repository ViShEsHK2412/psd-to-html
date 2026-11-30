/**
 * Number-field math (Figma behaviour): "100/2", "(4+6)*3", "-12.5". A leading operator makes the
 * expression relative to the current value: "+10", "*2", "/4", "-5" (when a current value exists;
 * "-5" alone is still the number −5 unless `relative` is forced).
 * Returns a function of the current value, or undefined when the text is not a valid expression.
 */
export function parseExpression(text: string): ((current: number) => number) | undefined {
  const src = text.trim().replace(/,/g, '.').replace(/\s+/g, '').replace(/(px|%|°|deg|em)$/i, '');
  if (!src) return undefined;
  const relative = /^[+*/×÷]/.test(src);
  const body = relative ? src.replace(/^×/, '*').replace(/^÷/, '/') : src;
  try {
    if (relative) {
      const op = body[0]!;
      const n = evaluate(body.slice(1));
      if (n === undefined) return undefined;
      return (v) => (op === '+' ? v + n : op === '*' ? v * n : n === 0 ? v : v / n);
    }
    const n = evaluate(body);
    return n === undefined ? undefined : () => n;
  } catch {
    return undefined;
  }
}

/** Safe recursive-descent evaluator for + − × ÷ and parentheses (no eval). */
function evaluate(expr: string): number | undefined {
  let i = 0;
  const s = expr.replace(/×/g, '*').replace(/÷/g, '/');
  const peek = () => s[i];
  const number = (): number => {
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number => {
    if (peek() === '-') {
      i++;
      return -factor();
    }
    if (peek() === '+') {
      i++;
      return factor();
    }
    if (peek() === '(') {
      i++;
      const v = sum();
      if (peek() !== ')') throw new Error(')');
      i++;
      return v;
    }
    return number();
  };
  const product = (): number => {
    let v = factor();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const r = factor();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = sum();
  if (i !== s.length || !Number.isFinite(v)) return undefined;
  return v;
}
