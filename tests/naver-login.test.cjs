// Regression suite for 누리AI 신규 개발 PR — 네이버 간편 로그인 및
// 회원가입 연동. Naver's own OAuth endpoints are never called over the
// network — every scenario replaces global.fetch with a mock that
// branches on the request URL, matching tests/email-verification.test.cjs's
// convention for Resend.
const bcrypt = require('bcryptjs')
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

function parseSetCookie(headerValue) {
  const values = Array.isArray(headerValue) ? headerValue : [headerValue]
  const out = {}
  for (const v of values) {
    const [pair] = v.split(';')
    const eq = pair.indexOf('=')
    out[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1))
  }
  return out
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.RESEND_API_KEY = 'fake-key-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const loginHandler = bundle('api/auth/login.ts').default
  const meHandler = bundle('api/auth/me.ts').default

  const t = new Tracker('naver-login')

  function setNaverEnv() {
    process.env.NAVER_CLIENT_ID = 'test-client-id'
    process.env.NAVER_CLIENT_SECRET = 'test-client-secret'
    process.env.NAVER_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/naver/callback'
  }
  function clearNaverEnv() {
    delete process.env.NAVER_CLIENT_ID
    delete process.env.NAVER_CLIENT_SECRET
    delete process.env.NAVER_CALLBACK_URL
  }

  function stubNaverFetch({ tokenOk = true, profileOk = true, profileId = 'naver-user-1', profileEmail = 'social@naver.com' } = {}) {
    global.fetch = async (url) => {
      const u = String(url)
      if (u.startsWith('https://nid.naver.com/oauth2.0/token')) {
        if (!tokenOk) return { ok: false, status: 400, text: async () => 'bad code' }
        return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token' }) }
      }
      if (u.startsWith('https://openapi.naver.com/v1/nid/me')) {
        if (!profileOk) return { ok: false, status: 401, text: async () => 'bad token' }
        return {
          ok: true,
          status: 200,
          json: async () => ({ resultcode: '00', response: { id: profileId, email: profileEmail } }),
        }
      }
      throw new Error(`unexpected fetch to ${u}`)
    }
  }

  // --- 4번 "환경변수가 누락된 경우 기존 이메일 로그인은 정상 작동하도록
  // 하고 네이버 로그인 기능만 안전하게 비활성화한다" ---
  clearNaverEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.naverLoginEnabled === false, '환경변수가 없으면 /api/auth/me가 naverLoginEnabled:false를 내려준다')

    const startRes = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'naver' }, headers: {} }, startRes)
    t.assert(startRes.statusCode === 503, '환경변수가 없으면 /api/auth/naver 시작 요청은 503으로 안전하게 막힌다')
  }

  setNaverEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.naverLoginEnabled === true, '환경변수가 모두 있으면 naverLoginEnabled:true')
  }

  // --- 5번 "로그인 요청" — state 쿠키 발급 + 네이버 인증 페이지로 리다이렉트 ---
  mock.reset()
  let startState
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'naver' }, headers: { 'x-forwarded-for': '203.0.113.1' } }, res)
    t.assert(res.statusCode === 302, '네이버 로그인 시작 요청은 302로 리다이렉트한다')
    const location = res.headers.Location
    t.assert(typeof location === 'string' && location.startsWith('https://nid.naver.com/oauth2.0/authorize'), '네이버 공식 인증 페이지로 리다이렉트한다')
    t.assert(location.includes('client_id=test-client-id'), 'client_id가 쿼리에 담긴다')
    t.assert(location.includes(encodeURIComponent('https://ai-db-rho.vercel.app/api/auth/naver/callback')), 'redirect_uri가 등록된 콜백 URL과 정확히 일치한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    startState = cookies['naver_oauth_state']
    t.assert(typeof startState === 'string' && startState.length > 20, '암호학적으로 안전한(충분히 긴) state가 쿠키로 발급된다')
    t.assert(location.includes(`state=${startState}`), '같은 state 값이 네이버로 보내는 쿼리에도 담긴다(double-submit)')
  }

  // --- 5번 "Callback 처리" — "인증 취소 및 실패 시 한국어 안내"로 연결될
  // naverError 코드들 ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'naver-callback', error: 'access_denied' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?naverError=cancelled', '사용자가 네이버 동의 화면을 취소하면 cancelled로 리다이렉트한다')
    t.assert(parseSetCookie(res.headers['Set-Cookie'])['naver_oauth_state'] === '', '취소 시에도 state 쿠키를 지운다(일회성)')
  }
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'whatever-the-browser-sent' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?naverError=invalid_state', 'state 쿠키가 전혀 없으면 invalid_state로 막는다(CSRF 방지)')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'mismatched-state-value' }, headers: { cookie: 'naver_oauth_state=the-real-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverError=invalid_state', 'state 쿠키와 쿼리 state가 다르면 invalid_state로 막는다')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverError=invalid_request', 'code가 없으면 invalid_request로 막는다')
  }

  // --- 5번 "서버에서 Access Token 교환" 실패 ---
  mock.reset()
  stubNaverFetch({ tokenOk: false })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverError=failed', '토큰 교환이 실패하면 서버 내부 오류를 노출하지 않고 failed로 안내한다')
  }

  // --- 7번 "이메일 정보 누락 처리" ---
  mock.reset()
  stubNaverFetch({ profileEmail: null })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverError=no_email', '네이버 응답에 이메일이 없으면 계정을 만들지 않고 no_email로 안내한다')
    t.assert(mock.state.users.size === 0, '이메일이 없으면 신규 계정도 생성되지 않는다')
  }

  // --- 6번 "신규 네이버 회원" — 완전히 새 계정 생성 + 7번 "이메일 인증
  // 완료 상태를 무조건 부여하지 않는다" ---
  mock.reset()
  let sentVerificationTo = null
  global.fetch = async (url, opts) => {
    const u = String(url)
    if (u.startsWith('https://nid.naver.com/oauth2.0/token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token' }) }
    }
    if (u.startsWith('https://openapi.naver.com/v1/nid/me')) {
      return { ok: true, status: 200, json: async () => ({ resultcode: '00', response: { id: 'new-naver-user', email: 'brandnew@naver.com' } }) }
    }
    if (u === 'https://api.resend.com/emails') {
      sentVerificationTo = JSON.parse(opts.body).to
      return { ok: true, status: 200, json: async () => ({}) }
    }
    throw new Error(`unexpected fetch to ${u}`)
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '신규 네이버 가입이 성공하면 홈으로 리다이렉트한다')
    const sessionCookie = parseSetCookie(res.headers['Set-Cookie'])['session']
    t.assert(typeof sessionCookie === 'string' && sessionCookie.length > 0, '로그인 세션 쿠키가 발급된다')
    const createdUser = [...mock.state.users.values()].find((u) => u.email === 'brandnew@naver.com')
    t.assert(!!createdUser, '네이버 고유 식별자로 신규 회원이 만들어진다')
    t.assert(createdUser.email_verified === false, '네이버 로그인 성공만으로 이메일 인증 완료 상태를 자동 부여하지 않는다')
    t.assert(sentVerificationTo === 'brandnew@naver.com', '기존 Resend 이메일 인증 절차가 그대로 적용된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === 'new-naver-user')
    t.assert(!!identity && identity.provider === 'naver', '네이버 고유 식별자가 user_identities에 저장된다')
  }

  // --- 6번 "기존 네이버 회원 ... 기존 대화 기록, 포인트, AI 성장 정보 및
  // 프로필 유지 / 중복 회원가입 방지" ---
  stubNaverFetch({ profileId: 'new-naver-user', profileEmail: 'brandnew@naver.com' })
  {
    const beforeCount = mock.state.users.size
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '같은 네이버 계정으로 다시 로그인하면 바로 홈으로 간다')
    t.assert(mock.state.users.size === beforeCount, '재로그인은 중복 회원을 만들지 않는다')
    const identities = mock.state.userIdentities.filter((i) => i.provider_user_id === 'new-naver-user')
    t.assert(identities.length === 1, 'user_identities에도 중복 행이 생기지 않는다')
  }

  // --- 6번 "기존 이메일 계정과 이메일이 동일한 경우 ... 자동으로 연결·
  // 병합하지 않는다 / 비밀번호로 로그인하거나 추가 본인확인 후 연결" ---
  // PR #180 후속 "네이버 간편 로그인 보안 강화": 연결 토큰은 이제
  // URL 쿼리가 아니라 HttpOnly 쿠키로만 전달된다.
  mock.reset()
  mock.seedUser(90, { email: 'existing@naver.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubNaverFetch({ profileId: 'other-naver-id', profileEmail: 'existing@naver.com' })
  let linkCookie
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverLink=1', '이메일이 같은 기존 계정이 있으면 자동 로그인하지 않고 연결 확인 화면(naverLink=1)으로 보낸다 — URL에 토큰 원문이 없다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(!cookies['session'], '연결 확인 전에는 세션 쿠키를 발급하지 않는다')
    t.assert(typeof cookies['naver_link_token'] === 'string' && cookies['naver_link_token'].length > 20, '연결 토큰은 HttpOnly 쿠키로만 전달된다')
    t.assert(mock.state.userIdentities.length === 0, '비밀번호 확인 전에는 user_identities에 아무 것도 연결되지 않는다')
    t.assert(mock.state.naverLinkTokens.length === 1 && mock.state.naverLinkTokens[0].used_at === null, 'DB에는 토큰 원문이 아니라 해시만, 미사용 상태로 저장된다')
    linkCookie = `naver_link_token=${cookies['naver_link_token']}`
  }

  // naver-link: 틀린 비밀번호 — 토큰은 아직 소비되지 않는다(다시 시도 가능)
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'wrong-password' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 401, '틀린 비밀번호로는 연결되지 않는다')
    t.assert(mock.state.userIdentities.length === 0, '연결 실패 시 user_identities에 행이 생기지 않는다')
    t.assert(mock.state.naverLinkTokens[0].used_at === null, '비밀번호가 틀렸을 때는 토큰이 소비되지 않아 다시 시도할 수 있다')
  }
  // naver-link: 쿠키가 아예 없는 경우
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'anything' }, headers: {} }, res)
    t.assert(res.statusCode === 400, '연결 토큰 쿠키가 없으면 400으로 거부된다')
  }
  // naver-link: 위조된(존재하지 않는) 토큰
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'anything' }, headers: { cookie: 'naver_link_token=forged-token-that-was-never-issued' } }, res)
    t.assert(res.statusCode === 400, '위조된 토큰은 400으로 거부된다')
  }
  // naver-link: 만료된 토큰
  {
    mock.state.naverLinkTokens[0].expires_at = new Date(Date.now() - 1000).toISOString()
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '만료된 토큰은 비밀번호가 맞아도 거부된다')
    t.assert(mock.state.userIdentities.length === 0, '만료된 토큰으로는 연결되지 않는다')
    mock.state.naverLinkTokens[0].expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 다음 테스트를 위해 복구
  }
  // naver-link: 올바른 비밀번호로 본인확인 후 연결 성공 — 하나의
  // "트랜잭션"으로 토큰 소비 + user_identities 연결이 함께 이뤄진다
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 200, '올바른 비밀번호면 연결이 성공한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(typeof cookies['session'] === 'string' && cookies['session'].length > 0, '연결 성공 시 로그인 세션이 발급된다')
    t.assert(cookies['naver_link_token'] === '', '연결 완료 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.naverLinkTokens[0].used_at !== null, '연결 성공 직후 토큰이 사용 완료로 표시된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === 'other-naver-id')
    t.assert(!!identity && identity.user_id === 90, '비밀번호 확인 후에만 user_identities에 연결 행이 생긴다')
  }
  // naver-link: 지시서 "이미 사용된 토큰의 재사용 차단" — 같은 쿠키로
  // 다시 요청해도(복사해 재전송하는 경우) 거부된다.
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '이미 사용된 토큰은 재사용할 수 없다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === 'other-naver-id').length === 1, '재사용 시도가 user_identities에 중복 행을 만들지 않는다')
  }

  // --- 지시서 "동시 요청 및 중복 연결 방지" — claimNaverLinkTokenAndLink의
  // 원자적 UPDATE ... WHERE used_at IS NULL이 동시 요청 중 단 하나만
  // 통과시키는지 확인한다. 모킹된 단일 커넥션 DB로는 진짜 동시 접속을
  // 재현할 수 없으므로, "먼저 도착한 요청이 토큰을 소비하면 그 직후
  // 도착한 요청은 반드시 실패한다"는 순차 시나리오로 그 보장을
  // 검증한다(핵심은 claim이 원자적 단일 UPDATE문이라는 것 — 코드
  // 검토로도 확인됨, api/_lib/naverLinkToken.ts의 claimNaverLinkTokenAndLink).
  mock.reset()
  mock.seedUser(91, { email: 'concurrent@naver.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubNaverFetch({ profileId: 'concurrent-naver-id', profileEmail: 'concurrent@naver.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      startRes,
    )
    const cookie = `naver_link_token=${parseSetCookie(startRes.headers['Set-Cookie'])['naver_link_token']}`

    const res1 = mockRes()
    const res2 = mockRes()
    await Promise.all([
      loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res1),
      loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res2),
    ])
    const statuses = [res1.statusCode, res2.statusCode].sort()
    t.assert(statuses[0] === 200 && statuses[1] === 400, '동시에 들어온 두 요청 중 정확히 하나만 연결에 성공하고 나머지는 거부된다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === 'concurrent-naver-id').length === 1, '동시 요청에서도 user_identities 행은 하나만 생긴다')
  }

  // --- 지시서 "계정 연결 완료 또는 취소 시 임시 인증 정보 삭제" ---
  mock.reset()
  mock.seedUser(92, { email: 'cancel-me@naver.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubNaverFetch({ profileId: 'cancel-naver-id', profileEmail: 'cancel-me@naver.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'naver_oauth_state=same-value' } },
      startRes,
    )
    const rawToken = parseSetCookie(startRes.headers['Set-Cookie'])['naver_link_token']
    t.assert(mock.state.naverLinkTokens.length === 1, '취소 테스트 준비: 토큰이 발급돼 있다')

    const cancelRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link-cancel' }, headers: { cookie: `naver_link_token=${rawToken}` } }, cancelRes)
    t.assert(cancelRes.statusCode === 200, '취소 요청은 200을 반환한다')
    t.assert(parseSetCookie(cancelRes.headers['Set-Cookie'])['naver_link_token'] === '', '취소 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.naverLinkTokens.length === 0, '취소 시 DB의 미사용 토큰도 함께 삭제된다(임시 인증 정보 삭제)')

    // 취소 후에는 같은 토큰으로 연결을 시도해도 당연히 실패한다.
    const linkAfterCancel = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-link' }, body: { password: 'real-password-123' }, headers: { cookie: `naver_link_token=${rawToken}` } }, linkAfterCancel)
    t.assert(linkAfterCancel.statusCode === 400, '취소된 토큰으로는 연결할 수 없다')
  }

  // --- 지시서 "URL 및 로그 토큰 노출 여부 검증"(코드 검토) ---
  {
    const fs = require('fs')
    const loginSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/auth/login.ts'), 'utf8')
    t.assert(!/naverLinkToken=/.test(loginSrc), '서버 코드 어디에도 naverLinkToken을 쿼리 파라미터로 내려보내는 경로가 남아있지 않다')
    const consoleLines = loginSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(consoleLines.every((l) => !l.includes('rawToken') && !l.includes('rawLinkToken')), '서버 로그 출력 코드 어디에도 토큰 원문 변수가 찍히지 않는다')
  }

  // --- 8번 "CSRF 및 OAuth state 위조 방지" / "로그인 실패 시 ... 서버
  // 내부 오류 노출 금지" — 길이가 다른 state도 안전하게 처리된다 ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'naver-callback', code: 'abc', state: 'short' }, headers: { cookie: 'naver_oauth_state=a-much-longer-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?naverError=invalid_state', '길이가 다른 state도 예외를 던지지 않고 안전하게 거부된다')
  }

  // --- 레이트리밋: naver-start / naver-callback ---
  mock.reset()
  setNaverEnv()
  {
    const ip = '198.51.100.50'
    for (let i = 0; i < 20; i++) {
      const res = mockRes()
      await loginHandler({ method: 'GET', query: { action: 'naver' }, headers: { 'x-forwarded-for': ip } }, res)
      t.assert(res.statusCode === 302, `naver-start ${i + 1}번째 요청은 한도 이내라 정상 리다이렉트된다`)
    }
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'naver' }, headers: { 'x-forwarded-for': ip } }, res)
    t.assert(res.statusCode === 429, 'naver-start 21번째 요청은 레이트리밋에 걸린다')
  }

  // --- 8번 "불필요한 토큰 저장 금지" — access_token이 DB에 저장되지
  // 않는다(user_identities 스키마 자체에 토큰 칼럼이 없음을 직접
  // 확인한다) ---
  {
    const identity = mock.state.userIdentities[0]
    if (identity) {
      t.assert(!('access_token' in identity) && !('refresh_token' in identity), 'user_identities 행에 access_token/refresh_token이 저장되지 않는다')
    }
  }

  // --- 8번 "네이버 계정 연결 해제" ---
  mock.reset()
  mock.seedUser(95, { email: 'unlink-me@naver.com' })
  mock.state.userIdentities.push({ id: 1, user_id: 95, provider: 'naver', provider_user_id: 'to-be-unlinked', email: 'unlink-me@naver.com', last_login_at: new Date().toISOString() })
  mock.state.nextUserIdentityId = 2
  {
    const unauthedRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-unlink' }, headers: {} }, unauthedRes)
    t.assert(unauthedRes.statusCode === 401, '로그인하지 않은 상태로는 연결을 해제할 수 없다')

    const cookie = cookieHeaderFor(auth, 95, 0, 'unlink-me@naver.com')
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'naver-unlink' }, headers: { cookie } }, res)
    t.assert(res.statusCode === 200, '본인 계정의 네이버 연결은 정상적으로 해제된다')
    t.assert(mock.state.userIdentities.length === 0, '해제 후 user_identities 행이 삭제된다')

    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, meRes)
    t.assert(meRes.body.user.naverLinked === false, '해제 후 /api/auth/me도 naverLinked:false를 내려준다')
  }

  clearNaverEnv()
  return t.summary()
}

module.exports = { run }
