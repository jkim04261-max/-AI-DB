// 지시서(누리AI 구글 소셜 로그인 연동 3번 "Google OAuth 2.0 인증 및
// 콜백 기능"): api/_lib/naverOAuth.ts·api/_lib/kakaoOAuth.ts와 완전히
// 같은 방식(별도 SDK 없이 REST 호출 직접 fetch)으로 구글 공식 OAuth
// 2.0 API를 호출한다.
const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
// 지시서(7번 "ID 토큰 검증"): 구글이 발급한 id_token(JWT)의 서명·만료·
// 발급자를 우리 서버가 직접 JWT 라이브러리로 검증하는 대신, 구글이
// 공개한 tokeninfo 엔드포인트에 그대로 넘겨 구글 서버가 검증하도록
// 한다 — 응답이 200이면 서명·만료가 유효하다는 뜻이고, 추가로
// aud(발급 대상 client_id)가 우리 client_id와 일치하는지까지 직접
// 확인해 "다른 앱용으로 발급된 id_token을 그대로 재사용하는" 위조를
// 막는다.
const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo'
const REQUEST_TIMEOUT_MS = 10_000

export class GoogleOAuthConfigError extends Error {
  constructor() {
    super('GOOGLE_OAUTH_NOT_CONFIGURED')
    this.name = 'GoogleOAuthConfigError'
  }
}

export class GoogleOAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GoogleOAuthError'
  }
}

interface GoogleOAuthConfig {
  clientId: string
  // 지시서("필요한 Vercel 환경변수 이름을 정확히 안내"): 구글은
  // client_secret이 항상 필요하다(네이버와 동일, 카카오와 달리 선택이
  // 아니다) — Google Cloud Console의 OAuth 클라이언트(웹 애플리케이션)는
  // 발급 시점에 client_secret을 함께 내려주며 토큰 교환에 반드시 필요하다.
  clientSecret: string
  callbackUrl: string
}

export function getGoogleOAuthConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const callbackUrl = process.env.GOOGLE_CALLBACK_URL
  if (!clientId || !clientSecret || !callbackUrl) return null
  return { clientId, clientSecret, callbackUrl }
}

export function isGoogleLoginConfigured(): boolean {
  return getGoogleOAuthConfig() !== null
}

// 지시서("필요한 최소한의 개인정보만 요청"): 이 서비스가 실제로 쓰는
// 값은 구글 고유 식별자(sub)와 이메일뿐이므로, scope는 로그인에 꼭
// 필요한 openid(ID 토큰 발급)와 email만 요청한다 — profile(이름·
// 프로필 사진)은 요청하지 않는다(네이버·카카오와 같은 원칙).
const GOOGLE_SCOPE = 'openid email'

export function buildGoogleAuthorizeUrl(state: string): string {
  const config = getGoogleOAuthConfig()
  if (!config) throw new GoogleOAuthConfigError()

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    scope: GOOGLE_SCOPE,
    state,
  })
  return `${GOOGLE_AUTHORIZE_URL}?${params.toString()}`
}

interface GoogleTokenResponse {
  access_token?: string
  id_token?: string
  error?: string
  error_description?: string
}

export interface GoogleTokens {
  accessToken: string
  idToken: string
}

// 지시서("서버에서 Access Token 교환" / "인증 코드 재사용 방지"): 구글
// Authorization Code도 1회성이라(이미 쓰인 code 재전송 시 구글이 스스로
// 거부) 네이버·카카오와 같은 이유로 별도 재사용 방지 로직이 필요 없다.
export async function exchangeGoogleCodeForToken(code: string): Promise<GoogleTokens> {
  const config = getGoogleOAuthConfig()
  if (!config) throw new GoogleOAuthConfigError()

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.callbackUrl,
    code,
  })

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal,
    })
  } catch (err) {
    throw new GoogleOAuthError(err instanceof Error ? err.message : 'GOOGLE_TOKEN_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  // 지시서("Access Token 및 Refresh Token 로그 출력 금지"): 응답 바디에는
  // client_secret이 없으니(요청 쪽에만 있었다) 상태 코드만 남겨도 비밀값이
  // 노출되지 않는다 — 그래도 일부러 바디는 남기지 않는다.
  if (!res.ok) {
    console.error(`[googleOAuth] token exchange failed — HTTP ${res.status}`)
    throw new GoogleOAuthError(`GOOGLE_TOKEN_HTTP_${res.status}`)
  }

  const data = (await res.json().catch(() => ({}))) as GoogleTokenResponse
  if (!data.access_token || !data.id_token) {
    console.error(`[googleOAuth] token exchange response missing token — error=${data.error ?? 'unknown'}`)
    throw new GoogleOAuthError('GOOGLE_TOKEN_MISSING_TOKEN')
  }
  return { accessToken: data.access_token, idToken: data.id_token }
}

export interface GoogleProfile {
  id: string
  email: string | null
}

interface GoogleTokenInfoResponse {
  aud?: string
  sub?: string
  email?: string
  email_verified?: string | boolean
  error?: string
  error_description?: string
}

// 지시서("ID 토큰 검증" / "구글 고유 사용자 식별자 확인" / "이메일 정보
// 확인"): id_token을 구글 tokeninfo 엔드포인트에 넘겨 서명·만료를 구글이
// 직접 검증하게 하고, 응답의 aud(발급 대상 client_id)가 우리
// client_id와 일치하는지까지 추가로 확인한다 — 둘 중 하나라도 실패하면
// 위조되었거나 다른 앱용으로 발급된 토큰으로 간주해 거부한다. sub(구글
// 고유 식별자, 영구 불변)를 user_identities.provider_user_id로 쓴다.
// email_verified가 "false"인 경우(구글이 자체적으로 이메일 소유를
// 확인하지 못한 경우) 이메일을 신뢰하지 않고 null로 취급한다 — 이미
// 가입된 이메일 계정과 함부로 자동 연결되는 것을 막기 위해서다.
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleProfile> {
  const config = getGoogleOAuthConfig()
  if (!config) throw new GoogleOAuthConfigError()

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${GOOGLE_TOKENINFO_URL}?id_token=${encodeURIComponent(idToken)}`, {
      method: 'GET',
      signal: controller.signal,
    })
  } catch (err) {
    throw new GoogleOAuthError(err instanceof Error ? err.message : 'GOOGLE_TOKENINFO_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    console.error(`[googleOAuth] id token verification failed — HTTP ${res.status}`)
    throw new GoogleOAuthError('GOOGLE_ID_TOKEN_INVALID')
  }

  const data = (await res.json().catch(() => ({}))) as GoogleTokenInfoResponse
  if (!data.sub) {
    console.error('[googleOAuth] tokeninfo response missing sub')
    throw new GoogleOAuthError('GOOGLE_ID_TOKEN_MISSING_SUB')
  }
  if (data.aud !== config.clientId) {
    console.error('[googleOAuth] id token audience mismatch')
    throw new GoogleOAuthError('GOOGLE_ID_TOKEN_AUDIENCE_MISMATCH')
  }

  const emailVerified = data.email_verified === true || data.email_verified === 'true'
  const rawEmail = data.email
  const email = emailVerified && typeof rawEmail === 'string' && rawEmail.trim()
    ? rawEmail.trim().toLowerCase()
    : null
  return { id: data.sub, email }
}
