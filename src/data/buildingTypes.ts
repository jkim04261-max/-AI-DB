import type { ProfessionCategory, ProfessionId } from './characterProfessions'
import { PROFESSION_CATEGORY } from './characterProfessions'
import buildingPharmacySrc from '../assets/grow/town/buildings/building-pharmacy.webp'
import buildingReligiousSrc from '../assets/grow/town/buildings/building-religious.webp'
import buildingFactorySrc from '../assets/grow/town/buildings/building-factory.webp'
import buildingOtherSrc from '../assets/grow/town/buildings/building-other.webp'
import buildingCommonSrc from '../assets/grow/town/buildings/building-common.webp'

// 지시서(건물 내부 이미지 9종 삽입)에서 "식당 및 음식점"이 새 건물
// 유형으로 추가됐다 — 기존 8종(상가·회사·학교·병원·약국·공장·
// 종교시설·기타)에 restaurant을 더한 9종. api/_lib/db.ts의 CHECK
// 제약과 api/character.ts의 BUILDING_TYPES 배열과 반드시 같은 값이어야
// 한다(이 저장소의 기존 "행 타입은 여러 파일에 리터럴로 중복 적는다"
// 관례). PR #156이 아직 main에 없어 운영에 이 값으로 저장된 캐릭터가
// 없으므로, 값 집합을 바꿔도 마이그레이션 문제가 없다.
// 지시서(건물 종류별 크기 차등 적용): "지하철 환경미화원"처럼 역사
// 근무지를 가진 직업이 늘면서, 지하철역을 별도 유형으로 분류해 달라는
// 요청 — 기존 9종 중 어디에도 맞지 않아 전부 'other'(기타 건물,
// 외관이 펜션처럼 생긴 이미지)로 몰렸던 것이 "근무 배경이 가정집·
// 숙박시설처럼 보인다"는 신고의 실제 원인이다. 전용 외관·내부
// 이미지는 아직 없어(최종 보고서에 신규 자산 필요 목록으로 명시)
// 기존 공통 건물 이미지(건물 외관)·회사 내부 이미지(건물 내부)를
// 재사용한다 — 적어도 "집 모양"보다는 "역사 사무공간"에 가깝다.
// 지시서(PR #164 최종 승인 + 공공기관 건물 유형 추가): 주민센터·
// 구청·경찰서·공기업처럼 "공공기관" 전용 유형을 별도로 둔다 —
// office(회사·사무실)와 구분해 실제 청사처럼 더 크게(3칸) 짓는다.
// 지하철·철도역(transit)은 기존 그대로 분리 유지한다.
// 지시서(건물 짓기 메뉴에 자가(집) 추가): 학생·취업준비생·프리랜서·
// 재택근무자·은퇴자 등 "직업으로 분류되지 않는" 사용자도 건물을
// 지을 수 있도록 'home'(자가·집)을 더한다 — 직업 분류와는 완전히
// 독립적이라(suggestedBuildingType은 여전히 profession 기준으로만
// 추천값을 고른다) 어떤 프로필이든 건물 유형 그리드에서 직접
// 선택할 수 있다. 실제 주택 소유 여부와 무관한 가상의 집이다.
export type BuildingType =
  | 'store'
  | 'office'
  | 'school'
  | 'hospital'
  | 'pharmacy'
  | 'factory'
  | 'religious'
  | 'restaurant'
  | 'transit'
  | 'public_institution'
  | 'home'
  | 'other'

export const BUILDING_TYPES: BuildingType[] = [
  'store',
  'office',
  'school',
  'hospital',
  'pharmacy',
  'factory',
  'religious',
  'restaurant',
  'transit',
  'public_institution',
  'home',
  'other',
]

export const BUILDING_TYPE_LABEL: Record<BuildingType, string> = {
  store: '상가·개인사업장',
  office: '회사·사무실',
  school: '학교·학원',
  hospital: '병원',
  pharmacy: '약국',
  factory: '공장·작업장',
  religious: '종교시설',
  restaurant: '식당·음식점',
  transit: '지하철·철도역',
  public_institution: '공공기관',
  home: '자가(집)',
  other: '기타 건물',
}

export const BUILDING_TYPE_ICON: Record<BuildingType, string> = {
  store: '🏪',
  office: '🏢',
  school: '🏫',
  hospital: '🏥',
  pharmacy: '💊',
  factory: '🏭',
  religious: '⛪',
  restaurant: '🍽️',
  transit: '🚉',
  public_institution: '🏛️',
  home: '🏡',
  other: '🏠',
}

// 지시서(건물 종류별 크기 차등 적용): 소형 부지 몇 칸을 차지하는지 —
// 큰 시설일수록 인접한 소형 부지를 여러 칸 통합해서 짓는다. 현재
// 대형 부지 1개가 소형 10칸이라, 한 그룹을 통째로 삼키지 않도록
// 최댓값은 4칸(지하철역)으로 둔다 — 지시서가 제시한 "5~10칸"은 더
// 세분화된 부지 구조(여러 대형 부지를 가로지르는 건설)가 필요해
// 이번 작업 범위를 넘는다는 점을 최종 보고서에 명시한다.
export const BUILDING_SIZE_TIER: Record<BuildingType, number> = {
  store: 1,
  restaurant: 1,
  pharmacy: 1,
  home: 1,
  other: 1,
  office: 2,
  religious: 2,
  school: 3,
  hospital: 3,
  factory: 3,
  public_institution: 3,
  transit: 4,
}

// 건물 유형에 따라 입력란 명칭을 바꾼다(지시서 4번) — 이제 병원/약국이
// 별도 유형이라 직업 분기 없이 유형만으로 정확한 라벨이 나온다.
const BUILDING_NAME_FIELD_LABEL_BY_TYPE: Record<BuildingType, string> = {
  store: '상호명',
  office: '회사명',
  school: '학교명',
  hospital: '병원명',
  pharmacy: '약국명',
  factory: '공장명',
  religious: '시설명',
  restaurant: '식당명',
  transit: '역 이름',
  public_institution: '기관명',
  // 지시서(건물 짓기 메뉴에 자가(집) 추가 "건물 이름은 사용자가 직접
  // 입력할 수 있도록 한다"): 집은 상호·기관명이 아니라 자유로운
  // 이름(예: "우리집", "행복한 보금자리")을 붙이는 공간이라 라벨도
  // 다르게 안내한다.
  home: '집 이름',
  other: '건물 이름',
}

export function buildingNameFieldLabel(buildingType: BuildingType): string {
  return BUILDING_NAME_FIELD_LABEL_BY_TYPE[buildingType]
}

// 긴급 수정 지시서("건물 그래픽이 지도에 나타나지 않음"): 부지 위에
// 실제로 그려 넣을 2.5D 건물 이미지. 약국·종교시설·공장·기타(펜션)는
// 전용 이미지가 있고, 상가·회사·학교·병원은 전용 이미지가 아직 없어
// 공통 건물 이미지(building-common.webp)로 대체한다 — 지시서 1번
// "전용 이미지가 없더라도 반드시 공통 건물이 표시되도록 하세요"를
// 그대로 따른 것이며, 유형 구분은 건물 위 아이콘 배지로 보완한다.
export const BUILDING_TYPE_IMAGE: Record<BuildingType, string> = {
  store: buildingCommonSrc,
  office: buildingCommonSrc,
  school: buildingCommonSrc,
  hospital: buildingCommonSrc,
  pharmacy: buildingPharmacySrc,
  factory: buildingFactorySrc,
  religious: buildingReligiousSrc,
  // 식당 전용 외부 그래픽은 아직 없다 — 공통 건물 그래픽으로 대체
  // (지시서: "전용 이미지가 없더라도 반드시 공통 건물이 표시되도록").
  restaurant: buildingCommonSrc,
  // 지하철역 전용 외관(출입구·역사 형태)은 아직 없다 — 신규 이미지
  // 자산 필요 목록(최종 보고서)에 포함. 지금은 "기타"(펜션 모양)
  // 대신 공통 건물 그래픽을 써서 최소한 집처럼 보이지 않게 한다.
  transit: buildingCommonSrc,
  // 지시서(공공기관 건물 유형 추가): 전용 청사 외관은 아직 없다(신규
  // 이미지 자산 필요 목록에 포함) — 회사·사무실과 같은 공통 건물
  // 그래픽을 임시로 재사용한다(절대 '기타'의 펜션 모양이 아니다).
  public_institution: buildingCommonSrc,
  // 지시서(건물 짓기 메뉴에 자가(집) 추가 "주택 외관 이미지"): 전용
  // 자가 외관 이미지는 아직 없다(신규 이미지 자산 필요 목록에 포함) —
  // 기존 'other'(기타 건물) 외관이 이미 집·펜션 모양으로 그려져 있어
  // (바로 아래 other의 주석 참고) 가장 자연스러운 임시 대체재로
  // 재사용한다. 기존 파일을 삭제·대체 제작하지 않고 그대로 재사용할
  // 뿐이다.
  home: buildingOtherSrc,
  other: buildingOtherSrc,
}

// 직업 카테고리별로 가장 먼저 추천할 건물 유형 — 사용자가 직접
// 바꿀 수 있으므로 "기본 선택값"일 뿐, 강제 분기는 아니다.
const BUILDING_TYPE_BY_PROFESSION_CATEGORY: Record<ProfessionCategory, BuildingType> = {
  it: 'office',
  professional: 'office',
  healthcare: 'hospital',
  education: 'school',
  culture: 'store',
  service: 'store',
}

export function suggestedBuildingType(profession: ProfessionId | null): BuildingType {
  if (!profession) return 'other'
  if (profession === 'pharmacist') return 'pharmacy'
  if (profession === 'chef') return 'restaurant'
  const category = PROFESSION_CATEGORY[profession]
  return category ? BUILDING_TYPE_BY_PROFESSION_CATEGORY[category] : 'other'
}
