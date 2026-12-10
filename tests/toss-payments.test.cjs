// Regression suite for 누리AI PR #188 — PG 테스트 결제 연동. 토스
// 페이먼츠의 실제 결제 승인 API는 네트워크로 나가지 않는다 — 다른
// 외부 API 테스트(naver-login.test.cjs 등)와 같은 패턴으로
// global.fetch를 모의한다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

function stubTossFetch({ ok = true, status = 'DONE', code = undefined } = {}) {
  global.fetch = async (url, opts) => {
    const u = String(url)
    if (u.startsWith('https://api.tosspayments.com/v1/payments/confirm')) {
      const body = JSON.parse(opts.body)
      if (!ok) {
        return { ok: false, status: 400, json: async () => ({ code: code ?? 'REJECT_CARD_COMPANY', message: 'rejected' }) }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ paymentKey: 'test-payment-key', orderId: body.orderId, status, totalAmount: body.amount }),
      }
    }
    throw new Error(`unexpected fetch to ${u}`)
  }
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const meHandler = bundle('api/auth/me.ts').default

  const t = new Tracker('toss-payments')

  function setTossEnv() {
    process.env.TOSS_SECRET_KEY = 'test_sk_dummy'
  }
  function clearTossEnv() {
    delete process.env.TOSS_SECRET_KEY
  }

  // --- 10번 "실제 결제키나 PG 정식 결제는 절대 활성화하지 않음" /
  // "테스트 키가 준비되지 않았다면 ... 기능 비활성화": TOSS_SECRET_KEY가
  // 없으면 체크아웃 자체가 503으로 막힌다(네이버/카카오/구글과 같은
  // 패턴). ---
  clearTossEnv()
  mock.reset()
  mock.seedUser(1, { email: 'u1@test.com' })
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.tossPaymentsEnabled === false, '환경변수가 없으면 /api/auth/me가 tossPaymentsEnabled:false를 내려준다')

    const cookie = cookieHeaderFor(auth, 1, 0, 'u1@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(checkoutRes.statusCode === 503, '환경변수가 없으면 결제 체크아웃 요청은 503으로 안전하게 막힌다')
  }

  // --- 지시서(누리AI PR #189 — 토스 API 키와 SDK 호환성 점검): 지금
  // SDK v1 결제창(개별 연동) 코드는 test_sk_/live_sk_ 키만 쓸 수
  // 있다 — 결제위젯(주문서형) 전용 키인 test_gsk_/live_gsk_가 들어와도
  // "설정됨"으로 오판해 나중에 승인 단계에서야 실패하지 않도록, 여기서
  // 미리 걸러 안전하게 비활성화한다. ---
  mock.reset()
  mock.seedUser(2, { email: 'widgetkey@test.com' })
  {
    process.env.TOSS_SECRET_KEY = 'test_gsk_dummy_widget_key'
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.tossPaymentsEnabled === false, '결제위젯용(test_gsk_) 시크릿 키는 결제창 연동과 호환되지 않아 비활성화 상태로 취급된다')

    const cookie = cookieHeaderFor(auth, 2, 0, 'widgetkey@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(checkoutRes.statusCode === 503, '결제위젯용 키가 들어있으면 체크아웃도 503으로 막혀, 승인 단계까지 가서야 실패하지 않는다')
    delete process.env.TOSS_SECRET_KEY
  }

  setTossEnv()

  // --- 로그인하지 않은 상태로는 체크아웃을 시작할 수 없다 ---
  mock.reset()
  {
    const res = mockRes()
    await meHandler({ method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: {} }, res)
    t.assert(res.statusCode === 401, '로그인하지 않으면 체크아웃을 시작할 수 없다')
  }

  // --- 4번 "STANDARD·PRO·ULTRA 요금제와 AI 추가 이용권의 테스트 결제
  // 흐름을 구현" — 정상 체크아웃은 서버에 기록된 가격으로 pending
  // 주문을 만든다. ---
  mock.reset()
  mock.seedUser(2, { email: 'u2@test.com' })
  let orderNo
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'u2@test.com')
    const res = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie } },
      res,
    )
    t.assert(res.statusCode === 200, 'PRO 요금제 체크아웃은 성공한다')
    t.assert(res.body.amountKrw === 9900, '금액은 클라이언트가 아니라 서버 쪽 가격표에서 정해진다')
    t.assert(mock.state.billingOrders.length === 1 && mock.state.billingOrders[0].status === 'pending', 'billing_orders에 pending 주문이 기록된다')
    orderNo = res.body.orderNo
  }

  // --- 5번 "결제 승인 결과를 서버에서 검증하고 주문번호·결제금액·
  // 회원 ID를 대조" — 금액이 서버가 기록한 값과 다르면 토스에 확인조차
  // 보내지 않고 거부한다. ---
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'u2@test.com')
    const res = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo, paymentKey: 'fake-key', amount: 999999 }, headers: { cookie } },
      res,
    )
    t.assert(res.statusCode === 400, '클라이언트가 보낸 금액이 서버 기록과 다르면 거부된다')
    t.assert(mock.state.billingOrders[0].status === 'pending', '금액이 다르면 주문 상태가 바뀌지 않는다(토스에도 확인을 보내지 않음)')
  }

  // --- 다른 회원의 주문번호로는 확인할 수 없다(회원 ID 대조) ---
  mock.reset()
  mock.seedUser(10, { email: 'owner@test.com' })
  mock.seedUser(11, { email: 'attacker@test.com' })
  let victimOrderNo
  {
    const ownerCookie = cookieHeaderFor(auth, 10, 0, 'owner@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie: ownerCookie } },
      checkoutRes,
    )
    victimOrderNo = checkoutRes.body.orderNo

    const attackerCookie = cookieHeaderFor(auth, 11, 0, 'attacker@test.com')
    stubTossFetch()
    const res = mockRes()
    await meHandler(
      {
        method: 'POST',
        query: { action: 'billing-confirm' },
        body: { orderNo: victimOrderNo, paymentKey: 'any-key', amount: 4900 },
        headers: { cookie: attackerCookie },
      },
      res,
    )
    t.assert(res.statusCode === 400, '다른 회원이 발급한 주문번호로는 결제를 확인할 수 없다')
    t.assert(mock.state.userSubscriptions.get(10) === undefined, '피해자의 구독 상태가 공격자 요청으로 바뀌지 않는다')
  }

  // --- 정상 승인 흐름 — 토스 확인 성공 시 billing_orders가 paid로
  // 바뀌고 user_subscriptions가 생성된다. ---
  mock.reset()
  mock.seedUser(20, { email: 'buyer@test.com' })
  stubTossFetch()
  let buyerOrderNo
  {
    const cookie = cookieHeaderFor(auth, 20, 0, 'buyer@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'ultra' }, headers: { cookie } },
      checkoutRes,
    )
    buyerOrderNo = checkoutRes.body.orderNo

    const confirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: buyerOrderNo, paymentKey: 'pk-1', amount: 39900 }, headers: { cookie } },
      confirmRes,
    )
    t.assert(confirmRes.statusCode === 200 && confirmRes.body.ok === true, '토스 확인이 성공하면 결제가 완료된다')

    const order = mock.state.billingOrders.find((o) => o.order_no === buyerOrderNo)
    t.assert(order.status === 'paid' && order.pg_payment_id === 'pk-1', 'billing_orders가 paid로 바뀌고 토스 결제번호가 기록된다')

    const sub = mock.state.userSubscriptions.get(20)
    t.assert(sub && sub.plan_id === 'ultra' && sub.status === 'active', '결제 성공 시 user_subscriptions에 ULTRA 구독이 실제로 생성된다')

    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, meRes)
    t.assert(meRes.body.subscriptionPlan === 'ultra', '결제 완료 후 /api/auth/me가 실제 플랜을 반영한다')
  }

  // --- 7번 "중복 승인·중복 지급 방지": 같은 주문을 다시 confirm해도
  // 토스를 다시 부르거나 구독을 다시 지급하지 않는다. ---
  {
    const cookie = cookieHeaderFor(auth, 20, 0, 'buyer@test.com')
    global.fetch = async () => {
      throw new Error('토스 확인 API가 다시 호출되면 안 된다(중복 승인 방지 실패)')
    }
    const res = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: buyerOrderNo, paymentKey: 'pk-1', amount: 39900 }, headers: { cookie } },
      res,
    )
    t.assert(res.statusCode === 200 && res.body.alreadyProcessed === true, '이미 처리된 주문은 토스를 다시 호출하지 않고 "이미 처리됨"으로 응답한다')
  }

  // --- 7번 "결제 실패 처리" — 토스가 승인을 거부하면 주문이 failed로
  // 남고, 구독은 생성되지 않는다. ---
  mock.reset()
  mock.seedUser(30, { email: 'declined@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 30, 0, 'declined@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    const declinedOrderNo = checkoutRes.body.orderNo

    stubTossFetch({ ok: false, code: 'REJECT_CARD_COMPANY' })
    const confirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: declinedOrderNo, paymentKey: 'pk-2', amount: 4900 }, headers: { cookie } },
      confirmRes,
    )
    t.assert(confirmRes.statusCode === 400, '토스가 승인을 거부하면 400으로 안내한다')
    const order = mock.state.billingOrders.find((o) => o.order_no === declinedOrderNo)
    t.assert(order.status === 'failed', '거부된 결제는 주문 상태가 failed로 남는다')
    t.assert(mock.state.userSubscriptions.get(30) === undefined, '결제 실패 시 구독이 생성되지 않는다')
  }

  // --- AI 추가 이용권도 같은 흐름으로 체크아웃할 수 있다 ---
  mock.reset()
  mock.seedUser(40, { email: 'passbuyer@test.com' })
  stubTossFetch()
  {
    const cookie = cookieHeaderFor(auth, 40, 0, 'passbuyer@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'ai_pass', productId: 'ai-pass-10' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(checkoutRes.statusCode === 200 && checkoutRes.body.amountKrw === 1000, 'AI 추가 이용권도 서버 가격표 기준으로 체크아웃된다')

    const confirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: checkoutRes.body.orderNo, paymentKey: 'pk-3', amount: 1000 }, headers: { cookie } },
      confirmRes,
    )
    t.assert(confirmRes.statusCode === 200 && confirmRes.body.ok === true, 'AI 추가 이용권 결제도 승인된다')
    t.assert(mock.state.userSubscriptions.get(40) === undefined, 'AI 추가 이용권 결제는 구독 상태를 만들지 않는다(요금제와 무관)')
  }

  // --- 알 수 없는 상품으로는 체크아웃할 수 없다 ---
  mock.reset()
  mock.seedUser(50, { email: 'invalid@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 50, 0, 'invalid@test.com')
    const res = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'nonexistent' }, headers: { cookie } },
      res,
    )
    t.assert(res.statusCode === 400, '존재하지 않는 상품으로는 체크아웃할 수 없다')
  }

  // --- 결제내역(billing-orders) 조회는 본인 것만 ---
  mock.reset()
  mock.seedUser(60, { email: 'historyA@test.com' })
  mock.seedUser(61, { email: 'historyB@test.com' })
  stubTossFetch()
  {
    const cookieA = cookieHeaderFor(auth, 60, 0, 'historyA@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie: cookieA } },
      checkoutRes,
    )

    const ordersA = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie: cookieA } }, ordersA)
    t.assert(ordersA.body.orders.length === 1, '본인이 만든 주문은 결제내역에 보인다')

    const cookieB = cookieHeaderFor(auth, 61, 0, 'historyB@test.com')
    const ordersB = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie: cookieB } }, ordersB)
    t.assert(ordersB.body.orders.length === 0, '다른 회원의 결제내역은 보이지 않는다')
  }

  // --- 9번 "실제 카드번호·CVC는 저장하지 않음"(코드 검토) ---
  {
    const fs = require('fs')
    const tossSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/tossPayments.ts'), 'utf8')
    const consoleLines = tossSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(consoleLines.every((l) => !l.includes('secretKey')), '토스 연동 로그 출력에 시크릿 키 원문이 찍히지 않는다')
  }

  // --- 8번 "정기결제용 빌링키·자동갱신은 별도 후속 PR로 분리"(코드
  // 검토): 이번 PR 어디에도 빌링키 발급·자동결제 호출이 없다. ---
  {
    const fs = require('fs')
    const billingSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/billing.ts'), 'utf8')
    t.assert(!/billingKey|자동\s*결제|autoRenew|recurring/i.test(billingSrc), '빌링키·자동결제 관련 코드가 이 PR에 섞여 있지 않다')
  }

  clearTossEnv()
  return t.summary()
}

module.exports = { run }
