import type { VercelPoolClient } from '@vercel/postgres'
import { sql, ensureBillingRetentionTables, type RetainedBillingRecordRow } from './db'

// 지시서(회원 탈퇴 시 법정 거래기록 분리 보존 기능 개발 2번): 전자상거래법
// 시행령 제6조가 정한 보존기간 중 billing_orders에 해당하는 두 항목
// (계약 또는 청약철회 기록 5년, 대금결제 및 재화·서비스 공급 기록
// 5년)은 둘 다 5년이다 — 주문 하나가 두 항목에 동시에 해당할 수 있어
// (예: 결제 완료 주문은 "대금결제 기록"이자 그 자체로 "계약 기록") 더
// 긴 쪽으로 통일해도 어느 쪽 의무도 모자라지 않는다. 더 짧은 "표시·
// 광고 기록"(6개월)이나 "소비자 불만·분쟁처리 기록"(3년)은 이 테이블이
// 다루는 개별 주문 레코드와 범주가 달라(광고 자체·상담 이력 등) 여기서
// 같이 계산하지 않는다.
const RETENTION_YEARS = 5

function retentionUntilFromNow(): string {
  const until = new Date()
  until.setUTCFullYear(until.getUTCFullYear() + RETENTION_YEARS)
  return until.toISOString()
}

export interface ArchiveBillingOrdersResult {
  archivedCount: number
}

// 지시서 2번 "거래기록 보관 구조에 일반 회원정보 삭제의 CASCADE가
// 적용되지 않도록" / "원본 주문번호·결제일·상품명·결제금액·승인·취소·
// 환불 상태와 법적으로 필요한 최소한의 거래 당사자 식별정보만 보존":
// DELETE ... RETURNING을 바로 INSERT ... SELECT로 흘려보내는 단일
// CTE 문으로 "billing_orders에서 이 회원의 행을 꺼내 옮기기"를 한
// 원자적 작업으로 만든다 — Postgres는 이 한 문장 전체를 하나의 암묵적
// 트랜잭션으로 실행하므로, 오류가 나면 지웠던 행도 그대로 롤백되어
// 데이터가 유실되지 않는다. 채팅·캐릭터·비밀번호 등 다른 어떤 컬럼도
// 옮기지 않는다 — SELECT 목록 자체가 전자상거래법이 요구하는 항목과
// account_email_snapshot(거래 당사자 식별용 최소 정보) 뿐이다.
//
// 반드시 호출부가 만든 트랜잭션용 client로 호출해야 한다(withdraw
// 흐름 전체가 하나의 BEGIN...COMMIT 안에서 "보존 성공 확인 후에만
// users를 지운다"는 순서를 지키기 위해) — api/_lib/accountDeletion.ts
// 참고.
export async function archiveBillingOrdersForWithdrawal(
  client: VercelPoolClient,
  userId: number,
  accountEmailSnapshot: string,
): Promise<ArchiveBillingOrdersResult> {
  await ensureBillingRetentionTables()

  const retentionUntil = retentionUntilFromNow()

  const result = await client.sql<{ id: number }>`
    WITH removed AS (
      DELETE FROM billing_orders WHERE user_id = ${userId}
      RETURNING id, user_id, order_no, pg_payment_id, pg_provider, plan_id,
        product_type, product_id, amount_krw, kind, status, is_test_mode,
        created_at, updated_at
    ),
    archived AS (
      INSERT INTO retained_billing_records (
        original_user_id, original_order_id, order_no, pg_payment_id,
        pg_provider, plan_id, product_type, product_id, amount_krw, kind,
        status, is_test_mode, order_created_at, order_updated_at,
        account_email_snapshot, retention_until
      )
      SELECT user_id, id, order_no, pg_payment_id, pg_provider, plan_id,
        product_type, product_id, amount_krw, kind, status, is_test_mode,
        created_at, updated_at, ${accountEmailSnapshot}, ${retentionUntil}
      FROM removed
      RETURNING id
    )
    SELECT id FROM archived
  `

  return { archivedCount: result.rows.length }
}

export class RetainedBillingAccessDeniedError extends Error {
  constructor() {
    super('RETAINED_BILLING_ACCESS_DENIED')
    this.name = 'RetainedBillingAccessDeniedError'
  }
}

// 지시서("ADMIN_EMAILS" 기존 패턴, api/admin/stats.ts와 동일 로직):
// 관리자 여부를 판단하는 유일한 기준은 세션 이메일이 ADMIN_EMAILS에
// 있는지뿐이다 — DB에 별도 role 컬럼이 없는 기존 설계를 그대로 따른다.
function isAdminEmail(email: string): boolean {
  const raw = process.env.ADMIN_EMAILS || ''
  const normalized = email.trim().toLowerCase()
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized)
}

export interface RetainedBillingSummary {
  totalRecords: number
  pendingPurgeCount: number
}

// 지시서 2번 "일반 회원 API에서 분리 보관된 거래기록이 노출되지 않도록
// 접근 권한을 제한": 이 함수가 retained_billing_records를 읽는 유일한
// 창구이고, 호출 자체에 관리자 검증이 박혀 있다 — 어떤 회원 대상
// API(api/auth/me.ts 등)도 이 테이블을 직접 SELECT하지 않으며, 이
// 함수를 거치지 않고는 데이터를 꺼낼 길이 없다. 이번 PR에서는 아직
// 이 함수를 부르는 관리자 화면·라우트를 새로 만들지 않았다(Vercel
// 서버리스 함수 12개 한도 — api/admin/stats.ts에 액션을 추가하는
// 방식으로 후속 PR에서 연결 예정) — 그래도 접근 제어 자체는 이미
// 완성되어 있고 테스트로 검증한다.
export async function getRetainedBillingSummaryForAdmin(
  session: { email: string },
): Promise<RetainedBillingSummary> {
  if (!isAdminEmail(session.email)) {
    throw new RetainedBillingAccessDeniedError()
  }
  await ensureBillingRetentionTables()

  const result = await sql<{ total: number; pending_purge: number }>`
    SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE retention_until < now())::int AS pending_purge
    FROM retained_billing_records
  `
  return {
    totalRecords: result.rows[0]?.total ?? 0,
    pendingPurgeCount: result.rows[0]?.pending_purge ?? 0,
  }
}

export interface PurgeResult {
  purgedCount: number
}

// 지시서 2번 "보존기간과 파기 예정일을 기록하고, 기간이 종료된 자료를
// 안전하게 파기할 수 있도록 설계": retention_until이 지난 행만 지운다.
// 이번 PR에는 이 함수를 주기적으로 부르는 Vercel Cron 설정을 추가하지
// 않았다(범위 밖 — 별도 설정과 승인이 필요) — 관리자가 수동으로
// 호출하거나, 후속 PR에서 크론에 연결하기 전까지는 호출되지 않는다.
export async function purgeExpiredRetainedBillingRecords(): Promise<PurgeResult> {
  await ensureBillingRetentionTables()

  const result = await sql<{ id: number }>`
    DELETE FROM retained_billing_records
    WHERE retention_until < now()
    RETURNING id
  `
  return { purgedCount: result.rows.length }
}

// 테스트·관리자 조회 전용 — 위 getRetainedBillingSummaryForAdmin과 같은
// 접근 제어를 거친다. 개별 행 전체(주문번호 등)가 필요한 미래의 관리자
// 상세 화면을 위해 분리해 둔다.
export async function listRetainedBillingRecordsForAdmin(
  session: { email: string },
  originalUserId: number,
): Promise<RetainedBillingRecordRow[]> {
  if (!isAdminEmail(session.email)) {
    throw new RetainedBillingAccessDeniedError()
  }
  await ensureBillingRetentionTables()

  const result = await sql<RetainedBillingRecordRow>`
    SELECT * FROM retained_billing_records WHERE original_user_id = ${originalUserId}
    ORDER BY order_created_at DESC
  `
  return result.rows
}
