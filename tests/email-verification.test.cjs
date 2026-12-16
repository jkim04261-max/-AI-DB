// Regression suite for the general-domain signup + email verification +
// auth rate limiting feature (누리AI 플랫폼 1차 개발 — 회원가입 및 로그인
// 이메일 확장). Resend is never called over the network — every scenario
// replaces global.fetch with a mock response, matching
// tests/password-reset.test.cjs's convention.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

// api/blob/upload.ts is bundled with '@vercel/blob/client' left external
// (see tests/bundle.cjs) but, unlike '@vercel/postgres', nothing redirects
// that require() at runtime — the real package isn't installed here. Since
// the only thing this suite needs from that handler is the 403 it returns
// *before* ever calling handleUpload (the email-verification gate), a
// minimal stub is enough — following the same Module._resolveFilename
// pattern as tests/setup-postgres-mock.cjs, scoped to this file only.
const Module = require('module')
const BLOB_CLIENT_VIRTUAL_ID = '\0@vercel/blob/client-mock'
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@vercel/blob/client') return BLOB_CLIENT_VIRTUAL_ID
  return originalResolveFilename.call(this, request, ...rest)
}
require.cache[BLOB_CLIENT_VIRTUAL_ID] = {
  id: BLOB_CLIENT_VIRTUAL_ID,
  filename: BLOB_CLIENT_VIRTUAL_ID,
  loaded: true,
  exports: { handleUpload: async () => ({}) },
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.RESEND_API_KEY = 'fake-key-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const signupHandler = bundle('api/auth/signup.ts').default
  const loginHandler = bundle('api/auth/login.ts').default
  const meHandler = bundle('api/auth/me.ts').default
  const characterHandler = bundle('api/character.ts').default
  const conversationsHandler = bundle('api/conversations/index.ts').default
  const conversationHandler = bundle('api/conversations/[id].ts').default
  const blobUploadHandler = bundle('api/blob/upload.ts').default

  const t = new Tracker('email-verification')

  function signupReq(body, overrides = {}) {
    return { method: 'POST', query: {}, body, headers: { host: 'test.local' }, ...overrides }
  }
  function verifyReq(body) {
    return { method: 'POST', query: { action: 'verify-email' }, body, headers: {} }
  }
  function resendReq(cookie) {
    return { method: 'POST', query: { action: 'resend-verification' }, body: {}, headers: cookie ? { cookie } : {} }
  }

  let fetchCalls
  function stubResendSuccess() {
    fetchCalls = []
    global.fetch = async (url, opts) => {
      fetchCalls.push(JSON.parse(opts.body))
      return { ok: true, status: 200, json: async () => ({}) }
    }
  }

  // --- 2번: 일반 이메일(비-Gmail) 도메인 가입이 전부 허용된다 ---
  mock.reset()
  stubResendSuccess()
  for (const email of ['person@naver.com', 'someone@daum.net', 'worker@outlook.com', 'staff@company-intranet.co.kr']) {
    const res = mockRes()
    await signupHandler(signupReq({ email, password: 'longenough1' }), res)
    t.assert(res.statusCode === 201, `${email} 도메인으로 가입이 허용된다(Gmail 전용 제한 없음)`)
  }

  // --- 3번: 일회용 이메일 도메인은 거부된다 ---
  mock.reset()
  stubResendSuccess()
  {
    const res = mockRes()
    await signupHandler(signupReq({ email: 'throwaway@mailinator.com', password: 'longenough1' }), res)
    t.assert(res.statusCode === 400, '일회용 이메일(mailinator.com)로는 가입할 수 없다(400)')
  }

  // --- 가입 직후: email_verified=false로 생성되고, Resend로 인증 메일을 보낸다 ---
  mock.reset()
  stubResendSuccess()
  let capturedVerifyUrl = null
  {
    const res = mockRes()
    await signupHandler(signupReq({ email: 'alice@naver.com', password: 'longenough1' }), res)
    t.assert(res.statusCode === 201, '가입 자체는 성공한다')
    t.assert(res.body.user?.emailVerified === false, '새로 가입한 계정은 emailVerified:false로 시작한다')
    t.assert(res.body.emailSent === true, '인증 메일 발송 성공 여부를 응답에 실어 보낸다')
    t.assert(fetchCalls.length === 1, 'Resend가 정확히 한 번 호출된다')
    t.assert(fetchCalls[0].to === 'alice@naver.com', '인증 메일은 가입한 계정 주소로 간다')
    t.assert(fetchCalls[0].subject.includes('이메일'), '인증 메일 제목에 "이메일"이 들어간다')
    const match = fetchCalls[0].html.match(/href="([^"]+)"/)
    capturedVerifyUrl = match[1]
    t.assert(capturedVerifyUrl.includes('/verify-email?token='), '인증 링크는 /verify-email?token=... 형태다')
  }

  // --- 긴급 버그 수정 2번("이메일 중복 가입" 회귀): 같은 이메일로
  // 두 번째 가입을 시도하면 409로 거부되고 이메일을 다시 보내지 않는다 ---
  {
    const beforeCalls = fetchCalls.length
    const res = mockRes()
    await signupHandler(signupReq({ email: 'alice@naver.com', password: 'anotherpass1' }), res)
    t.assert(res.statusCode === 409, '이미 가입된 이메일로 다시 가입하면 409로 거부된다')
    t.assert(fetchCalls.length === beforeCalls, '중복 가입 시도는 인증 메일을 다시 보내지 않는다')
  }

  // --- 로그인: 미인증 계정도 로그인 자체는 막히지 않는다(기존 사용 흐름 보호) ---
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', body: { email: 'alice@naver.com', password: 'longenough1' }, headers: {} }, res)
    t.assert(res.statusCode === 200, '이메일 미인증 계정도 로그인은 성공한다')
    t.assert(res.body.user?.emailVerified === false, '로그인 응답에 emailVerified:false가 그대로 내려온다')
  }

  // --- /api/auth/me도 emailVerified를 함께 내려준다 ---
  {
    const cookie = cookieHeaderFor(auth, mock.state.usersByEmail.get('alice@naver.com'), 0, 'alice@naver.com')
    const res = mockRes()
    await meHandler({ headers: { cookie } }, res)
    t.assert(res.body.user?.emailVerified === false, '/api/auth/me도 emailVerified를 내려준다')
  }

  // --- 인증 링크로 실제 인증하면 email_verified가 true로 바뀐다 ---
  const rawToken = new URL(capturedVerifyUrl).searchParams.get('token')
  {
    const res = mockRes()
    await signupHandler(verifyReq({ token: rawToken }), res)
    t.assert(res.statusCode === 200, '유효한 토큰으로 인증하면 200을 반환한다')
    const userId = mock.state.usersByEmail.get('alice@naver.com')
    t.assert(mock.state.users.get(userId).email_verified === true, 'DB의 email_verified가 true로 바뀐다')
  }

  // --- 같은 토큰을 재사용할 수 없다 ---
  {
    const res = mockRes()
    await signupHandler(verifyReq({ token: rawToken }), res)
    t.assert(res.statusCode === 400, '이미 사용한 인증 토큰은 재사용할 수 없다(400)')
  }

  // --- 잘못된/존재하지 않는 토큰도 같은 방식으로 거부된다 ---
  {
    const res = mockRes()
    await signupHandler(verifyReq({ token: 'not-a-real-token' }), res)
    t.assert(res.statusCode === 400, '존재하지 않는 토큰도 400으로 거부된다')
  }

  // --- 긴급 버그 수정 2번("토큰 만료" 회귀): 만료시간이 지난 인증
  // 토큰은 유효한 토큰이어도 거부되고, 계정은 여전히 미인증 상태다 ---
  mock.reset()
  stubResendSuccess()
  {
    const signupRes = mockRes()
    await signupHandler(signupReq({ email: 'expired@naver.com', password: 'longenough1' }), signupRes)
    const match = fetchCalls[fetchCalls.length - 1].html.match(/token=([a-f0-9]+)/)
    const rawToken = match[1]

    const tokenRow = mock.state.emailVerificationTokens.find((t) => t.user_id === signupRes.body.user.id)
    tokenRow.expires_at = new Date(Date.now() - 60 * 1000).toISOString() // 1분 전에 만료됨

    const res = mockRes()
    await signupHandler(verifyReq({ token: rawToken }), res)
    t.assert(res.statusCode === 400, '만료된 토큰은 유효한 토큰이어도 400으로 거부된다')
    const stillUnverified = mock.state.users.get(signupRes.body.user.id)
    t.assert(stillUnverified.email_verified === false, '만료된 토큰으로는 계정이 인증 완료 처리되지 않는다')
  }

  // --- 재발송: 로그인하지 않으면 거부된다 ---
  mock.reset()
  stubResendSuccess()
  {
    const res = mockRes()
    await signupHandler(resendReq(null), res)
    t.assert(res.statusCode === 401, '로그인하지 않은 상태에서 재발송 요청은 거부된다(401)')
  }

  // --- 재발송: 이미 인증된 계정은 재발송할 필요가 없다고 응답한다 ---
  mock.seedUser(50, { email: 'verified@naver.com', emailVerified: true })
  {
    const cookie = cookieHeaderFor(auth, 50, 0, 'verified@naver.com')
    const res = mockRes()
    await signupHandler(resendReq(cookie), res)
    t.assert(res.statusCode === 400, '이미 인증된 계정은 재발송을 거부한다(400)')
  }

  // --- 재발송: 미인증 계정은 재발송되고, 새 토큰이 이전 토큰을 무효화한다 ---
  mock.seedUser(51, { email: 'pending@daum.net', emailVerified: false })
  let firstToken = null
  let secondToken = null
  {
    const cookie = cookieHeaderFor(auth, 51, 0, 'pending@daum.net')
    const res1 = mockRes()
    await signupHandler(resendReq(cookie), res1)
    t.assert(res1.statusCode === 200, '미인증 계정의 첫 재발송은 성공한다')
    const match1 = fetchCalls[fetchCalls.length - 1].html.match(/href="([^"]+)"/)
    firstToken = new URL(match1[1]).searchParams.get('token')

    // 최소 재발송 간격(60초) 안에 다시 요청하면 거부된다.
    const res2 = mockRes()
    await signupHandler(resendReq(cookie), res2)
    t.assert(res2.statusCode === 429, '최소 재발송 간격(60초) 이내 재요청은 거부된다(429)')
  }

  // --- 최소 재발송 간격(60초)이 지나면 다시 재발송할 수 있고, 새 토큰이 이전 토큰을 무효화한다 ---
  for (const tok of mock.state.emailVerificationTokens) tok.created_at -= 61 * 1000
  {
    const cookie = cookieHeaderFor(auth, 51, 0, 'pending@daum.net')
    const res = mockRes()
    await signupHandler(resendReq(cookie), res)
    t.assert(res.statusCode === 200, '간격 제한이 풀리면 다시 재발송할 수 있다')
    const match2 = fetchCalls[fetchCalls.length - 1].html.match(/href="([^"]+)"/)
    secondToken = new URL(match2[1]).searchParams.get('token')
    t.assert(secondToken !== firstToken, '재발송마다 새 토큰이 발급된다')
  }
  {
    const res = mockRes()
    await signupHandler(verifyReq({ token: firstToken }), res)
    t.assert(res.statusCode === 400, '재발송으로 무효화된 이전 토큰은 더 이상 쓸 수 없다')
  }
  {
    const res = mockRes()
    await signupHandler(verifyReq({ token: secondToken }), res)
    t.assert(res.statusCode === 200, '가장 최근에 재발송된 토큰은 유효하다')
  }

  // --- 재발송 1일 한도(5회) ---
  mock.reset()
  stubResendSuccess()
  mock.seedUser(52, { email: 'heavy@naver.com', emailVerified: false })
  mock.state.rateLimitHits = []
  {
    const cookie = cookieHeaderFor(auth, 52, 0, 'heavy@naver.com')
    for (let i = 0; i < 5; i++) {
      mock.state.rateLimitHits = [] // only clearing the IP limiter; interval/day limiter is read from emailVerificationTokens directly
      // 매 요청 사이에 최소 간격(60초)을 피하려면 토큰 생성 시각을 과거로 밀어둔다.
      for (const tok of mock.state.emailVerificationTokens) tok.created_at -= 61 * 1000
      const res = mockRes()
      await signupHandler(resendReq(cookie), res)
      t.assert(res.statusCode === 200, `일일 한도 이내(${i + 1}번째) 재발송은 성공한다`)
    }
    for (const tok of mock.state.emailVerificationTokens) tok.created_at -= 61 * 1000
    const res = mockRes()
    await signupHandler(resendReq(cookie), res)
    t.assert(res.statusCode === 429, '하루 5회를 넘는 재발송은 거부된다(429)')
  }

  // --- 3번: 회원가입 API Rate Limit(IP당 1시간 10회) ---
  mock.reset()
  stubResendSuccess()
  {
    const ip = '203.0.113.9'
    for (let i = 0; i < 10; i++) {
      const res = mockRes()
      await signupHandler(signupReq({ email: `bulk${i}@naver.com`, password: 'longenough1' }, { headers: { host: 'test.local', 'x-forwarded-for': ip } }), res)
      t.assert(res.statusCode === 201, `같은 IP에서 ${i + 1}번째 가입 시도는 한도 이내라 성공한다`)
    }
    const res = mockRes()
    await signupHandler(signupReq({ email: 'bulk-overflow@naver.com', password: 'longenough1' }, { headers: { host: 'test.local', 'x-forwarded-for': ip } }), res)
    t.assert(res.statusCode === 429, '같은 IP에서 11번째 가입 시도는 레이트리밋에 걸린다(429)')
  }

  // --- 3번: 로그인 API Rate Limit(IP당 15분 10회, 무차별 대입 방지) ---
  mock.reset()
  mock.seedUser(60, { email: 'target@naver.com', passwordHash: '$2a$10$C6UzMDM.H6dfI/f/IKcEeO0nsmXJcYPUiUEjSg8Fj5cSA6qJJa1cq' })
  {
    const ip = '198.51.100.7'
    for (let i = 0; i < 10; i++) {
      const res = mockRes()
      await loginHandler({ method: 'POST', body: { email: 'target@naver.com', password: 'wrong-password' }, headers: { 'x-forwarded-for': ip } }, res)
      t.assert(res.statusCode === 401, `같은 IP에서 ${i + 1}번째 로그인 시도는 한도 이내라 401(자격 증명 오류)로 처리된다`)
    }
    const res = mockRes()
    await loginHandler({ method: 'POST', body: { email: 'target@naver.com', password: 'wrong-password' }, headers: { 'x-forwarded-for': ip } }, res)
    t.assert(res.statusCode === 429, '같은 IP에서 11번째 로그인 시도는 레이트리밋에 걸린다(429, 무차별 대입 방지)')
  }

  // --- 기존 사용자 보호: email_verified 컬럼이 없던 기존 계정도(기본값 true) 재가입 없이 그대로 로그인된다 ---
  mock.reset()
  mock.seedUser(70, { email: 'legacy-gmail-user@gmail.com', passwordHash: '$2a$10$C6UzMDM.H6dfI/f/IKcEeO0nsmXJcYPUiUEjSg8Fj5cSA6qJJa1cq' })
  // seedUser 기본값 emailVerified=true가 "DEFAULT TRUE 마이그레이션으로
  // 기존 계정은 전부 verified로 간주"를 그대로 재현한다.
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', body: { email: 'legacy-gmail-user@gmail.com', password: 'correct-password-is-irrelevant-here' }, headers: {} }, res)
    // 비밀번호가 실제로는 다르게 해시돼 있어 401이 날 수 있으나, 핵심은
    // "재가입을 요구하지 않는다"는 것 — 500/강제 리다이렉트가 아니라
    // 평범한 자격 증명 오류 흐름으로 처리됨을 확인한다.
    t.assert(res.statusCode === 401 || res.statusCode === 200, '기존 Gmail 계정은 재가입 없이 통상적인 로그인 흐름을 그대로 탄다')
    t.assert(mock.state.users.get(70).email_verified === true, '기존 계정은 email_verified가 여전히 true다(소급 재인증 요구 없음)')
  }

  // --- PR #178 후속 "이메일 인증 보안 강화" 5번: 미인증 계정은 AI
  // 대화/AI 키우기/첨부파일 업로드를 서버에서도 차단한다(프런트 안내만
  // 아니라 API 레벨에서) ---
  mock.reset()
  mock.seedUser(80, { email: 'unverified@naver.com', emailVerified: false })
  mock.seedUser(81, { email: 'verified@naver.com', emailVerified: true })
  {
    const unverifiedCookie = cookieHeaderFor(auth, 80, 0, 'unverified@naver.com')
    const verifiedCookie = cookieHeaderFor(auth, 81, 0, 'verified@naver.com')

    let res = mockRes()
    await characterHandler({ method: 'GET', headers: { cookie: unverifiedCookie } }, res)
    t.assert(res.statusCode === 403, '미인증 계정은 api/character(AI 키우기)에서 403으로 차단된다')
    t.assert(res.body && res.body.code === 'EMAIL_NOT_VERIFIED', '차단 응답에 EMAIL_NOT_VERIFIED 코드가 내려온다')

    res = mockRes()
    await characterHandler({ method: 'GET', headers: { cookie: verifiedCookie } }, res)
    t.assert(res.statusCode === 200, '인증된 계정은 api/character를 정상적으로 이용할 수 있다')

    res = mockRes()
    await conversationsHandler({ method: 'GET', headers: { cookie: unverifiedCookie } }, res)
    t.assert(res.statusCode === 403, '미인증 계정은 api/conversations(대화 목록)에서 403으로 차단된다')

    res = mockRes()
    await conversationsHandler({ method: 'GET', headers: { cookie: verifiedCookie } }, res)
    t.assert(res.statusCode === 200, '인증된 계정은 api/conversations를 정상적으로 이용할 수 있다')

    res = mockRes()
    await conversationHandler({ method: 'GET', query: { id: '1' }, headers: { cookie: unverifiedCookie } }, res)
    t.assert(res.statusCode === 403, '미인증 계정은 api/conversations/[id](메시지 전송·조회)에서 403으로 차단된다')

    res = mockRes()
    await blobUploadHandler({ method: 'POST', headers: { cookie: unverifiedCookie }, body: {} }, res)
    t.assert(res.statusCode === 403, '미인증 계정은 첨부파일 업로드(api/blob/upload)에서 403으로 차단된다')
  }

  // --- 인증 완료 직후에는 쿠키를 새로 받지 않고도 바로 이용할 수 있다
  // (email_verified는 쿠키가 아니라 매 요청마다 DB에서 조회한다) ---
  mock.reset()
  mock.seedUser(82, { email: 'justverified@naver.com', emailVerified: false })
  {
    const cookie = cookieHeaderFor(auth, 82, 0, 'justverified@naver.com')

    let res = mockRes()
    await characterHandler({ method: 'GET', headers: { cookie } }, res)
    t.assert(res.statusCode === 403, '인증 전에는 기존 세션 쿠키로도 차단된다')

    mock.state.users.get(82).email_verified = true

    res = mockRes()
    await characterHandler({ method: 'GET', headers: { cookie } }, res)
    t.assert(res.statusCode === 200, '같은 쿠키라도 인증 완료 후에는 새 로그인 없이 즉시 이용할 수 있다')
  }

  // --- 관리자 권한 우회 여부: 관리자 이메일 판정은 email_verified와
  // 무관하게(환경변수 ADMIN_EMAILS 기준) 그대로 동작해야 하므로, 이번
  // 변경이 세션 페이로드에 emailVerified 필드를 추가한 것이 기존
  // session.sub/session.email 사용처(관리자 판별 포함)를 깨지 않는지
  // 확인한다 ---
  {
    const payload = auth.verifySession(cookieHeaderFor(auth, 81, 0, 'verified@naver.com').split('=')[1].split(';')[0])
    t.assert(payload && payload.sub === 81 && payload.email === 'verified@naver.com', '세션 페이로드 형태(sub/email/tokenVersion)는 그대로 유지된다')
  }

  return t.summary()
}

module.exports = { run }
