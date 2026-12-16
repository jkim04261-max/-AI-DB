// Regression suite for "AI 현재 날짜·연도 자동 인식": api/_lib/
// currentDateContext.ts의 날짜 계산 자체(2026-12-16 사례, 2027년 전환,
// UTC 서버에서도 KST 기준으로 계산되는지)와 그 결과가 실제로 채팅
// 요청(getGeminiReply)의 systemInstruction에 실려 나가는지 확인한다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.GEMINI_API_KEY = 'fake-key-for-ci-only'

  const dateContext = bundle('api/_lib/currentDateContext.ts')
  const t = new Tracker('current-date-context')

  // --- 1. 2026-12-16(지시서가 보고한 날짜) 기준 연도·날짜·요일 ---
  {
    // UTC로 2026-12-16 09:00 — KST는 UTC+9라서 같은 날 18:00이어야 한다.
    const now = dateContext.getKstNow(new Date('2026-12-16T09:00:00Z'))
    t.assert(now.year === 2026, 'UTC 기준 날짜를 KST로 변환해도 연도가 2026년으로 정확히 계산된다')
    t.assert(now.month === 12 && now.day === 16, '월·일도 정확히 계산된다')
    t.assert(now.weekday === 3, '2026-12-16은 수요일(weekday=3)이다')
    t.assert(now.hour === 18, 'UTC 09:00은 KST(UTC+9) 18:00으로 정확히 변환된다')
  }

  // --- 2. UTC 자정 근처 날짜 경계: 한국은 이미 다음 날이어야 한다 ---
  {
    // UTC 2026-12-16 16:00 = KST 2026-12-17 01:00
    const now = dateContext.getKstNow(new Date('2026-12-16T16:00:00Z'))
    t.assert(now.year === 2026 && now.month === 12 && now.day === 17, '서버가 UTC 기준으로 아직 16일이어도, 한국은 이미 17일로 정확히 계산된다')
  }

  // --- 3. 2027년 1월 1일로 "모의 시간" 전환해도 코드 수정 없이 2027년을 인식한다 ---
  {
    const now = dateContext.getKstNow(new Date('2027-01-01T00:30:00+09:00'))
    t.assert(now.year === 2027 && now.month === 1 && now.day === 1, '2027-01-01이 되면 연도가 자동으로 2027년으로 바뀐다(코드에 연도를 고정해두지 않음)')
    t.assert(now.weekday === 5, '2027-01-01은 금요일(weekday=5)이다')
  }

  // --- 4. 생성된 시스템 프롬프트 텍스트 자체에 정확한 날짜가 들어있고, 안전장치 문구도 포함된다 ---
  {
    const instruction = dateContext.buildCurrentDateSystemInstruction(new Date('2026-12-16T09:00:00Z'))
    t.assert(instruction.includes('2026년 12월 16일'), '프롬프트에 정확한 날짜가 한국어로 들어간다')
    t.assert(instruction.includes('수요일'), '프롬프트에 요일이 들어간다')
    t.assert(instruction.includes('학습 데이터 마감'), '학습 데이터 마감 시점과 혼동하지 말라는 안내가 들어간다')
    t.assert(instruction.includes('실시간') || instruction.includes('검색'), '날짜를 안다고 최신 정보를 검색·확인한 것처럼 꾸미지 말라는 안내가 들어간다')
    t.assert(instruction.includes('사용자가') && instruction.includes('날짜'), '사용자가 다른 날짜를 지정한 경우를 구분하라는 안내가 들어간다')
    t.assert(!/\b202[0-5]\b/.test(instruction), '프롬프트에 2020~2025년처럼 지금과 다른 과거 연도가 끼어들지 않는다')
  }

  // --- 5. 채팅 핸들러 통합: getGeminiReply 호출 시 실제로 이 날짜 정보가
  //     systemInstruction에 실려 Gemini에 전달된다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    let capturedSystemInstruction = null
    global.fetch = async (url, init) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        if (init?.body) {
          try {
            capturedSystemInstruction = JSON.parse(init.body)?.systemInstruction?.parts?.[0]?.text ?? null
          } catch {
            capturedSystemInstruction = null
          }
        }
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '안녕하세요' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(1, { tokenVersion: 0 })
    mock.seedConversation(1, 1)
    const cookie = cookieHeaderFor(auth, 1, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '1' }, body: { text: '오늘 몇 년도야?' }, headers: { cookie, host: 'test.local' } }, res)

    t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, '채팅 요청 자체는 정상 처리된다')
    t.assert(capturedSystemInstruction !== null, '채팅 호출에 systemInstruction이 실제로 실려 간다(이전에는 전혀 없었음)')
    t.assert(/\d{4}년 \d{1,2}월 \d{1,2}일/.test(capturedSystemInstruction ?? ''), '그 systemInstruction 안에 실제 날짜 형식이 들어있다')
  }

  // --- 6. 기존 대화(과거부터 이어진 history)와 신규 대화 모두 동일하게
  //     날짜 정보가 주입된다(기존 채팅 로직을 바꾸지 않았음을 재확인) ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    let capturedBody = null
    global.fetch = async (url, init) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        capturedBody = init?.body ? JSON.parse(init.body) : null
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '응답' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(2, { tokenVersion: 0 })
    mock.seedConversation(2, 2)
    mock.state.messages.push(
      { id: 900, conversation_id: 2, role: 'user', content: '이전 질문', ai_provider: null, is_error: false, client_request_id: null },
      { id: 901, conversation_id: 2, role: 'ai', content: '이전 답변', ai_provider: 'Gemini', is_error: false, client_request_id: null },
    )
    const cookie = cookieHeaderFor(auth, 2, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '2' }, body: { text: '이어지는 질문' }, headers: { cookie, host: 'test.local' } }, res)

    t.assert(res.statusCode === 201, '기존 메시지가 있는 대화에서도 정상 처리된다')
    t.assert(capturedBody?.contents?.length === 3, '기존 history 2건 + 새 메시지 1건이 그대로 Gemini에 전달된다(채팅 로직 자체는 안 바뀜)')
    t.assert(!!capturedBody?.systemInstruction, '기존 대화를 이어갈 때도 날짜 systemInstruction이 함께 간다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
