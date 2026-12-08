import { createHmac, timingSafeEqual } from 'node:crypto'

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 6번
// "기존 이메일 회원과 이메일이 동일한 경우 ... 이메일 주소가 같다는
// 이유만으로 기존 계정을 자동 연결하거나 병합하지 않는다 / 기존 이메일
// 계정에 로그인하거나 안전한 추가 본인확인 절차를 완료한 후 네이버
// 계정을 연결하도록 구현한다"): 네이버 OAuth 콜백이 "이미 같은 이메일로
// 가입된 계정이 있다"는 것을 발견했을 때, 그 자리에서 바로 로그인시키지
// 않고 이 짧은 수명의 서명 토큰을 발급해 프런트로 돌려준다. 사용자가
// 그 화면에서 기존 계정의 비밀번호를 직접 입력해 본인임을 증명해야만
// (api/auth/login.ts의 ?action=naver-link) 이 토큰이 실제로 소비돼
// user_identities에 연결 행이 생긴다 — api/_lib/objectiveQuizToken.ts와
// 완전히 같은 "AUTH_SECRET에서 목적별로 다른 레이블로 파생한 HMAC 키로
// 서명" 패턴이지만 서로 다른 토큰이라 바꿔 쓸 수 없다.
const TOKEN_TTL_MS = 10 * 60 * 1000 // 10분 — OAuth state 쿠키와 동일한 수명

export interface NaverLinkTokenPayload {
  providerUserId: string
  email: string
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret) {
    throw new Error('AUTH_SECRET_MISSING')
  }
  return secret
}

function getTokenSecret(): string {
  return createHmac('sha256', getAuthSecret()).update('naver-link-token-v1').digest('base64url')
}

function sign(data: string): string {
  return createHmac('sha256', getTokenSecret()).update(data).digest('base64url')
}

export function signNaverLinkToken(payload: NaverLinkTokenPayload): string {
  const body = { ...payload, exp: Date.now() + TOKEN_TTL_MS }
  const data = Buffer.from(JSON.stringify(body)).toString('base64url')
  return `${data}.${sign(data)}`
}

export function verifyNaverLinkToken(token: unknown): NaverLinkTokenPayload | null {
  if (typeof token !== 'string') return null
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
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Record<string, unknown>
    if (
      typeof payload.providerUserId !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null
    }
    return { providerUserId: payload.providerUserId, email: payload.email }
  } catch {
    return null
  }
}
