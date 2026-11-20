import type { Place } from '../astro/types';

/** 1단계용 5곳. 30곳 전체는 2단계에서 만든다. */
export const PLACES: Place[] = [
  { id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' },
  { id: 'quito', nameKo: '키토', latDeg: -0.18, lonDeg: -78.47, elevationM: 2850, timeZone: 'America/Guayaquil' },
  { id: 'sydney', nameKo: '시드니', latDeg: -33.87, lonDeg: 151.21, elevationM: 50, timeZone: 'Australia/Sydney' },
  { id: 'tromso', nameKo: '트롬쇠', latDeg: 69.65, lonDeg: 18.96, elevationM: 50, timeZone: 'Europe/Oslo' },
  { id: 'newyork', nameKo: '뉴욕', latDeg: 40.71, lonDeg: -74.01, elevationM: 10, timeZone: 'America/New_York' },
];
