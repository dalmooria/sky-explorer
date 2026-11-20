import * as THREE from 'three';
import { starVisibility } from '../astro/sky-light';
import { skyRotation, yearsSinceJ2000 } from '../astro/stars';
import type { Place } from '../astro/types';
import type { SkyData } from '../data/load';
import { createBodiesLayer, type BodiesLayer } from './bodies-layer';
import { createConstellationLines, type ConstellationLines } from './constellation-lines';
import { createGround, type Ground } from './ground';
import { createSkyLabels, type SkyLabels } from './labels';
import { orientCamera, rotationMatrix, type View } from './orientation';
import { createStarField, starVectors, type StarField } from './star-field';

export type { View } from './orientation';

export interface SkyOptions {
  lines: boolean;
  names: boolean;
}

export interface SkySceneDeps {
  createRenderer?: (canvas: HTMLCanvasElement) => THREE.WebGLRenderer;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}

/** 별과 선의 반지름. 해·달·행성은 이보다 조금 안쪽. 카메라의 far 는 이보다 크다. */
const SKY_RADIUS = 1000;
const ALIASED_POINT_SIZE_RANGE = 0x846d;
const FPS_WINDOW = 60;

interface Layers {
  stars: StarField;
  lines: ConstellationLines;
  bodies: BodiesLayer;
  ground: Ground;
}

interface Anchor {
  dirs: [number, number, number][];
  pms: [number, number, number][];
}

function defaultRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  return new THREE.WebGLRenderer({ canvas, antialias: true });
}

/**
 * 계산된 하늘을 그린다. 별과 별자리 선은 J2000 좌표 그대로 skyGroup 에 넣고, skyGroup 의 행렬을
 * skyRotation 으로 둔다(세차·장동·지구 자전). 해·달·행성과 지면은 장면 좌표에 바로 놓는다.
 */
export class SkyScene {
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, SKY_RADIUS * 3);
  /** GPU 자원을 만든 횟수. 컨텍스트가 되살아날 때마다 1씩 는다. */
  generation = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly skyGroup = new THREE.Group();
  private readonly labels: SkyLabels;
  private readonly anchors: Anchor[];
  private readonly requestFrame: (cb: FrameRequestCallback) => number;
  private readonly cancelFrame: (id: number) => void;

  private layers: Layers | null = null;
  private frameId: number | null = null;
  private contextLost = false;
  private disposed = false;
  private pointSizeLimit = 1;
  private pixelRatio = 1;
  private width = 1;
  private height = 1;
  private labelsDirty = true;
  private conditions: { place: Place; when: Date } | null = null;
  private view: View = { azDeg: 180, altDeg: 35, fovDeg: 70 };
  private options: SkyOptions = { lines: true, names: false };
  private lastFrameTime: number | null = null;
  private frameTimes: number[] = [];
  private lastStats = { drawCalls: 0, triangles: 0 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly data: SkyData,
    deps: SkySceneDeps = {},
  ) {
    // 렌더러를 먼저 만든다. 그래야 three 의 컨텍스트 복구 처리가 우리 처리보다 먼저 돈다.
    this.renderer = (deps.createRenderer ?? defaultRenderer)(canvas);
    this.renderer.setClearColor(0x000000, 1);
    this.requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
    this.cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));

    this.skyGroup.matrixAutoUpdate = false;
    this.scene.add(this.skyGroup);

    this.anchors = data.constellations.map((c) => {
      const hips = [...new Set(c.lines.flat())];
      const vectors = hips.map((hip) => starVectors(data.byHip.get(hip)!));
      return { dirs: vectors.map((v) => v.dir), pms: vectors.map((v) => v.pm) };
    });
    this.labels = createSkyLabels(
      canvas.parentElement,
      data.constellations.map((c) => c.nameKo),
    );

    this.buildResources();
    orientCamera(this.camera, this.view);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    document.addEventListener('visibilitychange', this.onVisibilityChange, false);
    this.scheduleFrame();
  }

  update(place: Place, when: Date): void {
    this.conditions = { place, when };
    this.applyConditions();
  }

  setView(view: View): void {
    this.view = { ...view };
    orientCamera(this.camera, this.view);
    this.labelsDirty = true;
  }

  setOptions(options: SkyOptions): void {
    this.options = { ...options };
    if (this.layers) this.layers.lines.object.visible = options.lines;
    this.labels.setShowNames(options.names);
    this.labelsDirty = true;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.layers?.stars.setPixelRatio(pixelRatio);
    this.layers?.bodies.setPixelRatio(pixelRatio);
    this.labelsDirty = true;
    this.renderNow();
  }

  stats(): { drawCalls: number; triangles: number; fps: number } {
    const n = this.frameTimes.length;
    const avg = n ? this.frameTimes.reduce((a, b) => a + b, 0) / n : 0;
    return { ...this.lastStats, fps: avg > 0 ? 1000 / avg : 0 };
  }

  /** 기기가 허용하는 점 크기 상한(기기 픽셀, ALIASED_POINT_SIZE_RANGE). */
  maxPointSize(): number {
    return this.pointSizeLimit;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    document.removeEventListener('visibilitychange', this.onVisibilityChange, false);
    this.labels.dispose();
    this.dropLayers(true);
    this.renderer.dispose();
  }

  // --- 자원 ---

  private buildResources(): void {
    this.generation++;
    this.pointSizeLimit = this.readPointSizeLimit();
    const stars = createStarField(this.data.stars, SKY_RADIUS);
    const lines = createConstellationLines(this.data, SKY_RADIUS);
    const bodies = createBodiesLayer(SKY_RADIUS);
    const ground = createGround();
    for (const layer of [stars, bodies]) {
      layer.setPixelRatio(this.pixelRatio);
      layer.setPointSizeLimit(this.pointSizeLimit);
    }
    lines.object.visible = this.options.lines;
    this.skyGroup.add(stars.object, lines.object);
    this.scene.add(bodies.object, ground.object);
    this.layers = { stars, lines, bodies, ground };
    this.applyConditions();
  }

  /**
   * 장면에서 층을 뗀다. 컨텍스트를 잃었다 되찾은 경우에는 옛 GPU 객체가 이미 무효라서
   * dispose 를 부르지 않는다(무효한 객체를 지우려다 경고가 나지 않게). three 가 새 컨텍스트에 맞춰
   * 내부 상태를 새로 만들므로 옛 객체는 참조가 끊기면 정리된다.
   */
  private dropLayers(disposeGpu: boolean): void {
    if (!this.layers) return;
    const { stars, lines, bodies, ground } = this.layers;
    this.skyGroup.remove(stars.object, lines.object);
    this.scene.remove(bodies.object, ground.object);
    if (disposeGpu) for (const layer of [stars, lines, bodies, ground]) layer.dispose();
    this.layers = null;
  }

  private readPointSizeLimit(): number {
    try {
      const gl = this.renderer.getContext();
      const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE ?? ALIASED_POINT_SIZE_RANGE) as ArrayLike<number> | null;
      const max = range ? Number(range[1]) : NaN;
      return Number.isFinite(max) && max >= 1 ? max : 1;
    } catch {
      return 1;
    }
  }

  private applyConditions(): void {
    if (!this.layers || !this.conditions) return;
    const { place, when } = this.conditions;
    const years = yearsSinceJ2000(when);
    const m = rotationMatrix(skyRotation(place, when), this.skyGroup.matrix);
    this.skyGroup.matrixWorldNeedsUpdate = true;

    const { sun } = this.layers.bodies.update(place, when);
    const gain = starVisibility(sun.horizontal.altDeg);
    this.layers.stars.setYears(years);
    this.layers.stars.setGain(gain);
    this.layers.lines.setYears(years);
    this.layers.lines.setGain(gain);
    this.layers.bodies.setGain(gain);

    this.labels.setConstellationDirections(this.anchors.map((a) => anchorDirection(a, years, m)));
    this.labelsDirty = true;
  }

  // --- 그리기 ---

  private renderNow(): void {
    if (this.disposed || this.contextLost || !this.layers) return;
    if (this.labelsDirty) {
      this.labels.layout(this.camera, this.width, this.height);
      this.labelsDirty = false;
    }
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info.render;
    this.lastStats = { drawCalls: info.calls, triangles: info.triangles };
  }

  private readonly onFrame = (time: number): void => {
    this.frameId = null;
    if (this.disposed || this.contextLost) return;
    if (this.lastFrameTime !== null) {
      this.frameTimes.push(time - this.lastFrameTime);
      if (this.frameTimes.length > FPS_WINDOW) this.frameTimes.shift();
    }
    this.lastFrameTime = time;
    this.renderNow();
    this.scheduleFrame();
  };

  private scheduleFrame(): void {
    if (this.frameId === null && !this.disposed && !this.contextLost) {
      this.frameId = this.requestFrame(this.onFrame);
    }
  }

  private stopLoop(): void {
    if (this.frameId !== null) this.cancelFrame(this.frameId);
    this.frameId = null;
    this.lastFrameTime = null;
  }

  // --- 이벤트 ---

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault(); // 이것을 불러야 브라우저가 컨텍스트를 되살려 준다
    this.contextLost = true;
    this.stopLoop();
  };

  private readonly onContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.dropLayers(false);
    this.buildResources();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.labelsDirty = true;
    this.renderNow();
    this.scheduleFrame();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible' || this.contextLost || this.disposed) return;
    // 숨겨진 동안 쌓인 프레임 간격이 fps 평균을 망치지 않게 한다.
    this.lastFrameTime = null;
    this.renderNow();
    this.scheduleFrame();
  };
}

/** 별자리 이름 자리: 선에 쓰인 별들의 그 해 방향을 평균해 회전한 단위 벡터. */
function anchorDirection(anchor: Anchor, years: number, m: THREE.Matrix4): THREE.Vector3 {
  const sum = new THREE.Vector3();
  anchor.dirs.forEach((d, i) => {
    const p = anchor.pms[i];
    const v = new THREE.Vector3(d[0] + p[0] * years, d[1] + p[1] * years, d[2] + p[2] * years).normalize();
    sum.add(v);
  });
  if (sum.lengthSq() === 0) sum.set(0, 0, 1);
  return sum.normalize().applyMatrix4(m).normalize();
}
