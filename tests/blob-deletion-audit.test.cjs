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
const delOptions = []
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
    del: async (urls, options) => {
      delCalls.push(urls)
      delOptions.push(options)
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

  // --- 6. 지시서(Preview 전용 Blob 저장소 연동): 격리된 Solar/장기기억
  // Preview에서는 del()도 반드시 테스트 전용 토큰을 쓴다 ---
  const savedEnv = {}
  for (const k of ['VERCEL_ENV', 'NURI_SOLAR_PREVIEW_ENABLED', 'NURI_MEMORY_ENABLED', 'NURI_TEST_BLOB_READ_WRITE_TOKEN', 'NURI_TEST_POSTGRES_URL']) {
    savedEnv[k] = process.env[k]
  }
  try {
    process.env.VERCEL_ENV = 'preview'
    process.env.NURI_SOLAR_PREVIEW_ENABLED = 'true'
    delete process.env.NURI_MEMORY_ENABLED
    // 실제 Vercel이 발급하는 대로 storeId에 대소문자가 섞인 형태
    // (nYHXm88tFowSmp5T) — 이게 바로 실제 Preview에서 삭제가 조용히
    // 차단됐던 재현 케이스다.
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_nYHXm88tFowSmp5T_placeholderSecret'
    // api/_lib/db.ts의 isolatedMemoryPreview도 같은 조건으로 켜지므로
    // (db.ts) 이 테스트도 격리 DB 연결 문자열을 맞춰줘야 한다.
    process.env.NURI_TEST_POSTGRES_URL = 'postgresql://user:pass@ep-royal-mouse-avtv9xzm-pooler.us-east-1.aws.neon.tech/neondb'
    // isolatedBlobPreview는 모듈 최상단 const라 번들을 다시 만들어야
    // (require 캐시를 비우고) 방금 바꾼 process.env를 반영한다 — 파일
    // 맨 위에서 한 번만 만든 deleteHandler는 그때의 env를 그대로 가진다.
    const isolatedDeleteHandler = require('./bundle.cjs').bundle('api/account/delete.ts').default

    mock.reset()
    delCalls.length = 0
    delOptions.length = 0
    mock.seedUser(7, { email: 'eve@test.com' })
    seedAttachment(mock, { conversationId: 70, userId: 7, messageId: 700, url: 'https://nyhxm88tfowsmp5t.public.blob.vercel-storage.com/eve.png' })
    const cookie7 = cookieHeaderFor(auth, 7, 0, 'eve@test.com')
    const res7 = mockRes()
    await isolatedDeleteHandler({ method: 'DELETE', headers: { cookie: cookie7 } }, res7)
    t.assert(res7.statusCode === 200 && delCalls.length === 1, '격리 Preview에서도 신뢰된 URL은 삭제가 시도된다')
    t.assert(delOptions[0].token === 'vercel_blob_rw_nYHXm88tFowSmp5T_placeholderSecret', '격리 Preview에서는 del()이 운영 토큰이 아니라 테스트 전용 토큰을 쓴다')

    // 테스트 토큰이 없으면 운영 토큰으로 넘어가지 않고 삭제 자체를
    // 건너뛴다(계정 삭제 자체는 여전히 성공해야 한다).
    delete process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN
    mock.reset()
    delCalls.length = 0
    mock.seedUser(8, { email: 'frank@test.com' })
    seedAttachment(mock, { conversationId: 80, userId: 8, messageId: 800, url: 'https://nyhxm88tfowsmp5t.public.blob.vercel-storage.com/frank.png' })
    const cookie8 = cookieHeaderFor(auth, 8, 0, 'frank@test.com')
    const res8 = mockRes()
    await isolatedDeleteHandler({ method: 'DELETE', headers: { cookie: cookie8 } }, res8)
    t.assert(res8.statusCode === 200 && res8.body.deleted === true, '테스트 Blob 토큰이 없어도 계정 삭제 자체는 성공한다')
    t.assert(delCalls.length === 0, '테스트 토큰이 없으면 운영 토큰으로 대체하지 않고 del() 자체를 호출하지 않는다')

    // 형식은 맞지만 nuri-preview-blob이 아닌 다른 저장소의 토큰 — 역시
    // 차단되어 del()이 호출되지 않는다.
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_someOtherStoreId_secret'
    mock.reset()
    delCalls.length = 0
    mock.seedUser(9, { email: 'grace@test.com' })
    seedAttachment(mock, { conversationId: 90, userId: 9, messageId: 900, url: 'https://nyhxm88tfowsmp5t.public.blob.vercel-storage.com/grace.png' })
    const cookie9 = cookieHeaderFor(auth, 9, 0, 'grace@test.com')
    const res9 = mockRes()
    await isolatedDeleteHandler({ method: 'DELETE', headers: { cookie: cookie9 } }, res9)
    t.assert(res9.statusCode === 200 && delCalls.length === 0, '형식은 맞지만 다른 저장소의 토큰은 차단되어 del()이 호출되지 않는다')

    // 지시서 2번(2차 검증): 격리 Preview에서는 신뢰 호스트가 테스트
    // 전용 저장소 하나로 좁혀진다 — 운영 Blob 호스트(다른 서브도메인)
    // URL은 isTrustedBlobUrl 자체에서 걸러져 애초에 del() 대상에
    // 들어가지 않는다(운영 파일 삭제 차단).
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_nyhxm88tfowsmp5t_placeholderSecret'
    mock.reset()
    delCalls.length = 0
    mock.seedUser(10, { email: 'henry@test.com' })
    seedAttachment(mock, { conversationId: 100, userId: 10, messageId: 1000, url: 'https://prod-store-abc123.public.blob.vercel-storage.com/henry.png' })
    const cookie10 = cookieHeaderFor(auth, 10, 0, 'henry@test.com')
    const res10 = mockRes()
    await isolatedDeleteHandler({ method: 'DELETE', headers: { cookie: cookie10 } }, res10)
    t.assert(res10.statusCode === 200, '운영 Blob 호스트 URL이 있어도 탈퇴 자체는 성공한다')
    t.assert(delCalls.length === 0, '격리 Preview에서는 운영 Blob 호스트(prod-store-abc123)의 URL이 신뢰되지 않아 삭제 대상에서 제외된다')
  } finally {
    for (const k of Object.keys(savedEnv)) {
      savedEnv[k] === undefined ? delete process.env[k] : (process.env[k] = savedEnv[k])
    }
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
