import { sql, ensureBillingTables, type PaidPlanId } from './db'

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
