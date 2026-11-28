import { describe, expect, test } from 'vitest';
import { targetById } from '../targets/targets';
import { licenceText, PHOTO_FAILED, PHOTO_INTRO, PHOTO_LOADING, PHOTOS, photoFor, photoUrl } from './photos';

describe('the photo list', () => {
  test('15 photos, each for a real target', () => {
    expect(PHOTOS).toHaveLength(15);
    for (const p of PHOTOS) expect(targetById(p.targetId), p.targetId).toBeDefined();
  });

  test('photoFor finds the photo of a target and nothing for a target without one', () => {
    expect(photoFor('orion-nebula')?.file).toBe('orion-nebula.webp');
    expect(photoFor('epsilon-lyrae')?.file).toBe('epsilon-lyrae.jpg');
    for (const id of ['almach', 'acrux', 'moon', 'saturn', 'jupiter', 'andromeda', 'lmc', 'm81', 'm82', 'sun']) expect(photoFor(id)).toBeUndefined();
    expect(photoFor(null)).toBeUndefined();
    expect(photoFor(undefined)).toBeUndefined();
  });

  test('the address is same-origin, under the base path, in data/photos', () => {
    const url = photoUrl({ file: 'm13.webp' });
    expect(url).toBe(`${import.meta.env.BASE_URL}data/photos/m13.webp`);
    expect(url).not.toMatch(/^(?:[a-z]+:)?\/\//i);
  });

  test('the fixed sentences are the brief\'s, word for word', () => {
    expect(PHOTO_INTRO).toBe('우주 망원경이나 천문대가 찍은 실제 사진이야. 망원경에 눈을 대고 보는 모습과는 달라.');
    expect(PHOTO_LOADING).toBe('사진을 받고 있어.');
    expect(PHOTO_FAILED).toBe('사진을 받지 못했어. 나중에 다시 해 봐.');
  });

  test('licenceText is the name and the address', () => {
    expect(licenceText({ licence: 'CC0', licenceUrl: 'http://example.org/x' })).toBe('CC0 (http://example.org/x)');
  });
});
