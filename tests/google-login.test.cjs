// Regression suite for 누리AI 구글 소셜 로그인 연동. Google's own OAuth
// endpoints are never called over the network — every scenario replaces
// global.fetch with a mock that branches on the request URL, matching
// tests/naver-login.test.cjs/tests/kakao-login.test.cjs's convention.
const bcrypt = require('bcryptjs')
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

const CLIENT_ID = 'test-google-client-id'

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

  const t = new Tracker('google-login')

  function setGoogleEnv() {
    process.env.GOOGLE_CLIENT_ID = CLIENT_ID
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret'
    process.env.GOOGLE_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/google/callback'
  }
  function clearGoogleEnv() {
    delete process.env.GOOGLE_CLIENT_ID
    delete process.env.GOOGLE_CLIENT_SECRET
    delete process.env.GOOGLE_CALLBACK_URL
  }

  function stubGoogleFetch({
    tokenOk = true,
    tokeninfoOk = true,
    sub = '1001',
    email = 'social@google.com',
    emailVerified = true,
    aud = CLIENT_ID,
  } = {}) {
    global.fetch = async (url) => {
      const u = String(url)
      // 지시서: '/token'은 '/tokeninfo'의 접두사이기도 하므로(startsWith가
      // 둘 다 매치) 더 구체적인 tokeninfo 쪽을 먼저 검사해야 한다.
      if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        if (!tokeninfoOk) return { ok: false, status: 400, text: async () => 'bad id_token' }
        return {
          ok: true,
          status: 200,
          json: async () => ({ aud, sub, email: email ?? undefined, email_verified: emailVerified ? 'true' : 'false' }),
        }
      }
      if (u.startsWith('https://oauth2.googleapis.com/token')) {
        if (!tokenOk) return { ok: false, status: 400, text: async () => 'bad code' }
        return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token', id_token: 'fake-id-token' }) }
      }
      throw new Error(`unexpected fetch to ${u}`)
    }
  }

  // --- 9번 "환경변수가 누락된 경우 ... 구글 로그인 기능만 안전하게
  // 비활성화한다" ---
  clearGoogleEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.googleLoginEnabled === false, '환경변수가 없으면 /api/auth/me가 googleLoginEnabled:false를 내려준다')

    const startRes = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'google' }, headers: {} }, startRes)
    t.assert(startRes.statusCode === 503, '환경변수가 없으면 /api/auth/google 시작 요청은 503으로 안전하게 막힌다')
  }

  setGoogleEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.googleLoginEnabled === true, '환경변수가 모두 있으면 googleLoginEnabled:true')
  }

  // --- 3번 "Google OAuth 2.0 인증 및 콜백 기능" — state 쿠키 발급 + 구글
  // 인증 페이지로 리다이렉트 ---
  mock.reset()
  let startState
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'google' }, headers: { 'x-forwarded-for': '203.0.113.2' } }, res)
    t.assert(res.statusCode === 302, '구글 로그인 시작 요청은 302로 리다이렉트한다')
    const location = res.headers.Location
    t.assert(typeof location === 'string' && location.startsWith('https://accounts.google.com/o/oauth2/v2/auth'), '구글 공식 인증 페이지로 리다이렉트한다')
    t.assert(location.includes(`client_id=${CLIENT_ID}`), 'client_id가 쿼리에 담긴다')
    t.assert(location.includes(encodeURIComponent('https://ai-db-rho.vercel.app/api/auth/google/callback')), 'redirect_uri가 등록된 콜백 URL과 정확히 일치한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    startState = cookies['google_oauth_state']
    t.assert(typeof startState === 'string' && startState.length > 20, '암호학적으로 안전한(충분히 긴) state가 쿠키로 발급된다 — 네이버·카카오 전용 쿠키와는 분리된 google_oauth_state')
    t.assert(location.includes(`state=${startState}`), '같은 state 값이 구글로 보내는 쿼리에도 담긴다(double-submit)')
  }

  // --- "인증 취소 및 실패 시 한국어 안내" / "OAuth state 검증" ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'google-callback', error: 'access_denied' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?googleError=cancelled', '사용자가 구글 동의 화면을 취소하면 cancelled로 리다이렉트한다')
    t.assert(parseSetCookie(res.headers['Set-Cookie'])['google_oauth_state'] === '', '취소 시에도 state 쿠키를 지운다(일회성)')
  }
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'whatever-the-browser-sent' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?googleError=invalid_state', 'state 쿠키가 전혀 없으면 invalid_state로 막는다(CSRF 방지)')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'mismatched-state-value' }, headers: { cookie: 'google_oauth_state=the-real-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=invalid_state', 'state 쿠키와 쿼리 state가 다르면 invalid_state로 막는다')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=invalid_request', 'code가 없으면 invalid_request로 막는다')
  }
  // 네이버·카카오 로그인(별도 탭)이 동시에 진행 중이어도 구글 state
  // 검증에 영향을 주지 않는다 — 서로 다른 쿠키명을 쓰기 때문.
  stubGoogleFetch()
  {
    const res = mockRes()
    await loginHandler(
      {
        method: 'GET',
        query: { action: 'google-callback', code: 'abc', state: 'google-state-value' },
        headers: { cookie: 'naver_oauth_state=unrelated-naver-state; kakao_oauth_state=unrelated-kakao-state; google_oauth_state=google-state-value' },
      },
      res,
    )
    t.assert(res.headers.Location !== '/login?googleError=invalid_state', '네이버·카카오 state 쿠키가 섞여 있어도 구글 자신의 state 쿠키만 보고 검증한다')
  }

  // --- "서버에서 Access Token 교환" 실패 ---
  mock.reset()
  stubGoogleFetch({ tokenOk: false })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=failed', '토큰 교환이 실패하면 서버 내부 오류를 노출하지 않고 failed로 안내한다')
  }

  // --- 7번 "ID 토큰 검증" — tokeninfo 검증 실패(서명/만료 무효) ---
  mock.reset()
  stubGoogleFetch({ tokeninfoOk: false })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=failed', 'id_token 검증이 실패하면 failed로 안내한다')
  }

  // --- 7번 "ID 토큰 검증" — aud(발급 대상)가 우리 client_id와 다르면
  // 다른 앱용으로 발급된 토큰으로 간주해 거부한다 ---
  mock.reset()
  stubGoogleFetch({ aud: 'some-other-apps-client-id' })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=failed', 'id_token의 aud가 우리 client_id와 다르면 위조로 간주해 거부한다')
    t.assert(mock.state.users.size === 0, '위조된 id_token으로는 계정이 생성되지 않는다')
  }

  // --- "이메일 소유를 구글이 검증하지 못한 경우(email_verified=false)는
  // 이메일을 신뢰하지 않는다" ---
  mock.reset()
  stubGoogleFetch({ emailVerified: false })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=no_email', '구글이 이메일 소유를 검증하지 못했으면 이메일이 있어도 신뢰하지 않고 no_email로 안내한다')
    t.assert(mock.state.users.size === 0, '신뢰할 수 없는 이메일로는 신규 계정이 생성되지 않는다')
  }

  // --- 6번 "신규 구글 회원 가입 기능" — 완전히 새 계정 생성 + "이메일
  // 인증 완료 상태를 무조건 부여하지 않는다" ---
  mock.reset()
  let sentVerificationTo = null
  global.fetch = async (url, opts) => {
    const u = String(url)
    if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      return { ok: true, status: 200, json: async () => ({ aud: CLIENT_ID, sub: '2002', email: 'brandnew@google.com', email_verified: 'true' }) }
    }
    if (u.startsWith('https://oauth2.googleapis.com/token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token', id_token: 'fake-id-token' }) }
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
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '신규 구글 가입이 성공하면 홈으로 리다이렉트한다')
    const sessionCookie = parseSetCookie(res.headers['Set-Cookie'])['session']
    t.assert(typeof sessionCookie === 'string' && sessionCookie.length > 0, '로그인 세션 쿠키가 발급된다')
    const createdUser = [...mock.state.users.values()].find((u) => u.email === 'brandnew@google.com')
    t.assert(!!createdUser, '구글 고유 식별자(sub)로 신규 회원이 만들어진다')
    t.assert(createdUser.email_verified === false, '구글 로그인 성공만으로 이메일 인증 완료 상태를 자동 부여하지 않는다')
    t.assert(sentVerificationTo === 'brandnew@google.com', '기존 Resend 이메일 인증 절차가 그대로 적용된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === '2002')
    t.assert(!!identity && identity.provider === 'google', '구글 고유 식별자(sub)가 user_identities에 저장된다')
  }

  // --- "기존 구글 회원 ... 회원정보 및 AI 성장 데이터 보존 / 중복 가입
  // 방지" ---
  stubGoogleFetch({ sub: '2002', email: 'brandnew@google.com' })
  {
    const beforeCount = mock.state.users.size
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '같은 구글 계정으로 다시 로그인하면 바로 홈으로 간다')
    t.assert(mock.state.users.size === beforeCount, '재로그인은 중복 회원을 만들지 않는다')
    const identities = mock.state.userIdentities.filter((i) => i.provider_user_id === '2002')
    t.assert(identities.length === 1, 'user_identities에도 중복 행이 생기지 않는다')
  }

  // --- 4번 "안전한 본인 확인 절차를 거쳐 계정을 연결" — 이메일이 같은
  // 기존 이메일 계정과 자동 연결·병합하지 않는다 ---
  mock.reset()
  mock.seedUser(90, { email: 'existing@google.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubGoogleFetch({ sub: '3003', email: 'existing@google.com' })
  let linkCookie
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleLink=1', '이메일이 같은 기존 계정이 있으면 자동 로그인하지 않고 연결 확인 화면(googleLink=1)으로 보낸다 — URL에 토큰 원문이 없다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(!cookies['session'], '연결 확인 전에는 세션 쿠키를 발급하지 않는다')
    t.assert(typeof cookies['google_link_token'] === 'string' && cookies['google_link_token'].length > 20, '연결 토큰은 HttpOnly 쿠키로만 전달된다')
    t.assert(mock.state.userIdentities.length === 0, '비밀번호 확인 전에는 user_identities에 아무 것도 연결되지 않는다')
    t.assert(mock.state.googleLinkTokens.length === 1 && mock.state.googleLinkTokens[0].used_at === null, 'DB에는 토큰 원문이 아니라 해시만, 미사용 상태로 저장된다')
    linkCookie = `google_link_token=${cookies['google_link_token']}`
  }

  // google-link: 틀린 비밀번호 — 토큰은 아직 소비되지 않는다(다시 시도 가능)
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'wrong-password' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 401, '틀린 비밀번호로는 연결되지 않는다')
    t.assert(mock.state.userIdentities.length === 0, '연결 실패 시 user_identities에 행이 생기지 않는다')
    t.assert(mock.state.googleLinkTokens[0].used_at === null, '비밀번호가 틀렸을 때는 토큰이 소비되지 않아 다시 시도할 수 있다')
  }
  // google-link: 쿠키가 아예 없는 경우
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'anything' }, headers: {} }, res)
    t.assert(res.statusCode === 400, '연결 토큰 쿠키가 없으면 400으로 거부된다')
  }
  // google-link: 위조된(존재하지 않는) 토큰
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'anything' }, headers: { cookie: 'google_link_token=forged-token-that-was-never-issued' } }, res)
    t.assert(res.statusCode === 400, '위조된 토큰은 400으로 거부된다')
  }
  // google-link: 만료된 토큰
  {
    mock.state.googleLinkTokens[0].expires_at = new Date(Date.now() - 1000).toISOString()
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '만료된 토큰은 비밀번호가 맞아도 거부된다')
    t.assert(mock.state.userIdentities.length === 0, '만료된 토큰으로는 연결되지 않는다')
    mock.state.googleLinkTokens[0].expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 다음 테스트를 위해 복구
  }
  // google-link: 올바른 비밀번호로 본인확인 후 연결 성공 — 하나의
  // "트랜잭션"으로 토큰 소비 + user_identities 연결이 함께 이뤄진다
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 200, '올바른 비밀번호면 연결이 성공한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(typeof cookies['session'] === 'string' && cookies['session'].length > 0, '연결 성공 시 로그인 세션이 발급된다')
    t.assert(cookies['google_link_token'] === '', '연결 완료 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.googleLinkTokens[0].used_at !== null, '연결 성공 직후 토큰이 사용 완료로 표시된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === '3003')
    t.assert(!!identity && identity.user_id === 90, '비밀번호 확인 후에만 user_identities에 연결 행이 생긴다')
  }
  // google-link: "이미 사용된 토큰의 재사용 차단"
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '이미 사용된 토큰은 재사용할 수 없다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === '3003').length === 1, '재사용 시도가 user_identities에 중복 행을 만들지 않는다')
  }

  // --- "동시 요청 및 중복 연결 방지" ---
  mock.reset()
  mock.seedUser(91, { email: 'concurrent@google.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubGoogleFetch({ sub: '4004', email: 'concurrent@google.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      startRes,
    )
    const cookie = `google_link_token=${parseSetCookie(startRes.headers['Set-Cookie'])['google_link_token']}`

    const res1 = mockRes()
    const res2 = mockRes()
    await Promise.all([
      loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res1),
      loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res2),
    ])
    const statuses = [res1.statusCode, res2.statusCode].sort()
    t.assert(statuses[0] === 200 && statuses[1] === 400, '동시에 들어온 두 요청 중 정확히 하나만 연결에 성공하고 나머지는 거부된다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === '4004').length === 1, '동시 요청에서도 user_identities 행은 하나만 생긴다')
  }

  // --- "계정 연결 완료 또는 취소 시 임시 인증 정보 삭제" ---
  mock.reset()
  mock.seedUser(92, { email: 'cancel-me@google.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubGoogleFetch({ sub: '5005', email: 'cancel-me@google.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'google_oauth_state=same-value' } },
      startRes,
    )
    const rawToken = parseSetCookie(startRes.headers['Set-Cookie'])['google_link_token']
    t.assert(mock.state.googleLinkTokens.length === 1, '취소 테스트 준비: 토큰이 발급돼 있다')

    const cancelRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link-cancel' }, headers: { cookie: `google_link_token=${rawToken}` } }, cancelRes)
    t.assert(cancelRes.statusCode === 200, '취소 요청은 200을 반환한다')
    t.assert(parseSetCookie(cancelRes.headers['Set-Cookie'])['google_link_token'] === '', '취소 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.googleLinkTokens.length === 0, '취소 시 DB의 미사용 토큰도 함께 삭제된다(임시 인증 정보 삭제)')

    const linkAfterCancel = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-link' }, body: { password: 'real-password-123' }, headers: { cookie: `google_link_token=${rawToken}` } }, linkAfterCancel)
    t.assert(linkAfterCancel.statusCode === 400, '취소된 토큰으로는 연결할 수 없다')
  }

  // --- "URL 및 로그 토큰/비밀값 노출 여부 검증"(코드 검토) ---
  {
    const fs = require('fs')
    const loginSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/auth/login.ts'), 'utf8')
    t.assert(!/googleLinkToken=/.test(loginSrc), '서버 코드 어디에도 googleLinkToken을 쿼리 파라미터로 내려보내는 경로가 남아있지 않다')
    const consoleLines = loginSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(consoleLines.every((l) => !l.includes('rawToken') && !l.includes('rawLinkToken')), '서버 로그 출력 코드 어디에도 토큰 원문 변수가 찍히지 않는다')
    const oauthSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/googleOAuth.ts'), 'utf8')
    const oauthConsoleLines = oauthSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(
      oauthConsoleLines.every((l) => !l.includes('clientSecret') && !l.includes('accessToken') && !l.includes('idToken')),
      'googleOAuth.ts 로그 출력에도 client_secret/access_token/id_token 원문이 찍히지 않는다',
    )
  }

  // --- "OAuth state 검증" — 길이가 다른 state도 안전하게 처리된다 ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'google-callback', code: 'abc', state: 'short' }, headers: { cookie: 'google_oauth_state=a-much-longer-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?googleError=invalid_state', '길이가 다른 state도 예외를 던지지 않고 안전하게 거부된다')
  }

  // --- 레이트리밋: google-start ---
  mock.reset()
  setGoogleEnv()
  {
    const ip = '198.51.100.61'
    for (let i = 0; i < 20; i++) {
      const res = mockRes()
      await loginHandler({ method: 'GET', query: { action: 'google' }, headers: { 'x-forwarded-for': ip } }, res)
      t.assert(res.statusCode === 302, `google-start ${i + 1}번째 요청은 한도 이내라 정상 리다이렉트된다`)
    }
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'google' }, headers: { 'x-forwarded-for': ip } }, res)
    t.assert(res.statusCode === 429, 'google-start 21번째 요청은 레이트리밋에 걸린다')
  }

  // --- "불필요한 토큰 저장 금지" ---
  {
    const identity = mock.state.userIdentities[0]
    if (identity) {
      t.assert(!('access_token' in identity) && !('refresh_token' in identity) && !('id_token' in identity), 'user_identities 행에 access_token/refresh_token/id_token이 저장되지 않는다')
    }
  }

  // --- "구글 계정 연결 해제" ---
  mock.reset()
  mock.seedUser(95, { email: 'unlink-me@google.com' })
  mock.state.userIdentities.push({ id: 1, user_id: 95, provider: 'google', provider_user_id: 'to-be-unlinked', email: 'unlink-me@google.com', last_login_at: new Date().toISOString() })
  mock.state.nextUserIdentityId = 2
  {
    const unauthedRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-unlink' }, headers: {} }, unauthedRes)
    t.assert(unauthedRes.statusCode === 401, '로그인하지 않은 상태로는 연결을 해제할 수 없다')

    const cookie = cookieHeaderFor(auth, 95, 0, 'unlink-me@google.com')
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'google-unlink' }, headers: { cookie } }, res)
    t.assert(res.statusCode === 200, '본인 계정의 구글 연결은 정상적으로 해제된다')
    t.assert(mock.state.userIdentities.length === 0, '해제 후 user_identities 행이 삭제된다')

    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, meRes)
    t.assert(meRes.body.user.googleLinked === false, '해제 후 /api/auth/me도 googleLinked:false를 내려준다')
  }

  // --- 9번 "기존 이메일 로그인 및 네이버·카카오 로그인 기능을 절대
  // 훼손하지 않는다" — 네이버/카카오 환경변수가 설정돼 있어도 구글
  // 설정 여부와 무관하게 각자 독립적으로 동작한다. ---
  {
    process.env.NAVER_CLIENT_ID = 'test-naver-id'
    process.env.NAVER_CLIENT_SECRET = 'test-naver-secret'
    process.env.NAVER_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/naver/callback'
    process.env.KAKAO_CLIENT_ID = 'test-kakao-id'
    process.env.KAKAO_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/kakao/callback'
    clearGoogleEnv()
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(
      res.body.naverLoginEnabled === true && res.body.kakaoLoginEnabled === true && res.body.googleLoginEnabled === false,
      '구글 환경변수가 없어도 네이버·카카오 로그인은 영향받지 않는다',
    )
    delete process.env.NAVER_CLIENT_ID
    delete process.env.NAVER_CLIENT_SECRET
    delete process.env.NAVER_CALLBACK_URL
    delete process.env.KAKAO_CLIENT_ID
    delete process.env.KAKAO_CALLBACK_URL
  }

  clearGoogleEnv()
  return t.summary()
}

module.exports = { run }
