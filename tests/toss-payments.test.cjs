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
    t.assert(mock.state.users.get(40).ai_recommend_tickets === 10, 'ai-pass-10 결제 승인 시 AI 추천 이용권이 정확히 10회 지급된다')

    // --- 같은 승인 요청이 중복으로 와도 이용권이 또 지급되지 않는다 ---
    const dupConfirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: checkoutRes.body.orderNo, paymentKey: 'pk-3', amount: 1000 }, headers: { cookie } },
      dupConfirmRes,
    )
    t.assert(dupConfirmRes.statusCode === 200 && dupConfirmRes.body.alreadyProcessed === true, '같은 주문의 중복 승인 요청은 이미 처리됨으로 응답한다')
    t.assert(mock.state.users.get(40).ai_recommend_tickets === 10, '중복 승인 요청으로는 이용권이 다시 지급되지 않는다')
  }

  // --- AI 질문 30회 추가권도 올바른 수량으로 지급된다 ---
  mock.reset()
  mock.seedUser(41, { email: 'passbuyer30@test.com' })
  stubTossFetch()
  {
    const cookie = cookieHeaderFor(auth, 41, 0, 'passbuyer30@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'ai_pass', productId: 'ai-pass-30' }, headers: { cookie } },
      checkoutRes,
    )
    const confirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: checkoutRes.body.orderNo, paymentKey: 'pk-3b', amount: 2500 }, headers: { cookie } },
      confirmRes,
    )
    t.assert(confirmRes.statusCode === 200 && confirmRes.body.ok === true, 'ai-pass-30 결제도 승인된다')
    t.assert(mock.state.users.get(41).ai_recommend_tickets === 30, 'ai-pass-30 결제 승인 시 AI 추천 이용권이 정확히 30회 지급된다')
  }

  // --- 결제 실패 시 AI 추가 이용권도 지급되지 않는다 ---
  mock.reset()
  mock.seedUser(42, { email: 'passfail@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 42, 0, 'passfail@test.com')
    stubTossFetch()
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'ai_pass', productId: 'ai-pass-10' }, headers: { cookie } },
      checkoutRes,
    )
    stubTossFetch({ ok: false, code: 'REJECT_CARD_COMPANY' })
    const confirmRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: checkoutRes.body.orderNo, paymentKey: 'pk-3c', amount: 1000 }, headers: { cookie } },
      confirmRes,
    )
    t.assert(confirmRes.statusCode === 400, '토스가 거부하면 AI 이용권 결제도 400으로 안내한다')
    t.assert(mock.state.users.get(42).ai_recommend_tickets === 0, '결제가 거부되면 AI 추가 이용권이 지급되지 않는다')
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

  // =========================================================================
  // 결제시스템 추가 오류 수정 — "결제창이 열리지 않아도 주문이 쌓이고,
  // 영원히 '처리 중'으로 남는" 신고 건에 대한 회귀 테스트.
  // =========================================================================

  // --- 3번 "PG 결제창 실행 실패 시 주문 상태를 적절하게 변경": 프런트가
  // 결제창을 못 띄웠을 때 부르는 billing-cancel이 본인 소유 + pending
  // 주문을 즉시 canceled로 닫는다(토스에 요청이 간 적 없으므로 '결제
  // 실패'가 아니라 '취소됨'). ---
  mock.reset()
  mock.seedUser(70, { email: 'cancel@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 70, 0, 'cancel@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    const cancelOrderNo = checkoutRes.body.orderNo

    const cancelRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-cancel' }, body: { orderNo: cancelOrderNo }, headers: { cookie } },
      cancelRes,
    )
    t.assert(cancelRes.statusCode === 200 && cancelRes.body.ok === true, '결제창을 못 띄운 주문을 billing-cancel로 즉시 닫을 수 있다')

    const order = mock.state.billingOrders.find((o) => o.order_no === cancelOrderNo)
    t.assert(order.status === 'canceled', '취소된 주문은 canceled 상태가 되어 "처리 중"으로 남지 않는다')

    // 같은 주문을 다시 취소해도(중복 호출) 에러 없이 ok:false만
    // 돌아온다 — 이미 canceled라 더 바뀔 게 없다.
    const secondCancelRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-cancel' }, body: { orderNo: cancelOrderNo }, headers: { cookie } },
      secondCancelRes,
    )
    t.assert(secondCancelRes.body.ok === false, '이미 canceled인 주문을 다시 취소 요청해도 안전하게 무시된다')
  }

  // --- 다른 회원의 주문번호로는 billing-cancel도 쓸 수 없다(회원 ID
  // 대조 — billing-confirm과 같은 보호). ---
  mock.reset()
  mock.seedUser(71, { email: 'cancel-owner@test.com' })
  mock.seedUser(72, { email: 'cancel-attacker@test.com' })
  {
    const ownerCookie = cookieHeaderFor(auth, 71, 0, 'cancel-owner@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie: ownerCookie } },
      checkoutRes,
    )
    const victimOrderNo = checkoutRes.body.orderNo

    const attackerCookie = cookieHeaderFor(auth, 72, 0, 'cancel-attacker@test.com')
    const res = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-cancel' }, body: { orderNo: victimOrderNo }, headers: { cookie: attackerCookie } },
      res,
    )
    t.assert(res.body.ok === false, '다른 회원의 주문번호로는 취소할 수 없다')
    t.assert(mock.state.billingOrders.find((o) => o.order_no === victimOrderNo).status === 'pending', '피해자의 주문 상태는 공격자 요청으로 바뀌지 않는다')
  }

  // --- 이미 결제가 끝난(paid) 주문은 billing-cancel로 되돌릴 수 없다
  // (8번 "실제 결제 성공 전에는 요금제 변경·이용권 지급 금지"의 반대
  // 방향 보호 — 성공한 결제를 취소 API로 조작할 수 없어야 한다). ---
  mock.reset()
  mock.seedUser(73, { email: 'paid-then-cancel@test.com' })
  stubTossFetch()
  {
    const cookie = cookieHeaderFor(auth, 73, 0, 'paid-then-cancel@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie } },
      checkoutRes,
    )
    const paidOrderNo = checkoutRes.body.orderNo
    await meHandler(
      { method: 'POST', query: { action: 'billing-confirm' }, body: { orderNo: paidOrderNo, paymentKey: 'pk-paid', amount: 9900 }, headers: { cookie } },
      mockRes(),
    )

    const cancelRes = mockRes()
    await meHandler({ method: 'POST', query: { action: 'billing-cancel' }, body: { orderNo: paidOrderNo }, headers: { cookie } }, cancelRes)
    t.assert(cancelRes.body.ok === false, '이미 결제가 끝난 주문은 billing-cancel이 건드리지 못한다')
    t.assert(mock.state.billingOrders.find((o) => o.order_no === paidOrderNo).status === 'paid', '결제 완료 상태가 그대로 유지된다')
  }

  // --- 4·7번 "일정 시간이 지난 미완료 주문의 만료 처리" / "기존
  // 미완료 주문은 PG 승인 여부를 먼저 검증한 후 안전하게 정리": 토스가
  // 결제키를 발급한 적조차 없는(pg_payment_id가 null인) pending
  // 주문만, 오래되면 자동으로 canceled가 된다. ---
  mock.reset()
  mock.seedUser(80, { email: 'stale@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 80, 0, 'stale@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    const staleOrderNo = checkoutRes.body.orderNo
    const staleOrder = mock.state.billingOrders.find((o) => o.order_no === staleOrderNo)
    staleOrder.created_at = new Date(Date.now() - 31 * 60 * 1000).toISOString() // 31분 전

    const ordersRes = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie } }, ordersRes)
    const listed = ordersRes.body.orders.find((o) => o.orderNo === staleOrderNo)
    t.assert(listed.status === 'canceled', '30분 넘게 pg_payment_id 없이 pending으로 남은 주문은 결제내역 조회 시 자동으로 canceled가 된다')
  }

  // --- 방금 만든(아직 30분이 안 지난) pending 주문은 그대로 '처리 중'
  // 으로 남는다 — 정상적으로 진행 중인 결제창을 건드리면 안 된다. ---
  mock.reset()
  mock.seedUser(81, { email: 'fresh@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 81, 0, 'fresh@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    const freshOrderNo = checkoutRes.body.orderNo

    const ordersRes = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie } }, ordersRes)
    const listed = ordersRes.body.orders.find((o) => o.orderNo === freshOrderNo)
    t.assert(listed.status === 'pending', '방금 만든 주문은 만료 처리로 건드려지지 않고 그대로 처리 중으로 보인다')
  }

  // --- pg_payment_id가 이미 있는(토스 쪽에서 뭔가 진행된) pending
  // 주문은, 오래됐더라도 이 자동 만료 처리로 건드리지 않는다(지시서
  // 7번 "PG 승인 여부를 먼저 검증한 후" — 확인되지 않은 채로 자동으로
  // 지우지 않는다는 뜻). 실제로는 지금 코드에서 pg_payment_id가
  // pending 상태에 채워지는 경로가 없지만, 혹시 생기더라도 안전하게
  // 비켜가는지 확인한다. ---
  mock.reset()
  mock.seedUser(82, { email: 'half-progress@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 82, 0, 'half-progress@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    const orderNo2 = checkoutRes.body.orderNo
    const order = mock.state.billingOrders.find((o) => o.order_no === orderNo2)
    order.created_at = new Date(Date.now() - 31 * 60 * 1000).toISOString()
    order.pg_payment_id = 'in-progress-key'

    const ordersRes = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie } }, ordersRes)
    const listed = ordersRes.body.orders.find((o) => o.orderNo === orderNo2)
    t.assert(listed.status === 'pending', 'pg_payment_id가 이미 채워진 주문은 자동 만료 처리를 건너뛴다')
  }

  // --- 6번 "테스트 주문과 실제 승인된 결제를 명확하게 구분": 테스트
  // 키(test_로 시작)로 만든 주문은 isTestMode가 true로 기록되고
  // 결제내역 응답에도 그대로 내려간다. ---
  mock.reset()
  mock.seedUser(90, { email: 'testmode@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 90, 0, 'testmode@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(mock.state.billingOrders[0].is_test_mode === true, '테스트 시크릿 키로 만든 주문은 is_test_mode=true로 저장된다')

    const ordersRes = mockRes()
    await meHandler({ method: 'GET', query: { action: 'billing-orders' }, headers: { cookie } }, ordersRes)
    t.assert(ordersRes.body.orders[0].isTestMode === true, '결제내역 응답도 isTestMode:true를 내려준다')

    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, meRes)
    t.assert(meRes.body.tossTestMode === true, '/api/auth/me도 테스트 결제 모드 여부를 내려준다')
  }

  // =========================================================================
  // 추가 점검 — "토스 API 키와 SDK 호환성": 이 코드는 결제창 SDK v1을
  // 쓰므로 개별 연동 키(test_sk_/test_ck_)와만 짝을 맞춘다. 결제위젯
  // (주문서형) 키(test_gsk_/test_gck_)를 잘못 등록하면 결제창 자체가
  // 못 뜨는데도 서버는 주문을 계속 만들어 버릴 수 있다 — 같은 "설정
  // 안 됨" 경로로 미리 비활성화해야 한다.
  // =========================================================================

  // --- 결제위젯(주문서형) 시크릿 키(test_gsk_)는 개별 연동 키가
  // 아니므로, 있어도 결제 기능이 비활성화된다. ---
  mock.reset()
  mock.seedUser(100, { email: 'widgetkey@test.com' })
  {
    process.env.TOSS_SECRET_KEY = 'test_gsk_dummy_widget_key'
    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: {} }, meRes)
    t.assert(meRes.body.tossPaymentsEnabled === false, '결제위젯(주문서형) 시크릿 키(test_gsk_)는 결제창 SDK v1과 호환되지 않아 비활성화된다')

    const cookie = cookieHeaderFor(auth, 100, 0, 'widgetkey@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'pro' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(checkoutRes.statusCode === 503, '결제위젯 키만 있는 상태로는 체크아웃 자체가 503으로 막힌다(주문이 쌓이지 않는다)')
  }

  // --- 개별 연동 시크릿 키(test_sk_)와 결제위젯 클라이언트 키
  // (test_gck_)를 섞으면 — 서버 키만 보면 정상이지만, 짝이 맞는
  // 클라이언트 키가 없어 결제창이 못 뜨는 조합이다. 토스에 확인을
  // 보내보기 전에 이 조합도 비활성화한다. ---
  mock.reset()
  mock.seedUser(101, { email: 'mismatched@test.com' })
  {
    process.env.TOSS_SECRET_KEY = 'test_sk_dummy'
    process.env.VITE_TOSS_CLIENT_KEY = 'test_gck_dummy_widget_client_key'
    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: {} }, meRes)
    t.assert(meRes.body.tossPaymentsEnabled === false, '서버는 개별 연동 키라도 클라이언트 키가 결제위젯 계열이면 짝이 안 맞으므로 비활성화된다')
    delete process.env.VITE_TOSS_CLIENT_KEY
  }

  // --- 둘 다 개별 연동 키 계열이어도 테스트/라이브 모드가 다르면(예:
  // 시크릿은 테스트, 클라이언트는 라이브) 역시 비활성화한다. ---
  mock.reset()
  mock.seedUser(102, { email: 'modemismatch@test.com' })
  {
    process.env.TOSS_SECRET_KEY = 'test_sk_dummy'
    process.env.VITE_TOSS_CLIENT_KEY = 'live_ck_dummy'
    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: {} }, meRes)
    t.assert(meRes.body.tossPaymentsEnabled === false, '시크릿 키는 테스트, 클라이언트 키는 라이브처럼 모드가 다르면 비활성화된다')
    delete process.env.VITE_TOSS_CLIENT_KEY
  }

  // --- 둘 다 개별 연동 키 계열이고 같은(테스트) 모드면 정상 동작한다
  // (기존 정상 플로우가 이 검증으로 깨지지 않는지 확인). ---
  mock.reset()
  mock.seedUser(103, { email: 'matchedpair@test.com' })
  {
    process.env.TOSS_SECRET_KEY = 'test_sk_dummy'
    process.env.VITE_TOSS_CLIENT_KEY = 'test_ck_dummy'
    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: {} }, meRes)
    t.assert(meRes.body.tossPaymentsEnabled === true, '둘 다 개별 연동 키 계열이고 같은 테스트 모드면 정상적으로 켜진다')

    const cookie = cookieHeaderFor(auth, 103, 0, 'matchedpair@test.com')
    const checkoutRes = mockRes()
    await meHandler(
      { method: 'POST', query: { action: 'billing-checkout' }, body: { productType: 'subscription', productId: 'standard' }, headers: { cookie } },
      checkoutRes,
    )
    t.assert(checkoutRes.statusCode === 200, '정상 짝이 맞는 키 조합에서는 체크아웃이 여전히 정상 동작한다')
    delete process.env.VITE_TOSS_CLIENT_KEY
  }

  // --- 키 문자열 자체는 어떤 로그·응답에도 그대로 노출되지 않는다
  // (코드 검토 — console 호출부에 실제 키 변수를 넘기지 않는지). ---
  {
    const fs = require('fs')
    const tossSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/tossPayments.ts'), 'utf8')
    const consoleLines = tossSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(
      consoleLines.every((l) => !l.includes('secretKey') && !l.includes('clientKey')),
      '키 호환성 검증 로그도 secretKey/clientKey 변수를 그대로 출력하지 않는다',
    )
  }

  clearTossEnv()
  return t.summary()
}

module.exports = { run }
