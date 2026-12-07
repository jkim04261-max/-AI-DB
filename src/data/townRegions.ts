// 지시서(전국 17개 지역 2.5D 우리동네 지도 및 선택 부지 건물 건설):
// 지역별 지도 자산(public/assets/town/regions/*.webp)과 부지 좌표를
// 담는 설정 데이터. 향후 국가→광역→시·군·구→읍·면·동 구조로
// 확장할 때도 이 배열에 항목을 추가/세분화하기만 하면 되도록,
// 지역 하나당 {id, label, mapSrc, plots}만 갖는 평평한 구조로 둔다.
//
// 부지 좌표는 각 지역 지도 이미지(원본 비율 그대로, object-cover로
// 표시) 위의 백분율 좌표다. 17개 지역 전부 실제 고해상도 개별 원본을
// 받아, 그 그림에 그려진 빈 부지 핀/사각형의 실제 위치를 직접 측정해
// 전용 좌표를 썼다(공유 템플릿은 더 이상 쓰지 않는다 — 2026-12
// 세종·충북 교체로 마지막 2곳도 전용 좌표로 바뀌었다) — 대부분 5곳
// 이지만, 대구·경기·충북(8곳)·부산(교체 전)은 그림에 실제로 그려진
// 빈 부지 수가 각각 6/6/8/6(부산은 교체 후 5, 세종은 6)으로 측정돼
// 그 수 그대로 등록했다(부지 수를 5개로 맞추려고 실제 있는 부지를
// 빼거나 없는 부지를 지어내지 않았다).
//
// 지시서(2026-12 긴급 수정 — 지도 화질·타지역 노출 점검): 아직도
// 공유 템플릿을 쓰는 지역의 기존 이미지는 애초에 사용자가 제공한
// 지역 선택 메뉴용 4×4 격자 참고 이미지 한 장을 칸별로 자른
// 것이었고(진짜 개별 지도가 아님), 자를 때 경계가 부정확해 다음
// 지역 카드 테두리/배지 일부가 매 파일 하단에 같이 잘려 들어갔다
// (= "다른 지역 이미지 일부 노출" 신고의 직접 원인). 당초 10개
// 지역이 이 결함을 가지고 있었고, 전부 1920×965에서 1920×895로
// 균일하게 아래쪽만 다시 잘라 bleed만 제거했다(격자 참고 이미지
// 원본은 git 이력에 커밋된 적이 없어 더 나은 원본으로 다시 자를
// 방법이 없음 — 신규 고해상도 지도 제작 필요). 이후 사용자가 순차로
// 보내준 신규 개별 고해상도 원본으로 10개 중 8개(충남·전북·전남·
// 경남·광주·강원·대구·경기)를 교체했고, 이미 실제 원본이 있던
// 경북·대전(2회 교체)·울산·인천·부산 5곳도 더 높은 품질의 신규
// 원본으로 교체했다 — 매번 SHARED_TEMPLATE 대신 색상 기반 연결요소
// 분석(ImageMagick -connected-components)으로 각 그림에 실제로
// 그려진 빈 잔디 부지의 중심 좌표를 측정해 전용 좌표로 등록했다
// (다음으로 큰 블록과 면적 차이가 뚜렷해 경계가 명확함).
//
// 지시서(충청북도·세종특별자치시 건물짓기 지도 교체 및 부지 좌표
// 수정): 마지막으로 남아 있던 "신규 제작 필요" 2개 지역(세종·충북)을
// 사용자가 보내준 고해상도 개별 원본으로 교체했다. 원본(1671×941,
// 1672×941)은 다른 15개 지역의 표준 비율(1920×895, 약 2.145:1)보다
// 세로로 길어, 비율을 왜곡하지 않도록 위쪽 30px·아래쪽 132px를 잘라
// (타이틀 배지와 건물·부지가 모두 보존되는 선에서 라벨이 위쪽에
// 가깝다는 것을 실제로 확인한 뒤) 1671×779 비율로 맞추고 나서
// 1920×895로 업스케일했다(크롭 후 리사이즈라 좌표계 왜곡 없음). 다른
// 15개 지역과 같은 방식(numpy/scipy 기반 색상 연결요소 분석 —
// g-r>40, g-b>90인 밝은 연두색 평면 영역만 선택해 텍스처가 있는
// 나무·숲과 구분)으로 실제로 그려진 빈 잔디 부지를 찾았다 — 운동장
// 트랙(축구장)은 연두색이지만 빈 "건설 가능 부지"가 아니므로 좌표에서
// 제외했다. 충북은 8곳, 세종은 6곳이 측정되어 그 수 그대로 등록했다
// (5개로 맞추려고 실제 있는 부지를 빼거나 없는 부지를 지어내지
// 않았다). 이로써 "신규 제작 필요" 목록은 비었다.

export interface TownPlot {
  id: string
  label: string
  left: number
  top: number
  // 지시서(가상 마을 부지 확장): 이 소형 부지가 속한 원래 대형 부지의
  // id — 같은 largePlotGroup끼리는 서로 가까이 붙어 있으므로, 향후
  // "이웃 부지" 관련 로직(예: 같은 구역끼리 도로 공유)에 쓸 수 있게
  // 남겨둔다. 지금은 렌더링에 쓰지 않는다.
  largePlotGroup: string
}

export interface TownRegion {
  id: string
  label: string
  mapSrc: string
  plots: TownPlot[]
}

// 지시서(가상 마을 건설 부지 확장): 기존 대형 부지 1개를 소형 부지
// 10개로 쪼갠다 — 새 지도 그림을 그리지 않고 기존 2.5D 지도·좌표
// 체계를 그대로 유지하면서(지시서 "기존 지도 및 그래픽 유지"),
// 대형 부지의 원래 좌표를 중심으로 2행×5열의 작은 격자를 배치한다.
// 첫 번째 소형 부지(offsets[0])는 원래 대형 부지와 정확히 같은
// id·좌표를 쓴다 — 이미 그 좌표로 건설된 기존 캐릭터의
// building_plot_id가 그대로 유효해야 하기 때문이다(지시서 "이미
// 건설된 건물의 위치·소유권·등록 정보 보존", 하위 호환).
// 간격(가로 %p, 세로 %p)은 모든 지역 지도에 공통 적용되는 값이라
// 지도마다 빈 공터의 실제 폭이 달라, 일부 지역에서는 소형 부지가
// 도로·다른 건물과 시각적으로 겹칠 수 있다 — 추후 지역별 실측
// 좌표로 보정이 필요하면 이 간격만 좁히면 된다(최종 보고서에
// 명시한다).
const SUBPLOT_OFFSETS: [number, number][] = [
  [0, -2],
  [-6, -2],
  [-3, -2],
  [3, -2],
  [6, -2],
  [-6, 2],
  [-3, 2],
  [0, 2],
  [3, 2],
  [6, 2],
]

function clampPercent(value: number): number {
  return Math.min(97, Math.max(3, value))
}

// 대형 부지 배열(기존 5~6곳)을 각각 소형 부지 10개로 쪼갠다 — 지역당
// 최대 50~60개(지시서 "대형 부지 5개 기준 최대 50개")가 된다.
function subdivideLargePlots(largePlots: LargeTownPlot[]): TownPlot[] {
  return largePlots.flatMap((large) =>
    SUBPLOT_OFFSETS.map(([dx, dy], i) => ({
      id: i === 0 ? large.id : `${large.id}-${i + 1}`,
      label: i === 0 ? large.label : `${large.label}-${i + 1}`,
      left: clampPercent(large.left + dx),
      top: clampPercent(large.top + dy),
      largePlotGroup: large.id,
    })),
  )
}

// 소형 부지로 쪼개기 전의 "대형 부지" 1개 — 지금까지 이 파일에 쓰던
// 좌표 그대로다(largePlotGroup이 없을 뿐).
type LargeTownPlot = Omit<TownPlot, 'largePlotGroup'>

// 17개 지역 지도는 public/assets/town/regions/*.webp에 있다 — Vite가
// 빌드 타임에 처리하는 src/assets 자산과 달리, public/ 밑의 파일은
// 그대로 복사되어 고정된 절대 경로로 서빙된다. 화면은 이 중 현재
// 선택된 지역 하나만 <img loading="lazy">로 렌더링하므로(지시서
// "현재 선택된 지역의 지도만 로딩"), 17장을 한꺼번에 내려받지 않는다.
function regionImageSrc(fileBase: string): string {
  return `/assets/town/regions/${fileBase}.webp`
}

const TOWN_REGIONS_RAW: { id: string; label: string; mapSrc: string; plots: LargeTownPlot[] }[] = [
  // 지시서(전국 17개 시·도 고화질 2.5D 지도 교체): 서울·부산은 사용자가
  // 새로 보내준 지역별 개별 고해상도 원본(랜드마크로 식별 — 서울은
  // 남산타워+한강, 부산은 광안대교+해운대)으로 지도 자체를 교체했다.
  // 이 두 지역은 그림이 완전히 바뀌었으므로 공유 템플릿 좌표를 쓰지
  // 않고, 새 그림에 실제로 그려진 초록 빈 부지(노란 울타리 사각형)의
  // 중심 좌표를 색상 기반 연결요소 분석으로 직접 측정해 전용 좌표를
  // 썼다 — 부산은 실측 결과 빈 부지가 6개 발견되어(최소 5개 조건을
  // 넘음) 전부 등록했다.
  // 서울: 2026-12 사용자가 더 높은 품질의 고해상도 개별 원본(남산
  // 타워+한강 연상 강+다리+학교+병원 랜드마크로 식별)으로 재교체 —
  // 새 그림 기준으로 색상 연결요소 분석을 다시 실행해 실측 좌표
  // 5곳을 갱신했다.
  {
    id: 'seoul',
    label: '서울특별시',
    mapSrc: regionImageSrc('seoul'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 18.5, top: 79.9 },
      { id: 'plot-2', label: '부지 2', left: 33.0, top: 63.6 },
      { id: 'plot-3', label: '부지 3', left: 80.4, top: 59.3 },
      { id: 'plot-4', label: '부지 4', left: 32.4, top: 35.5 },
      { id: 'plot-5', label: '부지 5', left: 79.9, top: 35.9 },
    ],
  },
  // 부산: 2026-12 사용자가 더 높은 품질의 고해상도 개별 원본(분홍색
  // 사장교+해안 빌딩+리조트 해변+요트+전망대·정자각 랜드마크로 식별)
  // 으로 재교체 — 새 그림 기준으로 색상 연결요소 분석을 다시 실행해
  // 실측 좌표 5곳을 갱신했다(새 그림에는 실제로 그려진 빈 부지가
  // 5곳이라 기존 6곳에서 줄었다 — 억지로 6개를 유지하지 않았다).
  {
    id: 'busan',
    label: '부산광역시',
    mapSrc: regionImageSrc('busan'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 21.2, top: 54.9 },
      { id: 'plot-2', label: '부지 2', left: 70.6, top: 74.4 },
      { id: 'plot-3', label: '부지 3', left: 69.3, top: 53.0 },
      { id: 'plot-4', label: '부지 4', left: 64.1, top: 34.1 },
      { id: 'plot-5', label: '부지 5', left: 25.4, top: 32.3 },
    ],
  },
  // 대구광역시: 2026-12 사용자가 보내준 고해상도 개별 원본(흰색 아치
  // 기념탑+황금 구체+분수대+한옥 정자 랜드마크로 식별)으로 교체 —
  // 색상 연결요소 분석에서 면적 상위 6개 블록이 전부 뚜렷한 사각형
  // 빈 잔디로 확인되어(7번째부터 면적이 10배 이상 급감) 6곳 모두
  // 실측 좌표로 등록했다. 이로써 "신규 제작 필요" 목록에서 제외한다.
  {
    id: 'daegu',
    label: '대구광역시',
    mapSrc: regionImageSrc('daegu'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 85.0, top: 53.9 },
      { id: 'plot-2', label: '부지 2', left: 28.8, top: 92.9 },
      { id: 'plot-3', label: '부지 3', left: 34.1, top: 70.0 },
      { id: 'plot-4', label: '부지 4', left: 14.7, top: 50.2 },
      { id: 'plot-5', label: '부지 5', left: 76.1, top: 25.3 },
      { id: 'plot-6', label: '부지 6', left: 40.1, top: 33.0 },
    ],
  },
  // 인천: 2026-12 사용자가 더 높은 품질의 고해상도 개별 원본(공항+
  // 사장교+대형 교량+관람차+항만 크레인 랜드마크로 식별)으로 재교체 —
  // 새 그림 기준으로 색상 연결요소 분석을 다시 실행해 실측 좌표
  // 5곳을 갱신했다.
  {
    id: 'incheon',
    label: '인천광역시',
    mapSrc: regionImageSrc('incheon'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 52.8, top: 82.6 },
      { id: 'plot-2', label: '부지 2', left: 82.8, top: 60.9 },
      { id: 'plot-3', label: '부지 3', left: 31.4, top: 65.7 },
      { id: 'plot-4', label: '부지 4', left: 28.3, top: 31.7 },
      { id: 'plot-5', label: '부지 5', left: 73.8, top: 32.5 },
    ],
  },
  // 광주광역시: 2026-12 사용자가 보내준 고해상도 개별 원본(흰색 쌍기둥
  // 기념탑+광장+탑+곡선형 실내체육관 랜드마크로 식별)으로 교체 — 실측
  // 좌표 5곳. 이로써 "신규 제작 필요" 목록에서 제외한다.
  {
    id: 'gwangju',
    label: '광주광역시',
    mapSrc: regionImageSrc('gwangju'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 53.6, top: 75.3 },
      { id: 'plot-2', label: '부지 2', left: 80.4, top: 61.5 },
      { id: 'plot-3', label: '부지 3', left: 27.7, top: 58.2 },
      { id: 'plot-4', label: '부지 4', left: 26.2, top: 33.9 },
      { id: 'plot-5', label: '부지 5', left: 71.5, top: 31.6 },
    ],
  },
  // 대전: 2026-12 사용자가 한빛탑(높은 탑)+위성 안테나 건물까지 더
  // 뚜렷하게 들어간 고해상도 개별 원본으로 재교체(직전 교체본을 한
  // 번 더 정정) — 새 그림 기준으로 색상 연결요소 분석을 다시 실행해
  // 실측 좌표 5곳을 갱신했다.
  {
    id: 'daejeon',
    label: '대전광역시',
    mapSrc: regionImageSrc('daejeon'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 49.2, top: 76.9 },
      { id: 'plot-2', label: '부지 2', left: 32.2, top: 60.9 },
      { id: 'plot-3', label: '부지 3', left: 81.4, top: 53.7 },
      { id: 'plot-4', label: '부지 4', left: 27.4, top: 28.2 },
      { id: 'plot-5', label: '부지 5', left: 64.2, top: 28.9 },
    ],
  },
  // 울산: 2026-12 사용자가 더 높은 품질의 고해상도 개별 원본(고래
  // 동상+석유화학단지+항만+크레인+화물선 랜드마크로 식별)으로
  // 재교체 — 새 그림 기준으로 색상 연결요소 분석을 다시 실행해 실측
  // 좌표 5곳을 갱신했다.
  {
    id: 'ulsan',
    label: '울산광역시',
    mapSrc: regionImageSrc('ulsan'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 55.4, top: 74.9 },
      { id: 'plot-2', label: '부지 2', left: 24.0, top: 60.5 },
      { id: 'plot-3', label: '부지 3', left: 80.4, top: 60.6 },
      { id: 'plot-4', label: '부지 4', left: 72.6, top: 33.2 },
      { id: 'plot-5', label: '부지 5', left: 30.3, top: 33.1 },
    ],
  },
  // 세종특별자치시: 2026-12 사용자가 보내준 고해상도 개별 원본(시청·
  // 시의회·정부기관 중앙 청사+조치원읍·전의면·소정면·전동면·연서면·
  // 연기면·장군면·금남면·부강면·연동면 읍면 라벨 랜드마크로 식별)으로
  // 교체 — 색상 연결요소 분석에서 운동장 트랙을 제외하고 실측 좌표
  // 6곳을 등록했다.
  {
    id: 'sejong',
    label: '세종특별자치시',
    mapSrc: regionImageSrc('sejong'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 40.19, top: 29.59 },
      { id: 'plot-2', label: '부지 2', left: 61.87, top: 23.94 },
      { id: 'plot-3', label: '부지 3', left: 28.26, top: 40.95 },
      { id: 'plot-4', label: '부지 4', left: 77.57, top: 41.53 },
      { id: 'plot-5', label: '부지 5', left: 43.18, top: 78.63 },
      { id: 'plot-6', label: '부지 6', left: 72.46, top: 79.72 },
    ],
  },
  // 경기도: 2026-12 사용자가 보내준 고해상도 개별 원본(타원형 경기장+
  // 돔+탑+강 다리+놀이터 랜드마크로 식별)으로 교체 — 대구와 마찬가지로
  // 면적 상위 6개 블록이 전부 뚜렷한 사각형 빈 잔디로 확인되어 6곳
  // 모두 실측 좌표로 등록했다. 이로써 "신규 제작 필요" 목록에서
  // 제외한다.
  {
    id: 'gyeonggi',
    label: '경기도',
    mapSrc: regionImageSrc('gyeonggi'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 27.4, top: 85.0 },
      { id: 'plot-2', label: '부지 2', left: 24.4, top: 60.0 },
      { id: 'plot-3', label: '부지 3', left: 74.2, top: 66.5 },
      { id: 'plot-4', label: '부지 4', left: 75.4, top: 45.0 },
      { id: 'plot-5', label: '부지 5', left: 24.9, top: 32.1 },
      { id: 'plot-6', label: '부지 6', left: 72.1, top: 28.5 },
    ],
  },
  // 강원도: 2026-12 사용자가 보내준 고해상도 개별 원본(케이블카+산+
  // 전망탑+강+학교 운동장 랜드마크로 식별)으로 교체 — 실측 좌표
  // 5곳. 이로써 "신규 제작 필요" 목록에서 제외한다.
  {
    id: 'gangwon',
    label: '강원도',
    mapSrc: regionImageSrc('gangwon'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 24.8, top: 73.0 },
      { id: 'plot-2', label: '부지 2', left: 62.3, top: 66.6 },
      { id: 'plot-3', label: '부지 3', left: 87.2, top: 43.7 },
      { id: 'plot-4', label: '부지 4', left: 72.7, top: 31.0 },
      { id: 'plot-5', label: '부지 5', left: 28.6, top: 35.5 },
    ],
  },
  // 충청북도: 2026-12 사용자가 보내준 고해상도 개별 원본(충청북도
  // 도청 중앙 청사+분수광장+학교 운동장+공단 크레인+등대+다리
  // 랜드마크로 식별)으로 교체 — 색상 연결요소 분석에서 운동장 트랙을
  // 제외하고 실측 좌표 8곳을 등록했다(다른 지역보다 빈 잔디 부지가
  // 많이 그려져 있어 8곳 그대로 등록 — 대구·경기와 같은 원칙).
  {
    id: 'chungbuk',
    label: '충청북도',
    mapSrc: regionImageSrc('chungbuk'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 40.39, top: 25.16 },
      { id: 'plot-2', label: '부지 2', left: 61.01, top: 26.25 },
      { id: 'plot-3', label: '부지 3', left: 27.02, top: 35.37 },
      { id: 'plot-4', label: '부지 4', left: 80.25, top: 38.90 },
      { id: 'plot-5', label: '부지 5', left: 32.47, top: 67.14 },
      { id: 'plot-6', label: '부지 6', left: 69.27, top: 62.97 },
      { id: 'plot-7', label: '부지 7', left: 69.00, top: 86.97 },
      { id: 'plot-8', label: '부지 8', left: 49.82, top: 87.42 },
    ],
  },
  // 충청남도: 2026-12 사용자가 보내준 고해상도 개별 원본(등대+사장교+
  // 갯벌+언덕 위 성곽문+황금 들판+온실 랜드마크로 식별)으로 교체 —
  // ImageMagick 색상 연결요소 분석(연두색 잔디 마스크)에서 면적
  // 상위 5개 블록만 추출해 실측 좌표로 등록했다.
  {
    id: 'chungnam',
    label: '충청남도',
    mapSrc: regionImageSrc('chungnam'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 38.2, top: 30.8 },
      { id: 'plot-2', label: '부지 2', left: 72.2, top: 25.1 },
      { id: 'plot-3', label: '부지 3', left: 34.6, top: 60.0 },
      { id: 'plot-4', label: '부지 4', left: 71.3, top: 64.1 },
      { id: 'plot-5', label: '부지 5', left: 87.0, top: 41.0 },
    ],
  },
  // 전라북도: 2026-12 사용자가 보내준 고해상도 개별 원본(해상풍력+
  // 한옥 궁궐형 건물군+탑+하천 랜드마크로 식별)으로 교체 — 실측
  // 좌표 5곳.
  {
    id: 'jeonbuk',
    label: '전라북도',
    mapSrc: regionImageSrc('jeonbuk'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 47.4, top: 80.7 },
      { id: 'plot-2', label: '부지 2', left: 79.1, top: 57.8 },
      { id: 'plot-3', label: '부지 3', left: 30.6, top: 66.4 },
      { id: 'plot-4', label: '부지 4', left: 88.4, top: 39.3 },
      { id: 'plot-5', label: '부지 5', left: 32.0, top: 28.0 },
    ],
  },
  // 전라남도: 2026-12 사용자가 보내준 고해상도 개별 원본(케이블카+
  // 전망대+다도해 섬+차밭 느낌 계단식 밭 랜드마크로 식별)으로 교체 —
  // 실측 좌표 5곳.
  {
    id: 'jeonnam',
    label: '전라남도',
    mapSrc: regionImageSrc('jeonnam'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 29.9, top: 62.8 },
      { id: 'plot-2', label: '부지 2', left: 51.3, top: 74.2 },
      { id: 'plot-3', label: '부지 3', left: 76.7, top: 55.1 },
      { id: 'plot-4', label: '부지 4', left: 68.3, top: 26.2 },
      { id: 'plot-5', label: '부지 5', left: 31.6, top: 32.4 },
    ],
  },
  // 경상북도: 2026-12 사용자가 기존 실측 원본을 더 높은 품질의
  // 고해상도 개별 원본(경주 고분+한옥 궁문+석탑 랜드마크로 식별,
  // 기존과 동일 테마지만 신규 그림)으로 교체 요청 — 새 그림 기준으로
  // 색상 연결요소 분석을 다시 실행해 실측 좌표 5곳을 갱신했다.
  {
    id: 'gyeongbuk',
    label: '경상북도',
    mapSrc: regionImageSrc('gyeongbuk'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 49.1, top: 80.0 },
      { id: 'plot-2', label: '부지 2', left: 28.0, top: 61.6 },
      { id: 'plot-3', label: '부지 3', left: 26.9, top: 27.9 },
      { id: 'plot-4', label: '부지 4', left: 80.6, top: 47.0 },
      { id: 'plot-5', label: '부지 5', left: 70.5, top: 26.3 },
    ],
  },
  // 경상남도: 2026-12 사용자가 보내준 고해상도 개별 원본(조선소
  // 크레인+화물선+교량+등대 랜드마크로 식별)으로 교체 — 실측 좌표
  // 5곳.
  {
    id: 'gyeongnam',
    label: '경상남도',
    mapSrc: regionImageSrc('gyeongnam'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 53.7, top: 78.7 },
      { id: 'plot-2', label: '부지 2', left: 78.7, top: 52.2 },
      { id: 'plot-3', label: '부지 3', left: 33.5, top: 57.2 },
      { id: 'plot-4', label: '부지 4', left: 28.8, top: 27.9 },
      { id: 'plot-5', label: '부지 5', left: 66.5, top: 25.7 },
    ],
  },
  {
    id: 'jeju',
    label: '제주특별자치도',
    mapSrc: regionImageSrc('jeju'),
    plots: [
      { id: 'plot-1', label: '부지 1', left: 55.7, top: 68.8 },
      { id: 'plot-2', label: '부지 2', left: 28.8, top: 57.1 },
      { id: 'plot-3', label: '부지 3', left: 28.3, top: 24.2 },
      { id: 'plot-4', label: '부지 4', left: 74.2, top: 24.2 },
      { id: 'plot-5', label: '부지 5', left: 78.1, top: 52.0 },
    ],
  },
]

// 지시서(가상 마을 건설 부지 확장): 위 대형 부지 배열은 그대로 두고,
// 실제로 화면에 쓰는 TOWN_REGIONS만 각 지역의 대형 부지를 10개씩
// 소형 부지로 쪼개 내보낸다.
export const TOWN_REGIONS: TownRegion[] = TOWN_REGIONS_RAW.map((region) => ({
  ...region,
  plots: subdivideLargePlots(region.plots),
}))

export const DEFAULT_REGION_ID = 'seoul'

export function townRegionById(regionId: string | null | undefined): TownRegion | null {
  if (!regionId) return null
  return TOWN_REGIONS.find((r) => r.id === regionId) ?? null
}

// 지시서(건물 종류별 크기 차등 적용): 건물 유형에 따라 소형 부지를
// span칸만큼 인접해서 차지한다 — anchor(사용자가 실제로 클릭한
// 부지)부터, 같은 대형 부지 그룹 안에서 생성 순서대로 span개를
// 가져온다(subdivideLargePlots가 SUBPLOT_OFFSETS 순서 그대로
// flatMap하므로, 그룹 내 plots 배열 순서 = 생성 순서). 그룹 끝에
// 도달하면 거기서 멈춘다(다른 그룹을 침범하지 않음 — 지시서 "건물
// 확대 시 주변 도로 침범 방지"와 같은 취지).
export function plotSpanIds(region: TownRegion, anchorPlotId: string, span: number): string[] {
  const anchor = region.plots.find((p) => p.id === anchorPlotId)
  if (!anchor) return [anchorPlotId]
  const groupPlots = region.plots.filter((p) => p.largePlotGroup === anchor.largePlotGroup)
  const anchorIndex = groupPlots.findIndex((p) => p.id === anchorPlotId)
  if (anchorIndex < 0) return [anchorPlotId]
  return groupPlots.slice(anchorIndex, anchorIndex + span).map((p) => p.id)
}

// 프로필의 자유 입력 "지역/주소" 문구에서 17개 지역 중 하나를
// 최선으로 추정한다(완전 자동 연동용 구조화 필드가 아직 없으므로
// best-effort 매칭) — 못 찾으면 null(화면이 지역 선택을 보여준다).
// 지시서(충청북도·세종특별자치시 건물짓기 지도 교체 — 4번 "행정구역
// 매핑 검증"): "충북", "세종", "세종시" 같은 흔한 줄임말은 label에서
// 끝 접미사("도"/"특별자치시")만 떼는 기존 규칙으로는 못 찾는다
// ("충청북도".replace(...)="충청북"인데 "충북"은 그 부분문자열이
// 아니다) — 이 두 지역에 한해서만 별도 별칭을 추가한다(다른 15개
// 지역의 기존 매칭 동작은 건드리지 않는다).
const REGION_ALIASES: Record<string, string[]> = {
  chungbuk: ['충북'],
  sejong: ['세종'],
}

export function guessRegionIdFromAddress(address: string | null | undefined): string | null {
  if (!address) return null
  const text = address.trim()
  if (!text) return null
  const found = TOWN_REGIONS.find(
    (r) =>
      text.includes(r.label) ||
      text.includes(r.label.replace(/(특별시|광역시|특별자치시|특별자치도|도)$/, '')) ||
      (REGION_ALIASES[r.id] ?? []).some((alias) => text.includes(alias)),
  )
  return found?.id ?? null
}
