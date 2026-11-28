// 지시서(전국 17개 지역 2.5D 우리동네 지도 및 선택 부지 건물 건설):
// 지역별 지도 자산(public/assets/town/regions/*.webp)과 부지 좌표를
// 담는 설정 데이터. 향후 국가→광역→시·군·구→읍·면·동 구조로
// 확장할 때도 이 배열에 항목을 추가/세분화하기만 하면 되도록,
// 지역 하나당 {id, label, mapSrc, plots}만 갖는 평평한 구조로 둔다.
//
// 부지 좌표는 각 지역 지도 이미지(원본 비율 그대로, object-cover로
// 표시) 위의 백분율 좌표다. 16개 합본 분할 지역은 공유 템플릿
// 좌표([[14,68],[30,36],[50,15],[85,32],[85,72]])를 기본으로 쓰고,
// 겹치는 부지(건물 옥상·하천·도로와 겹침)만 제외했다 — 무리하게
// 배치하지 말고 "추가 이미지가 필요한 지역"으로 보고하라는 지시에
// 따른 것이다(최종 보고서에 지역별 제외 내역을 명시한다). 제주는
// 원본 그림에 이미 "부지 1~5" 핀이 그려져 있어, 그 핀 위치를 직접
// 측정해 전용 좌표를 썼다.

export interface TownPlot {
  id: string
  label: string
  left: number
  top: number
}

export interface TownRegion {
  id: string
  label: string
  mapSrc: string
  plots: TownPlot[]
}

const SHARED_TEMPLATE: [number, number][] = [
  [14, 68],
  [30, 36],
  [50, 15],
  [85, 32],
  [85, 72],
]

function templatePlots(excludeIndexes: number[] = []): TownPlot[] {
  return SHARED_TEMPLATE.map((_, i) => i)
    .filter((i) => !excludeIndexes.includes(i))
    .map((i) => ({
      id: `plot-${i + 1}`,
      label: `부지 ${i + 1}`,
      left: SHARED_TEMPLATE[i][0],
      top: SHARED_TEMPLATE[i][1],
    }))
}

// 17개 지역 지도는 public/assets/town/regions/*.webp에 있다 — Vite가
// 빌드 타임에 처리하는 src/assets 자산과 달리, public/ 밑의 파일은
// 그대로 복사되어 고정된 절대 경로로 서빙된다. 화면은 이 중 현재
// 선택된 지역 하나만 <img loading="lazy">로 렌더링하므로(지시서
// "현재 선택된 지역의 지도만 로딩"), 17장을 한꺼번에 내려받지 않는다.
function regionImageSrc(fileBase: string): string {
  return `/assets/town/regions/${fileBase}.webp`
}

export const TOWN_REGIONS: TownRegion[] = [
  { id: 'seoul', label: '서울특별시', mapSrc: regionImageSrc('seoul'), plots: templatePlots() },
  { id: 'busan', label: '부산광역시', mapSrc: regionImageSrc('busan'), plots: templatePlots([4]) },
  { id: 'daegu', label: '대구광역시', mapSrc: regionImageSrc('daegu'), plots: templatePlots() },
  { id: 'incheon', label: '인천광역시', mapSrc: regionImageSrc('incheon'), plots: templatePlots() },
  { id: 'gwangju', label: '광주광역시', mapSrc: regionImageSrc('gwangju'), plots: templatePlots() },
  { id: 'daejeon', label: '대전광역시', mapSrc: regionImageSrc('daejeon'), plots: templatePlots() },
  { id: 'ulsan', label: '울산광역시', mapSrc: regionImageSrc('ulsan'), plots: templatePlots([1]) },
  { id: 'sejong', label: '세종특별자치시', mapSrc: regionImageSrc('sejong'), plots: templatePlots() },
  { id: 'gyeonggi', label: '경기도', mapSrc: regionImageSrc('gyeonggi'), plots: templatePlots() },
  { id: 'gangwon', label: '강원도', mapSrc: regionImageSrc('gangwon'), plots: templatePlots() },
  { id: 'chungbuk', label: '충청북도', mapSrc: regionImageSrc('chungbuk'), plots: templatePlots([1]) },
  { id: 'chungnam', label: '충청남도', mapSrc: regionImageSrc('chungnam'), plots: templatePlots() },
  { id: 'jeonbuk', label: '전라북도', mapSrc: regionImageSrc('jeonbuk'), plots: templatePlots() },
  { id: 'jeonnam', label: '전라남도', mapSrc: regionImageSrc('jeonnam'), plots: templatePlots([1, 2]) },
  { id: 'gyeongbuk', label: '경상북도', mapSrc: regionImageSrc('gyeongbuk'), plots: templatePlots() },
  { id: 'gyeongnam', label: '경상남도', mapSrc: regionImageSrc('gyeongnam'), plots: templatePlots([4]) },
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

export const DEFAULT_REGION_ID = 'seoul'

export function townRegionById(regionId: string | null | undefined): TownRegion | null {
  if (!regionId) return null
  return TOWN_REGIONS.find((r) => r.id === regionId) ?? null
}

// 프로필의 자유 입력 "지역/주소" 문구에서 17개 지역 중 하나를
// 최선으로 추정한다(완전 자동 연동용 구조화 필드가 아직 없으므로
// best-effort 매칭) — 못 찾으면 null(화면이 지역 선택을 보여준다).
export function guessRegionIdFromAddress(address: string | null | undefined): string | null {
  if (!address) return null
  const text = address.trim()
  if (!text) return null
  const found = TOWN_REGIONS.find((r) => text.includes(r.label) || text.includes(r.label.replace(/(특별시|광역시|특별자치시|특별자치도|도)$/, '')))
  return found?.id ?? null
}
