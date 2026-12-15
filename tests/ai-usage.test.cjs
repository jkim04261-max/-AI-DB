// Regression suite for "오픈 전 필수 보완 — AI API 토큰 사용량 및 비용
// 통제": Gemini 응답의 usageMetadata 기록, 월간 예산 원자적 예약/차단,
// 동시 요청 아래에서도 예산 초과를 허용하지 않는지, 관리자 조회 확장.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.ADMIN_EMAILS = 'admin@test.com'
  process.env.GEMINI_API_KEY = 'test-gemini-key'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const aiUsage = bundle('api/_lib/aiUsage.ts')
  const aiUsageAdmin = bundle('api/admin/ai-usage.ts').default
  const convHandler = bundle('api/conversations/[id].ts').default

  global.fetch = async (url) => {
    if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'mock answer' }] } }],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, totalTokenCount: 160 },
        }),
      }
    }
    throw new Error(`unexpected fetch to ${url}`)
  }

  const t = new Tracker('ai-usage')

  // --- 1. 예산 미설정(AI_MONTHLY_BUDGET_USD 없음) 시 차단하지 않는다 ---
  mock.reset()
  delete process.env.AI_MONTHLY_BUDGET_USD
  {
    const reservation = await aiUsage.reserveBudget(1, 'chat')
    t.assert(reservation.enforced === false, '예산 환경변수가 없으면 enforced=false로 차단하지 않는다')
  }

  // --- 2. 예산 설정 시 한도 내에서는 통과, 넘으면 AiBudgetExceededError ---
  mock.reset()
  process.env.AI_MONTHLY_BUDGET_USD = '0.05'
  process.env.AI_PER_CALL_RESERVE_USD = '0.01'
  {
    for (let i = 0; i < 5; i++) {
      const reservation = await aiUsage.reserveBudget(1, 'chat')
      t.assert(reservation.enforced === true, `${i + 1}번째 요청까지는 예산 안에서 통과한다`)
    }
    let threw = false
    try {
      await aiUsage.reserveBudget(1, 'chat')
    } catch (err) {
      threw = err instanceof aiUsage.AiBudgetExceededError
    }
    t.assert(threw, '예산을 초과하는 6번째 요청은 AiBudgetExceededError로 차단된다')
    const blocks = mock.state.aiUsageBudgetBlocks
    t.assert(blocks.length === 1 && blocks[0].feature === 'chat', '차단된 요청이 ai_usage_budget_blocks에 기록된다')
  }

  // --- 3. 동시 요청이 몰려도 예산 상한을 넘지 않는다(순차 시뮬레이션이지만
  //     원자적 조건부 UPDATE 로직 자체를 검증) ---
  mock.reset()
  process.env.AI_MONTHLY_BUDGET_USD = '0.03'
  process.env.AI_PER_CALL_RESERVE_USD = '0.01'
  {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => aiUsage.reserveBudget(1, 'chat').then(() => true).catch(() => false))
    )
    const passed = results.filter(Boolean).length
    t.assert(passed === 3, `예산 0.03/예약단가 0.01이면 동시 요청 10건 중 정확히 3건만 통과한다 (실제 ${passed}건)`)
  }

  // --- 4. 실제 비용 정산(settleBudget) — 예약보다 실제가 싸면 남는 예산이 늘어난다 ---
  mock.reset()
  process.env.AI_MONTHLY_BUDGET_USD = '0.02'
  process.env.AI_PER_CALL_RESERVE_USD = '0.01'
  {
    const reservation = await aiUsage.reserveBudget(1, 'chat')
    await aiUsage.settleBudget(reservation, 0.001 - 0.01) // 실제 비용이 예약보다 훨씬 쌌던 경우
    const reservation2 = await aiUsage.reserveBudget(1, 'chat')
    t.assert(reservation2.enforced === true, '정산 후 남은 예산으로 추가 요청이 통과한다')
  }

  // --- 5. 사용량 기록에는 민감정보 컬럼이 없다 ---
  mock.reset()
  delete process.env.AI_MONTHLY_BUDGET_USD
  {
    await aiUsage.recordAiUsageEvent({
      userId: 1,
      feature: 'chat',
      model: 'gemini-test',
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      costUsd: 0.001,
    })
    const event = mock.state.aiUsageEvents[0]
    const keys = Object.keys(event)
    t.assert(
      !keys.some((k) => /password|token_hash|secret|api_key|content/i.test(k)),
      'ai_usage_events 레코드에 대화 원문·비밀번호·API 키를 담는 필드가 없다'
    )
    t.assert(event.total_tokens === 150 && event.estimated_cost_usd === 0.001, '토큰·비용이 그대로 기록된다')
  }

  // --- 6. estimateCostUsd는 환경변수로 단가를 덮어쓸 수 있다 ---
  {
    delete process.env.GEMINI_PRICE_INPUT_PER_1K_USD
    delete process.env.GEMINI_PRICE_OUTPUT_PER_1K_USD
    const defaultCost = aiUsage.estimateCostUsd(1000, 1000)
    process.env.GEMINI_PRICE_INPUT_PER_1K_USD = '1'
    process.env.GEMINI_PRICE_OUTPUT_PER_1K_USD = '1'
    const overriddenCost = aiUsage.estimateCostUsd(1000, 1000)
    t.assert(overriddenCost > defaultCost, '환경변수로 단가를 올리면 추정 비용도 올라간다')
    delete process.env.GEMINI_PRICE_INPUT_PER_1K_USD
    delete process.env.GEMINI_PRICE_OUTPUT_PER_1K_USD
  }

  // --- 7. 관리자 AI 사용 현황 응답에 토큰/비용/예산 요약이 포함된다 ---
  mock.reset()
  mock.seedUser(1, { email: 'admin@test.com' })
  delete process.env.AI_MONTHLY_BUDGET_USD
  {
    await aiUsage.recordAiUsageEvent({
      userId: 1,
      feature: 'chat',
      model: 'gemini-test',
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
      costUsd: 0.002,
    })
    const cookie = cookieHeaderFor(auth, 1, 0, 'admin@test.com')
    const res = mockRes()
    await aiUsageAdmin({ method: 'GET', headers: { cookie }, query: {} }, res)
    t.assert(res.statusCode === 200, '관리자 AI 사용 현황 조회는 200')
    t.assert(res.body.tokenUsage && res.body.tokenUsage.month, '응답에 월간 토큰 사용량 요약이 포함된다')
    t.assert(Number(res.body.tokenUsage.month.total_tokens) >= 300, '월간 합계에 방금 기록한 토큰이 반영된다')
    t.assert(res.body.budget && res.body.budget.enforced === false, '예산 미설정 상태가 그대로 보고된다')
    t.assert(Array.isArray(res.body.recentBudgetBlocks), '최근 예산 차단 내역 배열이 포함된다')
  }

  // --- 8. 채팅 핸들러 통합: 실제 Gemini 응답의 usageMetadata가
  //     ai_usage_events에 토큰 그대로 기록된다 ---
  mock.reset()
  delete process.env.AI_MONTHLY_BUDGET_USD
  mock.seedUser(10, { tokenVersion: 0 })
  mock.seedConversation(1000, 10)
  {
    const cookie = cookieHeaderFor(auth, 10, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '1000' }, body: { text: '안녕' }, headers: { cookie, host: 'test.local' } }, res)
    t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, '예산 미설정 상태에서 채팅은 평소처럼 성공한다')
    const event = mock.state.aiUsageEvents.find((e) => e.feature === 'chat')
    t.assert(!!event && event.input_tokens === 120 && event.output_tokens === 40 && event.total_tokens === 160, 'Gemini usageMetadata의 토큰 수가 그대로 기록된다')
  }

  // --- 9. 채팅 핸들러 통합: 월간 예산 초과 시 Gemini를 호출하지 않고
  //     이해하기 쉬운 안내 메시지로 안전하게 막는다 ---
  mock.reset()
  process.env.AI_MONTHLY_BUDGET_USD = '0.001'
  process.env.AI_PER_CALL_RESERVE_USD = '0.01'
  mock.seedUser(11, { tokenVersion: 0 })
  mock.seedConversation(1100, 11)
  {
    let fetchCalled = false
    const originalFetch = global.fetch
    global.fetch = async (...args) => {
      fetchCalled = true
      return originalFetch(...args)
    }
    const cookie = cookieHeaderFor(auth, 11, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '1100' }, body: { text: '안녕' }, headers: { cookie, host: 'test.local' } }, res)
    global.fetch = originalFetch
    t.assert(res.statusCode === 201 && res.body.aiMessage.error === true, '예산 초과 시에도 500이 아니라 에러 메시지가 저장된 응답(201)으로 처리된다')
    t.assert(!fetchCalled, '예산이 이미 초과된 상태면 Gemini API 자체를 호출하지 않는다(비용 발생 자체를 막음)')
    t.assert(
      res.body.aiMessage.text.includes('이용량') || res.body.aiMessage.text.includes('잠시'),
      '사용자에게 이해하기 쉬운 한국어 안내 메시지가 표시된다'
    )
  }
  delete process.env.AI_MONTHLY_BUDGET_USD
  delete process.env.AI_PER_CALL_RESERVE_USD

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
