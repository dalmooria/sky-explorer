import type { ArtItem } from './art-data';

/**
 * 별자리 그림을 하늘에 놓는 계산. three.js 를 들이지 않는다.
 * 그림 좌표 (u, v)(왼쪽 위가 (0, 0))를 3×3 행렬 m 으로 J2000 방향에 옮긴다: dir = normalize(m · (u, v, 1)).
 * m 은 세 정렬 별의 (u, v) 가 그 별의 J2000 단위 벡터로 가도록 푼다. 그림 평면을 하늘 공에 중심 투영하는 꼴이다.
 * 그림은 J2000 에 고정한다(고유운동을 쓰지 않는다).
 */

export type Vec3 = [number, number, number];

export interface ArtPlacement {
  iau: string;
  file: string;
  /** 행 우선 3×3. dir = normalize(m · (u, v, 1)) */
  m: number[];
  centre: Vec3;
  radiusDeg: number;
  grid: 8 | 16 | 32;
}

const DEG = Math.PI / 180;
/** (u, v) 세 점이 만드는 삼각형의 넓이가 이보다 작으면 한 줄로 본다. */
const MIN_UV_AREA = 1e-4;
/** 세 방향의 행렬식이 이보다 작으면 세 방향이 원점을 지나는 한 평면에 있다고 본다(그림 평면이 보는 사람을 지난다). */
const MIN_DIR_DET = 1e-6;

/** J2000 적도 좌표의 단위 벡터. 하늘 층의 별(starVectors)과 같은 축: x 는 적경 0시, z 는 북극. */
export function j2000Dir(raDeg: number, decDeg: number): Vec3 {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const cd = Math.cos(dec);
  return [cd * Math.cos(ra), cd * Math.sin(ra), Math.sin(dec)];
}

const det3 = (a: Vec3, b: Vec3, c: Vec3): number =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);

const apply = (m: number[], u: number, v: number): Vec3 => [
  m[0] * u + m[1] * v + m[2],
  m[3] * u + m[4] * v + m[5],
  m[6] * u + m[7] * v + m[8],
];

const normalize = (a: Vec3): Vec3 | null => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (!Number.isFinite(l) || l === 0) return null;
  return [a[0] / l, a[1] / l, a[2] / l];
};

const angleDeg = (a: Vec3, b: Vec3): number => {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / DEG;
};

/** 세 정렬 별로 행렬을 푼다. (u, v) 세 점이 한 줄에 가깝거나(넓이 < 1e-4) 세 방향이 한 평면의 원점을 지나면 null. */
export function placeArt(item: ArtItem): ArtPlacement | null {
  if (item.anchors.length !== 3) return null;
  const [a0, a1, a2] = item.anchors;
  // A 의 열은 (u_i, v_i, 1), S 의 열은 s_i. m · A = S 이므로 m = S · A⁻¹.
  const detA = (a1.u - a0.u) * (a2.v - a0.v) - (a2.u - a0.u) * (a1.v - a0.v);
  if (!(Math.abs(detA) / 2 >= MIN_UV_AREA)) return null;
  const s = item.anchors.map((a) => j2000Dir(a.raDeg, a.decDeg));
  if (!(Math.abs(det3(s[0], s[1], s[2])) >= MIN_DIR_DET)) return null;

  // A⁻¹ = adj(A) / det(A). A = [[u0,u1,u2],[v0,v1,v2],[1,1,1]].
  const u = [a0.u, a1.u, a2.u];
  const v = [a0.v, a1.v, a2.v];
  // A⁻¹ 의 행 i 는 (A 의 열 j, k 로 만든 여인자). inv[i][r]: i = 앵커, r = (u, v, 1) 성분.
  const inv: number[][] = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    inv.push([(v[j] - v[k]) / detA, (u[k] - u[j]) / detA, (u[j] * v[k] - u[k] * v[j]) / detA]);
  }
  const m: number[] = new Array(9).fill(0);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      let sum = 0;
      for (let i = 0; i < 3; i++) sum += s[i][row] * inv[i][col];
      m[row * 3 + col] = sum;
    }
  }
  if (!m.every(Number.isFinite)) return null;

  const centre = normalize(apply(m, 0.5, 0.5));
  if (!centre) return null;
  const corners: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const mids: [number, number][] = [[0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]];
  let radiusDeg = 0;
  for (const [cu, cv] of [...corners, ...mids]) {
    const d = normalize(apply(m, cu, cv));
    if (!d) return null;
    const ang = angleDeg(d, centre);
    if (!Number.isFinite(ang) || ang >= 90) return null;
    radiusDeg = Math.max(radiusDeg, ang);
  }
  return { iau: item.iau, file: item.file, m, centre, radiusDeg, grid: gridForRadius(radiusDeg) };
}

/** 격자 칸 수: 반지름 < 15° → 8, < 35° → 16, 그 밖 32. */
export function gridForRadius(radiusDeg: number): 8 | 16 | 32 {
  return radiusDeg < 15 ? 8 : radiusDeg < 35 ? 16 : 32;
}

/** 격자. 꼭짓점은 J2000 단위 벡터, uv 는 그림 좌표(v 는 위가 0). 삼각형은 하늘 안쪽에서 볼 때 앞면이 되게 감는다. */
export function artMesh(p: ArtPlacement): { positions: Float32Array; uvs: Float32Array; indices: Uint16Array } {
  const n = p.grid;
  const side = n + 1;
  const positions = new Float32Array(side * side * 3);
  const uvs = new Float32Array(side * side * 2);
  for (let j = 0; j <= n; j++) {
    const v = j / n;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const k = j * side + i;
      // placeArt 가 det(방향) ≠ 0 인 m 만 만들므로 (u, v, 1) 이 0 으로 가는 일은 없다. 그래도 생기면 숨기지 않고 던진다.
      const d = normalize(apply(p.m, u, v));
      if (!d) throw new Error(`artMesh: zero direction at (${u}, ${v}) for ${p.iau}`);
      positions.set(d, k * 3);
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
    }
  }
  // (p00, p10, p11) 순서의 법선은 ∂dir/∂u × ∂dir/∂v 쪽이고, 그 방향이 바깥인지는 det(m) 의 부호로 정해진다
  // ((m·e_u) × (m·e_v) · m·(u, v, 1) = det(m)). 법선이 원점 쪽을 향하도록 det(m) > 0 이면 순서를 뒤집는다.
  const detM = det3([p.m[0], p.m[3], p.m[6]], [p.m[1], p.m[4], p.m[7]], [p.m[2], p.m[5], p.m[8]]);
  const flip = detM > 0;
  const indices = new Uint16Array(n * n * 6);
  let t = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p00 = j * side + i;
      const p10 = p00 + 1;
      const p01 = p00 + side;
      const p11 = p01 + 1;
      if (flip) {
        indices.set([p00, p11, p10, p00, p01, p11], t);
      } else {
        indices.set([p00, p10, p11, p00, p11, p01], t);
      }
      t += 6;
    }
  }
  return { positions, uvs, indices };
}
