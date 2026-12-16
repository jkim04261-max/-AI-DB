// Regression suite for "실시간 웹 검색 및 AI 답변 정확성 개선": api/_lib/
// searchGrounding.ts의 검색 여부 판단(shouldAttemptSearch)과 실제로 검색이
// 일어났을 때만 출처를 보여주는 로직(extractGroundingSources), 그리고 그
// 결과가 실제 채팅 요청(getGeminiReply/api/conversations/[id].ts)에 어떻게
// 실리고 저장·조회되는지를 확인한다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.GEMINI_API_KEY = 'fake-key-for-ci-only'

  const searchGrounding = bundle('api/_lib/searchGrounding.ts')
  const t = new Tracker('search-grounding')

  // --- 1. shouldAttemptSearch: 최신성이 필요한 질문만 검색 도구를 붙인다 ---
  {
    t.assert(searchGrounding.shouldAttemptSearch('오늘 주요 뉴스를 출처와 함께 알려주세요') === true, '"오늘"+"뉴스" 같은 질문은 검색 대상으로 판단한다')
    t.assert(searchGrounding.shouldAttemptSearch('이번 주 서울에서 열리는 무료 행사가 있나요?') === true, '"이번 주"+"행사" 질문도 검색 대상이다')
    t.assert(searchGrounding.shouldAttemptSearch('2027년 정부 AI 창업지원사업의 신규 공고를 알려주세요') === true, '연도가 포함된 질문은 연도 패턴으로 검색 대상이 된다')
    t.assert(searchGrounding.shouldAttemptSearch('고양이는 왜 그르렁거려?') === false, '일반 지식 질문은 비용 절감을 위해 검색 도구를 붙이지 않는다')
    t.assert(searchGrounding.shouldAttemptSearch('짧은 동화 하나 써줘') === false, '창작 요청도 검색 대상이 아니다')
    t.assert(searchGrounding.shouldAttemptSearch('') === false, '빈 메시지는 검색 대상이 아니다')
  }

  // --- 2. extractGroundingSources: 모델이 실제로 검색하지 않았으면 절대
  //     "검색했다"고 표시하지 않는다(webSearchQueries가 비어있으면 null) ---
  {
    const noSearch = searchGrounding.extractGroundingSources({
      groundingMetadata: { webSearchQueries: [], groundingChunks: [{ web: { uri: 'https://example.com', title: '제목' } }] },
    })
    t.assert(noSearch === null, 'webSearchQueries가 비어있으면 groundingChunks가 있어도(비정상 응답이라도) 출처를 보여주지 않는다 — 검색했다고 거짓 표시하지 않음')

    const noMetadata = searchGrounding.extractGroundingSources({})
    t.assert(noMetadata === null, 'groundingMetadata 자체가 없는 일반 응답은 출처가 null이다')

    const withSearch = searchGrounding.extractGroundingSources({
      groundingMetadata: {
        webSearchQueries: ['오늘 서울 뉴스'],
        groundingChunks: [
          { web: { uri: 'https://news.example.com/a', title: '뉴스 A' } },
          { web: { uri: 'https://news.example.com/b', title: '뉴스 B' } },
          { web: { uri: 'https://news.example.com/a', title: '뉴스 A(중복)' } },
          { web: {} },
        ],
      },
    })
    t.assert(Array.isArray(withSearch) && withSearch.length === 2, '실제 검색이 일어났으면 출처 목록을 반환하고, URI 없는 청크·중복 URI는 제외한다')
    t.assert(withSearch[0].uri === 'https://news.example.com/a' && withSearch[0].title === '뉴스 A', '첫 출처의 uri/title이 정확히 매핑된다')

    const searchedButNoChunks = searchGrounding.extractGroundingSources({
      groundingMetadata: { webSearchQueries: ['검색어'], groundingChunks: [] },
    })
    t.assert(Array.isArray(searchedButNoChunks) && searchedButNoChunks.length === 0, '검색은 했지만 인용할 출처가 없으면 빈 배열을 반환한다(= "검색은 했음"과 "검색 자체를 안 함"을 구분)')
  }

  // --- 3. buildSearchGuidanceInstruction: 허위 출처·발행일 혼동 금지 안내가 포함된다 ---
  {
    const guidance = searchGrounding.buildSearchGuidanceInstruction()
    t.assert(guidance.includes('검색'), '검색 도구가 제공됐다는 안내가 들어간다')
    t.assert(guidance.includes('지어내지') || guidance.includes('솔직히'), '검색 결과에 없는 출처·사실을 지어내지 말라는 안내가 들어간다')
    t.assert(guidance.includes('발행일'), '검색 결과의 발행일과 실제 사건 날짜를 구분하라는 안내가 들어간다')
  }

  // --- 4. 통합: 최신성 질문에는 tools(google_search)가 실제로 Gemini 요청에
  //     실리고, 일반 질문에는 비용 절감을 위해 실리지 않는다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    let capturedBody = null
    global.fetch = async (url, init) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        capturedBody = init?.body ? JSON.parse(init.body) : null
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: { parts: [{ text: '오늘 주요 뉴스는 다음과 같아요.' }] },
                groundingMetadata: {
                  webSearchQueries: ['오늘 주요 뉴스'],
                  groundingChunks: [{ web: { uri: 'https://news.example.com/today', title: '오늘의 뉴스' } }],
                },
              },
            ],
          }),
        }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(10, { tokenVersion: 0 })
    mock.seedConversation(10, 10)
    const cookie = cookieHeaderFor(auth, 10, 0)
    const res = mockRes()
    await convHandler(
      { method: 'POST', query: { id: '10' }, body: { text: '오늘 주요 뉴스를 출처와 함께 알려주세요' }, headers: { cookie, host: 'test.local' } },
      res,
    )

    t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, '검색 질문도 정상적으로 채팅 응답을 생성한다')
    t.assert(Array.isArray(capturedBody?.tools) && capturedBody.tools[0]?.google_search !== undefined, '최신성이 필요한 질문에는 google_search 도구가 실제로 요청에 실린다')
    t.assert(Array.isArray(res.body.aiMessage.sources) && res.body.aiMessage.sources.length === 1, '실제 검색·인용이 있었으므로 응답에 출처가 포함된다')
    t.assert(res.body.aiMessage.sources[0].uri === 'https://news.example.com/today', '응답의 출처 URI가 Gemini가 반환한 값과 정확히 일치한다(지어내지 않음)')
  }

  // --- 5. 일반 질문(검색 불필요)에는 tools를 붙이지 않아 비용을 절감하고,
  //     실제로 검색을 안 했으니 응답에도 출처가 없다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    let capturedBody = null
    global.fetch = async (url, init) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        capturedBody = init?.body ? JSON.parse(init.body) : null
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '그르렁거리는 건 고양이가 편안함을 느낄 때 내는 소리예요.' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(11, { tokenVersion: 0 })
    mock.seedConversation(11, 11)
    const cookie = cookieHeaderFor(auth, 11, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '11' }, body: { text: '고양이는 왜 그르렁거려?' }, headers: { cookie, host: 'test.local' } }, res)

    t.assert(res.statusCode === 201, '일반 질문도 정상 응답한다')
    t.assert(capturedBody?.tools === undefined, '일반 질문에는 비용 절감을 위해 tools 자체를 요청에 넣지 않는다')
    t.assert(res.body.aiMessage.sources == null, '검색을 시도하지 않았으므로 응답에 출처 영역이 아예 없다(검색한 것처럼 보이지 않음)')
    t.assert(typeof capturedBody?.systemInstruction?.parts?.[0]?.text === 'string' && capturedBody.systemInstruction.parts[0].text.includes('날짜'), '검색 질문이 아니어도 기존 PR #203의 날짜 인식 systemInstruction은 그대로 함께 전달된다')
  }

  // --- 6. 검색 실패(모델이 도구를 받았지만 검색 결과를 못 찾음)에도 서버
  //     오류로 처리하지 않고, 솔직한 답변 텍스트를 그대로 저장·응답한다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    global.fetch = async (url) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: { parts: [{ text: '죄송해요, 최신 정보를 확인하지 못했어요.' }] },
                groundingMetadata: { webSearchQueries: [] },
              },
            ],
          }),
        }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(12, { tokenVersion: 0 })
    mock.seedConversation(12, 12)
    const cookie = cookieHeaderFor(auth, 12, 0)
    const res = mockRes()
    await convHandler({ method: 'POST', query: { id: '12' }, body: { text: '2027년 정부 AI 창업지원사업의 신규 공고를 알려주세요' }, headers: { cookie, host: 'test.local' } }, res)

    t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, '검색을 시도했지만 결과가 없어도 정상 응답으로 처리된다(서버 오류 아님)')
    t.assert(res.body.aiMessage.sources == null, '실제로 검색이 수행되지 않았으면(webSearchQueries 비어있음) 출처를 표시하지 않는다')
    t.assert(res.body.aiMessage.text.includes('확인하지 못했'), '모델이 최신 정보를 확인하지 못했다고 솔직히 답한 텍스트가 그대로 전달된다')
  }

  // --- 7. 저장·복원: 출처가 DB에 저장되고, 대화를 다시 불러와도
  //     (GET /api/conversations/:id) 그대로 유지된다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    global.fetch = async (url) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: { parts: [{ text: '오늘 날씨는 맑아요.' }] },
                groundingMetadata: {
                  webSearchQueries: ['오늘 날씨'],
                  groundingChunks: [{ web: { uri: 'https://weather.example.com', title: '오늘의 날씨' } }],
                },
              },
            ],
          }),
        }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(13, { tokenVersion: 0 })
    mock.seedConversation(13, 13)
    const cookie = cookieHeaderFor(auth, 13, 0)
    const postRes = mockRes()
    await convHandler({ method: 'POST', query: { id: '13' }, body: { text: '오늘 날씨 알려줘' }, headers: { cookie, host: 'test.local' } }, postRes)
    t.assert(postRes.statusCode === 201, '검색 기반 답변이 정상 저장된다')

    const getRes = mockRes()
    await convHandler({ method: 'GET', query: { id: '13' }, headers: { cookie, host: 'test.local' } }, getRes)
    const messages = getRes.body?.conversation?.messages ?? []
    const aiMsg = messages.find((m) => m.role === 'ai')
    t.assert(getRes.statusCode === 200, '대화를 다시 불러오는 요청도 정상 처리된다')
    t.assert(Array.isArray(aiMsg?.sources) && aiMsg.sources.length === 1 && aiMsg.sources[0].uri === 'https://weather.example.com', '새로고침(재조회) 후에도 저장된 출처가 그대로 복원된다')
  }

  // --- 8. 출처가 없는 일반 메시지는 재조회해도 sources 필드 자체가 없다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    global.fetch = async (url) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '안녕하세요!' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(14, { tokenVersion: 0 })
    mock.seedConversation(14, 14)
    const cookie = cookieHeaderFor(auth, 14, 0)
    const postRes = mockRes()
    await convHandler({ method: 'POST', query: { id: '14' }, body: { text: '안녕!' }, headers: { cookie, host: 'test.local' } }, postRes)
    t.assert(postRes.statusCode === 201, '일반 인사말도 정상 저장된다')

    const getRes = mockRes()
    await convHandler({ method: 'GET', query: { id: '14' }, headers: { cookie, host: 'test.local' } }, getRes)
    const aiMsg = (getRes.body?.conversation?.messages ?? []).find((m) => m.role === 'ai')
    t.assert(aiMsg && aiMsg.sources === undefined, '검색하지 않은 메시지는 재조회해도 출처 배지를 보여줄 근거(sources)가 없다')
  }

  // --- 9. 검색이 필요한 질문도 월간 AI 예산 상한을 우회하지 못한다(PR
  //     #199의 비용 통제와 충돌하지 않음) — 예산이 이미 초과됐으면
  //     google_search 도구가 필요한 질문이라도 Gemini 자체를 호출하지
  //     않는다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    process.env.AI_MONTHLY_BUDGET_USD = '0.001'
    process.env.AI_PER_CALL_RESERVE_USD = '0.01'
    mock.seedUser(15, { tokenVersion: 0 })
    mock.seedConversation(1500, 15)

    let fetchCalled = false
    const originalFetch = global.fetch
    global.fetch = async (...args) => {
      fetchCalled = true
      return originalFetch(...args)
    }
    const cookie = cookieHeaderFor(auth, 15, 0)
    const res = mockRes()
    await convHandler(
      { method: 'POST', query: { id: '1500' }, body: { text: '오늘 주요 뉴스를 출처와 함께 알려주세요' }, headers: { cookie, host: 'test.local' } },
      res,
    )
    global.fetch = originalFetch
    delete process.env.AI_MONTHLY_BUDGET_USD
    delete process.env.AI_PER_CALL_RESERVE_USD

    t.assert(!fetchCalled, '검색이 필요한 질문이어도 월간 예산이 이미 초과됐으면 Gemini API(검색 포함) 자체를 호출하지 않는다')
    t.assert(res.statusCode === 201 && res.body.aiMessage.error === true, '예산 초과는 500이 아니라 안내 메시지가 담긴 응답(201)으로 처리된다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
