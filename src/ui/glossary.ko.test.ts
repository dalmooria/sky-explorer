import { describe, expect, test } from 'vitest';
import { GLOSSARY_KO, meaningOf } from './glossary.ko';

describe('glossary.ko (10-8)', () => {
  test('the one table of easy meanings, exactly these eight terms and sentences', () => {
    expect(GLOSSARY_KO).toEqual({
      '배율': '몇 배로 크게 보이는지야.',
      '실제 시야': '한 번에 보이는 하늘의 폭이야.',
      '구경': '빛이 들어오는 렌즈나 거울의 지름이야. 맨눈은 눈동자의 지름이야.',
      '사출동공': '접안렌즈에서 나오는 빛다발의 굵기야.',
      '집광력': '눈의 몇 배만큼 빛을 모으는지야.',
      '분해능': '가까이 붙은 두 점을 갈라 볼 수 있는 가장 작은 간격이야.',
      '한계 등급': '볼 수 있는 가장 어두운 별의 밝기야. 숫자가 클수록 어두운 별이야.',
      '최대 유효 배율': '이보다 높이면 커지기만 하고 더 또렷해지지 않는 배율이야.',
    });
  });
  test('meaningOf gives null for a label that is not in the table', () => {
    expect(meaningOf('배율')).toBe('몇 배로 크게 보이는지야.');
    expect(meaningOf('가장 작은 세부')).toBeNull();
    expect(meaningOf('지금 하늘에서의 한계 등급')).toBeNull();
    expect(meaningOf('toString')).toBeNull(); // 객체의 물려받은 이름은 용어가 아니다
  });
});
