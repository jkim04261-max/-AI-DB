import { sql, ensureConversationsTables, ensureBillingRetentionTables } from './db'
import { archiveBillingOrdersForWithdrawal } from './billingRetention'

export class AccountNotFoundError extends Error {
  constructor() {
    super('ACCOUNT_NOT_FOUND')
    this.name = 'AccountNotFoundError'
  }
}

export class BillingArchiveVerificationError extends Error {
  constructor(expected: number, archived: number) {
    super(`BILLING_ARCHIVE_COUNT_MISMATCH expected=${expected} archived=${archived}`)
    this.name = 'BillingArchiveVerificationError'
  }
}

export interface AccountDeletionResult {
  deleted: true
  billingRecordsArchived: number
}

// 지시서(회원 탈퇴 처리 개선 3번) 순서를 그대로 구현한다.
//   1) 인증·탈퇴 요청 검증 — 호출부(api/account/delete.ts)가 세션에서
//      얻은 본인 userId/email만 넘긴다(다른 계정을 지정할 수 없음).
//   2) 진행 중인 결제·구독 상태 확인 — 별도로 막지는 않는다(지시서
//      어디에도 "유료 구독 중에는 탈퇴를 금지하라"는 요구가 없고, 그런
//      제약을 임의로 추가하면 오히려 탈퇴권을 부당하게 제한하게 된다).
//      대신 지금 시점의 billing_orders 전체(상태 무관 — pending도,
//      paid도, refunded도)를 있는 그대로 다음 단계에서 보존한다.
//   3) 법정 보존 대상 거래기록의 안전한 분리 보관
//   4) 분리 보관의 정상 완료 확인 — 보관 전 개수와 실제로 옮겨진 개수를
//      대조한다. 다르면(이론상 Postgres 단일 문장의 원자성상 일어날 수
//      없지만, 방어적으로) 트랜잭션 전체를 롤백하고 회원 데이터를
//      전혀 건드리지 않는다.
//   5) 일반 회원정보·대화·캐릭터 삭제 — billing_orders는 이미 2)에서
//      비워졌으므로 이 시점의 CASCADE는 나머지 테이블(대화·캐릭터·
//      학습기록·user_subscriptions 등)에만 적용된다.
//   6) 탈퇴 결과·오류 기록 — account_deletion_events에 성공/실패를
//      남긴다. users 행이 사라져도 이 로그는 FK 없이 독립적으로
//      남는다.
//
// 2)~5)는 하나의 실제 DB 트랜잭션(BEGIN/COMMIT) 안에서 실행된다 —
// naverLinkToken.ts의 claimNaverLinkTokenAndLink와 같은 패턴(풀에서
// 커넥션을 하나 빌려 그 위에서만 BEGIN/COMMIT/ROLLBACK을 보낸다).
// 도중에 무엇이든 실패하면 ROLLBACK되어 "회원 데이터는 지워졌는데
// 보존 기록은 없다" 또는 그 반대의 절반짜리 상태가 생기지 않는다.
//
// 중복 실행 방지: 두 요청이 동시에 같은 계정을 탈퇴시키려 해도, 이
// 함수의 DELETE FROM users 문이 그 행에 거는 잠금 때문에 하나만 실제로
// 지우고 커밋한다 — 나중에 커밋을 시도하는 쪽은 0행을 받아
// AccountNotFoundError로 끝난다(이미 지워졌다는 뜻이므로 재시도할
// 이유가 없는 정상 결과). billing_orders 보관도 같은 트랜잭션 안에
// 있어 이중으로 보관되는 일이 없다.
export async function deleteAccountWithRetention(userId: number, email: string): Promise<AccountDeletionResult> {
  await ensureConversationsTables()
  await ensureBillingRetentionTables()

  const client = await sql.connect()
  let billingRecordsArchived = 0
  try {
    await client.sql`BEGIN`

    const before = await client.sql<{ count: number }>`
      SELECT COUNT(*)::int AS count FROM billing_orders WHERE user_id = ${userId}
    `
    const expectedCount = before.rows[0]?.count ?? 0

    const archived = await archiveBillingOrdersForWithdrawal(client, userId, email)
    billingRecordsArchived = archived.archivedCount

    if (archived.archivedCount !== expectedCount) {
      await client.sql`ROLLBACK`
      throw new BillingArchiveVerificationError(expectedCount, archived.archivedCount)
    }

    const deleted = await client.sql<{ id: number }>`
      DELETE FROM users WHERE id = ${userId} RETURNING id
    `
    if (deleted.rows.length === 0) {
      await client.sql`ROLLBACK`
      throw new AccountNotFoundError()
    }

    await client.sql`
      INSERT INTO account_deletion_events (original_user_id, account_email_snapshot, completed_at, status, billing_records_archived)
      VALUES (${userId}, ${email}, now(), 'completed', ${billingRecordsArchived})
    `

    await client.sql`COMMIT`
    return { deleted: true, billingRecordsArchived }
  } catch (err) {
    try {
      await client.sql`ROLLBACK`
    } catch {
      // 위에서 이미 ROLLBACK을 보낸 경우(기대 불일치·탈퇴 대상 없음) 또는
      // 이미 커밋된 경우 다시 ROLLBACK을 보내서 나는 무해한 오류 — 무시.
    }

    // 이미 탈퇴됐을 뿐인 경우(AccountNotFoundError)는 실패 로그를 남길
    // 대상(실제 탈퇴 시도)이 아니다 — 재시도성 정상 결과로 취급한다.
    if (!(err instanceof AccountNotFoundError)) {
      try {
        // 트랜잭션 자체가 롤백됐으므로, 실패 기록은 같은 client가 아니라
        // 모듈 최상위 sql(별도 커넥션)로 남긴다 — 그래야 ROLLBACK의
        // 영향을 받지 않고 그대로 커밋된다.
        await sql`
          INSERT INTO account_deletion_events (original_user_id, account_email_snapshot, completed_at, status, billing_records_archived, error_message)
          VALUES (${userId}, ${email}, now(), 'failed', ${billingRecordsArchived}, ${err instanceof Error ? err.message : String(err)})
        `
      } catch (logErr) {
        console.error('[accountDeletion] failed to record deletion failure', logErr)
      }
    }
    throw err
  } finally {
    client.release()
  }
}
