// 지시서(누리AI 카카오 소셜 로그인 연동 3번 "카카오 OAuth 인증 및
// 콜백 처리"): api/_lib/naverOAuth.ts와 완전히 같은 방식(별도 SDK 없이
// REST 호출 직접 fetch)으로 카카오 공식 OAuth 2.0 API를 호출한다.
const KAKAO_AUTHORIZE_URL = 'https://kauth.kakao.com/oauth/authorize'
const KAKAO_TOKEN_URL = 'https://kauth.kakao.com/oauth/token'
const KAKAO_PROFILE_URL = 'https://kapi.kakao.com/v2/user/me'
const REQUEST_TIMEOUT_MS = 10_000

export class KakaoOAuthConfigError extends Error {
  constructor() {
    super('KAKAO_OAUTH_NOT_CONFIGURED')
    this.name = 'KakaoOAuthConfigError'
  }
}

export class KakaoOAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KakaoOAuthError'
  }
}

interface KakaoOAuthConfig {
  clientId: string
  // 지시서(4번 "필요한 Vercel 환경변수 이름과 Redirect URI를 정확히
  // 안내"): 카카오 개발자센터에서 "Client Secret"은 선택 활성화 항목
  // (네이버와 달리 필수가 아니다)이라 clientSecret만 비어 있어도
  // "설정 안 됨"으로 보지 않는다 — client_id/callback_url 둘만 있으면
  // 동작한다. 활성화해 둔 경우에만 토큰 교환 요청에 실어 보낸다.
  clientSecret: string | null
  callbackUrl: string
}

export function getKakaoOAuthConfig(): KakaoOAuthConfig | null {
  const clientId = process.env.KAKAO_CLIENT_ID
  const callbackUrl = process.env.KAKAO_CALLBACK_URL
  if (!clientId || !callbackUrl) return null
  const clientSecret = process.env.KAKAO_CLIENT_SECRET || null
  return { clientId, clientSecret, callbackUrl }
}

export function isKakaoLoginConfigured(): boolean {
  return getKakaoOAuthConfig() !== null
}

// 지시서("필요한 최소한의 개인정보만 요청"): 카카오 개발자센터에서
// 이미 "닉네임"/"프로필 사진"/"카카오계정(이메일)" 동의 항목을 설정해
// 두었으므로, 여기서는 scope 파라미터를 추가로 지정하지 않는다 —
// 등록된 항목 이상을 요청하지 않기 위해 일부러 생략한다(네이버와
// 동일한 원칙).
export function buildKakaoAuthorizeUrl(state: string): string {
  const config = getKakaoOAuthConfig()
  if (!config) throw new KakaoOAuthConfigError()

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    state,
  })
  return `${KAKAO_AUTHORIZE_URL}?${params.toString()}`
}

interface KakaoTokenResponse {
  access_token?: string
  error?: string
  error_description?: string
}

// 지시서("서버에서 Access Token 교환" / "인증 코드 재사용 방지"): 카카오
// Authorization Code도 1회성이라(이미 쓰인 code 재전송 시 카카오가
// 스스로 거부) 네이버와 같은 이유로 별도 재사용 방지 로직이 필요
// 없다. 카카오 토큰 엔드포인트는 네이버와 달리 redirect_uri를 반드시
// 함께 보내야 한다(등록된 리다이렉트 URI와 일치해야 성공).
export async function exchangeKakaoCodeForToken(code: string): Promise<string> {
  const config = getKakaoOAuthConfig()
  if (!config) throw new KakaoOAuthConfigError()

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    code,
  })
  if (config.clientSecret) {
    params.set('client_secret', config.clientSecret)
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(KAKAO_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal,
    })
  } catch (err) {
    throw new KakaoOAuthError(err instanceof Error ? err.message : 'KAKAO_TOKEN_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  // 지시서("Access Token 및 Refresh Token 로그 출력 금지"): 응답 바디에는
  // client_secret/access_token이 없으니(요청 쪽에만 있었다) 상태 코드만
  // 남겨도 비밀값이 노출되지 않는다 — 그래도 일부러 바디는 남기지 않는다.
  if (!res.ok) {
    console.error(`[kakaoOAuth] token exchange failed — HTTP ${res.status}`)
    throw new KakaoOAuthError(`KAKAO_TOKEN_HTTP_${res.status}`)
  }

  const data = (await res.json().catch(() => ({}))) as KakaoTokenResponse
  if (!data.access_token) {
    console.error(`[kakaoOAuth] token exchange response missing access_token — error=${data.error ?? 'unknown'}`)
    throw new KakaoOAuthError('KAKAO_TOKEN_MISSING_ACCESS_TOKEN')
  }
  return data.access_token
}

export interface KakaoProfile {
  id: string
  email: string | null
}

interface KakaoProfileResponse {
  id?: number
  kakao_account?: {
    email?: string
    is_email_valid?: boolean
    is_email_verified?: boolean
  }
}

// 지시서("카카오 고유 사용자 식별자 확인" / "이메일 정보 확인" / 8번
// "닉네임과 프로필 사진은 선택 동의이므로 미제공 시에도 오류가 발생하지
// 않도록 처리"): response.id(카카오 회원번호, 숫자)가 영구 고유
// 식별자 — 문자열로 바꿔 user_identities.provider_user_id로 쓴다.
// 닉네임/프로필 사진은 이 함수가 아예 읽지도 저장하지도 않는다(우리
// 서비스가 쓰는 값은 식별자와 이메일뿐이라, 선택 동의 항목이 빠져
// 있어도 이 함수의 어떤 필드 접근도 실패하지 않는다). 이메일은 카카오
// 계정에 이메일이 없거나 사용자가 동의하지 않으면 통째로 빠질 수
// 있다(네이버의 "이메일 정보 누락 처리"와 동일하게 처리).
export async function fetchKakaoProfile(accessToken: string): Promise<KakaoProfile> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(KAKAO_PROFILE_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
  } catch (err) {
    throw new KakaoOAuthError(err instanceof Error ? err.message : 'KAKAO_PROFILE_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    console.error(`[kakaoOAuth] profile request failed — HTTP ${res.status}`)
    throw new KakaoOAuthError(`KAKAO_PROFILE_HTTP_${res.status}`)
  }

  const data = (await res.json().catch(() => ({}))) as KakaoProfileResponse
  if (typeof data.id !== 'number') {
    console.error('[kakaoOAuth] profile response missing id')
    throw new KakaoOAuthError('KAKAO_PROFILE_MISSING_ID')
  }
  const rawEmail = data.kakao_account?.email
  const email = typeof rawEmail === 'string' && rawEmail.trim() ? rawEmail.trim().toLowerCase() : null
  return { id: String(data.id), email }
}
