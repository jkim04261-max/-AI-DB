// 지시서(누리AI 결제시스템 1단계 — 마이페이지 결제관리 UI 구축, 기획
// 변경 "월정액 구독과 소액결제를 병행하는 복합 수익모델" / PR #186
// "결제관리 간소화 및 만능마켓 역할 분리"): 요금제 4종의 "구조"만
// 정의한다 — 실제 결제·구독 상태는 어디에도 저장하지 않고(DB·API
// 변경 없음), 이 화면은 항상 FREE를 "현재 요금제"로 보여준다. 가격은
// 지시서가 명시한 대로 "임시 기획가격"이며, 실제 서비스에서는 관리자
// 설정(DB)에서 바꿀 수 있어야 하므로 이 파일 하나만 고치면 전체
// 화면에 반영되도록 분리해 둔다 — 지금은 그 관리자 설정 자체를 만들지
// 않는다(1단계 범위 밖).
//
// PR #186 지시서 1~2번 "월정액 5종을 FREE·STANDARD·PRO·ULTRA 4종으로
// 축소 / 기존 PREMIUM을 제거하고 ULTRA를 통합 최상위 요금제로 구성":
// PREMIUM 항목 자체를 지우고, ULTRA의 혜택 문구를 PRO 바로 위 "통합
// 최상위" 혜택으로 다시 썼다.
export type PlanId = 'free' | 'standard' | 'pro' | 'ultra'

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
    features: ['매일 더 많은 AI 질문'],
  },
  {
    id: 'pro',
    name: 'PRO',
    monthlyPriceKrw: 9900,
    tagline: '꾸준히 키우는 분들께',
    features: ['STANDARD 혜택 전체', 'AI 질문 사용량 확대'],
    highlight: true,
  },
  {
    id: 'ultra',
    name: 'ULTRA',
    monthlyPriceKrw: 39900,
    tagline: '가장 넉넉한 통합 최상위 요금제',
    features: ['PRO 혜택 전체', 'AI 질문 사용량 최대 제공'],
  },
]

// 지시서("유료 상품으로 필수 학습 및 시험 합격 조건을 우회할 수 없도록
// 설계" / 기획 변경 4번, PR #186 7번 "유료 혜택으로 필수 학습이나
// 연령별 종합시험 합격 기준을 우회할 수 없도록 유지"): 코드로 된
// 약속 — 어떤 요금제·상품도 이 값에 영향을 주지 않는다는 걸 명시해
// 둔다. 실제로 지식 검증·레벨업 로직(api/character.ts 등)은 이번
// PR에서도 전혀 건드리지 않았다.
export const PAID_TIERS_NEVER_BYPASS_EXAM_OR_STUDY = true

export interface StoreProduct {
  id: string
  name: string
  description: string
  priceKrw: number | null // null = 가격 미확정
}

// 지시서(PR #186 3~4번 "결제관리 화면에서 의상·장비·배경·성장
// 부스터·추천권 등 게임 아이템 판매 카드를 제거" / "해당 아이템의
// 구매 기능은 기존 AI 키우기 내부 만능마켓을 재사용"): 그 상품들(의상/
// 배경/성장 부스터 등)은 이미 src/data/universalMarketCatalog.ts +
// src/components/grow/UniversalMarket.tsx가 가상용돈으로 판매하고
// 있었다 — 이 파일은 더 이상 그 상품들을 중복 정의하지 않는다.
// AI 추가 이용권(원화 결제 상품, 만능마켓의 가상용돈 이용권 판매와는
// 전혀 다른 통화·결제 수단)만 남긴다.
// 지시서(누리AI PR #188 — PG 테스트 결제 연동 4번 "AI 추가 이용권의
// 테스트 결제 흐름을 구현"): 테스트 결제가 실제로 동작하려면 0원보다
// 큰 금액이 필요해 임시 기획가격을 넣었다(지시서 6번 "요금제 가격은
// 임시 기획가격으로 표시" — 요금제와 같은 원칙을 이용권에도 적용).
// api/_lib/billing.ts의 AI_PASS_PRICE_KRW와 반드시 같은 값으로 맞춘다.
export const AI_PASS_PRODUCTS: StoreProduct[] = [
  { id: 'ai-pass-10', name: 'AI 질문 10회 추가권', description: '오늘 하루, 질문 10회를 더 쓸 수 있어요', priceKrw: 1000 },
  { id: 'ai-pass-30', name: 'AI 질문 30회 추가권', description: '오늘 하루, 질문 30회를 더 쓸 수 있어요', priceKrw: 2500 },
]
