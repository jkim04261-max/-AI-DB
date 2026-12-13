import { randomBytes } from 'node:crypto'
import { sql, ensureBillingTables, type PaidPlanId, type BillingOrderRow } from './db'
import { confirmTossPayment, getTossConfig, TossPaymentsError } from './tossPayments'
import { addAiRecommendTickets } from './ticketLimit'

// 지시서(결제시스템 추가 오류 수정 1·4번 "결제창이 열리지 않아도 주문이
// 누적되는 원인" / "일정 시간이 지난 미완료 주문의 만료 처리"): 주문은
// 결제창을 띄우기 전에 서버가 먼저 만들어 두는 구조라(토스 결제창에
// 넘길 orderId가 필요해서) 그 자체는 정상이다 — 문제는 결제창이 끝까지
// 못 열리거나(SDK 로드 실패, 사용자가 닫음) 사용자가 그냥 페이지를
// 떠난 경우 그 'pending' 행을 아무도 정리하지 않는다는 점이다.
// pg_payment_id가 없는(토스가 결제키를 발급한 적조차 없는, 즉 승인
// 절차가 시작되지도 않은) pending 주문만, 일정 시간이 지나면 자동으로
// canceled로 닫는다 — 지시서 7번 "PG 승인 여부를 먼저 검증한 후
// 안전하게 정리"에 따라 pg_payment_id가 있는(토스 쪽에서 뭔가 진행된)
// 주문은 이 함수가 건드리지 않고 그대로 사람이 들여다볼 수 있게
// 남긴다. 상태를 'failed'가 아니라 'canceled'로 두는 이유: '결제
// 실패'는 토스가 실제로 승인을 거부한 경우(confirmOrderPayment의
// catch, 지시서 6·9번)에만 쓰고, 여기처럼 PG에 요청 자체가 간 적도
// 없는 경우는 '취소됨'이 더 정확하다.
async function expireStalePendingOrders(): Promise<void> {
  await sql`
    UPDATE billing_orders
    SET status = 'canceled', updated_at = now()
    WHERE status = 'pending' AND pg_payment_id IS NULL AND created_at < now() - interval '30 minutes'
  `
}

// 지시서(누리AI PR #187 — 결제정보 DB 및 회원별 구독관리 1단계): 이
// 화면·API가 "현재 회원의 요금제가 뭔지" 물을 때 거치는 단일 창구다.
// 지시서 4번 "실제 결제 성공 전에는 모든 회원을 FREE로 취급"을 코드로
// 못박는다 — user_subscriptions에 그 user_id 행이 없으면(아직 결제한
// 적이 없다는 뜻) 무조건 FREE를 돌려준다. status가 'active'가 아닌
// 행(해지·만료)도 FREE로 취급한다 — 구독이 끝난 회원은 더 이상 유료
// 혜택을 받지 않아야 하기 때문이다.
export type PlanId = 'free' | PaidPlanId

export interface UserPlanState {
  planId: PlanId
  status: 'active' | 'canceled' | 'expired' | null
  currentPeriodEnd: string | null
}

const FREE_PLAN_STATE: UserPlanState = { planId: 'free', status: null, currentPeriodEnd: null }

// 지시서 5번 "모든 DB 조회·변경은 서버 인증 및 회원별 권한 검사를
// 적용": 이 함수는 호출부가 getSessionUser로 이미 인증을 마친
// userId만 넘기도록 강제한다(문자열 이메일 등으로 아무 계정이나
// 조회할 수 없다) — api/auth/me.ts만 이 함수를 부르고, 그 userId는
// 항상 "지금 로그인한 사용자 자신"이다.
export async function getUserPlan(userId: number): Promise<UserPlanState> {
  await ensureBillingTables()

  const result = await sql<{ plan_id: PaidPlanId; status: 'active' | 'canceled' | 'expired'; current_period_end: string | null }>`
    SELECT plan_id, status, current_period_end FROM user_subscriptions WHERE user_id = ${userId}
  `
  const row = result.rows[0]
  if (!row || row.status !== 'active') {
    return FREE_PLAN_STATE
  }
  return { planId: row.plan_id, status: row.status, currentPeriodEnd: row.current_period_end }
}

// 지시서(누리AI PR #188 — PG 테스트 결제 연동 5번 "결제 승인 결과를
// 서버에서 검증하고 주문번호·결제금액·회원 ID를 대조"): 가격은 절대
// 클라이언트가 보낸 값을 믿지 않고 이 서버 쪽 표에서만 읽는다 —
// src/data/billingPlans.ts(프런트 상수)와 금액이 같아야 하며,
// api/_lib는 src를 import할 수 없어(별도 번들) 그 파일을 고칠 때는
// 이 표도 함께 고쳐야 한다.
const PLAN_PRICE_KRW: Record<PaidPlanId, number> = {
  standard: 4900,
  pro: 9900,
  ultra: 39900,
}

const AI_PASS_PRICE_KRW: Record<string, number> = {
  'ai-pass-10': 1000,
  'ai-pass-30': 2500,
}

// 지시서(결제 승인 및 이용권 지급 검증 2번 "AI 추가 이용권 10회 결제
// 시 회원의 이용권 잔액에 정확히 10회가 지급되는지 확인"): 이 상품(
// src/data/billingPlans.ts의 AI_PASS_PRODUCTS, "오늘 하루 질문 N회를
// 더 쓸 수 있어요")이 깎는/채우는 대상은 만능마켓이 이미 쓰고 있는
// users.ai_recommend_tickets다(하루 무료 한도가 바닥났을 때 대신
// 깎이는 계정 단위 이용권, api/_lib/ticketLimit.ts 참고) — 새 컬럼을
// 만들지 않고 기존 지급·소비 경로를 그대로 재사용한다.
const AI_PASS_TICKET_COUNT: Record<string, number> = {
  'ai-pass-10': 10,
  'ai-pass-30': 30,
}

export type BillingProductType = 'subscription' | 'ai_pass'

export class InvalidProductError extends Error {
  constructor() {
    super('BILLING_INVALID_PRODUCT')
    this.name = 'InvalidProductError'
  }
}

export interface PendingOrder {
  orderNo: string
  amountKrw: number
  orderName: string
}

// 지시서("가짜 결제 성공 내역을 표시하지 말 것"의 연장선 + 6번 "주문
// 번호" 설계): 체크아웃을 시작할 때마다 새 order_no를 발급해 'pending'
// 행을 미리 만든다 — 이후 confirmOrderPayment가 "이 주문번호가 정말
// 우리가 발급했고, 아직 처리 안 된 주문인지"를 대조할 기준이 된다.
export async function createPendingOrder(
  userId: number,
  productType: BillingProductType,
  productId: string,
): Promise<PendingOrder> {
  await ensureBillingTables()

  let amountKrw: number
  let orderName: string
  let planId: PaidPlanId | null = null
  if (productType === 'subscription') {
    if (!(productId in PLAN_PRICE_KRW)) throw new InvalidProductError()
    planId = productId as PaidPlanId
    amountKrw = PLAN_PRICE_KRW[planId]
    orderName = `누리AI ${planId.toUpperCase()} 요금제`
  } else {
    if (!(productId in AI_PASS_PRICE_KRW)) throw new InvalidProductError()
    amountKrw = AI_PASS_PRICE_KRW[productId]
    orderName = `누리AI AI 추가 이용권(${productId})`
  }

  // 지시서("임의의 결제 성공 내역이나 잔액을 실제 데이터처럼 표시하지
  // 말 것"): 가격이 아직 확정되지 않아(지시서 "상품가격은 아직
  // 확정하지 않음", 프런트 BILLING_PLANS/AI_PASS_PRODUCTS 참고) 0원인
  // 상품은 실제 결제창을 띄울 이유가 없다 — 가격 미정 상태에서 테스트
  // 결제 흐름 자체를 막는다.
  if (amountKrw <= 0) throw new InvalidProductError()

  const orderNo = `NURI-${Date.now()}-${randomBytes(6).toString('hex')}`
  // getTossConfig()가 null일 수 없다 — 이 함수를 부르는 유일한 경로
  // (api/auth/me.ts의 billing-checkout)가 isTossPaymentsConfigured()
  // 확인을 먼저 거친다. 그래도 타입상 null일 수 있어 방어적으로
  // isTestMode 기본값(true, 더 안전한 쪽)을 둔다.
  const isTestMode = getTossConfig()?.isTestMode ?? true
  await sql`
    INSERT INTO billing_orders (user_id, order_no, plan_id, amount_krw, product_type, product_id, is_test_mode, kind, status)
    VALUES (${userId}, ${orderNo}, ${planId}, ${amountKrw}, ${productType}, ${productId}, ${isTestMode}, 'subscribe', 'pending')
  `
  return { orderNo, amountKrw, orderName }
}

// 지시서(결제시스템 추가 오류 수정 3번 "PG 결제창 실행 실패 시 주문
// 상태를 적절하게 변경"): 서버가 주문을 만들어 둔 뒤 프런트가 토스
// 결제창을 띄우지 못했을 때(SDK 로드 실패, 결제창을 사용자가 그냥
// 닫음 등) 호출된다. confirmOrderPayment와 똑같이 "본인 소유 +
// pending 상태인 행만" 건드리므로, 이미 승인됐거나 다른 회원의
// 주문번호로는 아무 일도 일어나지 않는다. expireStalePendingOrders와
// 같은 이유로 'canceled'를 쓴다 — 토스에 요청이 간 적 없는 주문이다.
export async function markOrderCanceled(userId: number, orderNo: string): Promise<boolean> {
  await ensureBillingTables()
  const result = await sql<{ id: number }>`
    UPDATE billing_orders SET status = 'canceled', updated_at = now()
    WHERE order_no = ${orderNo} AND user_id = ${userId} AND status = 'pending'
    RETURNING id
  `
  return result.rows.length > 0
}

export interface ConfirmResult {
  ok: boolean
  alreadyProcessed: boolean
  error?: string
}

// 지시서 5번 "결제 승인 결과를 서버에서 검증하고 주문번호·결제금액·
// 회원 ID를 대조" / 7번 "중복 승인·중복 지급 방지": 세 단계로 검증한다.
//   1) order_no가 "이 userId가 만든 pending 주문"인지(회원 ID 대조) —
//      다른 회원의 주문번호로는 절대 확인되지 않는다.
//   2) 클라이언트가 보낸 amount가 우리가 처음 기록한 amount_krw와
//      같은지(결제금액 대조) — 다르면 토스에조차 확인을 보내지 않고
//      즉시 거부한다.
//   3) 토스 서버에 paymentKey/orderId/amount를 다시 보내 실제 승인
//      여부를 확인한다(PG사 대조).
// 그리고 "같은 주문을 pending 상태인 행에서만 paid로 바꾸는" 단일
// UPDATE...WHERE status='pending'(naverLinkToken.ts의 1회성 토큰 소비와
// 완전히 같은 패턴)로 중복 승인·중복 지급을 막는다 — 이미 처리된
// 주문이면 0행이 바뀌므로 토스 재확인·재지급 없이 "이미 처리됨"으로
// 응답한다.
export async function confirmOrderPayment(
  userId: number,
  orderNo: string,
  paymentKey: string,
  clientAmount: number,
): Promise<ConfirmResult> {
  await ensureBillingTables()
  await expireStalePendingOrders()

  const orderResult = await sql<BillingOrderRow>`
    SELECT * FROM billing_orders WHERE order_no = ${orderNo} AND user_id = ${userId}
  `
  const order = orderResult.rows[0]
  if (!order) {
    return { ok: false, alreadyProcessed: false, error: '주문 정보를 찾을 수 없어요.' }
  }
  if (order.status !== 'pending') {
    // 이미 성공/실패 처리가 끝난 주문 — 재시도 클릭, 중복 콜백 등.
    // 지시서 7번 "중복 승인·중복 지급 방지": 토스를 다시 부르거나
    // user_subscriptions를 다시 갱신하지 않고 그대로 현재 상태를
    // 알려준다.
    return { ok: order.status === 'paid', alreadyProcessed: true }
  }
  if (order.amount_krw !== clientAmount) {
    console.error(`[billing] amount mismatch order=${orderNo} expected=${order.amount_krw} got=${clientAmount}`)
    return { ok: false, alreadyProcessed: false, error: '결제 금액이 일치하지 않아요.' }
  }

  try {
    await confirmTossPayment(paymentKey, orderNo, order.amount_krw)
  } catch (err) {
    await sql`UPDATE billing_orders SET status = 'failed', updated_at = now() WHERE order_no = ${orderNo} AND status = 'pending'`
    if (err instanceof TossPaymentsError) {
      console.error(`[billing] toss confirm rejected order=${orderNo} code=${err.code ?? 'unknown'}`)
    } else {
      console.error('[billing] toss confirm unexpected error', err)
    }
    return { ok: false, alreadyProcessed: false, error: '결제 승인에 실패했어요. 다시 시도해주세요.' }
  }

  const claimed = await sql<{ id: number }>`
    UPDATE billing_orders
    SET status = 'paid', pg_payment_id = ${paymentKey}, pg_provider = 'toss', updated_at = now()
    WHERE order_no = ${orderNo} AND status = 'pending'
    RETURNING id
  `
  if (claimed.rows.length === 0) {
    // 토스 확인 사이에 다른 요청(중복 콜백 등)이 먼저 이 주문을
    // 처리한 극히 드문 경쟁 상태 — 이미 처리됨으로 안내한다. 토스
    // 쪽에는 이미 승인됐으니 결제 자체는 유효하다.
    return { ok: true, alreadyProcessed: true }
  }

  if (order.product_type === 'subscription' && order.plan_id) {
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    await sql`
      INSERT INTO user_subscriptions (user_id, plan_id, status, current_period_end)
      VALUES (${userId}, ${order.plan_id}, 'active', ${periodEnd})
      ON CONFLICT (user_id) DO UPDATE SET
        plan_id = ${order.plan_id}, status = 'active', current_period_end = ${periodEnd}, canceled_at = NULL, updated_at = now()
    `
  }
  // 지시서(결제 승인 및 이용권 지급 검증 2·4번 "이용권 잔액에 정확히
  // N회가 지급" / "중복 승인 시 중복 지급 방지"): 여기 도달하는 건
  // claimed.rows가 1개(이 UPDATE가 pending→paid로 바꾼 게 이 요청
  // 하나뿐)일 때만이라, 같은 주문번호로 재시도·중복 콜백이 와도
  // addAiRecommendTickets가 두 번 불리지 않는다.
  if (order.product_type === 'ai_pass' && order.product_id && order.product_id in AI_PASS_TICKET_COUNT) {
    await addAiRecommendTickets(userId, AI_PASS_TICKET_COUNT[order.product_id])
  }

  return { ok: true, alreadyProcessed: false }
}

// 결제내역 화면(마이페이지) 전용 — 호출부는 항상 로그인한 본인의
// userId만 넘긴다(me.ts의 billing-orders 액션).
export async function listUserOrders(userId: number): Promise<BillingOrderRow[]> {
  await ensureBillingTables()
  // 지시서(4번 "일정 시간이 지난 미완료 주문의 만료 처리"): 화면을 열
  // 때마다 오래된 pending 주문을 정리해, "결제창이 안 열렸는데 결제내역
  // 에는 영원히 '처리 중'으로 남는" 문제가 재발하지 않게 한다.
  await expireStalePendingOrders()
  const result = await sql<BillingOrderRow>`
    SELECT * FROM billing_orders WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 50
  `
  return result.rows
}
