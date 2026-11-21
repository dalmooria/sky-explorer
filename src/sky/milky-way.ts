import * as THREE from 'three';

/**
 * 은하수: NASA SVS "Deep Star Maps 2020"의 milkyway_2020_4k_print.jpg(적도 좌표 ICRF/J2000, 정거원통도법).
 * 구 한 장(그리기 호출 한 번)을 J2000 적도 좌표로 만들어 별과 같은 회전(skyRotation)을 받는 묶음에 넣는다.
 * 그림 좌표는 equatorialToUv 하나로만 정한다. 구의 정점 UV 도 이 함수로 만든다.
 */

const DEG = Math.PI / 180;

/** 밝기 식(Rec. 709). 테스트와 셰이더가 같은 값을 쓴다. */
const LUMA: [number, number, number] = [0.2126, 0.7152, 0.0722];

/**
 * 적경·적위 → 그림의 UV. 그림 가운데가 적경 0시이고 적경은 왼쪽으로 커진다.
 * u 는 0 이상 1 미만, v = 1 이 천구의 북극(그림의 맨 윗줄, three 의 flipY = true 기준).
 */
export function equatorialToUv(raHours: number, decDeg: number): [number, number] {
  const u = 0.5 - raHours / 24;
  return [((u % 1) + 1) % 1, 0.5 + decDeg / 180];
}

/** UV → 그림의 픽셀(x 오른쪽, y 아래쪽, 맨 윗줄이 0). 텍스처를 flipY = true 로 올리는 것과 같은 약속. */
export function uvToPixel(u: number, v: number, width: number, height: number): [number, number] {
  return [Math.min(width - 1, Math.floor(u * width)), Math.min(height - 1, Math.floor((1 - v) * height))];
}

/** 0~255 RGB 의 밝기. */
export function luminance255(r: number, g: number, b: number): number {
  return LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
}

/**
 * 반지름 1 인 구. 정점은 (적경, 적위) 격자이고 방향 식은 starVectors 와 같다(x = cosδ cosα, y = cosδ sinα, z = sinδ).
 * 이음매(적경 12시)는 u = 0 과 u = 1 두 번 넣는다. 삼각형은 구 안쪽에서 보면 반시계 방향(FrontSide).
 */
export function buildMilkyWayGeometry(columns = 48, rows = 24): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const decDeg = 90 - (180 * j) / rows;
    const dec = decDeg * DEG;
    for (let i = 0; i <= columns; i++) {
      // 왼쪽 끝(u = 0)이 적경 12시, 오른쪽으로 갈수록 적경이 작아진다.
      const raHours = (0.5 - i / columns) * 24;
      const ra = raHours * 15 * DEG;
      positions.push(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));
      const [u, v] = equatorialToUv(raHours, decDeg);
      // 마지막 열은 첫 열과 같은 자리지만 u = 1 이어야 이음매에서 그림이 거꾸로 감기지 않는다.
      uvs.push(i === columns && u < 0.5 ? u + 1 : u, v);
    }
  }
  const index: number[] = [];
  const at = (i: number, j: number) => j * (columns + 1) + i;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i + 1, j + 1);
      const d = at(i, j + 1);
      if (j !== 0) index.push(a, d, b); // 북극 줄은 한 점으로 모이므로 위쪽 삼각형이 없다
      if (j !== rows - 1) index.push(b, d, c); // 남극 줄도 마찬가지
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

const VERTEX = /* glsl */ `
uniform float uRadius;
varying vec2 vUv;
varying float vUp;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position * uRadius, 1.0);
  vUp = world.y / uRadius;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uGain;
varying vec2 vUv;
varying float vUp;

const vec3 LUMA = vec3(${LUMA.map((x) => x.toFixed(4)).join(', ')});
// 그림의 아주 어두운 바탕은 빼고 띠만 남긴다. 세기와 빛깔은 작성자 판단.
const float FLOOR = 0.02;
const float STRENGTH = 0.55;
const vec3 TINT = vec3(0.86, 0.9, 1.0);

void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float lum = dot(texture2D(uMap, vUv).rgb, LUMA);
  float band = max(lum - FLOOR, 0.0) / (1.0 - FLOOR);
  // 지평선 가까이에서는 대기에 묻혀 흐려진다.
  float fade = smoothstep(0.0, 0.12, vUp);
  gl_FragColor = vec4(TINT * band * STRENGTH * uGain * fade, 1.0);
}
`;

export interface MilkyWay {
  readonly object: THREE.Mesh;
  /** 내려받은 그림을 GPU 텍스처로 올린다(maxSize 보다 크면 줄여서). null 이면 은하수를 그리지 않는다. */
  setImage(image: TexImageSource | null): void;
  /** 올린 텍스처의 크기(가로, 세로). 없으면 null. */
  textureSize(): [number, number] | null;
  /** 0~1 (skyLook 의 milkyWayGain). 0 이면 그리기 호출도 하지 않는다. */
  setGain(gain: number): void;
  dispose(): void;
}

/** 그림의 픽셀 크기(그림 요소는 원래 크기). 모르면 null. */
export function imageSize(image: TexImageSource): [number, number] | null {
  const im = image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const w = im.naturalWidth || im.width;
  const h = im.naturalHeight || im.height;
  return typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? [w, h] : null;
}

/** 크기 상한 안에 드는 크기(가로세로 비 유지, 정수). 이미 들면 null(줄이지 않는다). */
export function fitSize(width: number, height: number, maxSize: readonly [number, number]): [number, number] | null {
  const [mw, mh] = maxSize;
  if (width <= mw && height <= mh) return null;
  const k = Math.min(mw / width, mh / height);
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

/** 캔버스에 줄여 그린다. 2D 컨텍스트가 없거나 그리기가 던지면 원래 그림을 그대로 돌려준다(경고 한 번). */
export function resizeImageOnCanvas(image: TexImageSource, width: number, height: number): TexImageSource {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    console.warn('은하수 그림을 줄이지 못했어요(2D 컨텍스트 없음).');
    return image;
  }
  try {
    ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  } catch (err) {
    console.warn('은하수 그림을 줄이지 못했어요.', err);
    return image;
  }
  return canvas;
}

/** resize 가 던져도 원래 그림으로 이어 간다(은하수는 원래 크기로 그린다). */
function safeResize(resize: NonNullable<MilkyWayOptions['resize']>, image: TexImageSource, width: number, height: number): TexImageSource {
  try {
    return resize(image, width, height);
  } catch (err) {
    console.warn('은하수 그림을 줄이지 못했어요.', err);
    return image;
  }
}

export interface MilkyWayOptions {
  /** 그림의 크기 상한(가로, 세로). 넘으면 resize 로 줄여 올린다. 없으면 그대로. */
  maxSize?: readonly [number, number];
  /** 줄이는 방법. 기본은 캔버스(resizeImageOnCanvas). 테스트에서 바꿔 끼운다. */
  resize?: (image: TexImageSource, width: number, height: number) => TexImageSource;
}

export function createMilkyWay(radius: number, options: MilkyWayOptions = {}): MilkyWay {
  const geometry = buildMilkyWayGeometry();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: null },
      uGain: { value: 0 },
      uRadius: { value: radius },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const object = new THREE.Mesh(geometry, material);
  object.frustumCulled = false; // 위치는 셰이더에서 반지름을 곱해 정한다
  object.renderOrder = -1; // 별보다 먼저(뒤에) 그린다
  object.visible = false;

  let texture: THREE.Texture | null = null;
  let size: [number, number] | null = null;
  let gain = 0;
  const refresh = () => {
    object.visible = texture !== null && gain > 0.001;
  };

  return {
    object,
    setImage(image) {
      texture?.dispose();
      texture = null;
      size = null;
      if (image) {
        const own = imageSize(image);
        const fit = own && options.maxSize ? fitSize(own[0], own[1], options.maxSize) : null;
        const source = fit ? safeResize(options.resize ?? resizeImageOnCanvas, image, fit[0], fit[1]) : image;
        size = imageSize(source);
        texture = new THREE.Texture(source);
        // flipY = true: three 가 그림을 뒤집어 올려 그림의 맨 윗줄이 v = 1 에 온다. equatorialToUv 는 적위 +90°(천구 북극)를
        // v = 1 에 두고(그림의 맨 윗줄이 북극), uvToPixel 도 v = 1 을 맨 윗줄로 읽는다. false 면 하늘이 남북으로 뒤집힌다.
        texture.flipY = true;
        texture.colorSpace = THREE.NoColorSpace; // 셰이더가 값을 그대로 쓴다
        texture.wrapS = THREE.RepeatWrapping; // 적경 12시 이음매에서 둘러 감는다
        texture.wrapT = THREE.ClampToEdgeWrapping;
        texture.needsUpdate = true;
      }
      material.uniforms.uMap.value = texture;
      refresh();
    },
    textureSize: () => (size ? [size[0], size[1]] : null),
    setGain(value) {
      gain = value;
      material.uniforms.uGain.value = value;
      refresh();
    },
    dispose() {
      texture?.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
