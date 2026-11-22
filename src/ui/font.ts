// 앱의 글꼴 목록 한 곳. 글꼴 파일은 CSS(index.html 의 @font-face)만 불러온다. 불러오지 못하면 뒤의 시스템 글꼴이 그대로 쓰인다.
// index.html 의 body font-family, 살아 있는 이름표(labels.ts)와 정지 화면 이름표(sky-scene.ts)가 모두 이 값을 쓴다(font.test.ts 가 맞춰 본다).

/** `public/fonts/Galmuri11.woff2` 의 글꼴 이름(index.html 의 @font-face 가 붙이는 이름). */
export const UI_FONT_FAMILY = 'Galmuri11';

/** 글꼴 이름 다음에 지금까지 쓰던 시스템 글꼴 목록을 그대로 둔다. */
export const UI_FONT_STACK = `"${UI_FONT_FAMILY}", system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif`;

interface FontsLike {
  ready: Promise<unknown>;
  load(font: string): Promise<unknown>;
}

interface CompareLike {
  active(): boolean;
  /** 이미 있는 "100ms 안에서 모아 한 번 다시 찍기" 입구(표시 설정이 바뀔 때와 같은 길). */
  optionsChanged(): void;
}

/**
 * 글꼴이 다 불러와지면(`document.fonts.ready` 와 이 글꼴의 `load`) 하늘 비교가 진행 중일 때 정지 화면을 한 번 다시 찍는다.
 * 캔버스의 글자는 글꼴이 오기 전에 시스템 글꼴로 그려진 채 남기 때문이다. 불러오지 못하면 아무 일도 없고 시스템 글꼴이 남는다.
 */
export function retakeStillWhenFontLoads(fonts: FontsLike | undefined, compare: CompareLike): void {
  if (!fonts) return;
  let pending: Promise<unknown[]>;
  try {
    pending = Promise.all([fonts.ready, fonts.load(`16px "${UI_FONT_FAMILY}"`)]);
  } catch {
    return;
  }
  pending.then(
    () => {
      if (compare.active()) compare.optionsChanged();
    },
    () => {},
  );
}
