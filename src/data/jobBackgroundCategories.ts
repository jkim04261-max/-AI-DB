import type { ProfessionId } from './characterProfessions'
import { BUILDING_TYPE_LABEL, type BuildingType } from './buildingTypes'
import { buildingInteriorFor } from './buildingInteriors'
import { DEFAULT_SCENE, type SceneTheme } from './growthScenes'
import broadcastStudioPc from '../assets/grow/town/job-backgrounds/broadcast-studio.webp'
import broadcastStudioMobile from '../assets/grow/town/job-backgrounds/broadcast-studio-mobile.webp'
import beautySalonPc from '../assets/grow/town/job-backgrounds/beauty-salon.webp'
import beautySalonMobile from '../assets/grow/town/job-backgrounds/beauty-salon-mobile.webp'
import farmWorkplacePc from '../assets/grow/town/job-backgrounds/farm-workplace.webp'
import farmWorkplaceMobile from '../assets/grow/town/job-backgrounds/farm-workplace-mobile.webp'

// 지시서(누리AI 키우기 직업군별 배경 자동 적용 개선 + 최종 완성):
// 수백 개의 개별 직업·근무지마다 전용 배경을 만드는 대신, "직업군
// 배경 12종"이라는 공통 카테고리로 묶어 적용한다. 처음엔 이미
// 만들어 둔 건물 내부 이미지 9종(src/data/buildingInteriors.ts)만
// 재사용했고, 방송국·뷰티샵·농장 3종은 실제 이미지가 없어 기본값인
// 마법진 도서관으로 대체했다(지시서 6번: "실제 존재하는 이미지
// 파일만 연결"). 이후 지시서로 이 3종의 실제 고화질 배경을 받아
// job-backgrounds/ 아래 추가했으므로, 이제 12종 전부 실제 이미지
// 자산을 쓴다 — JOB_BACKGROUND_CATEGORY_IMAGE에 없는 카테고리가
// 생기면(향후 분류만 늘고 이미지가 아직 없을 때) 그때만 기본값으로
// 대체된다.
export type JobBackgroundCategory =
  | 'library'
  | 'broadcast'
  | 'office'
  | 'hospital'
  | 'pharmacy'
  | 'restaurant'
  | 'beauty'
  | 'store'
  | 'school'
  | 'workshop'
  | 'farm'
  | 'religious'
  // 지시서(건물 종류별 크기 차등 적용): 지하철 환경미화원·철도
  // 기관사 등 역사 근무지를 가진 직업 — 기존 13종(원래 12종 + 이번에
  // 추가)에 전용 이미지가 아직 없어 회사·사무실 내부 이미지를
  // 재사용한다(buildingInteriors.ts의 BUILDING_TYPE_INTERIOR.transit
  // 참고).
  | 'transit'
  // 지시서(공공기관 건물 유형 추가): 주민센터·구청·경찰서·공기업 등
  // — 기존 'office'(회사·사무실)와 건물 크기·유형을 구분해야 해서
  // 별도 카테고리로 분리했다. 전용 이미지는 아직 없어 회사·사무실
  // 내부 이미지를 재사용한다(buildingInteriors.ts의
  // BUILDING_TYPE_INTERIOR.public_institution 참고).
  | 'public_institution'

export const JOB_BACKGROUND_CATEGORIES: JobBackgroundCategory[] = [
  'library',
  'broadcast',
  'office',
  'hospital',
  'pharmacy',
  'restaurant',
  'beauty',
  'store',
  'school',
  'workshop',
  'farm',
  'religious',
  'transit',
  'public_institution',
]

export const JOB_BACKGROUND_CATEGORY_LABEL: Record<JobBackgroundCategory, string> = {
  library: '도서관',
  broadcast: '방송국',
  office: '사무실',
  hospital: '병원',
  pharmacy: '약국',
  restaurant: '식당',
  beauty: '뷰티샵',
  store: '상점',
  school: '학교',
  workshop: '작업장',
  farm: '농장',
  religious: '종교시설',
  transit: '지하철역',
  public_institution: '공공기관',
}

// 카테고리 → 실제 건물 내부 이미지(BuildingType)로 재사용. 이 표에
// 없는 카테고리는 CATEGORY_IMAGE에서 전용 이미지를 찾고, 거기도 없으면
// resolveJobBackgroundScene이 자동으로 DEFAULT_SCENE으로 대체한다.
const CATEGORY_BUILDING_TYPE: Partial<Record<JobBackgroundCategory, BuildingType>> = {
  office: 'office',
  hospital: 'hospital',
  pharmacy: 'pharmacy',
  restaurant: 'restaurant',
  store: 'store',
  school: 'school',
  workshop: 'factory',
  religious: 'religious',
  transit: 'transit',
  public_institution: 'public_institution',
}

// 건물 유형 9종에 없는 카테고리 전용 이미지(방송국·뷰티샵·농장) —
// PC/모바일 두 해상도로 미리 최적화해 둔 WebP 자산을 srcset으로
// 제공해, 건물 내부 이미지와 똑같은 방식으로 화면 크기에 맞는 파일만
// 받는다.
const CATEGORY_IMAGE: Partial<Record<JobBackgroundCategory, { pc: string; mobile: string }>> = {
  broadcast: { pc: broadcastStudioPc, mobile: broadcastStudioMobile },
  beauty: { pc: beautySalonPc, mobile: beautySalonMobile },
  farm: { pc: farmWorkplacePc, mobile: farmWorkplaceMobile },
}

// 직업(ProfessionId) → 배경 카테고리. 50개 등록 직업 전부를 다룬다 —
// "개그맨"처럼 아직 목록에 없는 자유 입력 직업은 'custom' 자리에서
// 처리하지 않고, 호출부가 근무지/직업명 텍스트 키워드로 추정한다.
const PROFESSION_BACKGROUND_CATEGORY: Record<Exclude<ProfessionId, 'custom'>, JobBackgroundCategory> = {
  // IT·개발 — 전부 사무실
  developer: 'office',
  designer: 'office',
  'data-scientist': 'office',
  pm: 'office',
  'security-engineer': 'office',
  devops: 'office',
  'game-developer': 'office',
  'qa-engineer': 'office',
  // 전문직·금융 — 전부 사무실
  accountant: 'office',
  lawyer: 'office',
  'tax-accountant': 'office',
  'financial-analyst': 'office',
  'patent-attorney': 'office',
  actuary: 'office',
  consultant: 'office',
  realtor: 'office',
  // 헬스케어
  doctor: 'hospital',
  nurse: 'hospital',
  pharmacist: 'pharmacy',
  'physical-therapist': 'hospital',
  dietitian: 'hospital',
  dentist: 'hospital',
  veterinarian: 'hospital',
  psychologist: 'hospital',
  // 교육·연구
  teacher: 'school',
  professor: 'school',
  researcher: 'school',
  librarian: 'library',
  translator: 'office',
  tutor: 'school',
  'curriculum-developer': 'school',
  linguist: 'school',
  // 문화·예술 — 방송·공연 계열은 방송국, 창작 사무직은 사무실
  singer: 'broadcast',
  actor: 'broadcast',
  musician: 'broadcast',
  'film-director': 'broadcast',
  writer: 'office',
  illustrator: 'office',
  photographer: 'office',
  architect: 'office',
  'fashion-designer': 'office',
  // 서비스·공공
  chef: 'restaurant',
  barista: 'store',
  'flight-attendant': 'office',
  firefighter: 'office',
  'police-officer': 'office',
  'civil-servant': 'office',
  'social-worker': 'office',
  'event-planner': 'office',
  'massage-therapist': 'beauty',
}

// 'custom'(자유 입력 직업)이거나, 등록 직업이라도 근무지 텍스트가 더
// 구체적인 단서를 줄 때 쓰는 키워드 추정 — 순서대로 검사해 먼저
// 일치하는 카테고리를 쓴다. 지시서 사례("개그맨", "MBC 방송국")를
// 포함해, 실제 자산이 있는 카테고리로 최대한 정확히 보내고, 안 맞으면
// 기본값(도서관)으로 떨어진다.
const KEYWORD_CATEGORY_RULES: { keywords: string[]; category: JobBackgroundCategory }[] = [
  // 지시서(건물 종류별 크기 차등 적용): "지하철 환경미화원", "철도
  // 기관사"처럼 역사 근무지 — office/공공기관 규칙보다 먼저 검사해야
  // 한다(지시서 "복합 직업 키워드에 대한 매핑 우선순위를 검증"). 역
  // 이름 자체(예: "신설동역")에도 걸리도록 '역'으로 끝나는 2글자
  // 이상 텍스트는 별도 처리 없이 '역사' 키워드로 충분히 커버된다.
  { keywords: ['지하철', '전철', '지하철역', '기차역', '철도', '역사', '역무원', '기관사'], category: 'transit' },
  // 지시서(공공기관 건물 유형 추가): 주민센터·구청·경찰서·공기업 등
  // 공공기관은 회사·사무실(office)과 구분되는 별도 카테고리다 —
  // 건물 크기(3칸)와 외관·아이콘이 다르다. 여기 적힌 공기업명은
  // "한국전력공사"처럼 구체적인 전체 명칭만 넣는다 — 단순히 '공사'
  // 라는 단어만으로는 걸리지 않게 해서, "건설공사 현장"(공장·작업장
  // 카테고리로 가야 함) 같은 일반 공사 현장과 섞이지 않는다.
  {
    keywords: [
      '주민센터',
      '행정복지센터',
      '동사무소',
      '구청',
      '시청',
      '군청',
      '도청',
      '구의회',
      '시의회',
      '국회',
      '경찰서',
      '소방서',
      '세무서',
      '법원',
      '한국전력공사',
      '한국수자원공사',
      '한국도로공사',
      'LH',
      'SH',
      '국민건강보험공단',
      '국민연금공단',
      '공공기관',
      '관공서',
      '공무원',
      '구의원',
      '시의원',
      '국회의원',
      '의회',
    ],
    category: 'public_institution',
  },
  { keywords: ['방송', '아나운서', '개그맨', '코미디언', 'MC', 'PD', '기자', '리포터', '유튜버', '크리에이터'], category: 'broadcast' },
  // 지시서(직업별 실내 배경 매핑 오류 수정): 왁싱·마사지·피부관리·
  // 에스테틱 전부 '피부/뷰티'와 같은 뷰티샵 카테고리로 묶는다 — 전용
  // 이미지(왁싱샵·마사지 관리실·피부관리실 각각)는 아직 없어 유사
  // 업종인 기존 뷰티샵 배경(beauty-salon.webp)을 그대로 적용하고,
  // 신규 이미지 필요 목록에 남긴다.
  { keywords: ['미용', '헤어', '네일', '메이크업', '뷰티', '피부', '왁싱', '왁서', '마사지', '테라피', '에스테틱', '에스테티션'], category: 'beauty' },
  { keywords: ['농장', '농업', '축산', '원예', '과수', '농부', '조경'], category: 'farm' },
  { keywords: ['약국', '약사'], category: 'pharmacy' },
  { keywords: ['병원', '의료', '수의', '클리닉', '의사', '진료'], category: 'hospital' },
  { keywords: ['식당', '음식점', '요리', '주방', '조리', '셰프', '쉐프'], category: 'restaurant' },
  // 지시서(직업별 실내 배경 매핑 오류 수정): "편의점 직원"도 전용
  // 이미지가 없어 유사 업종인 기존 상점 배경을 그대로 쓴다.
  { keywords: ['카페', '베이커리', '상점', '매장', '가게', '편의점'], category: 'store' },
  { keywords: ['학교', '학원', '교육', '강사', '교사'], category: 'school' },
  { keywords: ['종교', '교회', '성당', '절', '사찰'], category: 'religious' },
  // 지시서(직업별 실내 배경 매핑 오류 수정): 변호사·개발자 등 전문직은
  // 등록 직업(lawyer/developer 등)이면 PROFESSION_BACKGROUND_CATEGORY가
  // 이미 'office'로 보내지만, 자유 입력 직업명(예: "변호사 개업")은
  // 이 키워드 규칙이 없으면 끝까지 걸리는 게 없어 기본값(도서관)으로
  // 떨어졌다 — 전문 사무직 공통 키워드를 office로 추가한다.
  { keywords: ['변호사', '법률', '로펌', '법무법인', '개발자', '소프트웨어', '프로그래머', '회계사', '세무사', '회사', '사무실'], category: 'office' },
  // 지시서(공공기관 건물 유형 추가, 예시표 "건설공사 현장 → 공장·
  // 작업장"): 공공기관 규칙이 먼저 검사되므로(위), '공사'가 들어간
  // 공기업 전체 명칭과 섞이지 않는다.
  { keywords: ['공장', '작업장', '제조', '생산', '건설', '공사현장', '현장'], category: 'workshop' },
  { keywords: ['도서관', '서점'], category: 'library' },
]

function categoryFromKeywords(text: string | null | undefined): JobBackgroundCategory | null {
  if (!text) return null
  const match = KEYWORD_CATEGORY_RULES.find((rule) => rule.keywords.some((keyword) => text.includes(keyword)))
  return match?.category ?? null
}

// 지시서(공공기관 건물 유형 추가 "6. 자동 분류 이후에도 사용자가
// 직접 건물 유형을 변경할 수 있도록 유지"): 직장·상호·기관명이나
// 자유 입력 직업명에 구체적인 키워드(예: "주민센터", "한국전력공사",
// "지하철")가 있으면 그에 맞는 건물 유형을 1회 추천값으로 미리
// 골라준다 — TownBuildingScreen의 "유형을 아직 안 골랐으면 1회
// 추천"이 쓴다. 등록된 직업 카테고리 기반 추천(suggestedBuildingType)
// 보다 더 구체적이라 우선한다. 일치하는 카테고리가 실제 BuildingType에
// 대응되지 않으면(예: 방송국·뷰티샵·농장처럼 전용 BuildingType이 없는
// 카테고리) null을 돌려줘 호출부가 기존 추천 로직으로 넘어가게 한다.
export function suggestedBuildingTypeFromKeywords(
  customProfessionLabel: string | null,
  workplaceLabel: string | null,
): BuildingType | null {
  const category = categoryFromKeywords(workplaceLabel) ?? categoryFromKeywords(customProfessionLabel)
  if (!category) return null
  return CATEGORY_BUILDING_TYPE[category] ?? null
}

// 직업·근무지(건물명)·자유 입력 직업명을 종합해 배경 카테고리 하나를
// 고른다 — 등록된 50개 직업은 우선 고정 표를 따르고, 근무지 텍스트가
// 더 구체적인 단서(예: 직업은 사무직이지만 건물명에 "OO약국"처럼
// 적혀 있는 경우)를 주면 그쪽을 우선한다. 등록되지 않은 자유 입력
// 직업(custom)은 직업명 텍스트 키워드로만 추정한다.
export function resolveJobBackgroundCategory(
  profession: ProfessionId | null,
  customProfessionLabel: string | null,
  buildingName: string | null,
  // 지시서(PR #161 긴급 보완): 직장·상호·기관명이 등록돼 있으면
  // 건물명보다도 먼저 확인한다 — "삼성동 주민센터"처럼 실제 일터
  // 이름이 가장 구체적인 단서다.
  workplaceLabel: string | null = null,
): JobBackgroundCategory {
  const fromWorkplaceLabel = categoryFromKeywords(workplaceLabel)
  if (fromWorkplaceLabel) return fromWorkplaceLabel

  const fromBuildingName = categoryFromKeywords(buildingName)
  if (fromBuildingName) return fromBuildingName

  if (profession && profession !== 'custom') {
    return PROFESSION_BACKGROUND_CATEGORY[profession]
  }

  const fromCustomLabel = categoryFromKeywords(customProfessionLabel)
  if (fromCustomLabel) return fromCustomLabel

  return 'library'
}

// 카테고리 → 실제 장면(SceneTheme). 자산이 없는 카테고리는 지시서
// 5번에 따라 기본값(마법진 도서관)으로 대체한다 — 임의 이미지 경로를
// 만들지 않는다(지시서 6번).
export function sceneForJobBackgroundCategory(category: JobBackgroundCategory): SceneTheme {
  if (category === 'library') return DEFAULT_SCENE

  const categoryImage = CATEGORY_IMAGE[category]
  if (categoryImage) {
    return {
      label: `${JOB_BACKGROUND_CATEGORY_LABEL[category]} 배경`,
      layers: [],
      props: [],
      floorClassName: '',
      backgroundImageSrc: categoryImage.pc,
      backgroundImageSrcSet: `${categoryImage.mobile} 960w, ${categoryImage.pc} 1600w`,
      backgroundImageSizes: '100vw',
    }
  }

  const buildingType = CATEGORY_BUILDING_TYPE[category]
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
