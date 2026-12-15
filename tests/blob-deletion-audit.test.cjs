// Regression suite for "첨부파일 손실 위험 개선 — 안전한 삭제 검증 +
// 감사 로그": api/account/delete.ts의 Blob 삭제 경로가 (1) 신뢰할 수
// 있는 Blob 호스트의 URL만 실제로 지우고, (2) 삭제 시도/성공/건너뜀
// 건수를 감사 로그에 남기며, (3) 본인 소유 첨부파일만 대상이 되는지
// 검증한다. 실제 @vercel/blob 호출은 하지 않는다 — 이 파일 전용 스텁을
// 사용해 del()에 넘어간 URL만 기록해 둔다(tests/account-deletion-
// retention.test.cjs와 동일한 Module._resolveFilename 패턴, 다만 여기선
// 호출을 성공시키고 인자를 캡처한다).
const Module = require('module')
const BLOB_VIRTUAL_ID = '\0@vercel/blob-mock-capturing'
const delCalls = []
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@vercel/blob') return BLOB_VIRTUAL_ID
  return originalResolveFilename.call(this, request, ...rest)
}
require.cache[BLOB_VIRTUAL_ID] = {
  id: BLOB_VIRTUAL_ID,
  filename: BLOB_VIRTUAL_ID,
  loaded: true,
  exports: {
    del: async (urls) => {
      delCalls.push(urls)
    },
  },
}

const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

function seedAttachment(mock, { conversationId, userId, messageId, url }) {
  if (!mock.state.conversations.has(conversationId)) {
    mock.state.conversations.set(conversationId, { id: conversationId, user_id: userId, title: 'test' })
  }
  mock.state.messages.push({ id: messageId, conversation_id: conversationId, role: 'user', content: '첨부', ai_provider: null, is_error: false, client_request_id: null })
  mock.state.attachments.push({ message_id: messageId, position: 0, url, mime_type: 'image/png', name: 'a.png' })
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const deleteHandler = bundle('api/account/delete.ts').default
  const statsHandler = bundle('api/admin/stats.ts').default
  process.env.ADMIN_EMAILS = 'admin@test.com'

  const t = new Tracker('blob-deletion-audit')

  // --- 1. 신뢰할 수 있는 Blob URL만 실제로 del()에 넘어간다 ---
  mock.reset()
  delCalls.length = 0
  mock.seedUser(1, { email: 'alice@test.com' })
  seedAttachment(mock, { conversationId: 10, userId: 1, messageId: 100, url: 'https://abc123.public.blob.vercel-storage.com/a.png' })
  seedAttachment(mock, { conversationId: 10, userId: 1, messageId: 101, url: 'https://evil.example.com/not-ours.png' })
  {
    const cookie = cookieHeaderFor(auth, 1, 0, 'alice@test.com')
    const res = mockRes()
    await deleteHandler({ method: 'DELETE', headers: { cookie } }, res)
    t.assert(res.statusCode === 200 && res.body.deleted === true, '정상 탈퇴 요청은 지연 없이 바로 처리된다')
    t.assert(delCalls.length === 1 && delCalls[0].length === 1, '신뢰된 Blob URL 1건만 실제 삭제 호출에 넘어간다')
    t.assert(delCalls[0][0].includes('public.blob.vercel-storage.com'), '삭제 대상은 우리 Blob 스토어 URL이다')
    const event = mock.state.blobDeletionEvents[0]
    t.assert(!!event && event.attempted_count === 2 && event.deleted_count === 1 && event.skipped_untrusted_count === 1, '감사 로그에 시도 2건·삭제 1건·건너뜀 1건이 정확히 기록된다')
    t.assert(event.trigger === 'account_deletion', '감사 로그에 트리거 이름이 남는다')
  }

  // --- 2. 감사 로그에는 URL·파일명 등 민감정보가 없다 ---
  {
    const event = mock.state.blobDeletionEvents[0]
    const keys = Object.keys(event)
    t.assert(!keys.some((k) => /url|name|path|email/i.test(k)), '감사 로그 레코드에 URL·파일명·이메일을 담는 필드가 없다')
  }

  // --- 3. 첨부파일이 없는 탈퇴는 del()도, 감사 로그도 남기지 않는다 ---
  mock.reset()
  delCalls.length = 0
  mock.seedUser(2, { email: 'bob@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'bob@test.com')
    const res = mockRes()
    await deleteHandler({ method: 'DELETE', headers: { cookie } }, res)
    t.assert(res.statusCode === 200, '첨부파일이 없어도 탈퇴는 정상 처리된다')
    t.assert(delCalls.length === 0, '지울 첨부파일이 없으면 Blob 삭제 API 자체를 호출하지 않는다')
    t.assert(mock.state.blobDeletionEvents.length === 0, '지울 대상이 없으면 감사 로그도 남기지 않는다')
  }

  // --- 4. 본인 소유 첨부파일만 삭제 대상이 된다(다른 회원 파일 보호) ---
  mock.reset()
  delCalls.length = 0
  mock.seedUser(3, { email: 'carol@test.com' })
  mock.seedUser(4, { email: 'dave@test.com' })
  seedAttachment(mock, { conversationId: 30, userId: 3, messageId: 300, url: 'https://abc.public.blob.vercel-storage.com/carol.png' })
  seedAttachment(mock, { conversationId: 40, userId: 4, messageId: 400, url: 'https://abc.public.blob.vercel-storage.com/dave.png' })
  {
    const cookie = cookieHeaderFor(auth, 3, 0, 'carol@test.com')
    const res = mockRes()
    await deleteHandler({ method: 'DELETE', headers: { cookie } }, res)
    t.assert(res.statusCode === 200, 'carol 탈퇴가 정상 처리된다')
    t.assert(delCalls.length === 1 && delCalls[0].length === 1 && delCalls[0][0].includes('carol.png'), 'carol 탈퇴는 본인 첨부파일만 지운다')
    t.assert(!delCalls[0][0].includes('dave.png'), 'dave의 첨부파일은 건드리지 않는다')
  }

  // --- 5. 관리자 통계 응답에 최근 Blob 삭제 감사 로그가 포함된다(권한 검사 포함) ---
  mock.reset()
  mock.seedUser(5, { email: 'admin@test.com' })
  mock.seedUser(6, { email: 'member@test.com' })
  await require('./bundle.cjs').bundle('api/_lib/blobAudit.ts').recordBlobDeletionEvent({
    trigger: 'account_deletion',
    attemptedCount: 1,
    deletedCount: 1,
    skippedUntrustedCount: 0,
    failed: false,
  })
  {
    const adminCookie = cookieHeaderFor(auth, 5, 0, 'admin@test.com')
    const res = mockRes()
    await statsHandler({ method: 'GET', headers: { cookie: adminCookie }, query: {} }, res)
    t.assert(res.statusCode === 200, '관리자는 통계 조회가 가능하다')
    t.assert(Array.isArray(res.body.recentBlobDeletions) && res.body.recentBlobDeletions.length === 1, '관리자 통계에 최근 Blob 삭제 감사 로그가 포함된다')

    const memberCookie = cookieHeaderFor(auth, 6, 0, 'member@test.com')
    const res2 = mockRes()
    await statsHandler({ method: 'GET', headers: { cookie: memberCookie }, query: {} }, res2)
    t.assert(res2.statusCode === 403 && res2.body.recentBlobDeletions === undefined, '일반 회원은 Blob 삭제 감사 로그를 포함한 통계 자체를 볼 수 없다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
