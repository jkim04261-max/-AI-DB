import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { ensureUsersTable, sql } from './db'

export const SESSION_COOKIE = 'session'
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 days

export interface SessionPayload {
  sub: number
  email: string
  tokenVersion: number
}

// getSessionUser's return type: the signed-cookie payload plus the
// account's *current* email_verified flag (looked up fresh from the DB on
// every call, like token_version already was — never baked into the
// signed cookie itself, so a user who finishes verification is unblocked
// immediately without needing a new cookie).
export interface AuthenticatedUser extends SessionPayload {
  emailVerified: boolean
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret) {
    throw new Error('AUTH_SECRET_MISSING')
  }
  return secret
}

function sign(data: string): string {
  return createHmac('sha256', getAuthSecret()).update(data).digest('base64url')
}

// A small self-contained session token (HMAC-signed JSON), so this never
// depends on how the serverless bundler treats a third-party JWT library's
// module format.
export function signSession(payload: SessionPayload): string {
  const body = { ...payload, exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000 }
  const data = Buffer.from(JSON.stringify(body)).toString('base64url')
  return `${data}.${sign(data)}`
}

export function verifySession(token: string): SessionPayload | null {
  const [data, signature] = token.split('.')
  if (!data || !signature) return null

  let expectedSignature: string
  try {
    expectedSignature = sign(data)
  } catch {
    return null
  }

  const sigBuf = Buffer.from(signature)
  const expectedBuf = Buffer.from(expectedSignature)
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null
  }

  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >
    if (
      typeof payload.sub !== 'number' ||
      typeof payload.email !== 'string' ||
      typeof payload.tokenVersion !== 'number' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null
    }
    return { sub: payload.sub, email: payload.email, tokenVersion: payload.tokenVersion }
  } catch {
    return null
  }
}

// Hand-rolled instead of using the `cookie` package: `cookie` v2 ships ESM-only
// (no CJS export), and api/package.json forces this directory to bundle as
// CommonJS (see that file for why) — requiring an ESM-only package there
// crashes with ERR_REQUIRE_ESM.
function parseCookieHeader(header: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    const key = pair.slice(0, eq).trim()
    if (!key || key in result) continue
    const value = pair.slice(eq + 1).trim()
    try {
      result[key] = decodeURIComponent(value)
    } catch {
      result[key] = value
    }
  }
  return result
}

function buildSetCookie(name: string, value: string, maxAge: number): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ')
}

export function readSessionCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[SESSION_COOKIE]
}

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 5번
// "암호학적으로 안전한 무작위 state 생성 / state의 세션 연결, 유효기간
// 설정 및 일회성 사용 / CSRF 공격 방지"): state 자체를 DB에 저장하지
// 않고(네이버로 리다이렉트하는 시점엔 아직 로그인 전이라 세션이 없음),
// "double-submit cookie" 방식으로 검증한다 — 서버가 만든 state를 ①
// 네이버로 보내는 쿼리 파라미터와 ②이 짧은 수명의 HttpOnly 쿠키에
// 동시에 담아두고, 콜백이 돌아오면 그 둘이 똑같은지만 비교한다. 쿠키는
// 10분 뒤 자동 만료되고(유효기간), 콜백에서 쓰자마자 즉시 지워
// 버리므로(일회성 사용) 재전송 공격도 막는다.
export const OAUTH_STATE_COOKIE = 'naver_oauth_state'
const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60 // 10 minutes

export function readOAuthStateCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[OAUTH_STATE_COOKIE]
}

export function buildOAuthStateCookie(state: string): string {
  return buildSetCookie(OAUTH_STATE_COOKIE, state, OAUTH_STATE_MAX_AGE_SECONDS)
}

export function buildClearedOAuthStateCookie(): string {
  return buildSetCookie(OAUTH_STATE_COOKIE, '', 0)
}

// 지시서(누리AI 카카오 소셜 로그인 연동 7번 "OAuth state 검증"): 네이버
// state 쿠키와 완전히 같은 double-submit 패턴이지만 별도 쿠키명을
// 쓴다 — 네이버 로그인(다른 탭)과 카카오 로그인이 동시에 진행 중이어도
// 서로의 state 쿠키를 덮어쓰지 않게 하기 위해서다.
export const KAKAO_OAUTH_STATE_COOKIE = 'kakao_oauth_state'

export function readKakaoOAuthStateCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[KAKAO_OAUTH_STATE_COOKIE]
}

export function buildKakaoOAuthStateCookie(state: string): string {
  return buildSetCookie(KAKAO_OAUTH_STATE_COOKIE, state, OAUTH_STATE_MAX_AGE_SECONDS)
}

export function buildClearedKakaoOAuthStateCookie(): string {
  return buildSetCookie(KAKAO_OAUTH_STATE_COOKIE, '', 0)
}

// 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화" 2번 "URL 주소창
// 토큰 노출 방지"): 이메일이 같은 기존 계정을 발견했을 때 발급하는
// 연결 확인용 원문 토큰을 더 이상 /login?naverLinkToken=... 쿼리로
// 내려보내지 않고, OAuth state 쿠키와 똑같은 HttpOnly/Secure/
// SameSite=Lax/10분짜리 쿠키에 담아 전달한다 — 주소창·방문 기록·
// Referrer·서버 접근 로그 어디에도 원문 토큰이 남지 않는다. 쿠키는
// HttpOnly라 페이지 JS(및 XSS)가 읽을 수 없고, 연결을 완료하려면
// 그 계정의 실제 비밀번호까지 함께 와야 하므로(handleNaverLink) 쿠키
// 하나만으로는(CSRF로 자동 전송되더라도) 연결이 끝나지 않는다 —
// "세션 바인딩"은 비밀번호 확인이, "CSRF 방어"는 이 비밀번호 확인
// 요건 자체가 맡는다.
export const NAVER_LINK_TOKEN_COOKIE = 'naver_link_token'
const NAVER_LINK_TOKEN_MAX_AGE_SECONDS = 10 * 60 // 10 minutes — DB 쪽 토큰 유효기간과 동일

export function readNaverLinkTokenCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[NAVER_LINK_TOKEN_COOKIE]
}

export function buildNaverLinkTokenCookie(token: string): string {
  return buildSetCookie(NAVER_LINK_TOKEN_COOKIE, token, NAVER_LINK_TOKEN_MAX_AGE_SECONDS)
}

export function buildClearedNaverLinkTokenCookie(): string {
  return buildSetCookie(NAVER_LINK_TOKEN_COOKIE, '', 0)
}

// 지시서(누리AI 카카오 소셜 로그인 연동 7번 "인증정보 노출 방지"): 네이버
// 연결 토큰 쿠키와 완전히 같은 설계·이유(위 주석 참고)지만, 두 소셜
// 로그인 플로우가 동시에 진행될 수도 있으므로(예: 다른 탭) 별도
// 쿠키명을 쓴다 — 하나의 쿠키를 공유하면 서로의 연결 확인 절차를
// 덮어쓸 수 있다.
export const KAKAO_LINK_TOKEN_COOKIE = 'kakao_link_token'
const KAKAO_LINK_TOKEN_MAX_AGE_SECONDS = 10 * 60 // 10 minutes — DB 쪽 토큰 유효기간과 동일

export function readKakaoLinkTokenCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[KAKAO_LINK_TOKEN_COOKIE]
}

export function buildKakaoLinkTokenCookie(token: string): string {
  return buildSetCookie(KAKAO_LINK_TOKEN_COOKIE, token, KAKAO_LINK_TOKEN_MAX_AGE_SECONDS)
}

export function buildClearedKakaoLinkTokenCookie(): string {
  return buildSetCookie(KAKAO_LINK_TOKEN_COOKIE, '', 0)
}

// 지시서(누리AI 구글 소셜 로그인 연동 7번 "OAuth state 검증"/"쿠키
// 설정"): 네이버·카카오 state 쿠키와 완전히 같은 double-submit
// 패턴이지만 별도 쿠키명을 쓴다 — 세 소셜 로그인이 동시에(다른 탭)
// 진행 중이어도 서로의 state 쿠키를 덮어쓰지 않게 하기 위해서다.
export const GOOGLE_OAUTH_STATE_COOKIE = 'google_oauth_state'

export function readGoogleOAuthStateCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[GOOGLE_OAUTH_STATE_COOKIE]
}

export function buildGoogleOAuthStateCookie(state: string): string {
  return buildSetCookie(GOOGLE_OAUTH_STATE_COOKIE, state, OAUTH_STATE_MAX_AGE_SECONDS)
}

export function buildClearedGoogleOAuthStateCookie(): string {
  return buildSetCookie(GOOGLE_OAUTH_STATE_COOKIE, '', 0)
}

// 지시서(누리AI 구글 소셜 로그인 연동 7번 "인증정보 노출 방지"): 네이버·
// 카카오 연결 토큰 쿠키와 완전히 같은 설계·이유(위 주석 참고)지만 별도
// 쿠키명을 쓴다.
export const GOOGLE_LINK_TOKEN_COOKIE = 'google_link_token'
const GOOGLE_LINK_TOKEN_MAX_AGE_SECONDS = 10 * 60 // 10 minutes — DB 쪽 토큰 유효기간과 동일

export function readGoogleLinkTokenCookie(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  return parseCookieHeader(header)[GOOGLE_LINK_TOKEN_COOKIE]
}

export function buildGoogleLinkTokenCookie(token: string): string {
  return buildSetCookie(GOOGLE_LINK_TOKEN_COOKIE, token, GOOGLE_LINK_TOKEN_MAX_AGE_SECONDS)
}

export function buildClearedGoogleLinkTokenCookie(): string {
  return buildSetCookie(GOOGLE_LINK_TOKEN_COOKIE, '', 0)
}

// Beyond the signature/expiry check in verifySession, this also confirms
// the cookie's tokenVersion still matches the user's *current* token_version
// in the DB. api/auth/reset-password.ts bumps that column on every
// successful reset, so every cookie signed before the reset — on any
// device — fails this check from that moment on, even though its signature
// and expiry are still otherwise valid. This is the only invalidation path:
// sessions are stateless (never stored server-side), so there is no session
// row to delete.
export async function getSessionUser(req: IncomingMessage): Promise<AuthenticatedUser | null> {
  const token = readSessionCookie(req)
  if (!token) return null

  const payload = verifySession(token)
  if (!payload) return null

  await ensureUsersTable()
  const result = await sql<{ token_version: number; email_verified: boolean }>`
    SELECT token_version, email_verified FROM users WHERE id = ${payload.sub}
  `
  const row = result.rows[0]
  if (row === undefined || row.token_version !== payload.tokenVersion) {
    return null
  }

  return { ...payload, emailVerified: row.email_verified }
}

// 지시서(PR #178 후속 "이메일 인증 보안 강화" 2~5번): 이메일 소유권
// 인증 전 계정은 로그인(세션 발급) 자체는 막지 않지만(기존 흐름 보호),
// AI 대화·AI 키우기·첨부파일 등 실제 서비스 이용은 서버에서 차단해야
// 한다. 각 보호 대상 API 핸들러가 getSessionUser로 세션을 확인한 바로
// 뒤에 이 함수를 호출해 공통된 403 응답을 내려준다.
export function requireVerifiedEmail(user: AuthenticatedUser, res: { status: (code: number) => { json: (body: unknown) => void } }): boolean {
  if (user.emailVerified) return true
  res.status(403).json({
    error: '이메일 인증을 완료해야 이용할 수 있어요. 마이페이지에서 인증 메일을 다시 받을 수 있어요.',
    code: 'EMAIL_NOT_VERIFIED',
  })
  return false
}

export function buildSessionCookie(token: string): string {
  return buildSetCookie(SESSION_COOKIE, token, SESSION_MAX_AGE_SECONDS)
}

export function buildClearedSessionCookie(): string {
  return buildSetCookie(SESSION_COOKIE, '', 0)
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}
