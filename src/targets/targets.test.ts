import { describe, expect, test } from 'vitest';
import { DESCRIPTIONS, SUN_WARNING } from './descriptions.ko';
import { HAS_WDS, OMITTED, TARGETS, needsMarker, targetById, type Target } from './targets';

function t(id: string): Target {
  const found = targetById(id);
  if (!found) throw new Error(`no target ${id}`);
  return found;
}

const rad = Math.PI / 180;
function sepDeg(ra1: number, dec1: number, ra2: number, dec2: number): number {
  const a1 = ra1 * 15 * rad;
  const a2 = ra2 * 15 * rad;
  const c = Math.sin(dec1 * rad) * Math.sin(dec2 * rad) + Math.cos(dec1 * rad) * Math.cos(dec2 * rad) * Math.cos(a1 - a2);
  return Math.acos(Math.min(1, Math.max(-1, c))) / rad;
}

const SOLAR = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;

describe('태양계', () => {
  test('달과 행성 8개: body 가 있고 mag 는 null, 해는 없다', () => {
    for (const id of SOLAR) {
      const x = t(id);
      expect(x.body).toBe(id);
      expect(x.mag).toBeNull();
      expect(x.field).toBeUndefined();
    }
    expect(TARGETS.some((x) => x.body === ('sun' as never) || x.id === 'sun')).toBe(false);
    expect(TARGETS.filter((x) => x.kind === 'moon' || x.kind === 'planet')).toHaveLength(8);
  });
});

describe('먼저 만드는 넷 (R1)', () => {
  test('firstFour 는 정확히 moon, saturn, albireo, pleiades', () => {
    expect(TARGETS.filter((x) => x.firstFour).map((x) => x.id).sort()).toEqual(['albireo', 'moon', 'pleiades', 'saturn']);
  });
});

describe('종류별 수', () => {
  test('이중성(OMITTED 뺀 수), 산개성단 5, 구상성단 3, 성운 4, 은하 4', () => {
    const count = (k: Target['kind']) => TARGETS.filter((x) => x.kind === k).length;
    expect(count('double')).toBe(5 - 0);
    expect(count('openCluster')).toBe(5);
    expect(count('globular')).toBe(3);
    expect(count('nebula')).toBe(4);
    expect(count('galaxy')).toBe(4);
    expect(TARGETS.length + OMITTED.length).toBeGreaterThanOrEqual(30);
  });
  test('카스토르와 센타우루스자리 알파는 이유와 함께 OMITTED 에 있다', () => {
    const castor = OMITTED.find((o) => o.nameKo.includes('카스토르'));
    const cen = OMITTED.find((o) => o.nameKo.includes('센타우루스'));
    expect(castor?.reason).toContain('서로 빨리 돌아 간격을 고정값으로 둘 수 없다');
    expect(cen?.reason).toContain('서로 빨리 돌아 간격을 고정값으로 둘 수 없다');
    expect(TARGETS.some((x) => x.id === 'castor' || x.id === 'alpha-centauri')).toBe(false);
  });
  test('id 는 겹치지 않는다', () => {
    expect(new Set(TARGETS.map((x) => x.id)).size).toBe(TARGETS.length);
  });
  test('적위 -40° 아래의 대상이 5개 이상', () => {
    const south = TARGETS.filter((x) => (x.position?.decDeg ?? x.star?.decDeg ?? 0) < -40);
    expect(south.length).toBeGreaterThanOrEqual(5);
  });
});

describe('알비레오', () => {
  const a = t('albireo');
  test('짝별 하나와 WDS 값', () => {
    expect(HAS_WDS).toBe(true);
    expect(a.double?.components).toHaveLength(1);
    const c = a.double!.components[0];
    expect(c.sepArcsec).toBeGreaterThanOrEqual(33);
    expect(c.sepArcsec).toBeLessThanOrEqual(36);
    expect(c.paDeg).toBeGreaterThanOrEqual(50);
    expect(c.paDeg).toBeLessThanOrEqual(58);
    expect(c.mag).toBeGreaterThanOrEqual(4.6);
    expect(c.mag).toBeLessThanOrEqual(5.2);
    expect(c.epochYear).toBeGreaterThanOrEqual(2000);
    expect(c.from).toBe('primary');
    expect(c.wdsId).toContain('STFA 43');
    expect(a.double!.primaryMag).toBeGreaterThanOrEqual(2.9);
    expect(a.double!.primaryMag).toBeLessThanOrEqual(3.3);
  });
  test('주별은 고유운동이 있는 HYG 별', () => {
    expect(a.star?.hip).toBe(95947);
    expect(Math.abs(a.star!.pmRaMasYr) + Math.abs(a.star!.pmDecMasYr)).toBeGreaterThan(1);
  });
  test('짝별은 HYG 에 따로 든 별이라 색지수가 있다', () => {
    expect(typeof a.double!.components[0].ci).toBe('number');
  });
  test('알코르의 색지수도 HYG(HIP 65477)에서 온 숫자다', () => {
    const alcor = t('mizar').double!.components.find((c) => c.label === 'Alcor')!;
    expect(typeof alcor.ci).toBe('number');
  });
});

describe('여러 짝별 (R14)', () => {
  test('미자르: 14″ 안팎의 B 와 700~720″ 의 알코르', () => {
    const m = t('mizar');
    const comps = m.double!.components;
    expect(comps.length).toBeGreaterThanOrEqual(2);
    expect(comps.some((c) => c.sepArcsec > 12 && c.sepArcsec < 16)).toBe(true);
    expect(comps.some((c) => c.sepArcsec >= 700 && c.sepArcsec <= 720)).toBe(true);
    expect(m.star?.hip).toBe(65378);
  });
  test('거문고자리 엡실론: 넓은 짝 하나와 좁은 짝 둘, 좁은 짝 하나는 넓은 짝에서 잰다', () => {
    const e = t('epsilon-lyrae');
    const comps = e.double!.components;
    const wide = comps.filter((c) => c.sepArcsec >= 200 && c.sepArcsec <= 215);
    const narrow = comps.filter((c) => c.sepArcsec >= 2 && c.sepArcsec <= 3);
    expect(wide).toHaveLength(1);
    expect(narrow).toHaveLength(2);
    expect(narrow.some((c) => c.from === wide[0].label)).toBe(true);
    for (const c of comps) {
      expect(c.from === 'primary' || comps.some((o) => o.label === c.from)).toBe(true);
    }
  });
  test('알마크와 아크룩스가 있다', () => {
    expect(t('almach').double!.components[0].sepArcsec).toBeGreaterThan(8);
    expect(t('acrux').double!.components[0].sepArcsec).toBeGreaterThan(3);
    expect(OMITTED.some((o) => o.nameKo.includes('알마크'))).toBe(false);
  });
  test('모든 짝별은 WDS 값(간격·방향각·등급·관측 연도·WDS 이름)을 가진다', () => {
    for (const x of TARGETS.filter((y) => y.kind === 'double')) {
      expect(x.star).toBeDefined();
      expect(x.double!.components.length).toBeGreaterThan(0);
      for (const c of x.double!.components) {
        expect(c.sepArcsec).toBeGreaterThan(0);
        expect(c.paDeg).toBeGreaterThanOrEqual(0);
        expect(c.paDeg).toBeLessThan(360);
        expect(c.epochYear).toBeGreaterThanOrEqual(2000);
        expect(c.wdsId.length).toBeGreaterThan(3);
      }
    }
  });
});

describe('플레이아데스', () => {
  const p = t('pleiades');
  test('Mel022 에서 왔고 위치와 크기가 맞다', () => {
    expect(p.source).toContain('Mel022');
    expect(p.position!.raHours).toBeGreaterThan(3.7);
    expect(p.position!.raHours).toBeLessThan(3.9);
    expect(p.position!.decDeg).toBeGreaterThan(23.5);
    expect(p.position!.decDeg).toBeLessThan(24.5);
    expect(p.sizeArcmin?.major).toBe(150);
    expect(p.sizeArcmin?.basis).toBe('cited');
  });
  test('주변 별: 6.5 < 등급 ≤ 8.0, 반지름 3.3° 안, completeToMag 8', () => {
    expect(p.field!.completeToMag).toBe(8);
    expect(p.field!.radiusDeg).toBeCloseTo(3.3, 6);
    expect(p.field!.stars.length).toBeGreaterThan(10);
    for (const s of p.field!.stars) {
      expect(s.mag).toBeGreaterThan(6.5);
      expect(s.mag).toBeLessThanOrEqual(8.0);
      expect(sepDeg(s.raHours, s.decDeg, p.position!.raHours, p.position!.decDeg)).toBeLessThanOrEqual(3.3 + 1e-3);
    }
  });
});

describe('빈 값은 null 로 둔다', () => {
  test('MinAx 가 비어 있는 원본: M13, M57, 오메가 센타우리, 47 토, 벌집, 이중성단, 보석상자, 히아데스', () => {
    for (const id of ['m13', 'ring-nebula', 'omega-centauri', '47-tucanae', 'beehive', 'hyades', 'jewel-box']) {
      expect(t(id).sizeArcmin?.minor, id).toBeNull();
    }
  });
  test('M42 의 방향각은 null', () => {
    expect(t('orion-nebula').sizeArcmin?.paDeg).toBeNull();
  });
  test('용골자리 성운은 B 등급', () => {
    expect(t('carina-nebula').magBand).toBe('B');
    expect(t('carina-nebula').mag).toBe(3);
  });
  test('히아데스와 보석상자성단은 등급이 null', () => {
    for (const id of ['hyades', 'jewel-box']) {
      expect(t(id).mag).toBeNull();
      expect(t(id).magBand).toBeNull();
    }
  });
  test('자리 채움이 없다 (등급 99, 크기 0 등)', () => {
    for (const x of TARGETS) {
      if (x.mag !== null) expect(x.mag).toBeLessThan(30);
      if (x.sizeArcmin) {
        expect(x.sizeArcmin.major).toBeGreaterThan(0);
        if (x.sizeArcmin.minor !== null) {
          expect(x.sizeArcmin.minor).toBeGreaterThan(0);
          expect(x.sizeArcmin.minor).toBeLessThanOrEqual(x.sizeArcmin.major);
        }
      }
    }
  });
  test('원본이 정말 같은 값을 적은 경우(플레이아데스 150/150, 용골 120/120)는 그대로 둔다', () => {
    expect(t('pleiades').sizeArcmin?.minor).toBe(150);
    expect(t('carina-nebula').sizeArcmin?.minor).toBe(120);
  });
});

describe('이중성단 (R15)', () => {
  test('하나의 대상, 중심은 NGC 869 와 884 의 가운데, 크기는 근사', () => {
    expect(TARGETS.filter((x) => x.id.includes('double-cluster'))).toHaveLength(1);
    const d = t('double-cluster');
    const mid = { raHours: (2 + 18 / 60 + 58.56 / 3600 + 2 + 22 / 60 + 32.1 / 3600) / 2, decDeg: (57 + 7 / 60 + 2.1 / 3600 + 57 + 8 / 60 + 38.8 / 3600) / 2 };
    expect(sepDeg(d.position!.raHours, d.position!.decDeg, mid.raHours, mid.decDeg)).toBeLessThan(0.01);
    expect(d.sizeArcmin?.basis).toBe('derived');
    expect(d.sizeArcmin!.major).toBeGreaterThan(38);
    expect(d.sizeArcmin!.major).toBeLessThan(45);
    expect(d.mag).toBeNull();
  });
});

describe('주변 별 (R16)', () => {
  test('field 가 있으면 모든 별이 반지름 안이고 반지름은 3.3° 이상이며 6.5 이하의 별은 없다', () => {
    for (const x of TARGETS) {
      if (x.kind === 'moon' || x.kind === 'planet') {
        expect(x.field).toBeUndefined();
        continue;
      }
      expect(x.field, x.id).toBeDefined();
      const f = x.field!;
      expect(f.radiusDeg).toBeGreaterThanOrEqual(3.3 - 1e-9);
      const c = x.position ?? x.star!;
      for (const s of f.stars) {
        expect(sepDeg(s.raHours, s.decDeg, c.raHours, c.decDeg)).toBeLessThanOrEqual(f.radiusDeg + 1e-3);
        expect(s.mag).toBeGreaterThan(6.5);
        expect(s.mag).toBeLessThanOrEqual(8.0);
      }
    }
  });
  test('반지름은 max(3.3°, 1.5 × 긴 축 ÷ 2)', () => {
    expect(t('lmc').field!.radiusDeg).toBeCloseTo((1.5 * 646) / 60 / 2, 1);
    expect(t('hyades').field!.radiusDeg).toBeCloseTo((1.5 * 329) / 60 / 2, 1);
    expect(t('m13').field!.radiusDeg).toBeCloseTo(3.3, 6);
  });
  test('이중성의 field 에는 짝별에서 1′ 안의 별이 없다', () => {
    for (const x of TARGETS.filter((y) => y.kind === 'double')) {
      const origin = x.star!;
      const pts = [origin];
      // 짝별의 위치: 기준에서 간격·방향각만큼 (J2000 근사, 1′ 판정에는 충분하다)
      const placed = new Map<string, { raHours: number; decDeg: number }>();
      placed.set('primary', origin);
      for (const c of x.double!.components) {
        const base = placed.get(c.from)!;
        const dec = base.decDeg + (c.sepArcsec * Math.cos(c.paDeg * rad)) / 3600;
        const ra = base.raHours + (c.sepArcsec * Math.sin(c.paDeg * rad)) / 3600 / 15 / Math.cos(base.decDeg * rad);
        placed.set(c.label, { raHours: ra, decDeg: dec });
        pts.push({ raHours: ra, decDeg: dec } as never);
      }
      for (const s of x.field!.stars) {
        for (const p of pts) expect(sepDeg(s.raHours, s.decDeg, p.raHours, p.decDeg) * 60, x.id).toBeGreaterThan(1);
      }
    }
  });
});

describe('출처', () => {
  test('모든 대상에 source, sourceUrl, licence, checked', () => {
    for (const x of TARGETS) {
      expect(x.source.length, x.id).toBeGreaterThan(5);
      expect(x.sourceUrl, x.id).toMatch(/^https:\/\//);
      expect(x.licence.length, x.id).toBeGreaterThan(2);
      expect(x.checked, x.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe('표식 (R10)', () => {
  test('달과 수성~토성에는 없고 나머지에는 있다', () => {
    for (const x of TARGETS) {
      const bare = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn'].includes(x.id);
      expect(needsMarker(x), x.id).toBe(!bare);
    }
  });
});

describe('설명', () => {
  test('모든 대상에 설명이 있고 2문장 이하, 80자 이하', () => {
    for (const x of TARGETS) {
      const d = DESCRIPTIONS[x.id];
      expect(d, x.id).toBeDefined();
      expect(d.length, x.id).toBeLessThanOrEqual(80);
      expect((d.match(/[.!?]/g) ?? []).length, x.id).toBeLessThanOrEqual(2);
    }
  });
  test('성운과 은하의 설명에는 "회색"이나 "흐릿"이 있다', () => {
    for (const x of TARGETS.filter((y) => y.kind === 'nebula' || y.kind === 'galaxy')) {
      expect(DESCRIPTIONS[x.id], x.id).toMatch(/회색|흐릿/);
    }
  });
  test('해 경고 문장', () => {
    expect(SUN_WARNING).toBe('망원경이나 쌍안경으로 해를 보면 절대 안 돼. 눈을 크게 다칠 수 있어.');
  });
});
