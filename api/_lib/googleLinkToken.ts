import { randomBytes, createHash } from 'node:crypto'
import type { VercelPoolClient } from '@vercel/postgres'
import { sql, ensureGoogleLinkTokensTable } from './db'

// 지시서(누리AI 카카오 소셜 로그인 연동 6~7번 "안전한 계정 연동" /
// "인증정보 노출 방지"): api/_lib/naverLinkToken.ts(PR #180/#181에서
// 이미 검증된 DB 기반 1회성 토큰)와 완전히 같은 구조를 그대로 따른다 —
// password_reset_tokens/email_verification_tokens와 같은 원칙(해시만
// 저장, used_at으로 1회성, expires_at으로 유효기간)이지만 네이버 쪽
// 테이블·코드를 전혀 공유하지 않는 완전히 별도의 구현이다("기존 정상
// 작동 코드를 보호"). 원문 토큰은 발급 시 한 번만 메모리에 존재하고,
// DB에는 SHA-256 해시만 저장한다.
const TOKEN_TTL_MS = 10 * 60 * 1000 // 10분 — google_link_token 쿠키와 동일한 수명
// 만료된 지 이만큼 지난 행은 완전히 불필요하다고 보고 정리한다(지시서
// "만료된 토큰 정리 기능 적용") — used_at 여부와 무관하게 지운다.
const CLEANUP_AFTER_EXPIRY_MS = 24 * 60 * 60 * 1000 // 1일

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}

export interface GoogleLinkTokenPayload {
  providerUserId: string
  email: string
}

// 지시서("동시 요청 및 중복 연결 방지"): 발급마다 만료된 지 오래된 행을
// 지운다 — 매 요청마다 별도 크론 없이도 테이블이 무한정 쌓이지 않는다.
// 실패해도(아주 드문 일시적 DB 오류) 발급 자체를 막을 이유는 없으므로
// best-effort로만 처리한다.
async function cleanupExpiredTokens(): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - CLEANUP_AFTER_EXPIRY_MS).toISOString()
    await sql`DELETE FROM google_link_tokens WHERE expires_at < ${cutoff}`
  } catch (err) {
    console.error('[googleLinkToken] cleanup failed (non-fatal)', err)
  }
}

export async function issueGoogleLinkToken(providerUserId: string, email: string): Promise<string> {
  await ensureGoogleLinkTokensTable()
  await cleanupExpiredTokens()

  const rawToken = randomBytes(32).toString('hex')
  const tokenHash = hashToken(rawToken)
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS)

  await sql`
    INSERT INTO google_link_tokens (token_hash, provider_user_id, email, expires_at)
    VALUES (${tokenHash}, ${providerUserId}, ${email}, ${expiresAt.toISOString()})
  `

  return rawToken
}

// 아직 쓰지 않은(= 소비하지 않은) 유효한 토큰을 "들여다보기"만 한다 —
// handleGoogleLink가 비밀번호를 검증하기 전에 어느 계정(email)을 대상으로
// 하는지 알아야 하기 때문이다. 이 조회는 used_at을 바꾸지 않으므로,
// 틀린 비밀번호를 입력해도 토큰은 그대로 살아있어 다시 시도할 수 있다.
export async function peekGoogleLinkToken(rawToken: string): Promise<GoogleLinkTokenPayload | null> {
  await ensureGoogleLinkTokensTable()

  const tokenHash = hashToken(rawToken)
  const result = await sql<{ provider_user_id: string; email: string }>`
    SELECT provider_user_id, email FROM google_link_tokens
    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
  `
  const row = result.rows[0]
  return row ? { providerUserId: row.provider_user_id, email: row.email } : null
}

// 지시서("계정 연결 완료 또는 취소 시 임시 인증 정보 삭제"): 사용자가
// 연결 확인 화면에서 "취소"를 누르면 호출한다 — 아직 쓰지 않은 토큰만
// 지운다(이미 쓰인 토큰은 claimGoogleLinkTokenAndLink가 이미 used_at을
// 찍어뒀으므로 건드릴 필요가 없다).
export async function deleteUnusedGoogleLinkToken(rawToken: string): Promise<void> {
  await ensureGoogleLinkTokensTable()
  const tokenHash = hashToken(rawToken)
  await sql`DELETE FROM google_link_tokens WHERE token_hash = ${tokenHash} AND used_at IS NULL`
}

export class GoogleLinkTokenAlreadyUsedError extends Error {
  constructor() {
    super('NAVER_LINK_TOKEN_ALREADY_USED')
    this.name = 'GoogleLinkTokenAlreadyUsedError'
  }
}

// 지시서("계정 연결 성공과 토큰 사용 완료 처리를 하나의 트랜잭션으로
// 처리" / "이미 사용된 토큰의 재사용 차단" / "동시 요청 및 중복 연결
// 방지"): 토큰을 "사용 완료"로 표시하는 것과 user_identities에 실제로
// 연결 행을 쓰는 것을 한 트랜잭션 안에서 처리한다 — 콜백이 중간에
// 실패하면(예: user_identities insert 실패) 토큰은 소비되지 않은
// 상태로 롤백돼 사용자가 같은 링크로 다시 시도할 수 있다.
//
// `UPDATE ... WHERE used_at IS NULL ... RETURNING`은 Postgres가 그
// 행에 거는 잠금 자체로 동시성을 보장한다 — 같은 토큰으로 두 요청이
// 동시에 들어와도 그중 하나만 이 UPDATE에서 실제로 행을 돌려받고,
// 나머지는 0행(= 이미 사용됨)을 받는다. 트랜잭션 격리 수준을 더
// 높이거나 별도 락을 걸 필요가 없다.
export async function claimGoogleLinkTokenAndLink(
  rawToken: string,
  onClaimed: (payload: GoogleLinkTokenPayload, client: VercelPoolClient) => Promise<void>,
): Promise<void> {
  await ensureGoogleLinkTokensTable()
  const tokenHash = hashToken(rawToken)

  const client = await sql.connect()
  try {
    await client.sql`BEGIN`

    const claimed = await client.sql<{ provider_user_id: string; email: string }>`
      UPDATE google_link_tokens
      SET used_at = now()
      WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > now()
      RETURNING provider_user_id, email
    `
    const row = claimed.rows[0]
    if (!row) {
      await client.sql`ROLLBACK`
      throw new GoogleLinkTokenAlreadyUsedError()
    }

    // 콜백도 반드시 이 client(같은 트랜잭션)로 INSERT해야 한다 — 모듈
    // 최상위 `sql`(별도 커넥션)로 쓰면 토큰 소비와 user_identities 연결이
    // 서로 다른 트랜잭션이 되어 "하나의 트랜잭션으로 처리"가 깨진다.
    await onClaimed({ providerUserId: row.provider_user_id, email: row.email }, client)

    await client.sql`COMMIT`
  } catch (err) {
    try {
      await client.sql`ROLLBACK`
    } catch {
      // 이미 롤백/커밋된 트랜잭션에 다시 ROLLBACK을 보내는 경우(위에서
      // 이미 보낸 경우) 발생할 수 있는 무해한 오류 — 무시한다.
    }
    throw err
  } finally {
    client.release()
  }
}
