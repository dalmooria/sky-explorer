import * as THREE from 'three';
import { moonWash, starVisibility } from '../astro/sky-light';
import { skyRotation, yearsSinceJ2000 } from '../astro/stars';
import type { Climate, Horizontal, Place } from '../astro/types';
import { climateOf } from '../data/climate';
import type { SkyData } from '../data/load';
import type { ArtData } from './art-data';
import { createArtLayer, type ArtFrame, type ArtLayer, type ArtView } from './art-layer';
import { createArtTextureStore, fetchImageInBrowser, type ArtTextureStore, type RgbaImage } from './art-textures';
import { createSkyDome, skyLook, type SkyDome, type SkyLook } from './atmosphere';
import { createBodiesLayer, type BodiesLayer } from './bodies-layer';
import { createConstellationLines, type ConstellationLines } from './constellation-lines';
import {
  CARDINAL_LABELS,
  LABEL_STYLE,
  SYSTEM_FONT,
  cameraProjector,
  createSkyLabels,
  labelSpots,
  sceneToHorizontal,
  type LabelSpot,
  type OccluderRect,
  type SkyLabels,
} from './labels';
import { createMeteors, type Meteors } from './meteors';
import { brightGlintStars, createGlints, visibleGlintCandidates, type GlintFrame, type Glints, type GlintStar } from './glints';
import { createMilkyWay, type MilkyWay } from './milky-way';
import { DEFAULT_SKY_OPTIONS, type SkyOptions } from './sky-options';
import { horizontalToScene, orientCamera, rotationMatrix, type View } from './orientation';
import { QUALITY_SETTINGS, type Quality } from './quality';
import { createStarField, starVectors, type StarField } from './star-field';
import { createTargetMarkers, type TargetMarkers } from './target-markers';
import type { CameraPose } from '../world/camera-rig';
import { EYE_HEIGHT_M } from '../world/character-model';
import { groundLight, litBackdropColor } from '../world/palette';
import { BACKDROP_RADIUS_M, heightAt } from '../world/terrain';
import { createWorldLayer, type CharacterPose, type WorldLayer } from '../world/world-layer';

export type { View } from './orientation';

export type { SkyOptions } from './sky-options';

export interface SkyEffects {
  meteors: boolean;
}

/** 정지 화면 한 장의 조건. 크기는 늘 살아 있는 캔버스와 같다. */
export interface StillRequest {
  place: Place;
  when: Date;
  view: View;
  options: SkyOptions;
}

export interface SkySceneDeps {
  createRenderer?: (canvas: HTMLCanvasElement) => THREE.WebGLRenderer;
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  /** 은하수 그림을 불러온다. 기본은 같은 출처의 `./data/milky-way.jpg`. */
  loadImage?: (url: string) => Promise<TexImageSource>;
  /** 별똥별의 난수. 테스트에서 결정적으로 만든다. */
  random?: () => number;
  /** 은하수 그림을 다시 받기까지 기다리는 타이머. 테스트에서 손으로 돌린다. */
  setTimer?: (cb: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  /** `prefers-reduced-motion` 확인용. null 이면 움직임 줄이기 설정이 없는 것으로 본다. */
  matchMedia?: ((query: string) => MediaQueryList) | null;
  /** 품질 단계(`?quality=low`). 기본 high. */
  quality?: Quality;
  /** 정지 화면: 막 그린 WebGL 캔버스를 into 로 옮긴다. 기본은 into 의 2D 컨텍스트에 drawImage. 테스트에서 바꿔 끼운다. */
  copyTo?: (source: HTMLCanvasElement, into: HTMLCanvasElement) => void;
  /** 별자리 그림 한 장을 받아 RGBA 로 푼다. 기본은 같은 출처만 받는 fetchImageInBrowser. */
  fetchArtImage?: (url: string) => Promise<RgbaImage>;
  /** 은하수 그림을 줄인다(낮은 품질). 기본은 캔버스. */
  resizeImage?: (image: TexImageSource, width: number, height: number) => TexImageSource;
}

/** 어둠 적응이 0에서 1이 되는 시간. */
export const ADAPTATION_MS = 6000;
/** 프레임 사이 시간의 상한. 숨은 탭에서 돌아왔을 때 적응이 한 번에 뛰지 않게 한다. */
const MAX_FRAME_STEP_MS = 250;
const MILKY_WAY_URL = `${import.meta.env.BASE_URL}data/milky-way.jpg`;
/** 별자리 그림 파일이 있는 곳. 파일 이름은 정렬 자료의 items 에서만 온다. */
const ART_BASE_URL = `${import.meta.env.BASE_URL}data/art/`;
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** 은하수 그림을 받지 못하면 이만큼 기다렸다 다시 받는다. 다 쓰면 멈추고, 화면이 다시 보이거나 컨텍스트가 되살아날 때만 다시 받는다. */
export const MILKY_WAY_RETRY_DELAYS_MS = [2000, 8000, 30_000] as const;

/** 별과 선의 반지름. 해·달·행성은 이보다 조금 안쪽. 카메라의 far 는 이보다 크다. */
const SKY_RADIUS = 1000;
const ALIASED_POINT_SIZE_RANGE = 0x846d;
const FPS_WINDOW = 60;
/** 그림이 꺼져 있을 때 층에 넘기는 시선(층은 꺼짐 길에서 쓰지 않는다). */
const NO_ART_VIEW: ArtView = { centre: [0, 0, -1], fovDeg: 70, aspect: 1 };
/** 정지 화면의 반짝임 시계(초): 늘 같은 값으로 멈춘다. */
const STILL_TWINKLE_SEC = 0;

interface Layers {
  dome: SkyDome;
  milkyWay: MilkyWay;
  stars: StarField;
  lines: ConstellationLines;
  bodies: BodiesLayer;
  markers: TargetMarkers;
  world: WorldLayer;
  meteors: Meteors;
  glints: Glints;
}

interface Anchor {
  dirs: [number, number, number][];
  pms: [number, number, number][];
}

function defaultRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  return new THREE.WebGLRenderer({ canvas, antialias: true });
}

function defaultCopyTo(source: HTMLCanvasElement, into: HTMLCanvasElement): void {
  const ctx = into.getContext('2d');
  if (!ctx) throw new Error('2D 컨텍스트를 얻지 못했어요.');
  ctx.drawImage(source, 0, 0);
}

/** 하늘 층에 한 장소·순간을 적용한 결과(라벨과 세계 층은 건드리지 않는다). */
interface SkyApplied {
  sunAltDeg: number;
  moonWash: number;
  gain: number;
  years: number;
  matrix: THREE.Matrix4;
}

function defaultLoadImage(url: string): Promise<TexImageSource> {
  return new THREE.ImageLoader().loadAsync(url);
}

function defaultMatchMedia(): ((query: string) => MediaQueryList) | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? (query) => window.matchMedia(query)
    : null;
}

/**
 * 계산된 하늘을 그린다. 별과 별자리 선은 J2000 좌표 그대로 skyGroup 에 넣고, skyGroup 의 행렬을
 * skyRotation 으로 둔다(세차·장동·지구 자전). 해·달·행성은 장면 좌표에 바로 놓는다.
 * 은하수도 J2000 적도 좌표의 구라서 skyGroup 에 들어간다. 하늘 바탕과 별똥별은 장면 좌표에 있다.
 * 세계 층(지형, 장식, 캐릭터, 망원경)은 불투명이라 투명한 하늘 층보다 먼저 그려지고, 하늘 층은 깊이 판정으로
 * 지형 뒤에서 가려진다. 카메라는 늘 원점에 있고 세계 층만 −카메라 위치로 옮긴다(하늘과 이름표는 그대로 맞는다).
 * 하늘의 분위기(바탕색, 별·은하수의 세기)는 skyLook(해 고도, 달빛, 어둠 적응)이 정한다.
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
  /** 이름 자리를 쓰는 벡터, anchors 와 같은 순서(applyConditions 가 프레임마다 다시 쓴다). */
  private readonly anchorDirs: THREE.Vector3[];
  private readonly requestFrame: (cb: FrameRequestCallback) => number;
  private readonly cancelFrame: (id: number) => void;
  private readonly random: () => number;
  private readonly quality: Quality;
  private readonly reducedMotionQuery: MediaQueryList | null;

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
  /** 지금 하늘 층에 들어가 있는 장소·순간(멈춘 동안에는 conditions 보다 옛것일 수 있다). */
  private applied: { place: Place; when: Date } | null = null;
  /** 살아 있는 하늘의 J2000 부터의 해(고유운동). 반짝이는 별의 자리에 쓴다. */
  private liveYears = 0;
  /** 반짝일 수 있는 밝은 별(2.5등급보다 밝은 별, 층을 만들 때 한 번 고른다). */
  private glintStars: GlintStar[] = [];
  /** 비교 중: 어둠 적응을 1 로 보고 별똥별을 내지 않는다. */
  private steady = false;
  private readonly restoredListeners = new Set<() => void>();
  private readonly copyTo: (source: HTMLCanvasElement, into: HTMLCanvasElement) => void;
  private view: View = { azDeg: 180, altDeg: 35, fovDeg: 70 };
  /** 카메라의 위치. 카메라는 원점에 두고 세계 층을 이 값의 반대로 옮긴다. 기본은 현장 한가운데의 눈높이. */
  private cameraPosition: [number, number, number] = [0, heightAt(0, 0) + EYE_HEIGHT_M, 0];
  private character: CharacterPose = { x: 0, z: 0, headingDeg: 0, bobM: 0, visible: false };
  private climate: Climate = 'temperate';
  private groundLevel = groundLight(-90);
  private rendering = true;
  /** 멈춘 동안 들어온 장소·순간이 아직 층에 적용되지 않았다. */
  private conditionsStale = false;
  private readonly frameListeners = new Set<(dtMs: number) => void>();
  /** 이미 오류를 한 번 남긴 듣는 함수(프레임마다 로그가 쌓이지 않게). */
  private readonly failedListeners = new WeakSet<(dtMs: number) => void>();
  private options: SkyOptions = { ...DEFAULT_SKY_OPTIONS };
  private lastFrameTime: number | null = null;
  private frameTimes: number[] = [];
  /** 마지막으로 그린 살아 있는 프레임의 그리기 호출과 삼각형(그 프레임 전에 찍은 정지 화면의 것을 더한 값). */
  private lastStats = { drawCalls: 0, triangles: 0 };
  /** 지난 살아 있는 그리기 뒤에 정지 화면(과 되돌리기)이 렌더러에 낸 것. 다음 살아 있는 그리기의 값에 더한다. */
  private stillStats = { drawCalls: 0, triangles: 0 };
  /** 어둠 적응 0~1. 처음 불러올 때 0에서 시작한다. */
  private adaptation = 0;
  private effects: SkyEffects = { meteors: true };
  private reducedMotion = false;
  private sunAltDeg = -90;
  private moonWashLevel = 0;
  private look: SkyLook = skyLook(-90, 0, 0);
  /** 그리기 시계(초): 반짝임과 별똥별이 쓴다. */
  private clockSec = 0;
  /** 내려받은 은하수 그림. 컨텍스트가 되살아나면 이것으로 텍스처를 다시 만든다. */
  private milkyWayImage: TexImageSource | null = null;
  private milkyWayTextureVersion = 0;
  private readonly loadImage: (url: string) => Promise<TexImageSource>;
  private readonly setTimer: (cb: () => void, ms: number) => number;
  private readonly clearTimer: (id: number) => void;
  private milkyWayLoading = false;
  private milkyWayRetries = 0;
  private milkyWayRetryTimer: number | null = null;
  private readonly resizeImage: SkySceneDeps['resizeImage'];
  /** 별자리 그림: 보관소(내려받은 그림)와 층(GPU). 둘 다 컨텍스트 복구를 넘어 남는다. */
  private readonly artStore: ArtTextureStore;
  private readonly artLayer: ArtLayer;
  private artData: ArtData | null = null;
  /** 마지막 살아 있는 그리기에서 고르고 그린 그림. */
  private artLive: ArtFrame = { wanted: [], drawn: [] };
  /**
   * 붙들어 둔 그림: 마지막 정지 화면이 고른 파일들(ART_MAX_DRAWN 장까지). 찍을 때마다 바꾸고(쌓지 않는다),
   * 그림을 끄고 찍거나, 찍기가 깨지거나, releaseStillArt() 에서 비운다. 컨텍스트를 잃어 찍지 못한 것은 비우지 않는다.
   * 모든 keep(살아 있는 그리기와 정지 화면)에 함께 들어가므로 줄에서 빠지지 않고, 다 받아지며, 붙들린 동안 버려지지 않는다.
   */
  private artPinned: string[] = [];
  /** artView 가 프레임마다 새로 만들지 않게 다시 쓰는 그릇. */
  private readonly artScratch = { dir: new THREE.Vector3(), up: new THREE.Vector3(), inverse: new THREE.Matrix3() };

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
    this.random = deps.random ?? Math.random;
    this.quality = deps.quality ?? 'high';
    this.loadImage = deps.loadImage ?? defaultLoadImage;
    this.setTimer = deps.setTimer ?? ((cb, ms) => window.setTimeout(cb, ms));
    this.clearTimer = deps.clearTimer ?? ((id) => window.clearTimeout(id));
    this.copyTo = deps.copyTo ?? defaultCopyTo;
    this.resizeImage = deps.resizeImage;
    const matchMedia = deps.matchMedia === undefined ? defaultMatchMedia() : deps.matchMedia;
    this.reducedMotionQuery = matchMedia ? matchMedia(REDUCED_MOTION) : null;
    this.reducedMotion = this.reducedMotionQuery?.matches ?? false;

    this.skyGroup.matrixAutoUpdate = false;
    this.scene.add(this.skyGroup);
    this.artStore = createArtTextureStore({
      baseUrl: ART_BASE_URL,
      fetchImage: deps.fetchArtImage ?? fetchImageInBrowser,
      maxSide: QUALITY_SETTINGS[this.quality].artMaxSide,
      onEvict: (file) => this.artLayer.evicted(file),
    });
    this.artLayer = createArtLayer({ store: this.artStore, radius: SKY_RADIUS });
    // 별·선·은하수와 같은 무리에 한 번만 넣는다(컨텍스트가 되살아나도 그대로 둔다).
    this.skyGroup.add(this.artLayer.group);

    this.anchors = data.constellations.map((c) => {
      const hips = [...new Set(c.lines.flat())];
      const vectors = hips.map((hip) => starVectors(data.byHip.get(hip)!));
      return { dirs: vectors.map((v) => v.dir), pms: vectors.map((v) => v.pm) };
    });
    this.anchorDirs = this.anchors.map(() => new THREE.Vector3());
    this.labels = createSkyLabels(
      canvas.parentElement,
      data.constellations.map((c) => c.nameKo),
    );
    this.labels.setShowNames(this.options.names); // 장면의 표시 설정과 같게 시작한다(앱 없이 쓸 때도)

    this.buildResources();
    orientCamera(this.camera, this.view);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    document.addEventListener('visibilitychange', this.onVisibilityChange, false);
    this.reducedMotionQuery?.addEventListener?.('change', this.onReducedMotionChange);
    this.loadMilkyWay();
    this.scheduleFrame();
  }

  update(place: Place, when: Date): void {
    this.conditions = { place, when };
    // 그리기를 멈춘 동안(지도가 덮은 동안)에는 마지막 값만 적어 둔다. 다시 그리기 시작할 때 한 번 적용한다.
    if (!this.rendering) {
      this.conditionsStale = true;
      return;
    }
    this.applyConditions();
  }

  /** 조절 판 같은 가리개의 화면 사각형: 중심이 그 안에 드는 이름표는 숨긴다. 빈 배열이면 푼다. */
  setLabelOccluders(rects: readonly OccluderRect[]): void {
    this.labels.setOccluders(rects);
    this.labelsDirty = true;
  }

  setView(view: View): void {
    this.view = { ...view };
    orientCamera(this.camera, this.view);
    this.labelsDirty = true;
  }

  /** 카메라의 위치와 시선. 카메라는 원점에 그대로 두고 세계 층을 −position 으로 옮긴다. 시선은 setView 와 같다. */
  setCameraPose(pose: CameraPose): void {
    this.cameraPosition = [...pose.position];
    this.placeWorld();
    const v = pose.view;
    const changed = v.azDeg !== this.view.azDeg || v.altDeg !== this.view.altDeg || v.fovDeg !== this.view.fovDeg;
    this.view = { ...v };
    orientCamera(this.camera, this.view);
    if (changed) this.labelsDirty = true;
  }

  setCharacter(pose: CharacterPose): void {
    this.character = { ...pose };
    this.layers?.world.setCharacter(this.character);
  }

  /** 그리기 루프의 프레임마다, 그리기 직전에 불린다. dtMs 는 250 이하로 잘린 값. 한 번 그리기에서는 불리지 않는다. 푸는 함수를 돌려준다. */
  onBeforeRender(listener: (dtMs: number) => void): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  /** false 면 그리기 루프를 멈춘다(지도가 3D 를 덮는 동안). true 면 바로 한 번 그리고 다시 돈다. */
  setRendering(on: boolean): void {
    if (this.rendering === on) return;
    this.rendering = on;
    if (!on) {
      this.stopLoop();
      // 멈춘 동안 fps 는 0 이고, 다시 그릴 때 앞 장면의 프레임 간격이 섞이지 않게 비운다.
      this.frameTimes = [];
      return;
    }
    // 멈춘 동안 찍은 정지 화면은 다시 그리는 첫 프레임에 더하지 않는다(그 프레임의 일이 아니다).
    this.stillStats = { drawCalls: 0, triangles: 0 };
    if (this.disposed || this.contextLost) return; // 컨텍스트가 되살아나면 그때 다시 돈다
    this.lastFrameTime = null;
    if (this.conditionsStale) this.applyConditions();
    this.renderNow();
    this.scheduleFrame();
  }

  /** 어둠 적응을 정한다(0 = 방금 올려다봄, 1 = 적응 끝). 1보다 작으면 그리기 시계를 따라 6초 비율로 다시 1이 된다. */
  setAdaptation(value: number): void {
    this.adaptation = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
    this.applyLook();
  }

  /** 비교 중: 켜 두는 동안 어둠 적응을 1 로 보고(setAdaptation 의 값은 적어 두기만 한다) 별똥별을 내지 않는다. 끄면 전의 동작으로 돌아간다. */
  setSteadyView(on: boolean): void {
    if (this.steady === on) return;
    this.steady = on;
    // 끌 때 하늘이 어두워지지 않게 적응 1 에서 이어 간다. 그 뒤의 setAdaptation 만 값을 바꾼다.
    if (!on) this.adaptation = 1;
    this.applyLook();
    this.updateEffects();
  }

  /** WebGL 컨텍스트를 되살린 뒤 한 번씩 부른다. 푸는 함수를 돌려준다. */
  onRestored(listener: () => void): () => void {
    this.restoredListeners.add(listener);
    return () => {
      this.restoredListeners.delete(listener);
    };
  }

  /**
   * 하늘 시점으로 그 조건의 하늘을 한 번 그려 into 에 옮긴다(into 의 크기는 살아 있는 캔버스의 픽셀 크기).
   * 지형·캐릭터·별똥별 없이, 반짝임을 멈춘 값으로, 어둠 적응 1. 방위 글자와 (options.names 이면) 별자리 이름은
   * into 의 2D 로 살아 있는 이름표와 같은 자리·같은 글꼴 크기로 그린다. 한 번의 동기 호출 안에서 끝나고, 끝나면(실패해도)
   * 살아 있는 상태를 되돌린다: 장소·순간·시선·카메라·표시 설정·효과·어둠 적응·층의 보이기·그리기 여부·이름표,
   * 그림 층의 고르기(살아 있는 시선으로 다시 고른다)와 밝기.
   * 되돌리지 않는 것(그림): 정지 화면은 이미 받은 그림의 텍스처를 상한 없이 올리고, 텍스처는 보관소가 놓을 때까지 남는다.
   * 그래서 살아 있는 쪽이 고른 그림 가운데 아직 올리지 못했던 것이 찍은 뒤 바로 보일 수 있다(살아 있는 쪽이 고르지 않은 그림은 보이지 않는다).
   * 또 정지 화면이 고른 그림은 붙들어 둔다(releaseStillArt 까지). 그리기가 켜져 있었으면 살아 있는 조건으로 한 번 더 그려
   * 캔버스에 정지 화면의 하늘이 남지 않게 한다.
   * 그리기 루프를 시작하거나 멈추지 않고, 반짝임의 시계나 별똥별의 상태를 바꾸지 않는다.
   * WebGL 컨텍스트를 잃은 동안이거나, 살아 있는 장소·순간이 아직 없거나, 그리기·옮기기에 실패하면 false.
   */
  captureStill(req: StillRequest, into: HTMLCanvasElement): boolean {
    if (this.disposed || this.contextLost || !this.layers || !this.applied) return false;
    const when = new Date(req.when.getTime());
    if (!Number.isFinite(when.getTime())) return false;
    const place: Place = { ...req.place };
    const view: View = { ...req.view };
    const options: SkyOptions = { ...req.options };
    const layers = this.layers;
    const visible = {
      world: layers.world.object.visible,
      meteors: layers.meteors.object.visible,
      glints: layers.glints.object.visible,
      lines: layers.lines.object.visible,
    };
    let ok = false;
    try {
      const sky = this.applySky(place, when);
      const look = skyLook(sky.sunAltDeg, sky.moonWash, 1);
      layers.dome.setLook(look);
      layers.stars.setGain(look.starGain);
      layers.milkyWay.setGain(look.milkyWayGain);
      layers.stars.setTime(STILL_TWINKLE_SEC);
      layers.world.object.visible = false;
      layers.meteors.object.visible = false;
      layers.glints.object.visible = false;
      layers.lines.object.visible = options.lines;
      orientCamera(this.camera, view);
      // 그림은 살아 있는 그리기와 같은 길로: 정지 화면의 회전과 밝기 계수. 살아 있는 그림을 놓지 않게 함께 keep 한다.
      // 이미 불러온 것은 이 한 번에 모두 올린다(상한 없음). 고른 것은 붙들어 두고(되돌리는 keep 보다 먼저), 다 받아지면 비교가 다시 찍는다.
      const stillArt = this.artLayer.update(this.artView(), options.art, layers.stars.gain(), this.clockSec * 1000, this.artLive.wanted, Infinity);
      this.artPinned = options.art ? stillArt.wanted : [];
      this.renderer.render(this.scene, this.camera);
      this.countStill();
      if (this.glLost()) return false; // 컨텍스트를 잃었다: 붙든 것은 두고, 되살아난 뒤 다시 찍는다
      into.width = this.canvas.width;
      into.height = this.canvas.height;
      this.copyTo(this.canvas, into);
      const ctx = into.getContext('2d');
      if (!ctx) throw new Error('정지 화면의 2D 컨텍스트를 얻지 못했어요.');
      this.drawStillGround(ctx, into, view, climateOf(place), sky.sunAltDeg);
      this.drawStillLabels(ctx, sky, options);
      ok = true;
    } catch (err) {
      this.artPinned = [];
      console.warn('하늘의 정지 화면을 만들지 못했어요.', err);
    } finally {
      this.restoreLive(visible);
    }
    return ok;
  }

  /** 꾸밈 효과를 켜고 끈다. 별똥별을 끄면 날고 있던 것도 바로 사라진다. */
  setEffects(effects: SkyEffects): void {
    this.effects = { ...effects };
    this.updateEffects();
  }

  /** 지금의 분위기 상태(테스트와 `?debug=1` 용). */
  ambience(): {
    adaptation: number;
    look: SkyLook;
    twinkle: boolean;
    meteorVisible: boolean;
    glintVisible: boolean;
    milkyWayVisible: boolean;
    milkyWayTextureVersion: number;
  } {
    return {
      adaptation: this.effectiveAdaptation(),
      look: this.look,
      twinkle: !this.reducedMotion,
      meteorVisible: this.layers?.meteors.object.visible ?? false,
      glintVisible: this.layers?.glints.object.visible ?? false,
      milkyWayVisible: this.layers?.milkyWay.object.visible ?? false,
      milkyWayTextureVersion: this.milkyWayTextureVersion,
    };
  }

  /** 별자리 그림의 정렬 자료. null 이면(불러오지 못함) 그림을 그리지 않는다. */
  setArtData(data: ArtData | null): void {
    this.artData = data;
    this.artLayer.setData(data);
  }

  /**
   * 별자리 그림 한 장을 다 받았을 때(받기에 성공할 때마다 한 번, 파일 이름). 실패한 받기(404 따위)는 알리지 않는다.
   * 이미 받은 그림을 다시 쓰는 것(다시 찍기)은 알리지 않는다. 버려졌다가 다시 받은 그림은 다시 알린다.
   * 그리기 루프가 도는 동안에는 다음 프레임에 보인다. 푸는 함수를 돌려준다.
   */
  onArtLoaded(listener: (file: string) => void): () => void {
    return this.artLayer.onLoaded(listener);
  }

  /** 그 파일이 마지막 정지 화면이 고른(붙들어 둔) 그림인가. 하늘 비교가 onArtLoaded 에서 다시 찍을지 정한다. */
  stillArtPinned(file: string): boolean {
    return this.artPinned.includes(file);
  }

  /** 붙들어 둔 그림을 놓는다(하늘 비교를 그만둘 때). 다음 살아 있는 그리기부터 살아 있는 그림만 keep 한다. */
  releaseStillArt(): void {
    this.artPinned = [];
  }

  /** 별자리 그림의 지금 상태(`?debug=1` 과 테스트용). pinned 는 마지막 정지 화면이 고른 파일들. */
  artState(): { on: boolean; wanted: string[]; drawn: string[]; bytes: number; pinned: string[] } {
    return { on: this.options.art, wanted: [...this.artLive.wanted], drawn: [...this.artLive.drawn], bytes: this.artStore.bytes(), pinned: [...this.artPinned] };
  }

  /**
   * 그 그림의 세 정렬 별 자리를 그림을 놓은 행렬로 계산해 화면(CSS px)에 투영한다(`?debug=1` 의 정렬 확인용).
   * 행렬 → J2000 방향 → 하늘 회전 → projectUnclipped. 자료에 없거나 놓지 못한 그림이면 null, 카메라 뒤의 점은 빠진다.
   */
  artAnchorsScreen(iau: string): { anchors: { hip: number; x: number; y: number }[] } | null {
    const item = this.artData?.items.find((i) => i.iau === iau);
    const p = this.artLayer.placement(iau);
    if (!item || !p) return null;
    const { m } = p;
    const anchors: { hip: number; x: number; y: number }[] = [];
    for (const a of item.anchors) {
      const dir = new THREE.Vector3(m[0] * a.u + m[1] * a.v + m[2], m[3] * a.u + m[4] * a.v + m[5], m[6] * a.u + m[7] * a.v + m[8])
        .normalize()
        .applyMatrix4(this.skyGroup.matrix)
        .normalize();
      const xy = this.projectUnclipped(sceneToHorizontal(dir));
      if (xy) anchors.push({ hip: a.hip, ...xy });
    }
    return { anchors };
  }

  /** 올린 은하수 텍스처의 크기(`?debug=1` 과 테스트용). */
  milkyWayTextureSize(): [number, number] | null {
    return this.layers?.milkyWay.textureSize() ?? null;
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
    this.layers?.markers.setPixelRatio(pixelRatio);
    this.labelsDirty = true;
    if (this.rendering) this.renderNow();
  }

  /**
   * 그리기 통계(`?debug=1` 과 측정용).
   * - paused: 화면(관측, 도감, 지도…)이 3D 를 덮어 그리기 루프를 멈췄다. 이때 drawCalls·triangles·fps 는 0 이다(그리지 않는다).
   * - drawCalls, triangles: 그리는 동안, 마지막 프레임이 렌더러에 낸 것. 그 프레임 전에 찍은 정지 화면(하늘 비교)과
   *   그 뒤의 되돌리기 그리기도 더한다. 멈춘 동안 찍은 정지 화면은 세지 않는다.
   * - lastRendered: 마지막으로 그린 살아 있는 프레임의 값(멈춘 동안에도 남는다. 지금 화면의 값이 아니다).
   */
  stats(): { paused: boolean; drawCalls: number; triangles: number; fps: number; lastRendered: { drawCalls: number; triangles: number } } {
    const lastRendered = { ...this.lastStats };
    if (!this.rendering) return { paused: true, drawCalls: 0, triangles: 0, fps: 0, lastRendered };
    const n = this.frameTimes.length;
    const avg = n ? this.frameTimes.reduce((a, b) => a + b, 0) / n : 0;
    return { paused: false, ...lastRendered, fps: avg > 0 ? 1000 / avg : 0, lastRendered };
  }

  /** 정지 화면 쪽의 렌더러 호출 하나를 센다(렌더러는 render 마다 info 를 새로 센다). */
  private countStill(): void {
    if (!this.rendering) return;
    const info = this.renderer.info.render;
    this.stillStats = { drawCalls: this.stillStats.drawCalls + info.calls, triangles: this.stillStats.triangles + info.triangles };
  }

  /**
   * 지평 좌표의 화면 자리(캔버스의 왼쪽 위에서 잰 CSS 픽셀). 이름표와 같은 카메라(원점, horizontalToScene)로 투영한다.
   * 카메라 뒤거나 화면 밖이면 null.
   */
  projectHorizontal(h: Horizontal): { x: number; y: number } | null {
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(...horizontalToScene(h));
    if (v.clone().applyMatrix4(this.camera.matrixWorldInverse).z >= 0) return null; // 카메라 뒤
    v.project(this.camera);
    const x = ((v.x + 1) / 2) * this.width;
    const y = ((1 - v.y) / 2) * this.height;
    if (!(x >= 0 && x <= this.width && y >= 0 && y <= this.height)) return null;
    return { x, y };
  }

  /** 화면 밖이어도 자리를 돌려준다(캔버스 CSS 픽셀, 밖이면 범위 밖의 값). 카메라 뒤면 null. */
  projectUnclipped(h: Horizontal): { x: number; y: number } | null {
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(...horizontalToScene(h));
    if (v.clone().applyMatrix4(this.camera.matrixWorldInverse).z >= 0) return null; // 카메라 뒤
    v.project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /** 기기가 허용하는 점 크기 상한(기기 픽셀, ALIASED_POINT_SIZE_RANGE). */
  maxPointSize(): number {
    return this.pointSizeLimit;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.cancelMilkyWayRetry();
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    document.removeEventListener('visibilitychange', this.onVisibilityChange, false);
    this.reducedMotionQuery?.removeEventListener?.('change', this.onReducedMotionChange);
    this.restoredListeners.clear();
    this.labels.dispose();
    this.dropLayers(true);
    this.artStore.clear();
    this.artLayer.dispose();
    this.skyGroup.remove(this.artLayer.group);
    this.artLive = { wanted: [], drawn: [] };
    this.artPinned = [];
    this.renderer.dispose();
  }

  // --- 자원 ---

  private buildResources(): void {
    this.generation++;
    this.pointSizeLimit = this.readPointSizeLimit();
    const dome = createSkyDome(SKY_RADIUS * 2);
    const milkyWay = createMilkyWay(SKY_RADIUS * 1.5, {
      maxSize: QUALITY_SETTINGS[this.quality].milkyWayMaxSize,
      ...(this.resizeImage ? { resize: this.resizeImage } : {}),
    });
    const stars = createStarField(this.data.stars, SKY_RADIUS, { glowScale: QUALITY_SETTINGS[this.quality].glowScale });
    const lines = createConstellationLines(this.data, SKY_RADIUS);
    const bodies = createBodiesLayer(SKY_RADIUS);
    const markers = createTargetMarkers(SKY_RADIUS);
    const world = createWorldLayer({ climate: this.climate, quality: this.quality });
    world.setCharacter(this.character);
    world.setLight(this.groundLevel);
    const meteors = createMeteors(SKY_RADIUS * 0.9, this.random);
    const glints = createGlints(SKY_RADIUS * 0.9, this.random);
    this.glintStars = brightGlintStars(this.data.stars, QUALITY_SETTINGS[this.quality].glowScale);
    for (const layer of [stars, bodies, markers]) {
      layer.setPixelRatio(this.pixelRatio);
      layer.setPointSizeLimit(this.pointSizeLimit);
    }
    lines.object.visible = this.options.lines;
    stars.setTwinkle(!this.reducedMotion);
    stars.setTime(this.clockSec);
    this.skyGroup.add(milkyWay.object, stars.object, lines.object, glints.object);
    this.scene.add(dome.object, bodies.object, markers.object, world.object, meteors.object);
    this.layers = { dome, milkyWay, stars, lines, bodies, markers, world, meteors, glints };
    this.placeWorld();
    this.uploadMilkyWay();
    this.applyConditions();
  }

  /** 은하수 그림을 받는다. 이미 있거나 받는 중이면 아무것도 하지 않는다. 실패하면 은하수 없이 그리고 조금 뒤 다시 받는다. */
  private loadMilkyWay(): void {
    if (this.disposed || this.milkyWayImage || this.milkyWayLoading) return;
    this.cancelMilkyWayRetry();
    this.milkyWayLoading = true;
    let pending: Promise<TexImageSource>;
    try {
      pending = this.loadImage(MILKY_WAY_URL);
    } catch (err) {
      pending = Promise.reject(err);
    }
    pending.then(
      (image) => {
        this.milkyWayLoading = false;
        if (this.disposed) return;
        this.milkyWayImage = image;
        this.uploadMilkyWay();
      },
      (err: unknown) => {
        this.milkyWayLoading = false;
        if (this.disposed) return;
        // 은하수 없이도 하늘은 그린다.
        console.warn('은하수 그림을 불러오지 못했어요.', err);
        this.scheduleMilkyWayRetry();
      },
    );
  }

  private scheduleMilkyWayRetry(): void {
    if (this.milkyWayRetryTimer !== null || this.milkyWayRetries >= MILKY_WAY_RETRY_DELAYS_MS.length) return;
    const delay = MILKY_WAY_RETRY_DELAYS_MS[this.milkyWayRetries++];
    this.milkyWayRetryTimer = this.setTimer(() => {
      this.milkyWayRetryTimer = null;
      this.loadMilkyWay();
    }, delay);
  }

  private cancelMilkyWayRetry(): void {
    if (this.milkyWayRetryTimer !== null) this.clearTimer(this.milkyWayRetryTimer);
    this.milkyWayRetryTimer = null;
  }

  /** 지금 층에 은하수 그림을 텍스처로 올린다. 층을 새로 만들 때마다(컨텍스트 복구 포함) 다시 부른다. */
  private uploadMilkyWay(): void {
    if (!this.layers || !this.milkyWayImage) return;
    this.layers.milkyWay.setImage(this.milkyWayImage);
    this.milkyWayTextureVersion++;
  }

  /**
   * 장면에서 층을 뗀다. 컨텍스트를 잃었다 되찾은 경우에는 옛 GPU 객체가 이미 무효라서
   * dispose 를 부르지 않는다(무효한 객체를 지우려다 경고가 나지 않게). three 가 새 컨텍스트에 맞춰
   * 내부 상태를 새로 만들므로 옛 객체는 참조가 끊기면 정리된다.
   */
  private dropLayers(disposeGpu: boolean): void {
    if (!this.layers) return;
    const { dome, milkyWay, stars, lines, bodies, markers, world, meteors, glints } = this.layers;
    this.skyGroup.remove(milkyWay.object, stars.object, lines.object, glints.object);
    this.scene.remove(dome.object, bodies.object, markers.object, world.object, meteors.object);
    if (disposeGpu) for (const layer of [dome, milkyWay, stars, lines, bodies, markers, world, meteors, glints]) layer.dispose();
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

  private placeWorld(): void {
    const [x, y, z] = this.cameraPosition;
    this.layers?.world.object.position.set(-x, -y, -z);
  }

  private applyConditions(): void {
    this.conditionsStale = false;
    if (!this.layers || !this.conditions) return;
    const { place, when } = this.conditions;
    this.applied = this.conditions;
    this.climate = climateOf(place);
    this.layers.world.setClimate(this.climate);
    const sky = this.applySky(place, when);
    this.liveYears = sky.years;
    this.sunAltDeg = sky.sunAltDeg;
    this.groundLevel = groundLight(this.sunAltDeg);
    this.layers.world.setLight(this.groundLevel);
    this.moonWashLevel = sky.moonWash;
    this.labels.setNameGain(sky.gain);
    this.applyLook();

    // 이름마다 제 벡터에 쓴다(한 벡터를 함께 쓰면 88개가 모두 마지막 값이 된다).
    for (let i = 0; i < this.anchors.length; i++) anchorDirection(this.anchors[i], sky.years, sky.matrix, this.anchorDirs[i]);
    this.labels.setConstellationDirections(this.anchorDirs);
    this.labelsDirty = true;
  }

  /**
   * 하늘 층(별·선·은하수의 회전, 해·달·행성, 표식)에 장소·순간을 넣는다. 장면의 필드, 세계 층, 이름표,
   * 바탕·별·은하수의 분위기(skyLook)는 건드리지 않는다. 정지 화면도 이것만 쓴다.
   */
  private applySky(place: Place, when: Date): SkyApplied {
    const layers = this.layers!;
    const years = yearsSinceJ2000(when);
    const matrix = rotationMatrix(skyRotation(place, when), this.skyGroup.matrix);
    this.skyGroup.matrixWorldNeedsUpdate = true;
    const { sun, moon } = layers.bodies.update(place, when);
    const sunAltDeg = sun.horizontal.altDeg;
    // 선과 행성은 해의 고도만 따른다(눈의 적응·달빛과 무관한 안내와 밝은 천체).
    const gain = starVisibility(sunAltDeg);
    layers.stars.setYears(years);
    layers.lines.setYears(years);
    layers.lines.setGain(gain);
    layers.bodies.setGain(gain);
    // 표식은 별자리 선과 같은 세기로 흐려지고, 자리는 지평 좌표에서 다시 계산한다(천왕성·해왕성, 별의 고유운동).
    layers.markers.setGain(gain);
    layers.markers.update(place, when);
    return { sunAltDeg, moonWash: moonWash(moon.horizontal.altDeg, moon.illuminatedFraction), gain, years, matrix };
  }

  /** 정지 화면 뒤: 하늘 층·분위기·반짝임 시계·층의 보이기·카메라를 살아 있는 값으로 되돌리고, 그리기가 켜져 있으면 한 번 그린다. */
  private restoreLive(visible: { world: boolean; meteors: boolean; glints: boolean; lines: boolean }): void {
    const layers = this.layers;
    if (!layers) return;
    if (this.applied) this.applySky(this.applied.place, this.applied.when);
    this.applyLook();
    layers.stars.setTime(this.clockSec);
    layers.world.object.visible = visible.world;
    layers.meteors.object.visible = visible.meteors;
    layers.glints.object.visible = visible.glints;
    layers.lines.object.visible = visible.lines;
    orientCamera(this.camera, this.view);
    this.updateLiveArt(0); // 정지 화면의 그림이 살아 있는 화면에 남지 않게(새 텍스처는 만들지 않는다)
    this.skyGroup.updateMatrixWorld(true); // 그리지 않을 때도 정지 화면의 세계 행렬이 남지 않게
    // 이름표는 그대로 둔다(정지 화면은 이름표를 건드리지 않았다). 다음 프레임의 그리기와 같은 상태로 한 번 그린다.
    if (!this.rendering || this.disposed || this.contextLost || this.glLost()) return;
    try {
      this.renderer.render(this.scene, this.camera);
      this.countStill();
    } catch (err) {
      console.warn(err);
    }
  }

  /** 렌더러의 컨텍스트가 잃었다고 말하는가(잃음 이벤트는 비동기로 오므로 그리기 직후 확인한다). */
  private glLost(): boolean {
    try {
      return this.renderer.getContext().isContextLost?.() === true;
    } catch {
      return false;
    }
  }

  /**
   * 정지 화면의 지평선 아래를 살아 있는 장면의 둘레 바닥과 같은 색으로 채운다. 기울기가 없으므로 땅의 윗선은
   * y = H/2·(1 + tan(고도 − e)/tan(세로 시야/2)) (CSS px) 의 가로줄이다. e 는 살아 있는 화면에서 땅이 끝나는 고도:
   * 카메라는 높이 0 의 둘레 바닥(반지름 600 m)보다 눈높이만큼 위에 있어 바닥의 바깥 테두리가 지평선보다 조금 아래(e < 0)에 보인다.
   * 위로 넘으면 모두, 아래로 넘으면 채우지 않는다.
   */
  private drawStillGround(ctx: CanvasRenderingContext2D, into: HTMLCanvasElement, view: View, climate: Climate, sunAltDeg: number): void {
    const DEG = Math.PI / 180;
    const edgeDeg = this.groundEdgeAltDeg(view.azDeg);
    const yCss = (this.height / 2) * (1 + Math.tan((view.altDeg - edgeDeg) * DEG) / Math.tan((view.fovDeg * DEG) / 2));
    const y = yCss * this.pixelRatio;
    if (!(y < into.height)) return;
    const top = Math.max(0, y);
    ctx.save();
    ctx.fillStyle = `#${litBackdropColor(climate, sunAltDeg).getHexString()}`;
    ctx.fillRect(0, top, into.width, into.height - top);
    ctx.restore();
  }

  /** 방위 azDeg 쪽에서 둘레 바닥의 바깥 테두리가 보이는 고도(도, 0 이하). 카메라의 자리(cameraPosition)에서 잰다. */
  private groundEdgeAltDeg(azDeg: number): number {
    const [cx, cy, cz] = this.cameraPosition;
    const ux = Math.sin(azDeg * (Math.PI / 180)); // 장면 좌표: 동 +X, 북 −Z
    const uz = -Math.cos(azDeg * (Math.PI / 180));
    const b = cx * ux + cz * uz;
    const dist = -b + Math.sqrt(Math.max(0, b * b - (cx * cx + cz * cz) + BACKDROP_RADIUS_M * BACKDROP_RADIUS_M));
    return dist > 0 ? -Math.atan2(cy, dist) / (Math.PI / 180) : 0;
  }

  /** 정지 화면의 2D 위에 방위 글자와 별자리 이름을 살아 있는 이름표와 같은 규칙·자리·글꼴 크기로 쓴다(CSS px × 픽셀 비율). */
  private drawStillLabels(ctx: CanvasRenderingContext2D, sky: SkyApplied, options: SkyOptions): void {
    const items: { text: string; h: Horizontal; kind: LabelSpot['kind'] }[] = CARDINAL_LABELS.map((c) => ({
      text: c.text,
      h: c.h,
      kind: 'cardinal',
    }));
    const nameGain = Math.min(1, Math.max(0, sky.gain));
    if (options.names && nameGain > 0) {
      this.data.constellations.forEach((c, i) => {
        const dir = anchorDirection(this.anchors[i], sky.years, sky.matrix);
        items.push({ text: c.nameKo, h: sceneToHorizontal(dir), kind: 'constellation' });
      });
    }
    const spots = labelSpots(cameraProjector(this.camera, this.width, this.height), items, { width: this.width, height: this.height });
    const pr = this.pixelRatio;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = LABEL_STYLE.shadowColor;
    ctx.shadowBlur = LABEL_STYLE.shadowBlurPx * pr; // 그림자 흐림은 변환을 따르지 않는다
    for (const spot of spots) {
      const style = LABEL_STYLE[spot.kind];
      ctx.font = `${style.fontWeight} ${style.fontPx * pr}px ${SYSTEM_FONT}`;
      ctx.fillStyle = style.color;
      ctx.globalAlpha = spot.kind === 'constellation' ? nameGain : 1;
      ctx.fillText(spot.text, spot.x * pr, spot.y * pr);
    }
    ctx.restore();
  }

  /** skyLook 을 다시 계산해 바탕·별·은하수에 준다. 적응이 바뀌므로 프레임마다 부른다. */
  private applyLook(): void {
    this.look = skyLook(this.sunAltDeg, this.moonWashLevel, this.effectiveAdaptation());
    if (!this.layers || !this.conditions) return;
    this.layers.dome.setLook(this.look);
    this.layers.stars.setGain(this.look.starGain);
    this.layers.milkyWay.setGain(this.look.milkyWayGain);
  }

  private meteorsEnabled(): boolean {
    return this.effects.meteors && !this.reducedMotion && !this.steady;
  }

  /**
   * 연출(별똥별, 반짝이는 별)을 그리기 시계로 진행한다. 새 별똥별은 지금 보는 화면 안에서 시작하고, 반짝이는 별은 그때 화면 안에
   * 보이는 밝은 별 가운데 하나다. 켜짐 조건은 둘 다 같다(효과 설정, 움직임 줄이기, 비교의 정지 화면).
   */
  private updateEffects(): void {
    if (!this.layers) return;
    const enabled = this.meteorsEnabled();
    const view = { azDeg: this.view.azDeg, altDeg: this.view.altDeg, fovDeg: this.view.fovDeg, aspect: this.camera.aspect };
    this.layers.meteors.update(this.clockSec, enabled, this.look.starGain, view);
    this.layers.glints.update(this.clockSec, enabled, this.look.starGain, this.glintFrame);
  }

  /** 반짝임이 시작할 때만 부른다: 살아 있는 하늘의 회전과 카메라로 화면 안의 밝은 별을 고른다. */
  private readonly glintFrame = (): GlintFrame => {
    const matrix = this.skyGroup.matrix;
    const up = new THREE.Vector3(0, 1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(matrix).transpose()).normalize();
    return {
      candidates: visibleGlintCandidates(this.glintStars, this.liveYears, matrix, this.camera),
      radPerCssPx: (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height,
      up: [up.x, up.y, up.z],
    };
  };

  private effectiveAdaptation(): number {
    return this.steady ? 1 : this.adaptation;
  }

  // --- 그리기 ---

  /**
   * 별자리 그림 층에 지금의 시선을 넣는다. centre 는 카메라의 시선(장면 좌표)에 하늘 회전의 전치(= 역)를 곱한 J2000 방향.
   * 밝기 계수는 이 그리기에서 별 층에 들어 있는 값 그대로다.
   */
  private artView(): ArtView {
    const dir = this.camera.getWorldDirection(this.artScratch.dir);
    const inverse = this.artScratch.inverse.setFromMatrix4(this.skyGroup.matrix).transpose();
    dir.applyMatrix3(inverse).normalize();
    // 천정(장면의 +Y)을 J2000 으로: 통째로 지평선 아래인 그림은 고르지 않는다.
    const up = this.artScratch.up.set(0, 1, 0).applyMatrix3(inverse).normalize();
    return { centre: [dir.x, dir.y, dir.z], fovDeg: this.camera.fov, aspect: this.camera.aspect, up: [up.x, up.y, up.z] };
  }

  /** maxUploads: 정지 화면 뒤에 살아 있는 상태를 되돌릴 때는 0(한 번의 captureStill 안에서 텍스처를 더 만들지 않는다). */
  private updateLiveArt(maxUploads?: number): void {
    if (!this.layers) return;
    // 그림이 꺼져 있으면(기본) 시선 계산을 건너뛴다. 층은 꺼짐 길에서 시선을 쓰지 않고 숨기기와 keep 만 한다.
    const view = this.options.art ? this.artView() : NO_ART_VIEW;
    this.artLive = this.artLayer.update(view, this.options.art, this.layers.stars.gain(), this.clockSec * 1000, this.artPinned, maxUploads);
  }

  private renderNow(): void {
    if (this.disposed || this.contextLost || !this.layers) return;
    if (this.labelsDirty) {
      this.labels.layout(this.camera, this.width, this.height);
      this.labelsDirty = false;
    }
    this.updateLiveArt();
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info.render;
    this.lastStats = { drawCalls: info.calls + this.stillStats.drawCalls, triangles: info.triangles + this.stillStats.triangles };
    this.stillStats = { drawCalls: 0, triangles: 0 };
  }

  private readonly onFrame = (time: number): void => {
    this.frameId = null;
    if (this.disposed || this.contextLost) return;
    let stepMs = 0;
    if (this.lastFrameTime !== null) {
      this.frameTimes.push(time - this.lastFrameTime);
      if (this.frameTimes.length > FPS_WINDOW) this.frameTimes.shift();
      stepMs = Math.min(MAX_FRAME_STEP_MS, Math.max(0, time - this.lastFrameTime));
    }
    this.lastFrameTime = time;
    this.advanceAmbience(time, stepMs);
    for (const listener of [...this.frameListeners]) {
      if (!this.frameListeners.has(listener)) continue; // 앞의 듣는 함수가 이번 프레임에 푼 것
      try {
        listener(stepMs);
      } catch (err) {
        if (!this.failedListeners.has(listener)) {
          this.failedListeners.add(listener);
          console.error(err);
        }
      }
    }
    this.renderNow();
    this.scheduleFrame();
  };

  /** 그리기 시계를 따라 어둠 적응, 반짝임, 별똥별을 진행한다. resize 등에서 부르는 renderNow 는 시계를 움직이지 않는다. */
  private advanceAmbience(timeMs: number, stepMs: number): void {
    this.clockSec = timeMs / 1000;
    if (!this.steady && this.adaptation < 1) this.adaptation = Math.min(1, this.adaptation + stepMs / ADAPTATION_MS);
    this.applyLook();
    if (!this.layers) return;
    this.layers.stars.setTime(this.clockSec);
    this.updateEffects();
  }

  private scheduleFrame(): void {
    if (this.frameId === null && this.rendering && !this.disposed && !this.contextLost) {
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
    this.artLayer.restore(); // 보관소의 그림으로 텍스처를 다시 만든다(다음 그리기부터 한 번에 둘씩)
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.labelsDirty = true;
    if (this.rendering) this.renderNow();
    this.scheduleFrame();
    this.loadMilkyWay();
    for (const listener of [...this.restoredListeners]) {
      if (!this.restoredListeners.has(listener)) continue;
      try {
        listener();
      } catch (err) {
        console.error(err);
      }
    }
  };

  private readonly onReducedMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    this.layers?.stars.setTwinkle(!this.reducedMotion);
    this.updateEffects();
  };

  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible' || this.contextLost || this.disposed) return;
    // 숨겨진 동안 쌓인 프레임 간격이 fps 평균을 망치지 않게 한다.
    this.lastFrameTime = null;
    if (this.rendering) this.renderNow();
    this.scheduleFrame();
    this.loadMilkyWay();
  };
}

/** anchorDirection 의 별 하나의 방향(한 번의 호출 안에서만 쓴다). */
const anchorStar = new THREE.Vector3();

/**
 * 별자리 이름 자리: 선에 쓰인 별들의 그 해 방향을 평균해 회전한 단위 벡터. out 에 써서 돌려준다(없으면 새로 만든다).
 * 흘려보내기의 프레임마다 88개를 구하므로 별마다 벡터를 새로 만들지 않는다.
 */
function anchorDirection(anchor: Anchor, years: number, m: THREE.Matrix4, out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
  const sum = out.set(0, 0, 0);
  for (let i = 0; i < anchor.dirs.length; i++) {
    const d = anchor.dirs[i];
    const p = anchor.pms[i];
    sum.add(anchorStar.set(d[0] + p[0] * years, d[1] + p[1] * years, d[2] + p[2] * years).normalize());
  }
  if (sum.lengthSq() === 0) sum.set(0, 0, 1);
  return sum.normalize().applyMatrix4(m).normalize();
}
