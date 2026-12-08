// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 5번
// "네이버 OAuth 2.0 서버 구현"): 네이버 공식 OAuth 2.0 API를 직접
// fetch로 호출한다 — api/_lib/gemini.ts·email.ts와 같은 이 저장소의
// 기존 방식(별도 SDK 패키지를 추가하지 않고 REST 호출 하나로 끝내는
// 쪽)을 그대로 따른다.
const NAVER_AUTHORIZE_URL = 'https://nid.naver.com/oauth2.0/authorize'
const NAVER_TOKEN_URL = 'https://nid.naver.com/oauth2.0/token'
const NAVER_PROFILE_URL = 'https://openapi.naver.com/v1/nid/me'
const REQUEST_TIMEOUT_MS = 10_000

export class NaverOAuthConfigError extends Error {
  constructor() {
    super('NAVER_OAUTH_NOT_CONFIGURED')
    this.name = 'NaverOAuthConfigError'
  }
}

export class NaverOAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NaverOAuthError'
  }
}

interface NaverOAuthConfig {
  clientId: string
  clientSecret: string
  callbackUrl: string
}

// 지시서(2번 "실제 환경변수 등록 여부와 코드에서 사용하는 변수명을
// 확인하고 일치시킨다"): 사용자가 Vercel에 등록한 그대로의 이름
// (NAVER_CLIENT_ID / NAVER_CLIENT_SECRET / NAVER_CALLBACK_URL)을 코드에서도
// 똑같이 쓴다. 셋 중 하나라도 비어 있으면 "설정 안 됨"으로 간주 —
// 프런트의 네이버 버튼도, 이 모듈을 쓰는 API 핸들러도 전부 이 함수
// 하나로 안전하게 비활성화한다(지시서 4번 "환경변수가 누락된 경우
// 기존 이메일 로그인은 정상 작동하도록 하고 네이버 로그인 기능만
// 안전하게 비활성화한다").
export function getNaverOAuthConfig(): NaverOAuthConfig | null {
  const clientId = process.env.NAVER_CLIENT_ID
  const clientSecret = process.env.NAVER_CLIENT_SECRET
  const callbackUrl = process.env.NAVER_CALLBACK_URL
  if (!clientId || !clientSecret || !callbackUrl) return null
  return { clientId, clientSecret, callbackUrl }
}

export function isNaverLoginConfigured(): boolean {
  return getNaverOAuthConfig() !== null
}

// 지시서("필요한 최소한의 개인정보만 요청"): 네이버가 화면에 보여주는
// 동의 항목 자체는 네이버 개발자센터 애플리케이션 설정(이미 "연락처
// 이메일 주소"만 선택해 등록 완료)에서 정해지므로, 여기서는 scope
// 파라미터를 추가로 지정하지 않는다 — 등록된 항목 이상을 요청하지
// 않기 위해 일부러 생략한다.
export function buildNaverAuthorizeUrl(state: string): string {
  const config = getNaverOAuthConfig()
  if (!config) throw new NaverOAuthConfigError()

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    state,
  })
  return `${NAVER_AUTHORIZE_URL}?${params.toString()}`
}

interface NaverTokenResponse {
  access_token?: string
  error?: string
  error_description?: string
}

// 지시서("서버에서 Access Token 교환" / "인증 코드 재사용 방지"):
// Authorization Code는 네이버 쪽에서 1회성이라 이 교환이 실패하면(이미
// 쓰인 code 재전송 등) 네이버가 스스로 거부한다 — 이 함수는 그 거부를
// 그대로 NaverOAuthError로 전달할 뿐, 별도의 재사용 방지 로직을 추가로
// 구현할 필요가 없다(state 자체의 일회성은 호출부의 쿠키 삭제가 담당).
export async function exchangeNaverCodeForToken(code: string, state: string): Promise<string> {
  const config = getNaverOAuthConfig()
  if (!config) throw new NaverOAuthConfigError()

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    state,
  })

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${NAVER_TOKEN_URL}?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
    })
  } catch (err) {
    throw new NaverOAuthError(err instanceof Error ? err.message : 'NAVER_TOKEN_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  // 토큰 교환 실패 응답 바디를 로그에 남길 때도 client_secret·access_token
  // 등은 요청에 들어있을 뿐 응답 바디에는 없으므로, 그대로 찍어도 비밀값이
  // 노출되지 않는다 — 다만 일부러 상태 코드만 남기고 바디는 남기지 않는다
  // (지시서 "Access Token 및 Refresh Token 로그 출력 금지").
  if (!res.ok) {
    console.error(`[naverOAuth] token exchange failed — HTTP ${res.status}`)
    throw new NaverOAuthError(`NAVER_TOKEN_HTTP_${res.status}`)
  }

  const data = (await res.json().catch(() => ({}))) as NaverTokenResponse
  if (!data.access_token) {
    console.error(`[naverOAuth] token exchange response missing access_token — error=${data.error ?? 'unknown'}`)
    throw new NaverOAuthError('NAVER_TOKEN_MISSING_ACCESS_TOKEN')
  }
  return data.access_token
}

export interface NaverProfile {
  id: string
  email: string | null
}

interface NaverProfileResponse {
  resultcode?: string
  message?: string
  response?: { id?: string; email?: string }
}

// 지시서("네이버 사용자 정보 조회" / "네이버 고유 사용자 식별자 확인" /
// "이메일 정보 확인"): response.id가 그 네이버 계정의 영구 고유
// 식별자 — 이메일이 나중에 바뀌어도 이 값은 바뀌지 않으므로
// user_identities.provider_user_id로 쓴다. email은 애초에 네이버
// 개발자센터에서 "연락처 이메일 주소" 항목만 선택해 등록했으므로,
// 사용자가 동의하지 않았거나 네이버 계정에 이메일이 없으면 응답에서
// 통째로 빠질 수 있다(지시서 "이메일 정보 누락 처리" 테스트 항목).
export async function fetchNaverProfile(accessToken: string): Promise<NaverProfile> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(NAVER_PROFILE_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    })
  } catch (err) {
    throw new NaverOAuthError(err instanceof Error ? err.message : 'NAVER_PROFILE_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    console.error(`[naverOAuth] profile request failed — HTTP ${res.status}`)
    throw new NaverOAuthError(`NAVER_PROFILE_HTTP_${res.status}`)
  }

  const data = (await res.json().catch(() => ({}))) as NaverProfileResponse
  const id = data.response?.id
  if (data.resultcode !== '00' || !id) {
    console.error(`[naverOAuth] profile response missing id — resultcode=${data.resultcode ?? 'unknown'}`)
    throw new NaverOAuthError('NAVER_PROFILE_MISSING_ID')
  }
  const email = typeof data.response?.email === 'string' && data.response.email.trim() ? data.response.email.trim().toLowerCase() : null
  return { id, email }
}
