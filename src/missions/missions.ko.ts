// 출처: 이 파일의 글은 이 프로젝트가 직접 쓴 글이다(출처에서 가져온 글이 아니다). 처음 쓴 날: 2026-11-21(git 기록). 프로젝트 주인의 확인을 기다린다.
// 미션의 화면 문구. 여섯 미션의 설명은 계획서가 정한 고정 문장이다(출처 없음, 사용자 확인 필요).
// 구현자가 고치거나 더하지 않는다. 보기의 순서는 표의 순서이고, 보기와 결과(findings)의 짝은 missions.ts 에 있다.
// 예외(10-8, 2026-11-22): 미션의 질문·설명에서 '배율'과 '성단'이 처음 나오는 곳에 괄호로 쉬운 뜻을 한 번 붙였다(새 문구, 사용자 확인 필요).
import type { MissionId } from './missions';

export interface MissionCopy { title: string; question: string; choices: readonly string[]; explain: string }

export const MISSION_COPY: Record<MissionId, MissionCopy> = {
  placeOrion: {
    title: '지구 반대편의 오리온자리',
    question: '적도 건너편에서는 오리온자리가 어떻게 놓여 보일까?',
    choices: ['똑같이', '옆으로 누워서', '거꾸로'],
    explain: '지구가 둥글어서 장소가 바뀌면 머리 위와 지평선의 방향도 달라져. 그래서 같은 별자리도 다르게 기울어져 보여.',
  },
  placeLittleBear: {
    title: '북쪽과 남쪽의 작은곰자리',
    question: '두 곳 가운데 어디에서 작은곰자리가 더 높이 보일까?',
    choices: ['더 북쪽인 곳', '더 남쪽인 곳', '똑같아'],
    explain: '북쪽 하늘에서 별들이 도는 중심은 북쪽으로 갈수록 높아져. 작은곰자리는 그 중심 가까이에 있어.',
  },
  halfYearOrion: {
    title: '여섯 달 뒤의 오리온자리',
    question: '여섯 달 뒤 같은 시각에도 오리온자리가 보일까?',
    choices: ['두 때 모두 보여', '한 때만 보여', '두 때 모두 안 보여'],
    explain: '지구가 해 둘레를 돌면 같은 시각에 바라보는 하늘의 방향이 달라져. 그래서 계절마다 보이는 별자리가 달라.',
  },
  nightGreatBear: {
    title: '밤사이의 큰곰자리',
    question: '몇 시간 뒤에 큰곰자리는 어디에 있을까?',
    choices: ['그 자리에 그대로 있어', '다른 자리로 옮겨 가 있어'],
    explain: '지구가 하루에 한 바퀴 돌아서, 별들이 밤새 하늘을 도는 것처럼 보여.',
  },
  saturnTwoScopes: {
    title: '배율이 다른 두 장비로 본 토성',
    question: '배율(몇 배로 크게 보이는지)이 높은 쪽에서는 토성이 어떻게 보일까?',
    choices: ['더 크게', '똑같이', '더 작게'],
    explain: '배율이 높을수록 같은 천체가 더 크게 보여. 대신 한 번에 보이는 하늘은 좁아져.',
  },
  pleiadesTwoViews: {
    title: '쌍안경과 망원경의 플레이아데스',
    question: '성단(별이 모여 있는 무리) 전체가 한눈에 들어오는 쪽은 어디일까?',
    choices: ['쌍안경', '망원경', '둘 다'],
    explain: '넓게 퍼진 성단은 배율(몇 배로 크게 보이는지)이 낮고 시야가 넓은 장비로 봐야 한눈에 들어와.',
  },
};

export const SHORTFALL_TEXT = {
  wrongKind: '이 미션은 다른 것을 바꿔야 해.',
  wrongSubject: '이 미션의 대상으로 비교해 봐.',
  hemisphere: '적도 건너편의 도시와 비교해 봐.',
  latitude: '위도가 30도 넘게 다른 두 곳을 비교해 봐.',
  latitudeFar: '위도가 50도 넘게 다른 두 곳을 비교해 봐.',
  spanDays: '다섯 달에서 일곱 달 사이의 차이로 맞춰 봐.',
  clock: '두 날의 시각을 같게 맞춰 봐.',
  spanHours: '네 시간에서 열 시간 사이의 차이로 맞춰 봐.',
  magnification: '배율이 두 배 넘게 다른 두 망원경으로 비교해 봐.',
  needBinocular: '한쪽은 쌍안경이어야 해.',
} as const;
