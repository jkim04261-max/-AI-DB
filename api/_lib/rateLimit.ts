import type { IncomingMessage } from 'node:http'
import { ensureAuthRateLimitTable, sql } from './db'

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
// "무차별 로그인 시도 방지" / "회원가입 및 로그인 API Rate Limit" /
// "인증 재발송 횟수 제한"): 호출부가 원하는 의미의 key(예:
// "login:1.2.3.4", "signup:1.2.3.4", "resend-verify:42")로 "최근
// windowMs 동안 key가 몇 번 기록됐는지"만 세는 범용 카운터. 실패/성공
// 여부와 무관하게 "시도 자체"를 세므로 무차별 대입(brute force)과
// 스팸성 반복 요청을 함께 막는다.
export async function tooManyRecentHits(key: string, maxHits: number, windowMs: number): Promise<boolean> {
  await ensureAuthRateLimitTable()
  const sinceIso = new Date(Date.now() - windowMs).toISOString()
  const result = await sql<{ count: number }>`
    SELECT COUNT(*)::int AS count FROM auth_rate_limit_hits
    WHERE key = ${key} AND created_at > ${sinceIso}
  `
  return (result.rows[0]?.count ?? 0) >= maxHits
}

export async function recordHit(key: string): Promise<void> {
  await ensureAuthRateLimitTable()
  await sql`INSERT INTO auth_rate_limit_hits (key) VALUES (${key})`
}

// Vercel/대부분의 프록시는 클라이언트 IP를 x-forwarded-for의 첫 값으로
// 전달한다 — 여러 프록시를 거치면 쉼표로 이어지므로 첫 값만 쓴다.
// 둘 다 없으면(로컬 개발 등) 레이트리밋 자체를 건너뛰지 않고 "unknown"
// 하나의 공유 키로 묶어, 최소한의 보호는 유지한다.
export function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers?.['x-forwarded-for']
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded
  if (typeof first === 'string' && first.trim()) {
    return first.split(',')[0].trim()
  }
  return req.socket?.remoteAddress || 'unknown'
}
