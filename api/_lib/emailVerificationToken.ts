import type { VercelRequest } from '@vercel/node'
import { randomBytes, createHash } from 'node:crypto'
import { sql } from './db'
import { sendVerificationEmail, EmailConfigError, EmailSendError } from './email'

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 /
// 누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 7번): 이
// 토큰 발급+발송 로직은 api/auth/signup.ts(일반 이메일 가입)와
// api/auth/login.ts(네이버 OAuth 신규 가입)가 똑같이 쓴다 — "이메일
// 소유권 인증은 항상 같은 Resend 절차를 탄다"는 원칙 하나를 지키기
// 위해서다. 원래는 signup.ts 안에 있었지만, api/auth/login.ts가 그
// 함수를 직접 import하면 Vercel이 두 API 핸들러 파일(둘 다 각자
// 독립된 서버리스 함수 엔트리포인트)을 서로 참조하게 되어 빌드가
// 실패했다 — 서로 다른 함수 파일끼리 직접 import하지 않고 반드시
// _lib로 공유 로직을 빼낸다는 이 저장소의 기존 관례(언더스코어
// 디렉터리는 자체 함수로 취급되지 않음)를 따라 이 파일로 옮겼다.
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

function buildVerifyUrl(req: VercelRequest, rawToken: string): string {
  const proto = (req.headers?.['x-forwarded-proto'] as string | undefined) || 'https'
  const host = req.headers?.host
  return `${proto}://${host}/verify-email?token=${rawToken}`
}

export async function issueAndSendVerificationToken(req: VercelRequest, userId: number, email: string): Promise<boolean> {
  const rawToken = randomBytes(32).toString('hex')
  const tokenHash = hashToken(rawToken)
  const expiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS)

  await sql`
    INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
    VALUES (${userId}, ${tokenHash}, ${expiresAt.toISOString()})
  `

  try {
    await sendVerificationEmail(email, buildVerifyUrl(req, rawToken))
    return true
  } catch (err) {
    // 지시서: 가입 자체는 이메일 발송 실패로 막지 않는다(일시적인 Resend
    // 장애로 계정 생성까지 실패하면 더 나쁘다) — 대신 emailSent:false를
    // 응답에 실어 보내 프런트가 "재발송" 안내를 보여줄 수 있게 한다.
    const detail = err instanceof EmailConfigError ? 'RESEND_API_KEY_MISSING' : err instanceof EmailSendError ? err.message : String(err)
    console.error(`[emailVerificationToken] verification email failed to send: ${detail}`)
    return false
  }
}
