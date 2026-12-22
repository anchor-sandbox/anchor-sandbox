import { describe, expect, it } from 'vitest';
import {
  add,
  cmp,
  dec,
  decimalPlaces,
  div,
  format,
  fromUnits,
  mul,
  rescale,
  sub,
  toUnits,
} from '../src/decimal.ts';

describe('decimal', () => {
  it('parses and formats without floating point', () => {
    expect(format(dec('0.1'))).toBe('0.1');
    expect(format(add(dec('0.1'), dec('0.2')))).toBe('0.3');
    expect(format(dec('-12.3400'))).toBe('-12.34');
    expect(format(dec('5'), 2)).toBe('5.00');
    expect(format(dec('0.0000001'))).toBe('0.0000001');
  });

  it('rejects anything that is not a plain decimal', () => {
    for (const bad of ['1e5', 'abc', '', '1.2.3', '0x10', ' . ']) expect(() => dec(bad)).toThrow();
    expect(() => dec(0.5)).toThrow();
  });

  it('multiplies and divides exactly with explicit rounding', () => {
    expect(format(mul(dec('1.5'), dec('2.25')))).toBe('3.375');
    expect(format(div(dec('1'), dec('3'), 7, 'down'))).toBe('0.3333333');
    expect(format(div(dec('2'), dec('3'), 7, 'half-up'))).toBe('0.6666667');
    expect(format(div(dec('2'), dec('3'), 7, 'up'))).toBe('0.6666667');
    expect(format(div(dec('-2'), dec('3'), 2, 'down'))).toBe('-0.67');
    expect(format(div(dec('-2'), dec('3'), 2, 'up'))).toBe('-0.66');
    expect(() => div(dec('1'), dec('0'), 2)).toThrow(/zero/);
  });

  it('rescales with rounding', () => {
    expect(format(rescale(dec('1.005'), 2, 'half-up'))).toBe('1.01');
    expect(format(rescale(dec('1.005'), 2, 'down'))).toBe('1');
    expect(format(rescale(dec('1.001'), 2, 'up'))).toBe('1.01');
  });

  it('converts to and from 7-decimal units', () => {
    expect(toUnits('1')).toBe(10_000_000n);
    expect(toUnits('0.0000001')).toBe(1n);
    expect(toUnits('123.4567891')).toBe(1_234_567_891n);
    expect(() => toUnits('0.00000001')).toThrow(/decimal places/);
    expect(fromUnits(1_234_567_891n)).toBe('123.4567891');
    expect(fromUnits(10_000_000n)).toBe('1');
  });

  it('compares and subtracts across scales', () => {
    expect(cmp(dec('1.10'), dec('1.1'))).toBe(0);
    expect(cmp(dec('1.01'), dec('1.1'))).toBe(-1);
    expect(format(sub(dec('10'), dec('0.0000001')))).toBe('9.9999999');
    expect(decimalPlaces('1.230')).toBe(3);
  });
});
