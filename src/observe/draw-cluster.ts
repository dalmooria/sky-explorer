// 산개성단 그리기: 데이터에 있는 별만, 그 날짜의 자리에 점으로. 성운기나 꾸밈은 그리지 않는다.
// 별의 수(clusterDetail)는 그린 별과 같은 목록(합치고 옮긴 별)과 같은 중심으로 센다.
import { clusterDetail } from './detail';
import { catalogueNotice, fieldStarsNear, inView } from './field-stars';
import type { DrawInput, DrawResult, Note, ObserveFrame } from './frame';
import { stepNote } from './note-role';
import { fillDot, starColor, starRadiusPx } from './star-dot';

export function drawCluster(ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput): DrawResult {
  const t = input.target;
  const centre = t.position;
  if (!centre) return { notes: [], drew: false };
  // 시야 근처의 별만 옮긴다(시야 밖의 별은 그리지도 세지도 않는다). 세기와 그리기가 같은 목록을 쓴다.
  const stars = fieldStarsNear(input, centre, frame.shownFieldDeg / 2);
  const detail = clusterDetail(t, stars, frame.limitingMag, frame.shownFieldDeg, frame.optics.trueFovBasis, {
    trueFovDeg: frame.optics.trueFovDeg,
    instrumentLimitMag: frame.optics.limitingMag,
  });
  const notes: Note[] = detail.steps.map(stepNote);
  const shown = inView(stars, centre, frame);
  for (const s of shown) {
    fillDot(ctx, frame.cx + frame.px(s.x), frame.cy + frame.px(s.y), starRadiusPx(s.mag, frame.limitingMag, frame.radiusPx), starColor(s.ci));
  }
  // R16: 자료가 담은 등급보다 깊이 보이면 그렇다고 한다(마지막 줄)
  const notice = catalogueNotice(t, frame);
  if (notice) notes.push(notice);
  return { notes, drew: shown.length > 0 };
}
