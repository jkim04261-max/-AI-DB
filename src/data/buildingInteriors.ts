import { BUILDING_TYPE_LABEL, type BuildingType } from './buildingTypes'
import type { ProfessionId } from './characterProfessions'
import { DEFAULT_SCENE, type SceneTheme } from './growthScenes'
import { resolveJobBackgroundCategory, sceneForJobBackgroundCategory } from './jobBackgroundCategories'
import storePc from '../assets/grow/town/interiors/store-interior-pc.webp'
import storeMobile from '../assets/grow/town/interiors/store-interior-mobile.webp'
import officePc from '../assets/grow/town/interiors/office-interior-pc.webp'
import officeMobile from '../assets/grow/town/interiors/office-interior-mobile.webp'
import schoolPc from '../assets/grow/town/interiors/school-interior-pc.webp'
import schoolMobile from '../assets/grow/town/interiors/school-interior-mobile.webp'
import hospitalPc from '../assets/grow/town/interiors/hospital-interior-pc.webp'
import hospitalMobile from '../assets/grow/town/interiors/hospital-interior-mobile.webp'
import pharmacyPc from '../assets/grow/town/interiors/pharmacy-interior-pc.webp'
import pharmacyMobile from '../assets/grow/town/interiors/pharmacy-interior-mobile.webp'
import factoryPc from '../assets/grow/town/interiors/factory-interior-pc.webp'
import factoryMobile from '../assets/grow/town/interiors/factory-interior-mobile.webp'
import religiousPc from '../assets/grow/town/interiors/religious-interior-pc.webp'
import religiousMobile from '../assets/grow/town/interiors/religious-interior-mobile.webp'
import otherPc from '../assets/grow/town/interiors/other-interior-pc.webp'
import otherMobile from '../assets/grow/town/interiors/other-interior-mobile.webp'
import restaurantPc from '../assets/grow/town/interiors/restaurant-interior-pc.webp'
import restaurantMobile from '../assets/grow/town/interiors/restaurant-interior-mobile.webp'

export interface BuildingInterior {
  pc: string
  mobile: string
}

// 지시서("누리AI 건물 내부 이미지 9종 적용 및 초경량 최적화"): 9종
// 건물 유형 전부 전용 내부 이미지를 쓴다 — PC(최대 1600×900)/
// 모바일(최대 960×540) 두 해상도로 미리 최적화해 둔(WebP, cwebp 품질
// 72~80) 자산을 srcset으로 제공해 화면 크기에 맞는 파일만 받게 한다.
// 이 9장은 식사·심부름 이벤트가 쓰는 lifeEventAssets의 store/classroom
// 이미지와는 별개 파일이다(건물 내부 전용, 서로 영향 없음).
export const BUILDING_TYPE_INTERIOR: Record<BuildingType, BuildingInterior> = {
  store: { pc: storePc, mobile: storeMobile },
  office: { pc: officePc, mobile: officeMobile },
  school: { pc: schoolPc, mobile: schoolMobile },
  hospital: { pc: hospitalPc, mobile: hospitalMobile },
  pharmacy: { pc: pharmacyPc, mobile: pharmacyMobile },
  factory: { pc: factoryPc, mobile: factoryMobile },
  religious: { pc: religiousPc, mobile: religiousMobile },
  restaurant: { pc: restaurantPc, mobile: restaurantMobile },
  // 지시서(건물 종류별 크기 차등 적용): 지하철 역무원실·사무공간
  // 전용 내부 이미지는 아직 없다(신규 자산 필요 목록에 포함) — 존재
  // 하지 않는 경로를 쓰거나 집 모양으로 대체하지 않기 위해, 역사
  // 사무공간과 가장 비슷한 기존 회사·사무실 내부 이미지를 재사용한다.
  transit: { pc: officePc, mobile: officeMobile },
  // 지시서(공공기관 건물 유형 추가): 민원실·행정업무 사무실 전용
  // 이미지는 아직 없다(신규 자산 필요 목록에 포함) — 회사·사무실
  // 내부 이미지를 재사용한다(가정집·펜션 배경으로 연결되지 않도록).
  public_institution: { pc: officePc, mobile: officeMobile },
  // 지시서(건물 짓기 메뉴에 자가(집) 추가 "아늑한 주거 공간 실내
  // 배경"): 전용 자가 실내 이미지는 아직 없다(신규 자산 필요 목록에
  // 포함) — 'other'(기타 건물)가 이미 집·펜션 분위기의 아늑한 실내
  // 이미지라서 가장 자연스러운 임시 대체재로 재사용한다. home은
  // 직업군 배경(job-category)으로 다시 판단되지 않는 "이미 뚜렷한
  // 유형"으로 취급해(아래 sceneForCharacterBackground), 어떤 직업을
  // 가졌든 자가를 지으면 항상 이 아늑한 집 내부가 뜬다.
  home: { pc: otherPc, mobile: otherMobile },
  other: { pc: otherPc, mobile: otherMobile },
}

export function buildingInteriorFor(type: BuildingType): BuildingInterior {
  return BUILDING_TYPE_INTERIOR[type]
}

// 지시서("누리AI 키우기 메인 화면 직업별 내부 배경 연동"): 건물을 지은
// 캐릭터는 AI 키우기 기본 화면(GameStage)도 건물 완성 화면과 같은
// 내부 이미지를 쓴다 — 같은 자산을 재사용할 뿐 새 파일을 만들지
// 않는다. 건물 정보가 없는(1단계 PR #156 이전부터 있던) 기존
// 캐릭터는 null을 받아 호출부가 기존 DEFAULT_SCENE(마법진 도서관)을
// 그대로 쓰게 한다.
export function sceneForBuilding(buildingType: BuildingType | null): SceneTheme {
  if (!buildingType) return DEFAULT_SCENE
  const { pc, mobile } = buildingInteriorFor(buildingType)
  return {
    label: `${BUILDING_TYPE_LABEL[buildingType]} 내부`,
    layers: [],
    props: [],
    floorClassName: '',
    backgroundImageSrc: pc,
    backgroundImageSrcSet: `${mobile} 960w, ${pc} 1600w`,
    backgroundImageSizes: '100vw',
  }
}

// 지시서(직업별 실내 배경 매핑 오류 수정): 건물 유형이 이미 뚜렷하게
// 맞는 8종(회사·학교·병원·약국·공장·종교시설·식당·지하철·공공기관)
// 이면 지금까지처럼 그 건물의 내부 이미지를 그대로 쓴다 — 이미 정확히
// 맞는 기존 동작을 바꾸지 않는다. 건물 정보가 없거나(null), "기타
// 건물"(other, 어떤 직업에도 맞지 않아 집 모양 이미지가 뜨던 자리)을
// 지었거나, "상가·개인사업장"(store)을 지은 경우에는 직업·근무지
// (건물명) 기준 배경 카테고리로 다시 판단한다.
//
// store를 other와 똑같이 취급하도록 바꾼 이유(버그 수정): store는
// "상가·개인사업장"이라는 이름 그대로 왁싱샵·네일샵·헤어살롱·편의점·
// 카페 등 서로 전혀 다른 업종이 전부 모이는 가장 넓은 범주다(직업
// 카테고리 'service'/'culture'의 기본 추천값이 store다 — buildingTypes.ts
// 의 suggestedBuildingType 참고). 그런데 이 분기가 store를 "이미
// 뚜렷하게 맞는 유형"으로 취급해 곧장 하나의 공용 상점 내부 이미지로
// 보내버리는 바람에, 예를 들어 '왁싱관리사'가 store를 지으면 뷰티샵이
// 아니라 문구·잡화점 내부가 뜨는 문제가 있었다 — 등록 직업 중
// 'massage-therapist'(마사지 테라피스트, PROFESSION_BACKGROUND_CATEGORY
// 상 'beauty')조차 store를 지으면 이 버그를 똑같이 겪었다. 예: 개그맨이
// MBC 방송국을 지으면(과거엔 other로만, 이제는 store로도) 방송국
// 카테고리로 분류되고, 아직 방송국 전용 이미지가 없을 때만 중립적인
// 마법진 도서관을 보여준다.
export function sceneForCharacterBackground(params: {
  buildingType: BuildingType | null
  profession: ProfessionId | null
  customProfessionLabel: string | null
  buildingName: string | null
  // 지시서(PR #161 긴급 보완): 직장·상호·기관명 — 등록돼 있으면
  // 직업명보다 우선해서 카테고리를 추정한다(resolveJobBackgroundCategory
  // 참고). 사용자가 명시적으로 고른, 이미 구체적인 buildingType(아래
  // 분기)은 그대로 존중한다.
  workplaceLabel?: string | null
}): SceneTheme {
  const { buildingType, profession, customProfessionLabel, buildingName, workplaceLabel = null } = params
  if (buildingType && buildingType !== 'other' && buildingType !== 'store') {
    return sceneForBuilding(buildingType)
  }
  const category = resolveJobBackgroundCategory(profession, customProfessionLabel, buildingName, workplaceLabel)
  return sceneForJobBackgroundCategory(category)
}
