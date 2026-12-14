// Regression suite for "회원 탈퇴 시 법정 거래기록 분리 보존 기능
// 개발" — covers api/_lib/accountDeletion.ts, api/_lib/billingRetention.ts
// and the updated api/account/delete.ts. No real Postgres, no real
// @vercel/blob call — every seeded user here has zero attachments, so
// api/account/delete.ts's best-effort Blob cleanup never calls del() and
// there's nothing to mock for it (see tests/README.md for the general
// approach).
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

// api/account/delete.ts is bundled with '@vercel/blob' left external (see
// tests/bundle.cjs), but the real package isn't resolvable from the
// bundle's tmp-dir location at require time. Since every scenario below
// seeds zero attachments, del() is never actually called — this stub only
// needs to exist so the module loads, following the same
// Module._resolveFilename pattern as tests/email-verification.test.cjs's
// '@vercel/blob/client' stub, scoped to this file only.
const Module = require('module')
const BLOB_VIRTUAL_ID = '\0@vercel/blob-mock'
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@vercel/blob') return BLOB_VIRTUAL_ID
  return originalResolveFilename.call(this, request, ...rest)
}
require.cache[BLOB_VIRTUAL_ID] = {
  id: BLOB_VIRTUAL_ID,
  filename: BLOB_VIRTUAL_ID,
  loaded: true,
  exports: { del: async () => { throw new Error('unexpected del() call — a test here seeded an attachment unintentionally') } },
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const deleteHandler = bundle('api/account/delete.ts').default
  const accountDeletion = bundle('api/_lib/accountDeletion.ts')
  const billingRetention = bundle('api/_lib/billingRetention.ts')

  const t = new Tracker('account-deletion-retention')

  function seedOrder(userId, overrides = {}) {
    const id = mock.state.nextBillingOrderId++
    const now = new Date().toISOString()
    mock.state.billingOrders.push({
      id,
      user_id: userId,
      order_no: `NURI-TEST-${id}`,
      pg_payment_id: null,
      pg_provider: null,
      plan_id: 'standard',
      amount_krw: 4900,
      kind: 'subscribe',
      status: 'pending',
      product_type: 'subscription',
      product_id: null,
      is_test_mode: true,
      created_at: now,
      updated_at: now,
      ...overrides,
    })
    return id
  }

  // --- 1. 결제 이력이 없는 회원 탈퇴 ---
  mock.reset()
  mock.seedUser(1, { email: 'nobilling@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 1, 0, 'nobilling@test.com')
    const res = mockRes()
    await deleteHandler({ method: 'DELETE', headers: { cookie } }, res)
    t.assert(res.statusCode === 200 && res.body.deleted === true, '결제 이력이 없어도 탈퇴는 정상 처리된다')
    t.assert(res.body.billingRecordsArchived === 0, '결제 이력이 없으면 보존된 거래기록 수는 0이다')
    t.assert(!mock.state.users.has(1), '탈퇴한 회원은 users에서 사라진다')
    t.assert(mock.state.retainedBillingRecords.length === 0, '결제 이력이 없으면 보존 테이블에도 아무것도 남지 않는다')
    const event = mock.state.accountDeletionEvents.find((e) => e.original_user_id === 1)
    t.assert(event && event.status === 'completed' && event.billing_records_archived === 0, '탈퇴 감사 로그가 completed/0건으로 남는다')
  }

  // --- 2. 결제 이력이 있는 회원 탈퇴 (여러 상태 혼합: paid/failed/
  // canceled/pending/refunded — "환불 진행 중"에 해당하는 명시적
  // 상태가 코드에 없어 이미 'refunded'로 종결된 주문으로 대신 검증) ---
  mock.reset()
  mock.seedUser(2, { email: 'withbilling@test.com' })
  const paidId = seedOrder(2, { status: 'paid', pg_payment_id: 'pk-1', pg_provider: 'toss' })
  const failedId = seedOrder(2, { status: 'failed' })
  const canceledId = seedOrder(2, { status: 'canceled' })
  const pendingId = seedOrder(2, { status: 'pending' })
  const refundedId = seedOrder(2, { status: 'refunded', pg_payment_id: 'pk-2' })
  mock.seedConversation(10, 2, '대화')
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'withbilling@test.com')
    const res = mockRes()
    await deleteHandler({ method: 'DELETE', headers: { cookie } }, res)
    t.assert(res.statusCode === 200 && res.body.billingRecordsArchived === 5, '5건의 결제 기록(대기·완료·실패·취소·환불)이 모두 보존으로 옮겨진다')
    t.assert(mock.state.billingOrders.filter((o) => o.user_id === 2).length === 0, '탈퇴 후 billing_orders에는 이 회원의 행이 남지 않는다')
    t.assert(!mock.state.conversations.has(10), '대화 등 일반 데이터는 그대로 삭제된다')

    const archived = mock.state.retainedBillingRecords.filter((r) => r.original_user_id === 2)
    t.assert(archived.length === 5, '보존 테이블에 5건이 그대로 들어간다')
    const byOrderId = Object.fromEntries(archived.map((r) => [r.original_order_id, r]))
    t.assert(byOrderId[paidId].status === 'paid' && byOrderId[paidId].amount_krw === 4900, '결제 완료 주문의 금액·상태가 그대로 보존된다')
    t.assert(byOrderId[pendingId].status === 'pending', '결제 대기 중이던 주문도 그대로 보존된다(차단하지 않음)')
    t.assert(byOrderId[refundedId].status === 'refunded', '환불된 주문도 보존된다')
    t.assert(archived.every((r) => r.account_email_snapshot === 'withbilling@test.com'), '탈퇴 시점의 이메일이 거래 당사자 식별정보로 함께 보존된다')
    const fiveYearsFromNow = new Date()
    fiveYearsFromNow.setUTCFullYear(fiveYearsFromNow.getUTCFullYear() + 5)
    t.assert(
      archived.every((r) => Math.abs(new Date(r.retention_until).getTime() - fiveYearsFromNow.getTime()) < 60_000),
      '보존기간은 전자상거래법상 가장 긴 5년으로 설정된다',
    )
    t.assert(
      !archived.some((r) => 'password_hash' in r || 'content' in r || 'knowledge' in r),
      '보존 기록에는 비밀번호·대화·학습정보 등 불필요한 정보가 전혀 복사되지 않는다',
    )
  }

  // --- 3. 중복 탈퇴 요청: 같은 계정을 두 번 지우려 하면 두 번째는
  // 404로 끝나고, 보존 기록도 두 번 쌓이지 않는다 ---
  mock.reset()
  mock.seedUser(3, { email: 'dup@test.com' })
  seedOrder(3, { status: 'paid' })
  {
    const result = await accountDeletion.deleteAccountWithRetention(3, 'dup@test.com')
    t.assert(result.billingRecordsArchived === 1, '첫 번째 탈퇴 요청은 정상 처리되어 1건을 보존한다')

    let threw = null
    try {
      await accountDeletion.deleteAccountWithRetention(3, 'dup@test.com')
    } catch (err) {
      threw = err
    }
    t.assert(threw instanceof accountDeletion.AccountNotFoundError, '중복 탈퇴 요청은 AccountNotFoundError로 끝난다')
    t.assert(mock.state.retainedBillingRecords.filter((r) => r.original_user_id === 3).length === 1, '중복 요청으로 보존 기록이 두 번 쌓이지 않는다')
    const completedEvents = mock.state.accountDeletionEvents.filter((e) => e.original_user_id === 3 && e.status === 'completed')
    t.assert(completedEvents.length === 1, '성공 감사 로그도 한 번만 남는다(중복 요청은 실패 로그도 남기지 않는, 재시도성 정상 결과로 취급)')
  }

  // --- 4. 분리 보관 도중 실패: 회원 데이터도, 기존 결제 기록도 전혀
  // 건드려지지 않아야 한다(원자적 롤백) ---
  mock.reset()
  mock.seedUser(4, { email: 'archivefail@test.com' })
  seedOrder(4, { status: 'paid' })
  {
    mock.state.forceBillingArchiveFailure = true
    let threw = null
    try {
      await accountDeletion.deleteAccountWithRetention(4, 'archivefail@test.com')
    } catch (err) {
      threw = err
    } finally {
      mock.state.forceBillingArchiveFailure = false
    }
    t.assert(threw instanceof Error, '보존 과정이 실패하면 예외가 그대로 전파된다')
    t.assert(mock.state.users.has(4), '보존 실패 시 회원 데이터는 삭제되지 않는다(원자적 롤백)')
    t.assert(mock.state.billingOrders.filter((o) => o.user_id === 4).length === 1, '보존 실패 시 기존 결제 기록도 그대로 남는다')
    t.assert(mock.state.retainedBillingRecords.filter((r) => r.original_user_id === 4).length === 0, '보존 실패 시 보존 테이블에도 아무것도 쌓이지 않는다')
    const failedEvent = mock.state.accountDeletionEvents.find((e) => e.original_user_id === 4 && e.status === 'failed')
    t.assert(failedEvent && failedEvent.error_message, '실패 사실과 오류 메시지가 감사 로그에 남는다')
  }

  // --- 5. 법정 보존기간 경과: 만료된 보존 기록만 파기되고, 아직 기간이
  // 남은 기록은 그대로 남는다 ---
  mock.reset()
  mock.seedUser(5, { email: 'expired@test.com' })
  mock.seedUser(6, { email: 'notyet@test.com' })
  seedOrder(5, { status: 'paid' })
  seedOrder(6, { status: 'paid' })
  {
    await accountDeletion.deleteAccountWithRetention(5, 'expired@test.com')
    await accountDeletion.deleteAccountWithRetention(6, 'notyet@test.com')

    const expiredRecord = mock.state.retainedBillingRecords.find((r) => r.original_user_id === 5)
    expiredRecord.retention_until = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() // 어제 만료됨

    const purgeResult = await billingRetention.purgeExpiredRetainedBillingRecords()
    t.assert(purgeResult.purgedCount === 1, '기간이 지난 보존 기록 1건만 파기된다')
    t.assert(mock.state.retainedBillingRecords.every((r) => r.original_user_id !== 5), '만료된 보존 기록은 실제로 지워진다')
    t.assert(mock.state.retainedBillingRecords.some((r) => r.original_user_id === 6), '보존기간이 남은 기록은 파기되지 않는다')
  }

  // --- 6. 보존된 거래기록에 대한 미인가 접근 차단 ---
  mock.reset()
  mock.seedUser(7, { email: 'target@test.com' })
  seedOrder(7, { status: 'paid' })
  await accountDeletion.deleteAccountWithRetention(7, 'target@test.com')
  {
    delete process.env.ADMIN_EMAILS
    let threw = null
    try {
      await billingRetention.getRetainedBillingSummaryForAdmin({ email: 'nobody@test.com' })
    } catch (err) {
      threw = err
    }
    t.assert(threw instanceof billingRetention.RetainedBillingAccessDeniedError, '관리자가 아니면 보존 기록 요약 조회가 거부된다')

    let threw2 = null
    try {
      await billingRetention.listRetainedBillingRecordsForAdmin({ email: 'nobody@test.com' }, 7)
    } catch (err) {
      threw2 = err
    }
    t.assert(threw2 instanceof billingRetention.RetainedBillingAccessDeniedError, '관리자가 아니면 특정 회원의 보존 기록 상세 조회도 거부된다')

    process.env.ADMIN_EMAILS = 'admin@nuri.ai'
    const summary = await billingRetention.getRetainedBillingSummaryForAdmin({ email: 'admin@nuri.ai' })
    t.assert(summary.totalRecords >= 1, '관리자는 보존 기록 요약을 조회할 수 있다')

    const list = await billingRetention.listRetainedBillingRecordsForAdmin({ email: 'Admin@Nuri.AI' }, 7)
    t.assert(list.length === 1 && list[0].account_email_snapshot === 'target@test.com', '관리자는 대소문자와 무관하게 특정 회원의 보존 기록 상세를 조회할 수 있다')
    delete process.env.ADMIN_EMAILS
  }

  // --- 7. 기존 결제 승인 기능과의 충돌 없음(코드 검토): billing.ts는
  // 이번 작업에서 전혀 수정하지 않았다 ---
  {
    const fs = require('fs')
    const billingSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/billing.ts'), 'utf8')
    t.assert(!billingSrc.includes('retained_billing_records') && !billingSrc.includes('accountDeletion'), '기존 결제 승인 로직(billing.ts)은 이번 보존 기능과 전혀 엮이지 않는다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
