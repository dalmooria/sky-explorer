export interface SkyOptions {
  lines: boolean;
  names: boolean;
  /** 별자리 그림 */
  art: boolean;
}

/** 별자리 선·이름·그림의 처음 상태. 장면과 조절 화면이 같은 값에서 시작한다(선과 이름은 켬, 그림은 끔). */
export const DEFAULT_SKY_OPTIONS: Readonly<SkyOptions> = { lines: true, names: true, art: false };
