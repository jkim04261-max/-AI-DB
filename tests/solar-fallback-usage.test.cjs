// 지시서(Solar 및 장기기억 통합 검증) 3~4번의 회귀 테스트: Solar가
// 실패해 Gemini로 자동 전환되더라도, 같은 한 번의 요청(handlePost) 안에서
// 무료 일일 질문 횟수가 두 번 차감되지 않는지 확인한다. 월간 AI 예산
// 원장에는 Solar 실패 시도·Gemini 성공 응답 두 건이 각각(합리적으로)
// 기록되는 것도 함께 확인해, "중복 차감"과 "서로 다른 시도에 대한 별도
// 비용 기록"을 구분한다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.GEMINI_API_KEY = 'fake-key-for-ci-only'
  process.env.UPSTAGE_API_KEY = 'fake-key-for-ci-only'
  process.env.DAILY_QUESTION_LIMIT_ENABLED = 'true'
  process.env.VERCEL_ENV = 'preview'
  process.env.NURI_SOLAR_PREVIEW_ENABLED = 'true'
  process.env.NURI_SOLAR_PREVIEW_USER_IDS = '30'
  process.env.AI_MONTHLY_BUDGET_USD = '1'
  process.env.AI_PER_CALL_RESERVE_USD = '0.01'
  // api/_lib/db.ts의 isolatedMemoryPreview는 이제(지난 버그 수정으로)
  // NURI_SOLAR_PREVIEW_ENABLED=true만으로도 격리 DB 연결을 요구한다 —
  // 이 테스트도 그 설정을 맞춰줘야 한다.
  process.env.NURI_TEST_POSTGRES_URL = 'postgresql://user:pass@ep-royal-mouse-avtv9xzm-pooler.us-east-1.aws.neon.tech/neondb'

  const mock = require('./setup-postgres-mock.cjs')
  mock.reset()
  const auth = bundle('api/_lib/auth.ts')
  const convHandler = bundle('api/conversations/[id].ts').default

  global.fetch = async (url, init) => {
    if (typeof url === 'string' && url.includes('api.upstage.ai')) {
      // Solar 장애(네트워크 레벨 실패)를 재현한다 — HTTP 오류 응답이
      // 아니라 fetch 자체가 거부되는, 실제 타임아웃·연결 끊김에 더
      // 가까운 경로.
      throw new Error('simulated Solar outage')
    }
    if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Gemini 대체 응답' }] } }],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20, totalTokenCount: 70 },
        }),
      }
    }
    throw new Error(`unexpected fetch to ${url}`)
  }

  const t = new Tracker('solar-fallback-usage')

  mock.seedUser(30, { tokenVersion: 0 })
  mock.seedConversation(300, 30)
  const cookie = cookieHeaderFor(auth, 30, 0)
  const res = mockRes()
  await convHandler({ method: 'POST', query: { id: '300' }, body: { text: '안녕' }, headers: { cookie, host: 'test.local' } }, res)

  t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, 'Solar가 실패해도 Gemini로 자동 전환되어 요청 전체는 성공한다')
  t.assert(res.body.aiMessage.ai === 'Gemini', '실제로 응답한 provider가 정확히 Gemini로 기록된다')
  t.assert(res.body.dailyQuestionLimit === 10, '일일 질문 한도가 응답에 포함된다')
  t.assert(res.body.remaining === 9, '내부적으로 Solar→Gemini 두 번 시도했어도 무료 질문 횟수는 정확히 1회만 차감된다(10 → 9, 8이 아님)')

  // 두 번째 질문도 정상적으로 한 번만 차감되는지 연속 확인.
  const res2 = mockRes()
  await convHandler({ method: 'POST', query: { id: '300' }, body: { text: '또 다른 질문' }, headers: { cookie, host: 'test.local' } }, res2)
  t.assert(res2.body.remaining === 8, '연속된 두 번째 요청도 1회만 차감된다(9 → 8)')

  // 월간 AI 비용 원장에는 "실패한 Solar 시도"와 "성공한 Gemini 응답"이
  // 각각 별도로 기록된다 — 이는 중복 차감이 아니라 서로 다른 두 번의
  // 실제 공급자 호출(하나는 실패, 하나는 성공)에 대한 정확한 비용
  // 추적이다. 질문 1건당 events가 정확히 2건(Solar 실패 1 + Gemini
  // 성공 1)인지 확인해, "조용히 누락"되거나 "알 수 없이 더 쌓이는" 일이
  // 없는지 검증한다.
  const events = mock.state.aiUsageEvents.filter((e) => e.user_id === 30)
  t.assert(events.length === 4, `질문 2건 × (Solar 시도 1 + Gemini 성공 1) = 4건의 비용 기록이 정확히 남는다 (실제: ${events.length})`)
  t.assert(events.filter((e) => e.model === 'solar-mini-4-5').length === 2, 'Solar 실패 시도 2건이 각각 비용 원장에 기록된다(추적 누락 방지)')
  t.assert(events.filter((e) => e.model !== 'solar-mini-4-5').length === 2, 'Gemini 성공 응답 2건도 각각 별도로 기록된다')

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
