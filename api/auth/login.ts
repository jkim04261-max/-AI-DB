import type { VercelRequest, VercelResponse } from '@vercel/node'
import bcrypt from 'bcryptjs'
import { ensureUsersTable, sql, type UserRow } from '../_lib/db'
import { signSession, buildSessionCookie } from '../_lib/auth'
import { tooManyRecentHits, recordHit, clientIp } from '../_lib/rateLimit'

const INVALID_CREDENTIALS = '이메일 또는 비밀번호가 올바르지 않아요.'
// A pre-hashed dummy value so a lookup miss still pays the bcrypt cost,
// keeping response timing close to the found-user path.
const DUMMY_HASH = '$2a$10$C6UzMDM.H6dfI/f/IKcEeO0nsmXJcYPUiUEjSg8Fj5cSA6qJJa1cq'

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
