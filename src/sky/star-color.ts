/**
 * 색지수(B−V)를 화면 색(sRGB 0~1)으로.
 * 1) Ballesteros(2012) 식으로 B−V 를 표면 온도로 바꾸고
 * 2) Tanner Helland 의 흑체 색 근사로 온도를 RGB 로 바꾼 뒤 가장 큰 성분이 1 이 되게 맞춘다.
 * 색지수를 모르면 흰색.
 */
export function bvToRgb(ci: number | null): [number, number, number] {
  if (ci === null || !Number.isFinite(ci)) return [1, 1, 1];
  const bv = Math.min(2.0, Math.max(-0.4, ci));
  const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const [r, g, b] = kelvinToRgb(t);
  const max = Math.max(r, g, b);
  return [r / max, g / max, b / max];
}

const clamp = (v: number) => Math.min(255, Math.max(0, v));

function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = kelvin / 100;
  const r = t <= 66 ? 255 : clamp(329.698727446 * Math.pow(t - 60, -0.1332047592));
  const g = t <= 66 ? clamp(99.4708025861 * Math.log(t) - 161.1195681661) : clamp(288.1221695283 * Math.pow(t - 60, -0.0755148492));
  const b = t >= 66 ? 255 : t <= 19 ? 0 : clamp(138.5177312231 * Math.log(t - 10) - 305.0447927307);
  return [r / 255, g / 255, b / 255];
}
