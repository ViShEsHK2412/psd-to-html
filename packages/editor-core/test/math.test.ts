import { describe, expect, it } from 'vitest';
import { parseExpression } from '../src/index.ts';

const ev = (s: string, current = 10) => parseExpression(s)?.(current);

describe('number-field math', () => {
  it('evaluates absolute expressions', () => {
    expect(ev('100/2')).toBe(50);
    expect(ev('(4+6)*3')).toBe(30);
    expect(ev('2+3*4')).toBe(14);
    expect(ev('-12.5')).toBe(-12.5);
    expect(ev('1e3')).toBe(1000);
    expect(ev(' 24 px')).toBe(24);
    expect(ev('50%')).toBe(50);
    expect(ev('3,5')).toBe(3.5);
    expect(ev('--4')).toBe(4);
  });
  it('applies relative expressions to the current value', () => {
    expect(ev('+10', 5)).toBe(15);
    expect(ev('*2', 7)).toBe(14);
    expect(ev('/4', 8)).toBe(2);
    expect(ev('×3', 2)).toBe(6);
    expect(ev('/0', 8)).toBe(8); // division by zero leaves the value
    expect(ev('+(2*3)', 1)).toBe(7);
  });
  it('rejects anything that is not arithmetic (no eval)', () => {
    for (const s of ['', 'abc', '1+', '(1', '1)', 'alert(1)', '2**3', '1/0', 'Infinity', '1..2']) expect(parseExpression(s)?.(1), s).toBeUndefined();
  });
});
