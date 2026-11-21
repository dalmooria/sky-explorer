import { describe, expect, it } from 'vitest';
import { Body, Equator, Observer } from 'astronomy-engine';
import { PLACES } from '../data/places';
import { clampInstant, localToInstant } from '../time/zoned';
import { targetById, TARGETS, type Target } from '../targets/targets';
import { observability, tooCloseToSun } from './observability';
import { createSkyTable, suggest, suggestClearOfSun, type SkyTable } from './suggest';
import type { Place } from './types';
import suggestSrc from './suggest.ts?raw';

const place = (id: string) => PLACES.find((q) => q.id === id)!;
const target = (id: string): Target => targetById(id)!;
const seoul = place('seoul');
const MIN = 60_000;

const fake = (over: Partial<Target> & { raHours: number; decDeg: number }): Target => ({
  id: 'fake',
  nameKo: '가짜',
  kind: 'galaxy',
  position: { raHours: over.raHours, decDeg: over.decDeg },
  mag: 8,
  magBand: 'V',
  sizeArcmin: null,
  firstFour: false,
  source: 'test',
  sourceUrl: '',
  licence: '',
  checked: '',
  ...over,
});

const local = (p: Place, y: number, mo: number, d: number, h: number, mi = 0) =>
  localToInstant(p.timeZone, { year: y, month: mo, day: d, hour: h, minute: mi });

describe('suggest: 오늘 안', () => {
  it('서울 2026-11-21 현지 12:00 의 토성은 오늘 저녁 good', () => {
    const from = local(seoul, 2026, 11, 21, 12);
    const s = suggest(target('saturn'), seoul, from);
    expect(s?.kind).toBe('goTo');
    if (s?.kind !== 'goTo') return;
    expect(s.quality).toBe('good');
    expect(s.withinDay).toBe(true);
    expect(s.instant.getTime()).toBeGreaterThan(from.getTime());
    expect(s.instant.getTime() - from.getTime()).toBeLessThanOrEqual(24 * 3_600_000);
    expect(observability(target('saturn'), seoul, s.instant).state).toBe('good');
    expect(observability(target('saturn'), seoul, new Date(s.instant.getTime() - 10 * MIN)).state).not.toBe('good');
  });

  it('이미 good 이면 null', () => {
    expect(suggest(target('saturn'), seoul, new Date('2026-11-21T12:00:00Z'))).toBeNull();
  });
});

describe('suggest: 낮에만 떠 있어도 나중에 찾는다', () => {
  it('서울 2026-06-21 현지 12:00 의 오리온 대성운', () => {
    const from = local(seoul, 2026, 6, 21, 12);
    const s = suggest(target('orion-nebula'), seoul, from);
    expect(s?.kind).toBe('goTo');
    if (s?.kind !== 'goTo') return;
    expect(s.withinDay).toBe(false);
    expect(s.quality).toBe('good');
    expect(s.instant.getTime()).toBeGreaterThan(Date.UTC(2026, 7, 1));
    expect(s.instant.getTime()).toBeLessThan(Date.UTC(2027, 0, 1));
    expect(observability(target('orion-nebula'), seoul, s.instant).state).toBe('good');
  });
});

describe('suggest: neverRises', () => {
  it('서울의 큰부리새자리 47, 시드니의 M81', () => {
    const from = local(seoul, 2026, 11, 21, 12);
    expect(suggest(target('47-tucanae'), seoul, from)).toEqual({ kind: 'neverRises' });
    const sydney = place('sydney');
    expect(suggest(target('m81'), sydney, local(sydney, 2026, 11, 21, 12))).toEqual({ kind: 'neverRises' });
  });

  // 서울(위도 37.5665°) 2100-06-15: 그날의 적위는 세차로 J2000 값보다 약 +0.5° 옮겨 있다.
  it('경계: 적경 0시, 적위 −52.6°(J2000) 는 최대 고도 +0.39° 라 neverRises 가 아니다', () => {
    const from = local(seoul, 2100, 6, 15, 12);
    expect(suggest(fake({ raHours: 0, decDeg: -52.6 }), seoul, from)).not.toEqual({ kind: 'neverRises' });
  });

  it('경계: 적경 0시, 적위 −53.0°(J2000) 는 최대 고도 −0.01° 라 neverRises', () => {
    const from = local(seoul, 2100, 6, 15, 12);
    expect(suggest(fake({ raHours: 0, decDeg: -53.0 }), seoul, from)).toEqual({ kind: 'neverRises' });
  });

  it('달과 행성은 neverRises 가 아니다(트롬쇠, 달의 적위가 −21° 아래인 날)', () => {
    const tromso = place('tromso');
    const obs = new Observer(tromso.latDeg, tromso.lonDeg, 0);
    let day: Date | null = null;
    for (let d = 0; d < 40 && !day; d++) {
      const t = new Date(Date.UTC(2026, 0, 1 + d, 12));
      if (Equator(Body.Moon, t, obs, true, true).dec < -21) day = t;
    }
    expect(day).not.toBeNull();
    const s = suggest(target('moon'), tromso, day!);
    expect(s?.kind).not.toBe('neverRises');
    for (const id of ['saturn', 'neptune']) expect(suggest(target(id), tromso, day!)?.kind).not.toBe('neverRises');
  });
});

describe('suggest: 백야와 극지', () => {
  const tromso = place('tromso');
  it('트롬쇠 2026-06-21 의 M13 은 밤이 돌아온 뒤, 달도 goTo', () => {
    const from = local(tromso, 2026, 6, 21, 12);
    const s = suggest(target('m13'), tromso, from);
    expect(s?.kind).toBe('goTo');
    if (s?.kind === 'goTo') {
      expect(s.withinDay).toBe(false);
      expect(s.instant.getTime()).toBeGreaterThanOrEqual(Date.UTC(2026, 7, 25));
      expect(s.instant.getTime()).toBeLessThan(Date.UTC(2026, 8, 10)); // 실제: 2026-09-01
      expect(observability(target('m13'), tromso, s.instant).state).toBe(s.quality);
    }
    const m = suggest(target('moon'), tromso, from);
    expect(m?.kind).toBe('goTo');
  });

  it('위도 89.9° 의 적위 +10° faint 대상은 던지지 않고 ok 를 준다', () => {
    const pole: Place = { id: 'pole', nameKo: '극', latDeg: 89.9, lonDeg: 0, elevationM: 0, timeZone: 'UTC' };
    const s = suggest(fake({ raHours: 6, decDeg: 10 }), pole, new Date('2026-06-21T00:00:00Z'));
    expect(s?.kind).toBe('goTo');
    if (s?.kind === 'goTo') expect(s.quality).toBe('ok');
  });
});

describe('suggest: 밤이 없음', () => {
  it('해 고도가 늘 −5° 인 표면 faint 대상은 noNight', () => {
    const table: SkyTable = { sunAlt: () => -5, moon: () => ({ altDeg: -30, wash: 0 }) };
    const s = suggest(fake({ raHours: 6, decDeg: 20 }), seoul, new Date('2026-06-21T00:00:00Z'), table);
    expect(s).toEqual({ kind: 'noNight' });
  });
});

describe('suggest: 범위의 끝', () => {
  it('서울 2100-12-31 현지 23:00: 돌려주는 순간은 clampInstant 를 거쳐도 같다', () => {
    const from = local(seoul, 2100, 12, 31, 23);
    const table = createSkyTable(seoul);
    let goTos = 0;
    let nones = 0;
    for (const t of TARGETS) {
      const s = suggest(t, seoul, from, table);
      if (s?.kind === 'goTo') {
        goTos++;
        expect(clampInstant(seoul.timeZone, s.instant).getTime()).toBe(s.instant.getTime());
      } else if (s !== null) {
        if (s.kind === 'none') nones++;
        expect(['neverRises', 'noNight', 'none']).toContain(s.kind);
      }
    }
    expect(goTos).toBeGreaterThan(0);
    expect(nones).toBeGreaterThan(0); // 남은 59분 안에 못 찾는 대상은 범위 밖을 가리키지 않고 none
  });

  it('범위 끝에서 찾을 수 없는 대상은 none (noNight 로 단정하지 않는다)', () => {
    const from = local(seoul, 2100, 12, 31, 23);
    const t = fake({ raHours: 12, decDeg: 20 }); // 남은 59분 동안 해가 높게 머문다고 하자: 366일을 다 볼 수 없으니 noNight 가 아니라 none
    const table: SkyTable = { sunAlt: () => 30, moon: () => ({ altDeg: -30, wash: 0 }) };
    expect(suggest(t, seoul, from, table)).toEqual({ kind: 'none' });
  });
});

describe('suggestClearOfSun', () => {
  it('서울 2026-01-21T08:40Z 의 달: 맨눈에서 해 가까이, suggest 는 null, 벗어날 순간을 준다', () => {
    const when = new Date('2026-01-21T08:40:00Z');
    const moon = target('moon');
    const info = observability(moon, seoul, when);
    expect(info.state).toBe('good');
    expect(tooCloseToSun(info, 60)).toBe(true);
    expect(suggest(moon, seoul, when)).toBeNull();
    const clear = suggestClearOfSun(moon, seoul, when, 60);
    expect(clear).not.toBeNull();
    const after = observability(moon, seoul, clear!);
    expect(tooCloseToSun(after, 60)).toBe(false);
    expect(['good', 'ok']).toContain(after.state);
    expect(clear!.getTime()).toBeGreaterThan(when.getTime());
  });
});

describe('suggest: 걸리는 시간', () => {
  it('30곳 × 대상 4개 × 날짜 4개가 던지지 않고 끝난다', () => {
    const ids = ['saturn', 'albireo', 'orion-nebula', 'andromeda'];
    const dates = [Date.UTC(2026, 2, 20, 12), Date.UTC(2026, 5, 21, 12), Date.UTC(2026, 8, 22, 12), Date.UTC(2026, 11, 21, 12)];
    let count = 0;
    for (const p of PLACES) {
      const table = createSkyTable(p);
      for (const id of ids) {
        for (const d of dates) {
          const s = suggest(target(id), p, new Date(d), table);
          expect(s === null || typeof s.kind === 'string').toBe(true);
          count++;
        }
      }
    }
    expect(count).toBe(PLACES.length * 16);
  }, 600_000);
});

describe('suggest: 해는 대상이 될 수 없다', () => {
  it('body 가 sun 인 대상은 던진다', () => {
    const sun = { ...target('saturn'), id: 'sun', body: 'sun' as const };
    expect(() => suggest(sun, seoul, new Date('2026-11-21T03:00:00Z'))).toThrow(/sun/i);
    expect(() => suggestClearOfSun(sun, seoul, new Date('2026-11-21T03:00:00Z'), 60)).toThrow(/sun/i);
  });
});

describe('돌려준 순간은 정확한 값으로도 맞다', () => {
  it('로스앤젤레스의 토성, 2026-01-02T20:00Z 부터: 표의 보간값으로는 0.0°를 넘지 않아도 정확한 값으로는 tooBright 였던 순간을 쓰지 않는다', () => {
    const la = place('losangeles');
    const s = suggest(target('saturn'), la, new Date('2026-01-02T20:00:00Z'));
    expect(s?.kind).toBe('goTo');
    if (s?.kind !== 'goTo') return;
    expect(s.quality).toBe('good');
    expect(observability(target('saturn'), la, s.instant).state).toBe('good');
    // 고친 순간은 고치기 전의 순간(00:51Z, 정확히는 tooBright)보다 뒤
    expect(s.instant.getTime()).toBeGreaterThan(Date.parse('2026-01-03T00:51:00Z'));
    expect(s.instant.getTime() - Date.parse('2026-01-03T00:51:00Z')).toBeLessThanOrEqual(15 * MIN);
  });

  it('여러 곳·모든 대상·네 날짜: goTo 와 suggestClearOfSun 의 모든 순간이 정확한 판정과 같다', () => {
    const ids = ['losangeles', 'newyork', 'reykjavik', 'tokyo', 'seoul', 'tromso'];
    const dates = [Date.UTC(2026, 0, 2, 20), Date.UTC(2026, 1, 5, 12), Date.UTC(2026, 5, 13, 0), Date.UTC(2026, 10, 21, 3)];
    const bad: string[] = [];
    let goTos = 0;
    let clears = 0;
    for (const id of ids) {
      const p = place(id);
      const table = createSkyTable(p);
      for (const t of TARGETS) {
        for (const d of dates) {
          const from = new Date(d);
          const s = suggest(t, p, from, table);
          if (s?.kind === 'goTo') {
            goTos++;
            const st = observability(t, p, s.instant).state;
            const okState = s.quality === 'good' ? st === 'good' : st === 'ok' || st === 'good';
            if (!okState) bad.push(`suggest ${id} ${t.id} ${from.toISOString()} -> ${s.instant.toISOString()} ${s.quality} but ${st}`);
          }
          for (const field of [60, 6.6]) {
            const c = suggestClearOfSun(t, p, from, field, table);
            if (!c) continue;
            clears++;
            const info = observability(t, p, c);
            if (!(info.state === 'ok' || info.state === 'good') || tooCloseToSun(info, field)) {
              bad.push(`clear ${id} ${t.id} ${from.toISOString()} f=${field} -> ${c.toISOString()} ${info.state} close=${tooCloseToSun(info, field)}`);
            }
          }
        }
      }
    }
    expect(goTos).toBeGreaterThan(0);
    expect(clears).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  }, 600_000);
});

describe('해 가까이 판정의 해 고도 기준은 한 곳에만 (재검토 N6)', () => {
  it('tooCloseToSun 의 기준(해 고도 > −1°)을 suggest.ts 가 따로 적지 않는다', async () => {
    const { SUN_PROXIMITY_SUN_ALT_DEG, sunHighEnoughForProximity } = await import('./observability');
    expect(SUN_PROXIMITY_SUN_ALT_DEG).toBe(-1);
    expect(sunHighEnoughForProximity(-1)).toBe(false);
    expect(sunHighEnoughForProximity(-0.99)).toBe(true);
    expect(tooCloseToSun({ sunAltDeg: -1, sunSeparationDeg: 1 }, 1)).toBe(false);
    expect(tooCloseToSun({ sunAltDeg: -0.99, sunSeparationDeg: 1 }, 1)).toBe(true);
    expect(suggestSrc).not.toMatch(/<=\s*-1\b/);
    expect(suggestSrc).toMatch(/sunHighEnoughForProximity/);
  });
});
