// Regression suite for 누리AI 카카오 소셜 로그인 연동. Kakao's own OAuth
// endpoints are never called over the network — every scenario replaces
// global.fetch with a mock that branches on the request URL, matching
// tests/naver-login.test.cjs's convention (and, before that,
// tests/email-verification.test.cjs's for Resend).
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

  const t = new Tracker('kakao-login')

  function setKakaoEnv() {
    process.env.KAKAO_CLIENT_ID = 'test-kakao-client-id'
    process.env.KAKAO_CLIENT_SECRET = 'test-kakao-client-secret'
    process.env.KAKAO_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/kakao/callback'
  }
  function clearKakaoEnv() {
    delete process.env.KAKAO_CLIENT_ID
    delete process.env.KAKAO_CLIENT_SECRET
    delete process.env.KAKAO_CALLBACK_URL
  }

  function stubKakaoFetch({ tokenOk = true, profileOk = true, profileId = 1001, profileEmail = 'social@kakao.com' } = {}) {
    global.fetch = async (url) => {
      const u = String(url)
      if (u.startsWith('https://kauth.kakao.com/oauth/token')) {
        if (!tokenOk) return { ok: false, status: 400, text: async () => 'bad code' }
        return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token' }) }
      }
      if (u.startsWith('https://kapi.kakao.com/v2/user/me')) {
        if (!profileOk) return { ok: false, status: 401, text: async () => 'bad token' }
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: profileId, kakao_account: profileEmail ? { email: profileEmail } : {} }),
        }
      }
      throw new Error(`unexpected fetch to ${u}`)
    }
  }

  // --- 4번 "환경변수가 누락된 경우 기존 이메일/네이버 로그인은 정상
  // 작동하도록 하고 카카오 로그인 기능만 안전하게 비활성화한다" ---
  clearKakaoEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.kakaoLoginEnabled === false, '환경변수가 없으면 /api/auth/me가 kakaoLoginEnabled:false를 내려준다')

    const startRes = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'kakao' }, headers: {} }, startRes)
    t.assert(startRes.statusCode === 503, '환경변수가 없으면 /api/auth/kakao 시작 요청은 503으로 안전하게 막힌다')
  }

  setKakaoEnv()
  {
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.kakaoLoginEnabled === true, '환경변수가 모두 있으면 kakaoLoginEnabled:true')
  }

  // --- 3번 "카카오 OAuth 인증 및 콜백 처리" — state 쿠키 발급 + 카카오
  // 인증 페이지로 리다이렉트 ---
  mock.reset()
  let startState
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'kakao' }, headers: { 'x-forwarded-for': '203.0.113.1' } }, res)
    t.assert(res.statusCode === 302, '카카오 로그인 시작 요청은 302로 리다이렉트한다')
    const location = res.headers.Location
    t.assert(typeof location === 'string' && location.startsWith('https://kauth.kakao.com/oauth/authorize'), '카카오 공식 인증 페이지로 리다이렉트한다')
    t.assert(location.includes('client_id=test-kakao-client-id'), 'client_id가 쿼리에 담긴다')
    t.assert(location.includes(encodeURIComponent('https://ai-db-rho.vercel.app/api/auth/kakao/callback')), 'redirect_uri가 등록된 콜백 URL과 정확히 일치한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    startState = cookies['kakao_oauth_state']
    t.assert(typeof startState === 'string' && startState.length > 20, '암호학적으로 안전한(충분히 긴) state가 쿠키로 발급된다 — 네이버 전용 쿠키와는 분리된 kakao_oauth_state')
    t.assert(location.includes(`state=${startState}`), '같은 state 값이 카카오로 보내는 쿼리에도 담긴다(double-submit)')
  }

  // --- "인증 취소 및 실패 시 한국어 안내" / "OAuth state 검증" ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'kakao-callback', error: 'access_denied' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?kakaoError=cancelled', '사용자가 카카오 동의 화면을 취소하면 cancelled로 리다이렉트한다')
    t.assert(parseSetCookie(res.headers['Set-Cookie'])['kakao_oauth_state'] === '', '취소 시에도 state 쿠키를 지운다(일회성)')
  }
  {
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'whatever-the-browser-sent' }, headers: {} }, res)
    t.assert(res.headers.Location === '/login?kakaoError=invalid_state', 'state 쿠키가 전혀 없으면 invalid_state로 막는다(CSRF 방지)')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'mismatched-state-value' }, headers: { cookie: 'kakao_oauth_state=the-real-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoError=invalid_state', 'state 쿠키와 쿼리 state가 다르면 invalid_state로 막는다')
  }
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoError=invalid_request', 'code가 없으면 invalid_request로 막는다')
  }
  // 네이버 로그인(별도 탭)이 동시에 진행 중이어도 카카오 state 검증에
  // 영향을 주지 않는다 — 서로 다른 쿠키명을 쓰기 때문.
  stubKakaoFetch()
  {
    const res = mockRes()
    await loginHandler(
      {
        method: 'GET',
        query: { action: 'kakao-callback', code: 'abc', state: 'kakao-state-value' },
        headers: { cookie: 'naver_oauth_state=unrelated-naver-state; kakao_oauth_state=kakao-state-value' },
      },
      res,
    )
    t.assert(res.headers.Location !== '/login?kakaoError=invalid_state', '네이버 state 쿠키가 섞여 있어도 카카오 자신의 state 쿠키만 보고 검증한다')
  }

  // --- "서버에서 Access Token 교환" 실패 ---
  mock.reset()
  stubKakaoFetch({ tokenOk: false })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoError=failed', '토큰 교환이 실패하면 서버 내부 오류를 노출하지 않고 failed로 안내한다')
  }

  // --- 8번 "닉네임과 프로필 사진은 선택 동의이므로 미제공 시에도 오류가
  // 발생하지 않도록 처리" — 이메일 포함 어떤 선택 동의 항목이 빠져도
  // 콜백 자체가 예외를 던지지 않는다. 이메일이 없으면(동의 거부 등)
  // 계정만 만들지 않고 안내한다. ---
  mock.reset()
  stubKakaoFetch({ profileEmail: null })
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoError=no_email', '카카오 응답에 이메일이 없으면(닉네임/프로필 사진 등 선택 동의가 전부 빠진 경우 포함) 계정을 만들지 않고 no_email로 안내하며, 어떤 경우에도 500 에러 없이 처리된다')
    t.assert(mock.state.users.size === 0, '이메일이 없으면 신규 계정도 생성되지 않는다')
  }

  // --- 6번 "신규 카카오 회원" — 완전히 새 계정 생성 + "이메일 인증 완료
  // 상태를 무조건 부여하지 않는다" ---
  mock.reset()
  let sentVerificationTo = null
  global.fetch = async (url, opts) => {
    const u = String(url)
    if (u.startsWith('https://kauth.kakao.com/oauth/token')) {
      return { ok: true, status: 200, json: async () => ({ access_token: 'fake-access-token' }) }
    }
    if (u.startsWith('https://kapi.kakao.com/v2/user/me')) {
      return { ok: true, status: 200, json: async () => ({ id: 2002, kakao_account: { email: 'brandnew@kakao.com' } }) }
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
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '신규 카카오 가입이 성공하면 홈으로 리다이렉트한다')
    const sessionCookie = parseSetCookie(res.headers['Set-Cookie'])['session']
    t.assert(typeof sessionCookie === 'string' && sessionCookie.length > 0, '로그인 세션 쿠키가 발급된다')
    const createdUser = [...mock.state.users.values()].find((u) => u.email === 'brandnew@kakao.com')
    t.assert(!!createdUser, '카카오 고유 식별자로 신규 회원이 만들어진다')
    t.assert(createdUser.email_verified === false, '카카오 로그인 성공만으로 이메일 인증 완료 상태를 자동 부여하지 않는다')
    t.assert(sentVerificationTo === 'brandnew@kakao.com', '기존 Resend 이메일 인증 절차가 그대로 적용된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === '2002')
    t.assert(!!identity && identity.provider === 'kakao', '카카오 고유 식별자(문자열로 변환됨)가 user_identities에 저장된다')
  }

  // --- "기존 카카오 회원 ... 회원정보 및 AI 성장 데이터 보존 / 중복
  // 가입 방지" ---
  stubKakaoFetch({ profileId: 2002, profileEmail: 'brandnew@kakao.com' })
  {
    const beforeCount = mock.state.users.size
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/', '같은 카카오 계정으로 다시 로그인하면 바로 홈으로 간다')
    t.assert(mock.state.users.size === beforeCount, '재로그인은 중복 회원을 만들지 않는다')
    const identities = mock.state.userIdentities.filter((i) => i.provider_user_id === '2002')
    t.assert(identities.length === 1, 'user_identities에도 중복 행이 생기지 않는다')
  }

  // --- 6번 "기존 회원의 ... 안전한 계정 연동" — 이메일이 같은 기존
  // 이메일 계정과 자동 연결·병합하지 않는다 ---
  mock.reset()
  mock.seedUser(90, { email: 'existing@kakao.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubKakaoFetch({ profileId: 3003, profileEmail: 'existing@kakao.com' })
  let linkCookie
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoLink=1', '이메일이 같은 기존 계정이 있으면 자동 로그인하지 않고 연결 확인 화면(kakaoLink=1)으로 보낸다 — URL에 토큰 원문이 없다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(!cookies['session'], '연결 확인 전에는 세션 쿠키를 발급하지 않는다')
    t.assert(typeof cookies['kakao_link_token'] === 'string' && cookies['kakao_link_token'].length > 20, '연결 토큰은 HttpOnly 쿠키로만 전달된다')
    t.assert(mock.state.userIdentities.length === 0, '비밀번호 확인 전에는 user_identities에 아무 것도 연결되지 않는다')
    t.assert(mock.state.kakaoLinkTokens.length === 1 && mock.state.kakaoLinkTokens[0].used_at === null, 'DB에는 토큰 원문이 아니라 해시만, 미사용 상태로 저장된다')
    linkCookie = `kakao_link_token=${cookies['kakao_link_token']}`
  }

  // kakao-link: 틀린 비밀번호 — 토큰은 아직 소비되지 않는다(다시 시도 가능)
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'wrong-password' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 401, '틀린 비밀번호로는 연결되지 않는다')
    t.assert(mock.state.userIdentities.length === 0, '연결 실패 시 user_identities에 행이 생기지 않는다')
    t.assert(mock.state.kakaoLinkTokens[0].used_at === null, '비밀번호가 틀렸을 때는 토큰이 소비되지 않아 다시 시도할 수 있다')
  }
  // kakao-link: 쿠키가 아예 없는 경우
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'anything' }, headers: {} }, res)
    t.assert(res.statusCode === 400, '연결 토큰 쿠키가 없으면 400으로 거부된다')
  }
  // kakao-link: 위조된(존재하지 않는) 토큰
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'anything' }, headers: { cookie: 'kakao_link_token=forged-token-that-was-never-issued' } }, res)
    t.assert(res.statusCode === 400, '위조된 토큰은 400으로 거부된다')
  }
  // kakao-link: 만료된 토큰
  {
    mock.state.kakaoLinkTokens[0].expires_at = new Date(Date.now() - 1000).toISOString()
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '만료된 토큰은 비밀번호가 맞아도 거부된다')
    t.assert(mock.state.userIdentities.length === 0, '만료된 토큰으로는 연결되지 않는다')
    mock.state.kakaoLinkTokens[0].expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 다음 테스트를 위해 복구
  }
  // kakao-link: 올바른 비밀번호로 본인확인 후 연결 성공 — 하나의
  // "트랜잭션"으로 토큰 소비 + user_identities 연결이 함께 이뤄진다
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 200, '올바른 비밀번호면 연결이 성공한다')
    const cookies = parseSetCookie(res.headers['Set-Cookie'])
    t.assert(typeof cookies['session'] === 'string' && cookies['session'].length > 0, '연결 성공 시 로그인 세션이 발급된다')
    t.assert(cookies['kakao_link_token'] === '', '연결 완료 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.kakaoLinkTokens[0].used_at !== null, '연결 성공 직후 토큰이 사용 완료로 표시된다')
    const identity = mock.state.userIdentities.find((i) => i.provider_user_id === '3003')
    t.assert(!!identity && identity.user_id === 90, '비밀번호 확인 후에만 user_identities에 연결 행이 생긴다')
  }
  // kakao-link: "이미 사용된 토큰의 재사용 차단"
  {
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie: linkCookie } }, res)
    t.assert(res.statusCode === 400, '이미 사용된 토큰은 재사용할 수 없다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === '3003').length === 1, '재사용 시도가 user_identities에 중복 행을 만들지 않는다')
  }

  // --- "동시 요청 및 중복 연결 방지" ---
  mock.reset()
  mock.seedUser(91, { email: 'concurrent@kakao.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubKakaoFetch({ profileId: 4004, profileEmail: 'concurrent@kakao.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      startRes,
    )
    const cookie = `kakao_link_token=${parseSetCookie(startRes.headers['Set-Cookie'])['kakao_link_token']}`

    const res1 = mockRes()
    const res2 = mockRes()
    await Promise.all([
      loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res1),
      loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie } }, res2),
    ])
    const statuses = [res1.statusCode, res2.statusCode].sort()
    t.assert(statuses[0] === 200 && statuses[1] === 400, '동시에 들어온 두 요청 중 정확히 하나만 연결에 성공하고 나머지는 거부된다')
    t.assert(mock.state.userIdentities.filter((i) => i.provider_user_id === '4004').length === 1, '동시 요청에서도 user_identities 행은 하나만 생긴다')
  }

  // --- "계정 연결 완료 또는 취소 시 임시 인증 정보 삭제" ---
  mock.reset()
  mock.seedUser(92, { email: 'cancel-me@kakao.com', passwordHash: bcrypt.hashSync('real-password-123', 4) })
  stubKakaoFetch({ profileId: 5005, profileEmail: 'cancel-me@kakao.com' })
  {
    const startRes = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'same-value' }, headers: { cookie: 'kakao_oauth_state=same-value' } },
      startRes,
    )
    const rawToken = parseSetCookie(startRes.headers['Set-Cookie'])['kakao_link_token']
    t.assert(mock.state.kakaoLinkTokens.length === 1, '취소 테스트 준비: 토큰이 발급돼 있다')

    const cancelRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link-cancel' }, headers: { cookie: `kakao_link_token=${rawToken}` } }, cancelRes)
    t.assert(cancelRes.statusCode === 200, '취소 요청은 200을 반환한다')
    t.assert(parseSetCookie(cancelRes.headers['Set-Cookie'])['kakao_link_token'] === '', '취소 시 임시 연결 쿠키가 삭제된다')
    t.assert(mock.state.kakaoLinkTokens.length === 0, '취소 시 DB의 미사용 토큰도 함께 삭제된다(임시 인증 정보 삭제)')

    const linkAfterCancel = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-link' }, body: { password: 'real-password-123' }, headers: { cookie: `kakao_link_token=${rawToken}` } }, linkAfterCancel)
    t.assert(linkAfterCancel.statusCode === 400, '취소된 토큰으로는 연결할 수 없다')
  }

  // --- "URL 및 로그 토큰 노출 여부 검증"(코드 검토) ---
  {
    const fs = require('fs')
    const loginSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/auth/login.ts'), 'utf8')
    t.assert(!/kakaoLinkToken=/.test(loginSrc), '서버 코드 어디에도 kakaoLinkToken을 쿼리 파라미터로 내려보내는 경로가 남아있지 않다')
    const consoleLines = loginSrc.split('\n').filter((l) => l.includes('console.'))
    t.assert(consoleLines.every((l) => !l.includes('rawToken') && !l.includes('rawLinkToken')), '서버 로그 출력 코드 어디에도 토큰 원문 변수가 찍히지 않는다')
  }

  // --- "OAuth state 검증" — 길이가 다른 state도 안전하게 처리된다 ---
  mock.reset()
  {
    const res = mockRes()
    await loginHandler(
      { method: 'GET', query: { action: 'kakao-callback', code: 'abc', state: 'short' }, headers: { cookie: 'kakao_oauth_state=a-much-longer-state-value' } },
      res,
    )
    t.assert(res.headers.Location === '/login?kakaoError=invalid_state', '길이가 다른 state도 예외를 던지지 않고 안전하게 거부된다')
  }

  // --- 레이트리밋: kakao-start ---
  mock.reset()
  setKakaoEnv()
  {
    const ip = '198.51.100.60'
    for (let i = 0; i < 20; i++) {
      const res = mockRes()
      await loginHandler({ method: 'GET', query: { action: 'kakao' }, headers: { 'x-forwarded-for': ip } }, res)
      t.assert(res.statusCode === 302, `kakao-start ${i + 1}번째 요청은 한도 이내라 정상 리다이렉트된다`)
    }
    const res = mockRes()
    await loginHandler({ method: 'GET', query: { action: 'kakao' }, headers: { 'x-forwarded-for': ip } }, res)
    t.assert(res.statusCode === 429, 'kakao-start 21번째 요청은 레이트리밋에 걸린다')
  }

  // --- "불필요한 토큰 저장 금지" ---
  {
    const identity = mock.state.userIdentities[0]
    if (identity) {
      t.assert(!('access_token' in identity) && !('refresh_token' in identity), 'user_identities 행에 access_token/refresh_token이 저장되지 않는다')
    }
  }

  // --- "카카오 계정 연결 해제" ---
  mock.reset()
  mock.seedUser(95, { email: 'unlink-me@kakao.com' })
  mock.state.userIdentities.push({ id: 1, user_id: 95, provider: 'kakao', provider_user_id: 'to-be-unlinked', email: 'unlink-me@kakao.com', last_login_at: new Date().toISOString() })
  mock.state.nextUserIdentityId = 2
  {
    const unauthedRes = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-unlink' }, headers: {} }, unauthedRes)
    t.assert(unauthedRes.statusCode === 401, '로그인하지 않은 상태로는 연결을 해제할 수 없다')

    const cookie = cookieHeaderFor(auth, 95, 0, 'unlink-me@kakao.com')
    const res = mockRes()
    await loginHandler({ method: 'POST', query: { action: 'kakao-unlink' }, headers: { cookie } }, res)
    t.assert(res.statusCode === 200, '본인 계정의 카카오 연결은 정상적으로 해제된다')
    t.assert(mock.state.userIdentities.length === 0, '해제 후 user_identities 행이 삭제된다')

    const meRes = mockRes()
    await meHandler({ method: 'GET', headers: { cookie } }, meRes)
    t.assert(meRes.body.user.kakaoLinked === false, '해제 후 /api/auth/me도 kakaoLinked:false를 내려준다')
  }

  // --- 5번 "기존 이메일 로그인 및 네이버 로그인 기능을 절대 훼손하지
  // 않는다" — 네이버 환경변수가 설정돼 있어도 카카오 설정 여부와
  // 무관하게 각자 독립적으로 동작한다. ---
  {
    process.env.NAVER_CLIENT_ID = 'test-naver-id'
    process.env.NAVER_CLIENT_SECRET = 'test-naver-secret'
    process.env.NAVER_CALLBACK_URL = 'https://ai-db-rho.vercel.app/api/auth/naver/callback'
    clearKakaoEnv()
    const res = mockRes()
    await meHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.body.naverLoginEnabled === true && res.body.kakaoLoginEnabled === false, '카카오 환경변수가 없어도 네이버 로그인은 영향받지 않는다')
    delete process.env.NAVER_CLIENT_ID
    delete process.env.NAVER_CLIENT_SECRET
    delete process.env.NAVER_CALLBACK_URL
  }

  clearKakaoEnv()
  return t.summary()
}

module.exports = { run }
