// Regression suite for 누리AI PR #187 — 결제정보 DB 및 회원별 구독관리
// 1단계. 실제 결제는 없으므로(이번 PR의 범위 밖) 여기서 검증하는 것은
// 전부 "조회" 쪽이다: (1) 결제한 적이 없는(= user_subscriptions에 행이
// 없는) 회원은 반드시 FREE로 취급되고, (2) 해지·만료된 구독도 FREE로
// 취급되며, (3) /api/auth/me는 로그인한 "본인"의 플랜만 조회한다는 것.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor } = require('./helpers.cjs')
const { Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const meHandler = bundle('api/auth/me.ts').default
  const { getUserPlan } = bundle('api/_lib/billing.ts')

  const t = new Tracker('billing')

  // --- 지시서 4번 "실제 결제 성공 전에는 모든 회원을 FREE로 취급하고,
  // 임의로 유료회원 상태를 생성하지 마세요" ---
  mock.reset()
  mock.seedUser(1, { email: 'free@test.com' })
  {
    const plan = await getUserPlan(1)
    t.assert(plan.planId === 'free', '결제 기록이 없는 회원은 getUserPlan이 free를 돌려준다')
    t.assert(mock.state.userSubscriptions.size === 0, 'FREE로 취급한다고 해서 user_subscriptions에 행을 새로 만들지 않는다')
  }

  // --- 실제로 구독 행이 있으면(향후 결제 성공 시점에 해당) 그 플랜을
  // 그대로 돌려준다 ---
  mock.reset()
  mock.seedUser(2, { email: 'pro@test.com' })
  mock.seedSubscription(2, { planId: 'pro', status: 'active', currentPeriodEnd: '2026-02-01T00:00:00.000Z' })
  {
    const plan = await getUserPlan(2)
    t.assert(plan.planId === 'pro', '활성 구독 행이 있으면 그 plan_id를 돌려준다')
    t.assert(plan.currentPeriodEnd === '2026-02-01T00:00:00.000Z', 'current_period_end도 그대로 전달된다')
  }

  // --- 해지/만료된 구독은 더 이상 유료 혜택을 주지 않는다 ---
  mock.reset()
  mock.seedUser(3, { email: 'canceled@test.com' })
  mock.seedSubscription(3, { planId: 'ultra', status: 'canceled' })
  {
    const plan = await getUserPlan(3)
    t.assert(plan.planId === 'free', '해지된(canceled) 구독은 더 이상 유료 플랜으로 취급하지 않는다')
  }
  mock.reset()
  mock.seedUser(4, { email: 'expired@test.com' })
  mock.seedSubscription(4, { planId: 'standard', status: 'expired' })
  {
    const plan = await getUserPlan(4)
    t.assert(plan.planId === 'free', '만료된(expired) 구독도 FREE로 취급한다')
  }

  // --- 지시서 5번 "모든 DB 조회·변경은 서버 인증 및 회원별 권한 검사를
  // 적용" — /api/auth/me는 로그인한 본인의 플랜만 내려준다(다른 회원의
  // 구독 상태를 들여다볼 경로가 없다). ---
  mock.reset()
  mock.seedUser(5, { email: 'self@test.com' })
  mock.seedSubscription(5, { planId: 'standard', status: 'active' })
  {
    const unauthed = mockRes()
    await meHandler({ method: 'GET', headers: {} }, unauthed)
    t.assert(unauthed.body.subscriptionPlan === undefined, '로그인하지 않은 상태에서는 구독 정보를 전혀 내려주지 않는다')

    const cookie = cookieHeaderFor(auth, 5, 0, 'self@test.com')
    const res = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, res)
    t.assert(res.body.subscriptionPlan === 'standard', '로그인한 본인의 실제 구독 플랜을 /api/auth/me가 내려준다')
    t.assert(res.body.subscriptionStatus === 'active', 'subscriptionStatus도 함께 내려준다')
  }

  // --- 다른 회원의 구독과 섞이지 않는다 ---
  mock.reset()
  mock.seedUser(6, { email: 'a@test.com' })
  mock.seedUser(7, { email: 'b@test.com' })
  mock.seedSubscription(6, { planId: 'ultra', status: 'active' })
  {
    const cookieA = cookieHeaderFor(auth, 6, 0, 'a@test.com')
    const cookieB = cookieHeaderFor(auth, 7, 0, 'b@test.com')
    const resA = mockRes()
    await meHandler({ method: 'GET', headers: { cookie: cookieA } }, resA)
    const resB = mockRes()
    await meHandler({ method: 'GET', headers: { cookie: cookieB } }, resB)
    t.assert(resA.body.subscriptionPlan === 'ultra', '구독이 있는 회원 A는 자신의 플랜을 받는다')
    t.assert(resB.body.subscriptionPlan === 'free', '구독이 없는 회원 B는 A의 구독과 섞이지 않고 free를 받는다')
  }

  // --- 지시서 7번 "실제 카드번호·CVC 등 민감한 결제정보는 저장하지
  // 마세요"(코드 검토) ---
  {
    const fs = require('fs')
    const dbSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/db.ts'), 'utf8')
    // 주석(설명)이 아니라 실제 컬럼 정의에만 매치하도록 "컬럼명 TEXT/TYPE"
    // 모양을 찾는다 — 코드 리뷰이지 자연어 설명 검사가 아니다.
    t.assert(!/\bcard_number\s+TEXT|\bcvc\s+TEXT|\bcard_cvv\s+TEXT/i.test(dbSrc), 'DB 스키마 어디에도 카드번호/CVC 컬럼이 없다')
  }

  // --- 지시서 6번 "주문번호·결제번호·중복처리 방지 구조" — 스키마
  // 자체(멱등성을 위한 UNIQUE 제약)만 검증한다(실제 쓰기 경로는 아직
  // 없음). ---
  {
    const fs = require('fs')
    const dbSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/db.ts'), 'utf8')
    t.assert(/order_no TEXT NOT NULL UNIQUE/.test(dbSrc), 'order_no에 UNIQUE 제약이 걸려 있어 같은 주문번호 중복 삽입을 막는다')
    t.assert(/pg_payment_id TEXT UNIQUE/.test(dbSrc), 'pg_payment_id에도 UNIQUE 제약이 걸려 있어 같은 PG 결제가 두 번 처리되지 않는다')
  }

  // --- 지시서 9번 "DB 마이그레이션은 기존 데이터를 삭제하거나
  // 초기화하지 않는 방식으로"(코드 검토) ---
  {
    const fs = require('fs')
    const dbSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/db.ts'), 'utf8')
    const billingSection = dbSrc.slice(dbSrc.indexOf('ensureBillingTables'))
    t.assert(!/DROP TABLE|TRUNCATE|DELETE FROM users/i.test(billingSection), '새 결제 테이블 추가 코드가 기존 테이블을 지우거나 비우지 않는다')
    t.assert(/CREATE TABLE IF NOT EXISTS/.test(billingSection), 'CREATE TABLE IF NOT EXISTS로 멱등하게(여러 번 실행해도 안전하게) 추가한다')
  }

  return t.summary()
}

module.exports = { run }
