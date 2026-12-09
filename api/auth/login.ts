import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { ensureUsersTable, ensureUserIdentitiesTable, sql, type UserRow, type UserIdentityRow } from '../_lib/db'
import {
  signSession,
  buildSessionCookie,
  buildOAuthStateCookie,
  buildClearedOAuthStateCookie,
  readOAuthStateCookie,
  buildNaverLinkTokenCookie,
  buildClearedNaverLinkTokenCookie,
  readNaverLinkTokenCookie,
  buildKakaoOAuthStateCookie,
  buildClearedKakaoOAuthStateCookie,
  readKakaoOAuthStateCookie,
  buildKakaoLinkTokenCookie,
  buildClearedKakaoLinkTokenCookie,
  readKakaoLinkTokenCookie,
  buildGoogleOAuthStateCookie,
  buildClearedGoogleOAuthStateCookie,
  readGoogleOAuthStateCookie,
  buildGoogleLinkTokenCookie,
  buildClearedGoogleLinkTokenCookie,
  readGoogleLinkTokenCookie,
  getSessionUser,
} from '../_lib/auth'
import { tooManyRecentHits, recordHit, clientIp } from '../_lib/rateLimit'
import {
  isNaverLoginConfigured,
  buildNaverAuthorizeUrl,
  exchangeNaverCodeForToken,
  fetchNaverProfile,
  NaverOAuthConfigError,
  NaverOAuthError,
} from '../_lib/naverOAuth'
import {
  issueNaverLinkToken,
  peekNaverLinkToken,
  claimNaverLinkTokenAndLink,
  deleteUnusedNaverLinkToken,
  NaverLinkTokenAlreadyUsedError,
} from '../_lib/naverLinkToken'
import {
  isKakaoLoginConfigured,
  buildKakaoAuthorizeUrl,
  exchangeKakaoCodeForToken,
  fetchKakaoProfile,
  KakaoOAuthConfigError,
  KakaoOAuthError,
} from '../_lib/kakaoOAuth'
import {
  issueKakaoLinkToken,
  peekKakaoLinkToken,
  claimKakaoLinkTokenAndLink,
  deleteUnusedKakaoLinkToken,
  KakaoLinkTokenAlreadyUsedError,
} from '../_lib/kakaoLinkToken'
import {
  isGoogleLoginConfigured,
  buildGoogleAuthorizeUrl,
  exchangeGoogleCodeForToken,
  verifyGoogleIdToken,
  GoogleOAuthConfigError,
  GoogleOAuthError,
} from '../_lib/googleOAuth'
import {
  issueGoogleLinkToken,
  peekGoogleLinkToken,
  claimGoogleLinkTokenAndLink,
  deleteUnusedGoogleLinkToken,
  GoogleLinkTokenAlreadyUsedError,
} from '../_lib/googleLinkToken'
import { issueAndSendVerificationToken } from '../_lib/emailVerificationToken'

const INVALID_CREDENTIALS = '이메일 또는 비밀번호가 올바르지 않아요.'
// A pre-hashed dummy value so a lookup miss still pays the bcrypt cost,
// keeping response timing close to the found-user path.
const DUMMY_HASH = '$2a$10$C6UzMDM.H6dfI/f/IKcEeO0nsmXJcYPUiUEjSg8Fj5cSA6qJJa1cq'

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동):
// 기존 이메일 로그인(POST, 동작 없음)에 ?action=naver/naver-callback/
// naver-link 3개를 더 다중화한다 — api/auth/signup.ts의 verify-email/
// resend-verification과 완전히 같은 이유(Vercel Hobby 플랜 서버리스
// 함수 12개 한도)다. 기존 POST /api/auth/login 호출(동작 없음)은
// 전혀 바뀌지 않는다.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = typeof req.query?.action === 'string' ? req.query.action : undefined

  if (action === 'naver') return handleNaverStart(req, res)
  if (action === 'naver-callback') return handleNaverCallback(req, res)
  if (action === 'naver-link') return handleNaverLink(req, res)
  if (action === 'naver-link-cancel') return handleNaverLinkCancel(req, res)
  if (action === 'naver-unlink') return handleNaverUnlink(req, res)
  if (action === 'kakao') return handleKakaoStart(req, res)
  if (action === 'kakao-callback') return handleKakaoCallback(req, res)
  if (action === 'kakao-link') return handleKakaoLink(req, res)
  if (action === 'kakao-link-cancel') return handleKakaoLinkCancel(req, res)
  if (action === 'kakao-unlink') return handleKakaoUnlink(req, res)
  if (action === 'google') return handleGoogleStart(req, res)
  if (action === 'google-callback') return handleGoogleCallback(req, res)
  if (action === 'google-link') return handleGoogleLink(req, res)
  if (action === 'google-link-cancel') return handleGoogleLinkCancel(req, res)
  if (action === 'google-unlink') return handleGoogleUnlink(req, res)

  return handleEmailLogin(req, res)
}

async function handleEmailLogin(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
  // "무차별 로그인 시도 방지" / "API Rate Limit"): IP당 15분에 10번 —
  // 성공/실패와 무관하게 "시도 자체"를 센다(비밀번호 대입 공격은
  // 틀린 시도가 대부분이지만, 맞는 비밀번호를 빠르게 반복 전송하는
  // 것도 막아야 하므로 성공 여부로 가르지 않는다).
  const ip = clientIp(req)
  if (await tooManyRecentHits(`login:${ip}`, 10, 15 * 60 * 1000)) {
    res.status(429).json({ error: '로그인 시도가 너무 많아요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`login:${ip}`)

  const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' })
    return
  }

  const normalizedEmail = email.trim().toLowerCase()

  try {
    await ensureUsersTable()

    const result = await sql<UserRow>`
      SELECT id, email, password_hash, token_version, email_verified FROM users WHERE email = ${normalizedEmail}
    `
    const user = result.rows[0]

    const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !valid) {
      res.status(401).json({ error: INVALID_CREDENTIALS })
      return
    }

    const token = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
    res.setHeader('Set-Cookie', buildSessionCookie(token))
    // 지시서(4번 "기존 사용자 데이터 보호" / "기존 Gmail 회원은 재가입할
    // 필요 없이 정상적으로 로그인할 수 있어야 한다"): 이메일 미인증
    // 계정도 로그인 자체는 막지 않는다(기존 이용 흐름을 그대로 보호) —
    // emailVerified만 내려줘서 프런트가 안내 배너를 띄울 수 있게 한다.
    res.status(200).json({ user: { id: user.id, email: user.email, emailVerified: user.email_verified } })
  } catch (err) {
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login] AUTH_SECRET is not configured')
      res.status(500).json({ error: '서버에 AUTH_SECRET이 설정되지 않았어요.' })
      return
    }
    console.error('[api/auth/login] unexpected error', err)
    res.status(500).json({ error: '로그인 중 오류가 발생했어요.' })
  }
}

// 지시서(5번 "로그인 요청" / "네이버 인증 페이지로 이동" / "암호학적으로
// 안전한 무작위 state 생성"): 브라우저가 <a href="/api/auth/naver">로
// 직접 이동해 오는 GET 요청 — 네이버 인증 화면으로 302 리다이렉트한다.
async function handleNaverStart(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  if (!isNaverLoginConfigured()) {
    // 지시서(4번 "환경변수가 누락된 경우 ... 네이버 로그인 기능만
    // 안전하게 비활성화한다"): 프런트가 이미 버튼을 숨기므로 평소엔
    // 이 경로에 올 일이 없지만, 직접 URL로 접근하는 경우를 대비한
    // 방어적 처리다.
    res.status(503).json({ error: '네이버 로그인을 사용할 수 없어요.' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`naver-start:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`naver-start:${ip}`)

  const state = randomBytes(24).toString('base64url')
  res.setHeader('Set-Cookie', buildOAuthStateCookie(state))
  res.setHeader('Location', buildNaverAuthorizeUrl(state))
  res.status(302).end()
}

function redirectToLogin(res: VercelResponse, query: string) {
  res.setHeader('Set-Cookie', buildClearedOAuthStateCookie())
  res.setHeader('Location', `/login?${query}`)
  res.status(302).end()
}

// 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화" 2번 "URL 주소창
// 토큰 노출 방지"): 연결 확인이 필요할 때만 쓰는 변형 — naverLinkToken
// 원문을 쿼리 문자열에 싣지 않고 HttpOnly 쿠키로만 전달한다. 쿼리는
// 토큰이 없다는 뜻의 플래그(`naverLink=1`)뿐이다.
function redirectToLinkConfirmation(res: VercelResponse, rawLinkToken: string) {
  res.setHeader('Set-Cookie', [buildClearedOAuthStateCookie(), buildNaverLinkTokenCookie(rawLinkToken)])
  res.setHeader('Location', '/login?naverLink=1')
  res.status(302).end()
}

// 지시서(5번 "Callback 처리"): 네이버가 사용자를 다시 돌려보내는 GET
// 요청. 실패하는 모든 경로에서 state 쿠키를 지우고(일회성) 로그인
// 화면으로 돌려보낸다 — 서버 내부 오류나 토큰 값을 쿼리 파라미터로
// 노출하지 않는다(지시서 "로그인 실패 시 개인정보 및 서버 내부 오류
// 노출 금지").
async function handleNaverCallback(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`naver-callback:${ip}`, 30, 10 * 60 * 1000)) {
    redirectToLogin(res, 'naverError=rate_limited')
    return
  }
  await recordHit(`naver-callback:${ip}`)

  const query = req.query ?? {}
  const naverError = typeof query.error === 'string' ? query.error : undefined
  const code = typeof query.code === 'string' ? query.code : undefined
  const returnedState = typeof query.state === 'string' ? query.state : undefined
  const cookieState = readOAuthStateCookie(req)

  // 지시서("인증 취소 및 실패 시 한국어 안내"): 사용자가 네이버 동의
  // 화면에서 "취소"를 누르면 네이버가 error 파라미터와 함께 돌려보낸다.
  if (naverError) {
    redirectToLogin(res, 'naverError=cancelled')
    return
  }

  // 지시서("state 일치 여부 및 만료 여부 검증" / "CSRF 공격 방지"):
  // 쿠키가 없다(만료/다른 브라우저)거나 값이 다르면 요청을 신뢰하지
  // 않는다. 길이가 다른 문자열은 Buffer 생성 전에 걸러 timingSafeEqual
  // 호출 자체가 던지지 않게 한다.
  if (!returnedState || !cookieState || returnedState.length !== cookieState.length) {
    redirectToLogin(res, 'naverError=invalid_state')
    return
  }
  const statesMatch = timingSafeEqual(Buffer.from(returnedState), Buffer.from(cookieState))
  if (!statesMatch) {
    redirectToLogin(res, 'naverError=invalid_state')
    return
  }

  if (!code) {
    redirectToLogin(res, 'naverError=invalid_request')
    return
  }

  try {
    const accessToken = await exchangeNaverCodeForToken(code, returnedState)
    const profile = await fetchNaverProfile(accessToken)

    // 지시서(7번 "네이버가 제공하는 이메일 정보의 검증 보장 범위와 기존
    // 누리AI 인증 정책을 확인한다 / 이메일 정보가 누락된 경우 기존
    // Resend 이메일 인증 절차를 적용한다"): 이메일이 전혀 없으면 계정을
    // 만들 유일한 연락 수단이 없다는 뜻이라, 여기서는 생성하지 않고
        // 사용자에게 알린다(네이버 개발자센터에서 "연락처 이메일 주소" 동의
    // 항목을 등록해 둔 상태라 평소엔 거의 발생하지 않는다).
    if (!profile.email) {
      redirectToLogin(res, 'naverError=no_email')
      return
    }
    const email = profile.email

    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const identityResult = await sql<Pick<UserIdentityRow, 'id' | 'user_id'>>`
      SELECT id, user_id FROM user_identities WHERE provider = 'naver' AND provider_user_id = ${profile.id}
    `
    const existingIdentity = identityResult.rows[0]

    if (existingIdentity) {
      // 지시서("기존 네이버 회원 ... 기존 계정으로 로그인 / 기존 대화
      // 기록, 포인트, AI 성장 정보 및 프로필 유지"): 이미 연결된
      // 계정이므로 그대로 로그인만 시킨다 — users 행을 전혀 바꾸지
      // 않으므로 기존 데이터는 손대지 않는다.
      await sql`UPDATE user_identities SET last_login_at = now() WHERE id = ${existingIdentity.id}`

      const userResult = await sql<Pick<UserRow, 'id' | 'email' | 'token_version' | 'email_verified'>>`
        SELECT id, email, token_version, email_verified FROM users WHERE id = ${existingIdentity.user_id}
      `
      const user = userResult.rows[0]
      if (!user) {
        // 계정이 그 사이 삭제된 경우(회원탈퇴) — user_identities는 ON
        // DELETE CASCADE로 같이 지워지므로 이론상 거의 발생하지 않지만,
        // 방어적으로 처리한다.
        redirectToLogin(res, 'naverError=failed')
        return
      }

      const token = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
      res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedOAuthStateCookie()])
      res.setHeader('Location', '/')
      res.status(302).end()
      return
    }

    const existingEmailUser = await sql<Pick<UserRow, 'id'>>`
      SELECT id FROM users WHERE email = ${email}
    `
    if (existingEmailUser.rows[0]) {
      // 지시서("기존 이메일 계정과 이메일이 동일한 경우 ... 이메일
      // 주소가 같다는 이유만으로 기존 계정을 자동 연결하거나 병합하지
      // 않는다 / 기존 이메일 계정에 로그인하거나 안전한 추가 본인확인
      // 절차를 완료한 후 네이버 계정을 연결하도록 구현한다"): 자동
      // 로그인시키지 않고, 비밀번호 확인이 필요한 연결 화면으로
      // 보낸다. linkToken 안에는 비밀번호나 세션 정보가 전혀 없다.
      const rawLinkToken = await issueNaverLinkToken(profile.id, email)
      redirectToLinkConfirmation(res, rawLinkToken)
      return
    }

    // 지시서("신규 네이버 회원 ... 네이버 고유 식별자로 신규 회원 확인
    // / 이메일 수집 및 유효성 확인 / 기존 신규 회원의 포인트 및 기본
    // 권한 정책 적용 / 정상적인 로그인 세션 생성"): 완전히 새 계정을
    // 만든다. 비밀번호는 사용자가 알 필요가 없는(네이버로만 로그인하는)
    // 무작위 값을 해시해 저장한다 — users.password_hash가 NOT NULL이라
    // 컬럼 자체를 비워둘 수 없고, 이 값을 추측해 이메일/비밀번호 로그인
        // 경로로 들어오는 것도 사실상 불가능하다(32바이트 난수).
    const randomPassword = randomBytes(32).toString('hex')
    const passwordHash = await bcrypt.hash(randomPassword, 10)

    // 지시서(7번 "이메일 인증 완료 상태를 무조건 부여하지 않는다"):
    // 반드시 ${}로 바인드해야 한다 — SQL 템플릿 리터럴 안에 맨 false를
    // 그대로 적으면 태그드 템플릿의 값 배열(values)에 포함되지 않아,
    // 과거 api/auth/signup.ts에서 겪은 것과 같은 버그(마이그레이션
    // 전이라 이 값이 조용히 무시되는 문제)가 재발한다.
    const notYetVerified = false
    let newUser: Pick<UserRow, 'id' | 'email' | 'token_version'>
    try {
      const inserted = await sql<Pick<UserRow, 'id' | 'email' | 'token_version'>>`
        INSERT INTO users (email, password_hash, email_verified)
        VALUES (${email}, ${passwordHash}, ${notYetVerified})
        RETURNING id, email, token_version
      `
      newUser = inserted.rows[0]
    } catch (err) {
      // 동시에 같은 이메일로 가입이 들어온 극히 드문 경쟁 상태(users.email
      // UNIQUE 제약 위반) — 다시 조회해 이미 생긴 계정으로 연결 흐름을
      // 이어간다.
      const retry = await sql<Pick<UserRow, 'id'>>`SELECT id FROM users WHERE email = ${email}`
      if (!retry.rows[0]) throw err
      const rawLinkToken = await issueNaverLinkToken(profile.id, email)
      redirectToLinkConfirmation(res, rawLinkToken)
      return
    }

    await sql`
      INSERT INTO user_identities (user_id, provider, provider_user_id, email)
      VALUES (${newUser.id}, 'naver', ${profile.id}, ${email})
      ON CONFLICT (provider, provider_user_id) DO NOTHING
    `

    // 지시서(7번 "네이버 로그인에 성공했다는 이유만으로 이메일 인증
    // 완료 상태를 무조건 부여하지 않는다 / 검증 근거가 충분하지 않은
    // 경우 기존 Resend 이메일 인증 절차를 적용한다"): 신규 가입과
    // 똑같이 Resend 인증 메일을 보낸다 — email_verified는 그 메일의
    // 링크를 눌러야만 true가 된다(api/auth/signup.ts의 handleSignup과
    // 완전히 같은 정책).
    await issueAndSendVerificationToken(req, newUser.id, newUser.email)

    const token = signSession({ sub: newUser.id, email: newUser.email, tokenVersion: newUser.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedOAuthStateCookie()])
    res.setHeader('Location', '/')
    res.status(302).end()
  } catch (err) {
    if (err instanceof NaverOAuthConfigError) {
      redirectToLogin(res, 'naverError=not_configured')
      return
    }
    if (err instanceof NaverOAuthError) {
      console.error('[api/auth/login:naver-callback] naver oauth error', err.message)
      redirectToLogin(res, 'naverError=failed')
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:naver-callback] AUTH_SECRET is not configured')
      redirectToLogin(res, 'naverError=failed')
      return
    }
    console.error('[api/auth/login:naver-callback] unexpected error', err)
    redirectToLogin(res, 'naverError=failed')
  }
}

// 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화"): naverLinkToken
// 원문은 더 이상 요청 바디로 받지 않는다 — HttpOnly 쿠키에서만 읽는다
// (주소창에 노출된 값을 그대로 복사해 쓰는 경로 자체가 없다). 비밀번호
// 확인 전에는 토큰을 "소비"하지 않아(peekNaverLinkToken), 틀린
// 비밀번호를 입력해도 다시 시도할 수 있다. 실제 소비(1회성 보장)는
// claimNaverLinkTokenAndLink가 user_identities 연결과 한 트랜잭션으로
// 처리한다.
async function handleNaverLink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`naver-link:${ip}`, 10, 15 * 60 * 1000)) {
    res.status(429).json({ error: '너무 많은 시도가 있었어요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`naver-link:${ip}`)

  const { password } = (req.body ?? {}) as { password?: unknown }
  if (typeof password !== 'string') {
    res.status(400).json({ error: '비밀번호를 입력해주세요.' })
    return
  }

  const rawToken = readNaverLinkTokenCookie(req)
  if (!rawToken) {
    res.status(400).json({ error: '연결 요청이 만료됐어요. 네이버 로그인을 다시 시도해주세요.' })
    return
  }

  try {
    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const payload = await peekNaverLinkToken(rawToken)
    if (!payload) {
      res.setHeader('Set-Cookie', buildClearedNaverLinkTokenCookie())
      res.status(400).json({ error: '연결 요청이 만료됐거나 이미 사용됐어요. 네이버 로그인을 다시 시도해주세요.' })
      return
    }

    const result = await sql<UserRow>`
      SELECT id, email, password_hash, token_version, email_verified FROM users WHERE email = ${payload.email}
    `
    const user = result.rows[0]
    const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !valid) {
      // 비밀번호가 틀렸을 뿐이다 — 토큰은 아직 소비되지 않았으므로 쿠키를
      // 그대로 두어 다시 시도할 수 있게 한다.
      res.status(401).json({ error: INVALID_CREDENTIALS })
      return
    }

    await claimNaverLinkTokenAndLink(rawToken, async (claimedPayload, client) => {
      await client.sql`
        INSERT INTO user_identities (user_id, provider, provider_user_id, email)
        VALUES (${user.id}, 'naver', ${claimedPayload.providerUserId}, ${claimedPayload.email})
        ON CONFLICT (provider, provider_user_id) DO UPDATE SET last_login_at = now()
      `
    })

    const sessionToken = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(sessionToken), buildClearedNaverLinkTokenCookie()])
    res.status(200).json({ user: { id: user.id, email: user.email, emailVerified: user.email_verified } })
  } catch (err) {
    if (err instanceof NaverLinkTokenAlreadyUsedError) {
      // 비밀번호 확인 사이(peek~claim)에 다른 요청이 같은 토큰을 먼저
      // 소비한, 극히 드문 동시 요청 경쟁 상태 — 이미 사용됨으로 안내한다.
      res.setHeader('Set-Cookie', buildClearedNaverLinkTokenCookie())
      res.status(400).json({ error: '이미 처리된 연결 요청이에요. 네이버 로그인을 다시 시도해주세요.' })
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:naver-link] AUTH_SECRET is not configured')
      res.status(500).json({ error: '서버에 AUTH_SECRET이 설정되지 않았어요.' })
      return
    }
    console.error('[api/auth/login:naver-link] unexpected error', err)
    res.status(500).json({ error: '계정 연결 중 오류가 발생했어요.' })
  }
}

// 지시서(2번 "계정 연결 완료 또는 취소 시 임시 인증 정보 삭제"): 로그인
// 화면의 "취소하고 돌아가기"가 누르는 즉시 호출한다 — 쿠키만 지우는 게
// 아니라 DB의 미사용 토큰도 함께 지워, 취소한 연결 요청을 더는 쓸 수
// 없게 만든다. 로그인 전 상태에서 호출되므로 세션은 필요 없다.
async function handleNaverLinkCancel(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const rawToken = readNaverLinkTokenCookie(req)
  if (rawToken) {
    try {
      await deleteUnusedNaverLinkToken(rawToken)
    } catch (err) {
      console.error('[api/auth/login:naver-link-cancel] cleanup failed (non-fatal)', err)
    }
  }

  res.setHeader('Set-Cookie', buildClearedNaverLinkTokenCookie())
  res.status(200).json({ cancelled: true })
}

// 지시서(8번 "네이버 계정 연결 해제 ... 필요한 개인정보 삭제·토큰 철회
// 정책 반영"): access/refresh token은 애초에 저장하지 않으므로(지시서
// "불필요한 토큰 저장 금지") 철회할 토큰이 없다 — 이 핸들러가 지우는
// user_identities 행 하나가 유일하게 남아있던 네이버 연결 정보다. 계정
// 자체(이메일·대화·AI 키우기 등)는 전혀 건드리지 않는다.
async function handleNaverUnlink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  try {
    await ensureUserIdentitiesTable()
    await sql`DELETE FROM user_identities WHERE user_id = ${session.sub} AND provider = 'naver'`
    res.status(200).json({ unlinked: true })
  } catch (err) {
    console.error('[api/auth/login:naver-unlink] unexpected error', err)
    res.status(500).json({ error: '연결 해제 중 오류가 발생했어요.' })
  }
}

// 지시서(누리AI 카카오 소셜 로그인 연동 3번 "카카오 OAuth 인증 및 콜백
// 처리"): handleNaverStart와 완전히 같은 구조 — 별도 쿠키(카카오 전용
// state)·별도 레이트리밋 키를 쓴다는 점만 다르다.
async function handleKakaoStart(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  if (!isKakaoLoginConfigured()) {
    // 지시서(4번 "환경변수가 누락된 경우 ... 카카오 로그인 기능만
    // 안전하게 비활성화한다"): 프런트가 이미 버튼을 숨기므로 평소엔
    // 이 경로에 올 일이 없지만, 직접 URL로 접근하는 경우를 대비한
    // 방어적 처리다.
    res.status(503).json({ error: '카카오 로그인을 사용할 수 없어요.' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`kakao-start:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`kakao-start:${ip}`)

  const state = randomBytes(24).toString('base64url')
  res.setHeader('Set-Cookie', buildKakaoOAuthStateCookie(state))
  res.setHeader('Location', buildKakaoAuthorizeUrl(state))
  res.status(302).end()
}

function redirectToLoginWithKakaoError(res: VercelResponse, query: string) {
  res.setHeader('Set-Cookie', buildClearedKakaoOAuthStateCookie())
  res.setHeader('Location', `/login?${query}`)
  res.status(302).end()
}

// 지시서(PR #180/#181에서 검증된 네이버 쪽 설계를 그대로 따름 — "URL
// 주소창 토큰 노출 방지"): 연결 확인이 필요할 때만 쓰는 변형. 토큰
// 원문을 쿼리 문자열에 싣지 않고 HttpOnly 쿠키로만 전달한다. 쿼리는
// 토큰이 없다는 뜻의 플래그(`kakaoLink=1`)뿐이다.
function redirectToKakaoLinkConfirmation(res: VercelResponse, rawLinkToken: string) {
  res.setHeader('Set-Cookie', [buildClearedKakaoOAuthStateCookie(), buildKakaoLinkTokenCookie(rawLinkToken)])
  res.setHeader('Location', '/login?kakaoLink=1')
  res.status(302).end()
}

// 지시서(3번 "카카오 OAuth 인증 및 콜백 처리"): handleNaverCallback과
// 완전히 같은 3갈래 분기(기존 연결된 계정 / 이메일이 같은 기존 이메일
// 계정 / 완전 신규 계정)를 그대로 따른다 — 코드/데이터 구조는 전혀
// 공유하지 않지만(지시서 "기존 정상 작동 코드를 보호") 정책은 동일해야
// 하므로 의도적으로 같은 순서다.
async function handleKakaoCallback(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`kakao-callback:${ip}`, 30, 10 * 60 * 1000)) {
    redirectToLoginWithKakaoError(res, 'kakaoError=rate_limited')
    return
  }
  await recordHit(`kakao-callback:${ip}`)

  const query = req.query ?? {}
  const kakaoError = typeof query.error === 'string' ? query.error : undefined
  const code = typeof query.code === 'string' ? query.code : undefined
  const returnedState = typeof query.state === 'string' ? query.state : undefined
  const cookieState = readKakaoOAuthStateCookie(req)

  // 지시서("인증 취소 및 실패 시 한국어 안내"): 사용자가 카카오 동의
  // 화면에서 "취소"를 누르면 카카오가 error=access_denied와 함께
  // 돌려보낸다.
  if (kakaoError) {
    redirectToLoginWithKakaoError(res, 'kakaoError=cancelled')
    return
  }

  // 지시서("OAuth state 검증"): 쿠키가 없다(만료/다른 브라우저)거나
  // 값이 다르면 요청을 신뢰하지 않는다 — 네이버 콜백과 동일한
  // double-submit 검증.
  if (!returnedState || !cookieState || returnedState.length !== cookieState.length) {
    redirectToLoginWithKakaoError(res, 'kakaoError=invalid_state')
    return
  }
  const statesMatch = timingSafeEqual(Buffer.from(returnedState), Buffer.from(cookieState))
  if (!statesMatch) {
    redirectToLoginWithKakaoError(res, 'kakaoError=invalid_state')
    return
  }

  if (!code) {
    redirectToLoginWithKakaoError(res, 'kakaoError=invalid_request')
    return
  }

  try {
    const accessToken = await exchangeKakaoCodeForToken(code)
    const profile = await fetchKakaoProfile(accessToken)

    // 지시서(8번 "닉네임과 프로필 사진은 선택 동의이므로 미제공 시에도
    // 오류가 발생하지 않도록 처리"): fetchKakaoProfile은 애초에 닉네임/
    // 프로필 사진을 읽지도 않으므로 이 분기는 이메일에만 해당한다 —
    // 이메일이 없으면 계정을 만들 유일한 연락 수단이 없다는 뜻이라
    // 네이버와 동일하게 생성하지 않고 사용자에게 알린다.
    if (!profile.email) {
      redirectToLoginWithKakaoError(res, 'kakaoError=no_email')
      return
    }
    const email = profile.email

    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const identityResult = await sql<Pick<UserIdentityRow, 'id' | 'user_id'>>`
      SELECT id, user_id FROM user_identities WHERE provider = 'kakao' AND provider_user_id = ${profile.id}
    `
    const existingIdentity = identityResult.rows[0]

    if (existingIdentity) {
      // 지시서("기존 회원의 ... 중복 가입 방지, 안전한 계정 연동, 회원
      // 정보 및 AI 성장 데이터 보존"): 이미 연결된 계정이므로 그대로
      // 로그인만 시킨다 — users 행을 전혀 바꾸지 않으므로 기존 데이터는
      // 손대지 않는다.
      await sql`UPDATE user_identities SET last_login_at = now() WHERE id = ${existingIdentity.id}`

      const userResult = await sql<Pick<UserRow, 'id' | 'email' | 'token_version' | 'email_verified'>>`
        SELECT id, email, token_version, email_verified FROM users WHERE id = ${existingIdentity.user_id}
      `
      const user = userResult.rows[0]
      if (!user) {
        // 계정이 그 사이 삭제된 경우(회원탈퇴) — user_identities는 ON
        // DELETE CASCADE로 같이 지워지므로 이론상 거의 발생하지 않지만,
        // 방어적으로 처리한다.
        redirectToLoginWithKakaoError(res, 'kakaoError=failed')
        return
      }

      const token = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
      res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedKakaoOAuthStateCookie()])
      res.setHeader('Location', '/')
      res.status(302).end()
      return
    }

    const existingEmailUser = await sql<Pick<UserRow, 'id'>>`
      SELECT id FROM users WHERE email = ${email}
    `
    if (existingEmailUser.rows[0]) {
      // 지시서(6번 "기존 회원의 ... 안전한 계정 연동"): 이메일이 같다는
      // 이유만으로 자동 연결·병합하지 않는다 — 비밀번호 확인이 필요한
      // 연결 화면으로 보낸다.
      const rawLinkToken = await issueKakaoLinkToken(profile.id, email)
      redirectToKakaoLinkConfirmation(res, rawLinkToken)
      return
    }

    // 지시서("기존 회원의 중복 가입 방지"): 완전히 새 계정을 만든다.
    // 비밀번호는 사용자가 알 필요가 없는(카카오로만 로그인하는) 무작위
    // 값을 해시해 저장한다 — users.password_hash가 NOT NULL이라 컬럼
    // 자체를 비워둘 수 없고, 이 값을 추측해 이메일/비밀번호 로그인
    // 경로로 들어오는 것도 사실상 불가능하다(32바이트 난수).
    const randomPassword = randomBytes(32).toString('hex')
    const passwordHash = await bcrypt.hash(randomPassword, 10)

    const notYetVerified = false
    let newUser: Pick<UserRow, 'id' | 'email' | 'token_version'>
    try {
      const inserted = await sql<Pick<UserRow, 'id' | 'email' | 'token_version'>>`
        INSERT INTO users (email, password_hash, email_verified)
        VALUES (${email}, ${passwordHash}, ${notYetVerified})
        RETURNING id, email, token_version
      `
      newUser = inserted.rows[0]
    } catch (err) {
      // 동시에 같은 이메일로 가입이 들어온 극히 드문 경쟁 상태(users.email
      // UNIQUE 제약 위반) — 다시 조회해 이미 생긴 계정으로 연결 흐름을
      // 이어간다.
      const retry = await sql<Pick<UserRow, 'id'>>`SELECT id FROM users WHERE email = ${email}`
      if (!retry.rows[0]) throw err
      const rawLinkToken = await issueKakaoLinkToken(profile.id, email)
      redirectToKakaoLinkConfirmation(res, rawLinkToken)
      return
    }

    await sql`
      INSERT INTO user_identities (user_id, provider, provider_user_id, email)
      VALUES (${newUser.id}, 'kakao', ${profile.id}, ${email})
      ON CONFLICT (provider, provider_user_id) DO NOTHING
    `

    // 지시서(7번 "카카오 로그인에 성공했다는 이유만으로 이메일 인증
    // 완료 상태를 무조건 부여하지 않는다"는 네이버 쪽 정책과 동일한
    // 원칙을 그대로 적용): 신규 가입과 똑같이 Resend 인증 메일을
    // 보낸다 — email_verified는 그 메일의 링크를 눌러야만 true가 된다.
    await issueAndSendVerificationToken(req, newUser.id, newUser.email)

    const token = signSession({ sub: newUser.id, email: newUser.email, tokenVersion: newUser.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedKakaoOAuthStateCookie()])
    res.setHeader('Location', '/')
    res.status(302).end()
  } catch (err) {
    if (err instanceof KakaoOAuthConfigError) {
      redirectToLoginWithKakaoError(res, 'kakaoError=not_configured')
      return
    }
    if (err instanceof KakaoOAuthError) {
      console.error('[api/auth/login:kakao-callback] kakao oauth error', err.message)
      redirectToLoginWithKakaoError(res, 'kakaoError=failed')
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:kakao-callback] AUTH_SECRET is not configured')
      redirectToLoginWithKakaoError(res, 'kakaoError=failed')
      return
    }
    console.error('[api/auth/login:kakao-callback] unexpected error', err)
    redirectToLoginWithKakaoError(res, 'kakaoError=failed')
  }
}

// 지시서(7번 "인증정보 노출 방지"): kakaoLinkToken 원문은 요청 바디로
// 받지 않는다 — HttpOnly 쿠키에서만 읽는다. 비밀번호 확인 전에는
// 토큰을 "소비"하지 않아(peekKakaoLinkToken), 틀린 비밀번호를
// 입력해도 다시 시도할 수 있다. 실제 소비(1회성 보장)는
// claimKakaoLinkTokenAndLink가 user_identities 연결과 한 트랜잭션으로
// 처리한다.
async function handleKakaoLink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`kakao-link:${ip}`, 10, 15 * 60 * 1000)) {
    res.status(429).json({ error: '너무 많은 시도가 있었어요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`kakao-link:${ip}`)

  const { password } = (req.body ?? {}) as { password?: unknown }
  if (typeof password !== 'string') {
    res.status(400).json({ error: '비밀번호를 입력해주세요.' })
    return
  }

  const rawToken = readKakaoLinkTokenCookie(req)
  if (!rawToken) {
    res.status(400).json({ error: '연결 요청이 만료됐어요. 카카오 로그인을 다시 시도해주세요.' })
    return
  }

  try {
    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const payload = await peekKakaoLinkToken(rawToken)
    if (!payload) {
      res.setHeader('Set-Cookie', buildClearedKakaoLinkTokenCookie())
      res.status(400).json({ error: '연결 요청이 만료됐거나 이미 사용됐어요. 카카오 로그인을 다시 시도해주세요.' })
      return
    }

    const result = await sql<UserRow>`
      SELECT id, email, password_hash, token_version, email_verified FROM users WHERE email = ${payload.email}
    `
    const user = result.rows[0]
    const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !valid) {
      // 비밀번호가 틀렸을 뿐이다 — 토큰은 아직 소비되지 않았으므로 쿠키를
      // 그대로 두어 다시 시도할 수 있게 한다.
      res.status(401).json({ error: INVALID_CREDENTIALS })
      return
    }

    await claimKakaoLinkTokenAndLink(rawToken, async (claimedPayload, client) => {
      await client.sql`
        INSERT INTO user_identities (user_id, provider, provider_user_id, email)
        VALUES (${user.id}, 'kakao', ${claimedPayload.providerUserId}, ${claimedPayload.email})
        ON CONFLICT (provider, provider_user_id) DO UPDATE SET last_login_at = now()
      `
    })

    const sessionToken = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(sessionToken), buildClearedKakaoLinkTokenCookie()])
    res.status(200).json({ user: { id: user.id, email: user.email, emailVerified: user.email_verified } })
  } catch (err) {
    if (err instanceof KakaoLinkTokenAlreadyUsedError) {
      // 비밀번호 확인 사이(peek~claim)에 다른 요청이 같은 토큰을 먼저
      // 소비한, 극히 드문 동시 요청 경쟁 상태 — 이미 사용됨으로 안내한다.
      res.setHeader('Set-Cookie', buildClearedKakaoLinkTokenCookie())
      res.status(400).json({ error: '이미 처리된 연결 요청이에요. 카카오 로그인을 다시 시도해주세요.' })
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:kakao-link] AUTH_SECRET is not configured')
      res.status(500).json({ error: '서버에 AUTH_SECRET이 설정되지 않았어요.' })
      return
    }
    console.error('[api/auth/login:kakao-link] unexpected error', err)
    res.status(500).json({ error: '계정 연결 중 오류가 발생했어요.' })
  }
}

// 지시서("계정 연결 완료 또는 취소 시 임시 인증 정보 삭제"): 로그인
// 화면의 "취소하고 돌아가기"가 누르는 즉시 호출한다 — 쿠키만 지우는 게
// 아니라 DB의 미사용 토큰도 함께 지워, 취소한 연결 요청을 더는 쓸 수
// 없게 만든다. 로그인 전 상태에서 호출되므로 세션은 필요 없다.
async function handleKakaoLinkCancel(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const rawToken = readKakaoLinkTokenCookie(req)
  if (rawToken) {
    try {
      await deleteUnusedKakaoLinkToken(rawToken)
    } catch (err) {
      console.error('[api/auth/login:kakao-link-cancel] cleanup failed (non-fatal)', err)
    }
  }

  res.setHeader('Set-Cookie', buildClearedKakaoLinkTokenCookie())
  res.status(200).json({ cancelled: true })
}

// 지시서("카카오 계정 연결 해제"): access/refresh token은 애초에
// 저장하지 않으므로 철회할 토큰이 없다 — 이 핸들러가 지우는
// user_identities 행 하나가 유일하게 남아있던 카카오 연결 정보다.
// 계정 자체(이메일·대화·AI 키우기 등)는 전혀 건드리지 않는다.
async function handleKakaoUnlink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  try {
    await ensureUserIdentitiesTable()
    await sql`DELETE FROM user_identities WHERE user_id = ${session.sub} AND provider = 'kakao'`
    res.status(200).json({ unlinked: true })
  } catch (err) {
    console.error('[api/auth/login:kakao-unlink] unexpected error', err)
    res.status(500).json({ error: '연결 해제 중 오류가 발생했어요.' })
  }
}

// 지시서(누리AI 구글 소셜 로그인 연동 3번 "Google OAuth 2.0 인증 및
// 콜백 기능"): handleNaverStart/handleKakaoStart와 완전히 같은 구조 —
// 별도 쿠키(구글 전용 state)·별도 레이트리밋 키를 쓴다는 점만 다르다.
async function handleGoogleStart(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  if (!isGoogleLoginConfigured()) {
    res.status(503).json({ error: '구글 로그인을 사용할 수 없어요.' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`google-start:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`google-start:${ip}`)

  const state = randomBytes(24).toString('base64url')
  res.setHeader('Set-Cookie', buildGoogleOAuthStateCookie(state))
  res.setHeader('Location', buildGoogleAuthorizeUrl(state))
  res.status(302).end()
}

function redirectToLoginWithGoogleError(res: VercelResponse, query: string) {
  res.setHeader('Set-Cookie', buildClearedGoogleOAuthStateCookie())
  res.setHeader('Location', `/login?${query}`)
  res.status(302).end()
}

function redirectToGoogleLinkConfirmation(res: VercelResponse, rawLinkToken: string) {
  res.setHeader('Set-Cookie', [buildClearedGoogleOAuthStateCookie(), buildGoogleLinkTokenCookie(rawLinkToken)])
  res.setHeader('Location', '/login?googleLink=1')
  res.status(302).end()
}

// 지시서(3번 "Google OAuth 2.0 인증 및 콜백 기능", 7번 "ID 토큰
// 검증"): handleNaverCallback/handleKakaoCallback과 완전히 같은 3갈래
// 분기(기존 연결된 계정 / 이메일이 같은 기존 이메일 계정 / 완전 신규
// 계정)를 그대로 따른다. 다만 프로필을 별도 엔드포인트로 가져오지
// 않고, exchangeGoogleCodeForToken이 함께 돌려준 id_token을
// verifyGoogleIdToken으로 검증해 식별자(sub)와 이메일을 얻는다.
async function handleGoogleCallback(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`google-callback:${ip}`, 30, 10 * 60 * 1000)) {
    redirectToLoginWithGoogleError(res, 'googleError=rate_limited')
    return
  }
  await recordHit(`google-callback:${ip}`)

  const query = req.query ?? {}
  const googleError = typeof query.error === 'string' ? query.error : undefined
  const code = typeof query.code === 'string' ? query.code : undefined
  const returnedState = typeof query.state === 'string' ? query.state : undefined
  const cookieState = readGoogleOAuthStateCookie(req)

  if (googleError) {
    redirectToLoginWithGoogleError(res, 'googleError=cancelled')
    return
  }

  if (!returnedState || !cookieState || returnedState.length !== cookieState.length) {
    redirectToLoginWithGoogleError(res, 'googleError=invalid_state')
    return
  }
  const statesMatch = timingSafeEqual(Buffer.from(returnedState), Buffer.from(cookieState))
  if (!statesMatch) {
    redirectToLoginWithGoogleError(res, 'googleError=invalid_state')
    return
  }

  if (!code) {
    redirectToLoginWithGoogleError(res, 'googleError=invalid_request')
    return
  }

  try {
    const tokens = await exchangeGoogleCodeForToken(code)
    const profile = await verifyGoogleIdToken(tokens.idToken)

    // 지시서("기존 회원의 중복 가입 방지"): 구글 계정에 이메일이 없는
    // 경우는 실질적으로 없지만(구글은 항상 이메일을 발급), 구글이
    // 이메일 소유를 자체 검증하지 못한 경우(email_verified=false)는
    // verifyGoogleIdToken이 email을 null로 돌려준다 — 그 경우 계정을
    // 만들 신뢰할 수 있는 연락 수단이 없다는 뜻이라 네이버·카카오와
    // 동일하게 생성하지 않고 사용자에게 알린다.
    if (!profile.email) {
      redirectToLoginWithGoogleError(res, 'googleError=no_email')
      return
    }
    const email = profile.email

    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const identityResult = await sql<Pick<UserIdentityRow, 'id' | 'user_id'>>`
      SELECT id, user_id FROM user_identities WHERE provider = 'google' AND provider_user_id = ${profile.id}
    `
    const existingIdentity = identityResult.rows[0]

    if (existingIdentity) {
      await sql`UPDATE user_identities SET last_login_at = now() WHERE id = ${existingIdentity.id}`

      const userResult = await sql<Pick<UserRow, 'id' | 'email' | 'token_version' | 'email_verified'>>`
        SELECT id, email, token_version, email_verified FROM users WHERE id = ${existingIdentity.user_id}
      `
      const user = userResult.rows[0]
      if (!user) {
        redirectToLoginWithGoogleError(res, 'googleError=failed')
        return
      }

      const token = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
      res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedGoogleOAuthStateCookie()])
      res.setHeader('Location', '/')
      res.status(302).end()
      return
    }

    const existingEmailUser = await sql<Pick<UserRow, 'id'>>`
      SELECT id FROM users WHERE email = ${email}
    `
    if (existingEmailUser.rows[0]) {
      const rawLinkToken = await issueGoogleLinkToken(profile.id, email)
      redirectToGoogleLinkConfirmation(res, rawLinkToken)
      return
    }

    const randomPassword = randomBytes(32).toString('hex')
    const passwordHash = await bcrypt.hash(randomPassword, 10)

    const notYetVerified = false
    let newUser: Pick<UserRow, 'id' | 'email' | 'token_version'>
    try {
      const inserted = await sql<Pick<UserRow, 'id' | 'email' | 'token_version'>>`
        INSERT INTO users (email, password_hash, email_verified)
        VALUES (${email}, ${passwordHash}, ${notYetVerified})
        RETURNING id, email, token_version
      `
      newUser = inserted.rows[0]
    } catch (err) {
      const retry = await sql<Pick<UserRow, 'id'>>`SELECT id FROM users WHERE email = ${email}`
      if (!retry.rows[0]) throw err
      const rawLinkToken = await issueGoogleLinkToken(profile.id, email)
      redirectToGoogleLinkConfirmation(res, rawLinkToken)
      return
    }

    await sql`
      INSERT INTO user_identities (user_id, provider, provider_user_id, email)
      VALUES (${newUser.id}, 'google', ${profile.id}, ${email})
      ON CONFLICT (provider, provider_user_id) DO NOTHING
    `

    // 지시서(구글 로그인에 성공했다는 이유만으로 이메일 인증 완료 상태를
    // 무조건 부여하지 않는다는 네이버·카카오와 동일한 원칙): 신규
    // 가입과 똑같이 Resend 인증 메일을 보낸다.
    await issueAndSendVerificationToken(req, newUser.id, newUser.email)

    const token = signSession({ sub: newUser.id, email: newUser.email, tokenVersion: newUser.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(token), buildClearedGoogleOAuthStateCookie()])
    res.setHeader('Location', '/')
    res.status(302).end()
  } catch (err) {
    if (err instanceof GoogleOAuthConfigError) {
      redirectToLoginWithGoogleError(res, 'googleError=not_configured')
      return
    }
    if (err instanceof GoogleOAuthError) {
      console.error('[api/auth/login:google-callback] google oauth error', err.message)
      redirectToLoginWithGoogleError(res, 'googleError=failed')
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:google-callback] AUTH_SECRET is not configured')
      redirectToLoginWithGoogleError(res, 'googleError=failed')
      return
    }
    console.error('[api/auth/login:google-callback] unexpected error', err)
    redirectToLoginWithGoogleError(res, 'googleError=failed')
  }
}

// 지시서(7번 "인증정보 노출 방지"): googleLinkToken 원문은 요청 바디로
// 받지 않는다 — HttpOnly 쿠키에서만 읽는다. 비밀번호 확인 전에는 토큰을
// "소비"하지 않아(peekGoogleLinkToken), 틀린 비밀번호를 입력해도 다시
// 시도할 수 있다. 실제 소비(1회성 보장)는 claimGoogleLinkTokenAndLink가
// user_identities 연결과 한 트랜잭션으로 처리한다.
async function handleGoogleLink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`google-link:${ip}`, 10, 15 * 60 * 1000)) {
    res.status(429).json({ error: '너무 많은 시도가 있었어요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`google-link:${ip}`)

  const { password } = (req.body ?? {}) as { password?: unknown }
  if (typeof password !== 'string') {
    res.status(400).json({ error: '비밀번호를 입력해주세요.' })
    return
  }

  const rawToken = readGoogleLinkTokenCookie(req)
  if (!rawToken) {
    res.status(400).json({ error: '연결 요청이 만료됐어요. 구글 로그인을 다시 시도해주세요.' })
    return
  }

  try {
    await ensureUsersTable()
    await ensureUserIdentitiesTable()

    const payload = await peekGoogleLinkToken(rawToken)
    if (!payload) {
      res.setHeader('Set-Cookie', buildClearedGoogleLinkTokenCookie())
      res.status(400).json({ error: '연결 요청이 만료됐거나 이미 사용됐어요. 구글 로그인을 다시 시도해주세요.' })
      return
    }

    const result = await sql<UserRow>`
      SELECT id, email, password_hash, token_version, email_verified FROM users WHERE email = ${payload.email}
    `
    const user = result.rows[0]
    const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
    if (!user || !valid) {
      res.status(401).json({ error: INVALID_CREDENTIALS })
      return
    }

    await claimGoogleLinkTokenAndLink(rawToken, async (claimedPayload, client) => {
      await client.sql`
        INSERT INTO user_identities (user_id, provider, provider_user_id, email)
        VALUES (${user.id}, 'google', ${claimedPayload.providerUserId}, ${claimedPayload.email})
        ON CONFLICT (provider, provider_user_id) DO UPDATE SET last_login_at = now()
      `
    })

    const sessionToken = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
    res.setHeader('Set-Cookie', [buildSessionCookie(sessionToken), buildClearedGoogleLinkTokenCookie()])
    res.status(200).json({ user: { id: user.id, email: user.email, emailVerified: user.email_verified } })
  } catch (err) {
    if (err instanceof GoogleLinkTokenAlreadyUsedError) {
      res.setHeader('Set-Cookie', buildClearedGoogleLinkTokenCookie())
      res.status(400).json({ error: '이미 처리된 연결 요청이에요. 구글 로그인을 다시 시도해주세요.' })
      return
    }
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/login:google-link] AUTH_SECRET is not configured')
      res.status(500).json({ error: '서버에 AUTH_SECRET이 설정되지 않았어요.' })
      return
    }
    console.error('[api/auth/login:google-link] unexpected error', err)
    res.status(500).json({ error: '계정 연결 중 오류가 발생했어요.' })
  }
}

async function handleGoogleLinkCancel(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const rawToken = readGoogleLinkTokenCookie(req)
  if (rawToken) {
    try {
      await deleteUnusedGoogleLinkToken(rawToken)
    } catch (err) {
      console.error('[api/auth/login:google-link-cancel] cleanup failed (non-fatal)', err)
    }
  }

  res.setHeader('Set-Cookie', buildClearedGoogleLinkTokenCookie())
  res.status(200).json({ cancelled: true })
}

// 지시서("구글 계정 연결 해제"): access/refresh/id token은 애초에
// 저장하지 않으므로 철회할 토큰이 없다 — 이 핸들러가 지우는
// user_identities 행 하나가 유일하게 남아있던 구글 연결 정보다. 계정
// 자체(이메일·대화·AI 키우기 등)는 전혀 건드리지 않는다.
async function handleGoogleUnlink(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  try {
    await ensureUserIdentitiesTable()
    await sql`DELETE FROM user_identities WHERE user_id = ${session.sub} AND provider = 'google'`
    res.status(200).json({ unlinked: true })
  } catch (err) {
    console.error('[api/auth/login:google-unlink] unexpected error', err)
    res.status(500).json({ error: '연결 해제 중 오류가 발생했어요.' })
  }
}
