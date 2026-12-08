import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomBytes, createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { ensureUsersTable, ensureEmailVerificationTable, sql, type UserRow } from '../_lib/db'
import { signSession, buildSessionCookie, isValidEmail, getSessionUser } from '../_lib/auth'
import { isDisposableEmailDomain } from '../_lib/disposableEmail'
import { tooManyRecentHits, recordHit, clientIp } from '../_lib/rateLimit'
import { sendVerificationEmail, EmailConfigError, EmailSendError } from '../_lib/email'

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장): 하나의
// 파일에 signup/이메일 인증/인증 재발송 3개 동작을 ?action으로
// 다중화한다 — api/auth/password-reset.ts와 같은 이유(Vercel Hobby
// 플랜의 서버리스 함수 12개 한도, vercel.json 참고)다. 기본(동작 없음)
// 은 기존 회원가입 그대로라 프런트의 기존 POST /api/auth/signup 호출은
// 전혀 바뀌지 않는다.
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours
const MIN_RESEND_INTERVAL_MS = 60 * 1000 // 최소 1분 간격(연타 방지)
const MAX_RESENDS_PER_DAY = 5 // 지시서 "인증 재발송 횟수 제한"

const GENERIC_INVALID_MESSAGE = '링크가 올바르지 않거나 만료됐어요. 인증 메일을 다시 받아주세요.'

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

function buildVerifyUrl(req: VercelRequest, rawToken: string): string {
  const proto = (req.headers?.['x-forwarded-proto'] as string | undefined) || 'https'
  const host = req.headers?.host
  return `${proto}://${host}/verify-email?token=${rawToken}`
}

// api/auth/login.ts의 네이버 OAuth 신규 가입 분기(?action=naver-callback)
// 에서도 그대로 재사용한다 — "이메일 소유권 인증은 항상 같은 Resend
// 절차를 탄다"는 원칙을 지키기 위해(네이버 로그인 성공 자체를 이메일
// 인증으로 자동 인정하지 않는다).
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
    console.error(`[api/auth/signup] verification email failed to send: ${detail}`)
    return false
  }
}

async function handleSignup(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const ip = clientIp(req)
  // 지시서(3번 "회원가입 및 로그인 API Rate Limit"): IP당 1시간에 10번
  // — 시도 결과(성공/실패)와 무관하게 "요청 자체"를 센다.
  if (await tooManyRecentHits(`signup:${ip}`, 10, 60 * 60 * 1000)) {
    res.status(429).json({ error: '너무 많은 요청이 있었어요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`signup:${ip}`)

  const { email, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }

  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' })
    return
  }

  const normalizedEmail = email.trim().toLowerCase()

  if (!isValidEmail(normalizedEmail)) {
    res.status(400).json({ error: '올바른 이메일 형식이 아니에요.' })
    return
  }

  // 지시서(2번 "일반 이메일 회원가입 확장"): 특정 도메인 허용 목록에
  // 의존하지 않고(= gmail.com 같은 제한을 두지 않고) 형식만으로
  // 받아들인다 — 일회용 이메일만 별도로 차단한다(아래).
  if (isDisposableEmailDomain(normalizedEmail)) {
    res.status(400).json({ error: '일회용(임시) 이메일 주소로는 가입할 수 없어요.' })
    return
  }

  if (password.length < 8) {
    res.status(400).json({ error: '비밀번호는 8자 이상이어야 해요.' })
    return
  }

  try {
    await ensureUsersTable()
    await ensureEmailVerificationTable()

    const existing = await sql`SELECT id FROM users WHERE email = ${normalizedEmail}`
    if (existing.rows.length > 0) {
      res.status(409).json({ error: '이미 가입된 이메일이에요.' })
      return
    }

    const passwordHash = await bcrypt.hash(password, 10)

    const notYetVerified = false
    const inserted = await sql<{ id: number; email: string; token_version: number }>`
      INSERT INTO users (email, password_hash, email_verified)
      VALUES (${normalizedEmail}, ${passwordHash}, ${notYetVerified})
      RETURNING id, email, token_version
    `
    const user = inserted.rows[0]

    const emailSent = await issueAndSendVerificationToken(req, user.id, user.email)

    const token = signSession({ sub: user.id, email: user.email, tokenVersion: user.token_version })
    res.setHeader('Set-Cookie', buildSessionCookie(token))
    res.status(201).json({ user: { ...user, emailVerified: false }, emailSent })
  } catch (err) {
    if (err instanceof Error && err.message === 'AUTH_SECRET_MISSING') {
      console.error('[api/auth/signup] AUTH_SECRET is not configured')
      res.status(500).json({ error: '서버에 AUTH_SECRET이 설정되지 않았어요.' })
      return
    }
    console.error('[api/auth/signup] unexpected error', err)
    res.status(500).json({ error: '회원가입 중 오류가 발생했어요.' })
  }
}

// 지시서(3번 "이메일 소유권 인증 필수"): 가입 메일에 실린 링크(프런트의
// /verify-email?token=...)가 부르는 동작 — password-reset의
// handleResetPassword와 완전히 같은 1회성 토큰 검증 패턴이다.
async function handleVerifyEmail(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const { token } = (req.body ?? {}) as { token?: unknown }
  if (typeof token !== 'string' || !token) {
    res.status(400).json({ error: GENERIC_INVALID_MESSAGE })
    return
  }

  try {
    await ensureEmailVerificationTable()

    const tokenHash = hashToken(token)
    const result = await sql<{ id: number; user_id: number; expires_at: string; used_at: string | null }>`
      SELECT id, user_id, expires_at, used_at FROM email_verification_tokens
      WHERE token_hash = ${tokenHash}
    `
    const row = result.rows[0]

    if (!row || row.used_at !== null || new Date(row.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: GENERIC_INVALID_MESSAGE })
      return
    }

    await sql`UPDATE email_verification_tokens SET used_at = now() WHERE id = ${row.id}`
    await sql`UPDATE users SET email_verified = true WHERE id = ${row.user_id}`

    res.status(200).json({ message: '이메일 인증이 완료됐어요!' })
  } catch (err) {
    console.error('[api/auth/signup:verify-email] unexpected error', err)
    res.status(500).json({ error: '이메일을 인증하는 중 오류가 발생했어요.' })
  }
}

// 지시서(3번 "인증 재발송 횟수 제한"): 로그인 상태에서만(= 본인 계정만)
// 재발송할 수 있다 — 임의의 이메일 주소를 입력받아 스팸처럼 인증 메일을
// 뿌리는 경로를 아예 만들지 않는다.
async function handleResendVerification(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  const ip = clientIp(req)
  if (await tooManyRecentHits(`resend-verify-ip:${ip}`, 20, 60 * 60 * 1000)) {
    res.status(429).json({ error: '너무 많은 요청이 있었어요. 잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`resend-verify-ip:${ip}`)

  try {
    await ensureUsersTable()
    await ensureEmailVerificationTable()

    const userResult = await sql<Pick<UserRow, 'id' | 'email' | 'email_verified'>>`
      SELECT id, email, email_verified FROM users WHERE id = ${session.sub}
    `
    const user = userResult.rows[0]
    if (!user) {
      res.status(404).json({ error: '계정을 찾을 수 없어요.' })
      return
    }
    if (user.email_verified) {
      res.status(400).json({ error: '이미 인증된 이메일이에요.' })
      return
    }

    const recentResult = await sql<{ created_at: string }>`
      SELECT created_at FROM email_verification_tokens
      WHERE user_id = ${user.id}
      ORDER BY created_at DESC
      LIMIT 1
    `
    const lastCreatedAt = recentResult.rows[0]?.created_at
    if (lastCreatedAt && Date.now() - new Date(lastCreatedAt).getTime() < MIN_RESEND_INTERVAL_MS) {
      res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
      return
    }

    const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const countResult = await sql<{ count: number }>`
      SELECT COUNT(*)::int AS count FROM email_verification_tokens
      WHERE user_id = ${user.id} AND created_at > ${dayAgoIso}
    `
    if ((countResult.rows[0]?.count ?? 0) >= MAX_RESENDS_PER_DAY) {
      res.status(429).json({ error: '오늘은 인증 메일을 더 이상 받을 수 없어요. 내일 다시 시도해주세요.' })
      return
    }

    // 이전에 발급된(아직 안 쓴) 토큰은 전부 무효화 — 받은 메일함에 여러
    // 링크가 섞여도 가장 최근 것만 유효하다.
    await sql`
      UPDATE email_verification_tokens SET used_at = now()
      WHERE user_id = ${user.id} AND used_at IS NULL
    `

    const emailSent = await issueAndSendVerificationToken(req, user.id, user.email)
    if (!emailSent) {
      res.status(502).json({ error: '이메일 발송에 실패했어요. 잠시 후 다시 시도해주세요.' })
      return
    }

    res.status(200).json({ message: '인증 메일을 다시 보냈어요.' })
  } catch (err) {
    console.error('[api/auth/signup:resend-verification] unexpected error', err)
    res.status(500).json({ error: '요청을 처리하는 중 오류가 발생했어요.' })
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = req.query?.action

  if (action === 'verify-email') {
    await handleVerifyEmail(req, res)
    return
  }
  if (action === 'resend-verification') {
    await handleResendVerification(req, res)
    return
  }
  await handleSignup(req, res)
}
