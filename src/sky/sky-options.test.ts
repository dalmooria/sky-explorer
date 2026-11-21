import { describe, expect, test } from 'vitest';
import { DEFAULT_SKY_OPTIONS } from './sky-options';

describe('DEFAULT_SKY_OPTIONS', () => {
  test('선 켬, 이름 켬, 그림 끔', () => {
    expect(DEFAULT_SKY_OPTIONS).toStrictEqual({ lines: true, names: true, art: false });
  });
});
