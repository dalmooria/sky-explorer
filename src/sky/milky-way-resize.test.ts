// @vitest-environment jsdom
import type * as THREE from 'three';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMilkyWay, fitSize, resizeImageOnCanvas } from './milky-way';

const image = { width: 1024, height: 512 } as unknown as TexImageSource;

/** document.createElement('canvas') 가 돌려줄 캔버스의 getContext 를 바꿔 끼운다. */
function fakeCanvas(ctx: unknown) {
  const make = document.createElement.bind(document);
  const made: HTMLCanvasElement[] = [];
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    const el = make(tag);
    if (tag === 'canvas') {
      (el as HTMLCanvasElement).getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
      made.push(el as HTMLCanvasElement);
    }
    return el;
  }) as typeof document.createElement);
  return made;
}

afterEach(() => vi.restoreAllMocks());

describe('Milky Way downscale', () => {
  test('fitSize keeps the aspect and leaves images that already fit', () => {
    expect(fitSize(1024, 512, [512, 256])).toEqual([512, 256]);
    expect(fitSize(1024, 512, [1024, 512])).toBeNull();
    expect(fitSize(2000, 500, [512, 256])).toEqual([512, 128]);
  });

  test('resizeImageOnCanvas draws the image into a canvas of the new size', () => {
    const drawImage = vi.fn();
    const made = fakeCanvas({ drawImage });
    const out = resizeImageOnCanvas(image, 512, 256);
    expect(made).toHaveLength(1);
    expect(out).toBe(made[0]);
    expect([made[0].width, made[0].height]).toEqual([512, 256]);
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 512, 256);
  });

  test('no 2D context: the original image comes back, with one warning', () => {
    fakeCanvas(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resizeImageOnCanvas(image, 512, 256)).toBe(image);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('a drawImage that throws: the original image comes back, with one warning', () => {
    fakeCanvas({ drawImage: () => { throw new Error('tainted'); } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resizeImageOnCanvas(image, 512, 256)).toBe(image);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('setImage: a resize that throws falls back to the original image; the Milky Way is still drawn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mw = createMilkyWay(1500, { maxSize: [512, 256], resize: () => { throw new Error('boom'); } });
    expect(() => mw.setImage(image)).not.toThrow();
    expect(mw.textureSize()).toEqual([1024, 512]);
    const tex = (mw.object.material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.Texture;
    expect(tex.image).toBe(image);
    mw.setGain(1);
    expect(mw.object.visible).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    mw.dispose();
  });

  test('setImage through the default canvas path uploads the reduced canvas', () => {
    const made = fakeCanvas({ drawImage: vi.fn() });
    const mw = createMilkyWay(1500, { maxSize: [512, 256] });
    mw.setImage(image);
    expect(mw.textureSize()).toEqual([512, 256]);
    expect(((mw.object.material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.Texture).image).toBe(made[0]);
    mw.dispose();
  });
});
