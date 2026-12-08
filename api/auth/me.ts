import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getSessionUser } from '../_lib/auth'
import { ensureUsersTable, sql } from '../_lib/db'
import { DAILY_QUESTION_LIMIT, getRemainingQuestions, isDailyLimitEnabled } from '../_lib/dailyLimit'

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장):
// getSessionUser가 돌려주는 세션 페이로드에는 email_verified가 없다
// (서명된 토큰 안의 값이 아니라 DB의 현재 상태라, 인증 직후에도 쿠키를
// 다시 발급하지 않고 바로 반영되려면 매번 DB에서 읽어야 한다) — 이
// 엔드포인트에서만 별도로 조회한다. getSessionUser 자체의 반환 모양은
// 바꾸지 않는다(다른 호출부가 아주 많아 위험도가 높다).
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const session = await getSessionUser(req)

  if (!session) {
    res.status(200).json({ user: null })
    return
  }

  await ensureUsersTable()
  const userResult = await sql<{ email_verified: boolean }>`
    SELECT email_verified FROM users WHERE id = ${session.sub}
  `
  const emailVerified = userResult.rows[0]?.email_verified ?? true

  // Both fields are omitted entirely when the feature flag is off, so a
  // client that doesn't know about them sees exactly the old response
  // shape — and no DB call for usage happens in that case either.
  if (!isDailyLimitEnabled()) {
    res.status(200).json({ user: { id: session.sub, email: session.email, emailVerified } })
    return
  }

  const remainingQuestions = await getRemainingQuestions(session.sub)
  res.status(200).json({
    user: { id: session.sub, email: session.email, emailVerified },
    dailyQuestionLimit: DAILY_QUESTION_LIMIT,
    remainingQuestions,
  })
}
