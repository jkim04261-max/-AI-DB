// 지시서(누리AI 결제시스템 1단계 — 마이페이지 결제관리 UI 구축, 기획
// 변경 "월정액 구독과 소액결제를 병행하는 복합 수익모델"): 요금제 5종의
// "구조"만 정의한다 — 실제 결제·구독 상태는 어디에도 저장하지 않고
// (DB·API 변경 없음), 이 화면은 항상 FREE를 "현재 요금제"로 보여준다.
// 가격은 지시서가 명시한 대로 "임시 기획가격"이며, 실제 서비스에서는
// 관리자 설정(DB)에서 바꿀 수 있어야 하므로 이 파일 하나만 고치면
// 전체 화면에 반영되도록 분리해 둔다 — 지금은 그 관리자 설정 자체를
// 만들지 않는다(1단계 범위 밖).
export type PlanId = 'free' | 'standard' | 'pro' | 'premium' | 'ultra'

export interface BillingPlan {
  id: PlanId
  name: string
  // null = 무료
  monthlyPriceKrw: number | null
  tagline: string
  features: string[]
  highlight?: boolean
}

export const BILLING_PLANS: BillingPlan[] = [
  {
    id: 'free',
    name: 'FREE',
    monthlyPriceKrw: null,
    tagline: '처음 만나는 누리AI',
    features: ['하루 무료 AI 질문 제공', '누리·두리 AI 키우기 기본 기능'],
  },
  {
    id: 'standard',
    name: 'STANDARD',
    monthlyPriceKrw: 4900,
    tagline: '더 자주 대화하고 싶다면',
    features: ['매일 더 많은 AI 질문', '아이템 상점 할인'],
  },
  {
    id: 'pro',
    name: 'PRO',
    monthlyPriceKrw: 9900,
    tagline: '꾸준히 키우는 분들께',
    features: ['STANDARD 혜택 전체', '성장 부스터 매월 지급'],
    highlight: true,
  },
  {
    id: 'premium',
    name: 'PREMIUM',
    monthlyPriceKrw: 19900,
    tagline: '누리·두리 둘 다 깊게',
    features: ['PRO 혜택 전체', 'AI 질문 사용량 대폭 확대'],
  },
  {
    id: 'ultra',
    name: 'ULTRA',
    monthlyPriceKrw: 39900,
    tagline: '가장 넉넉하게',
    features: ['PREMIUM 혜택 전체', '모든 아이템·부스터 무제한 수준 제공'],
  },
]

// 지시서("유료 상품으로 필수 학습 및 시험 합격 조건을 우회할 수 없도록
// 설계" / 기획 변경 4번 "유료 회원이라도 필수 학습 및 연령별 종합시험
// 합격 기준은 동일하게 유지"): 코드로 된 약속 — 어떤 요금제·상품도
// 이 값에 영향을 주지 않는다는 걸 명시해 둔다. 실제로 지식 검증·레벨업
// 로직(api/character.ts 등)은 이번 PR에서 전혀 건드리지 않았다.
export const PAID_TIERS_NEVER_BYPASS_EXAM_OR_STUDY = true

export interface StoreProduct {
  id: string
  name: string
  description: string
  priceKrw: number | null // null = 가격 미확정
}

// "AI 추가 이용권 / 아이템 상점 / 성장 부스터"는 서로 다른 독립 상품
// 유형이라는 지시서 요구를 세 개의 별도 목록으로 표현한다.
export const AI_PASS_PRODUCTS: StoreProduct[] = [
  { id: 'ai-pass-10', name: 'AI 질문 10회 추가권', description: '오늘 하루, 질문 10회를 더 쓸 수 있어요', priceKrw: null },
  { id: 'ai-pass-30', name: 'AI 질문 30회 추가권', description: '오늘 하루, 질문 30회를 더 쓸 수 있어요', priceKrw: null },
]

export const ITEM_SHOP_PRODUCTS: StoreProduct[] = [
  { id: 'item-outfit', name: '특별 의상 아이템', description: '내 AI를 꾸며주는 외형 아이템', priceKrw: null },
  { id: 'item-background', name: '특별 배경 아이템', description: '대화 화면 배경을 바꿔주는 아이템', priceKrw: null },
]

export const GROWTH_BOOSTER_PRODUCTS: StoreProduct[] = [
  { id: 'booster-exp-1d', name: '성장 부스터 (1일)', description: '하루 동안 성장 속도를 올려줘요', priceKrw: null },
  { id: 'booster-exp-7d', name: '성장 부스터 (7일)', description: '일주일 동안 성장 속도를 올려줘요', priceKrw: null },
]
