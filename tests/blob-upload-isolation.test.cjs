// 지시서(Preview 전용 Blob 저장소 연동): api/blob/upload.ts가 격리된
// Solar/장기기억 Preview에서는 운영 Blob 토큰이 아니라 반드시
// NURI_TEST_BLOB_READ_WRITE_TOKEN만 쓰고, 그게 없거나 형식이 틀리면
// 운영 토큰으로 조용히 대체하지 않고 토큰 발급 자체를 차단하는지
// 검증한다. 실제 @vercel/blob/client의 handleUpload()는 호출하지
// 않는다 — 이 파일 전용 스텁으로 handleUpload에 넘어간 token 옵션만
// 캡처한다(tests/blob-deletion-audit.test.cjs와 같은
// Module._resolveFilename 패턴).
const Module = require('module')
const BLOB_CLIENT_VIRTUAL_ID = '\0@vercel/blob-client-mock-capturing'
const handleUploadCalls = []
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@vercel/blob/client') return BLOB_CLIENT_VIRTUAL_ID
  return originalResolveFilename.call(this, request, ...rest)
}
require.cache[BLOB_CLIENT_VIRTUAL_ID] = {
  id: BLOB_CLIENT_VIRTUAL_ID,
  filename: BLOB_CLIENT_VIRTUAL_ID,
  loaded: true,
  exports: {
    handleUpload: async (options) => {
      handleUploadCalls.push(options)
      return { type: 'blob.generate-client-token', clientToken: 'fake-client-token' }
    },
  },
}

const { mockRes, cookieHeaderFor } = require('./helpers.cjs')

class Tracker {
  constructor(label) { this.label = label; this.passes = 0; this.failures = [] }
  assert(cond, message) {
    if (cond) this.passes++
    else { this.failures.push(message); console.log(`  FAIL: ${message}`) }
  }
  summary() {
    console.log(`${this.label}: ${this.passes}/${this.passes + this.failures.length} passed`)
    return this.failures.length === 0
  }
}

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  const mock = require('./setup-postgres-mock.cjs')
  const auth = require('./bundle.cjs').bundle('api/_lib/auth.ts')

  const t = new Tracker('blob-upload-isolation')
  const savedEnv = {}
  for (const k of ['VERCEL_ENV', 'NURI_SOLAR_PREVIEW_ENABLED', 'NURI_MEMORY_ENABLED', 'NURI_TEST_BLOB_READ_WRITE_TOKEN', 'NEW_READ_WRITE_TOKEN', 'NURI_TEST_POSTGRES_URL']) {
    savedEnv[k] = process.env[k]
  }

  try {
    mock.reset()
    mock.seedUser(1, { email: 'alice@test.com', emailVerified: true })
    const cookie = cookieHeaderFor(auth, 1, 0, 'alice@test.com')

    // --- 1. 일반 환경(격리 Preview 아님)에서는 지금까지처럼
    // NEW_READ_WRITE_TOKEN(운영)을 그대로 쓴다 — 회귀 확인 ---
    delete process.env.VERCEL_ENV
    delete process.env.NURI_SOLAR_PREVIEW_ENABLED
    delete process.env.NURI_MEMORY_ENABLED
    process.env.NEW_READ_WRITE_TOKEN = 'vercel_blob_rw_prodStoreId_secret'
    handleUploadCalls.length = 0
    const uploadHandler1 = require('./bundle.cjs').bundle('api/blob/upload.ts').default
    const res1 = mockRes()
    await uploadHandler1({ method: 'POST', headers: { cookie }, body: { type: 'blob.generate-client-token' } }, res1)
    t.assert(res1.statusCode === 200, '일반 환경에서는 업로드 토큰 발급이 정상 처리된다')
    t.assert(handleUploadCalls.length === 1 && handleUploadCalls[0].token === 'vercel_blob_rw_prodStoreId_secret', '일반 환경에서는 운영 Blob 토큰을 그대로 쓴다')

    // --- 2. 격리된 Solar Preview + 올바른 테스트 토큰(실제 Vercel이
    // 발급하는 대로 대소문자가 섞인 storeId: nYHXm88tFowSmp5T): 테스트
    // 토큰만 쓰고 운영 토큰은 전혀 건드리지 않는다. 이 대소문자 섞인
    // 형태가 바로 실제 Preview에서 "Isolated preview Blob store token
    // does not match the expected test store" 오류를 냈던 재현
    // 케이스다 ---
    process.env.VERCEL_ENV = 'preview'
    process.env.NURI_SOLAR_PREVIEW_ENABLED = 'true'
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_nYHXm88tFowSmp5T_placeholderSecret'
    // api/_lib/db.ts의 isolatedMemoryPreview도 같은 조건으로 켜지므로
    // 격리 DB 연결 문자열도 맞춰줘야 getSessionUser가 통과한다.
    process.env.NURI_TEST_POSTGRES_URL = 'postgresql://user:pass@ep-royal-mouse-avtv9xzm-pooler.us-east-1.aws.neon.tech/neondb'
    handleUploadCalls.length = 0
    const uploadHandler2 = require('./bundle.cjs').bundle('api/blob/upload.ts').default
    const res2 = mockRes()
    await uploadHandler2({ method: 'POST', headers: { cookie }, body: { type: 'blob.generate-client-token' } }, res2)
    t.assert(res2.statusCode === 200, '격리 Preview + 대소문자 섞인 실제 형태의 테스트 토큰이면 정상 처리된다(회귀 재현 — 대소문자 때문에 차단되면 안 됨)')
    t.assert(handleUploadCalls.length === 1 && handleUploadCalls[0].token === 'vercel_blob_rw_nYHXm88tFowSmp5T_placeholderSecret', '격리 Preview에서는 운영 토큰이 아니라 테스트 전용 토큰(원래 대소문자 그대로)을 쓴다')

    // --- 3. 격리된 Solar Preview인데 테스트 토큰이 없다: 운영 토큰으로
    // 대체하지 않고 요청 자체를 차단한다(400) ---
    delete process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN
    handleUploadCalls.length = 0
    const uploadHandler3 = require('./bundle.cjs').bundle('api/blob/upload.ts').default
    const res3 = mockRes()
    await uploadHandler3({ method: 'POST', headers: { cookie }, body: { type: 'blob.generate-client-token' } }, res3)
    t.assert(res3.statusCode === 400, '테스트 토큰이 없으면 업로드 토큰 발급 요청이 차단된다(400)')
    t.assert(handleUploadCalls.length === 0, '테스트 토큰이 없으면 handleUpload() 자체가 호출되지 않는다(운영 토큰으로 몰래 넘어가지 않음)')
    t.assert(JSON.stringify(res3.body).includes('vercel_blob_rw_prodStoreId_secret') === false, '오류 응답에 운영 토큰 값이 노출되지 않는다')

    // --- 4. 격리된 Solar Preview인데 테스트 토큰 형식이 이상하다:
    // 마찬가지로 차단한다 ---
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'not-a-real-blob-token'
    handleUploadCalls.length = 0
    const uploadHandler4 = require('./bundle.cjs').bundle('api/blob/upload.ts').default
    const res4 = mockRes()
    await uploadHandler4({ method: 'POST', headers: { cookie }, body: { type: 'blob.generate-client-token' } }, res4)
    t.assert(res4.statusCode === 400 && handleUploadCalls.length === 0, '테스트 토큰 형식이 올바르지 않아도 운영 토큰으로 넘어가지 않고 차단된다')

    // --- 5. 형식(vercel_blob_rw_...)은 올바르지만 nuri-preview-blob이
    // 아닌 "다른" 저장소의 토큰이다: 접두어만으로는 통과하지만, storeId
    // 비교에서 걸려 차단되어야 한다 ---
    process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_someOtherStoreId_secret'
    handleUploadCalls.length = 0
    const uploadHandler5 = require('./bundle.cjs').bundle('api/blob/upload.ts').default
    const res5 = mockRes()
    await uploadHandler5({ method: 'POST', headers: { cookie }, body: { type: 'blob.generate-client-token' } }, res5)
    t.assert(res5.statusCode === 400 && handleUploadCalls.length === 0, '형식은 맞지만 다른 저장소(someOtherStoreId)의 토큰은 접두어 검사만으로 통과하지 않고 storeId 비교에서 차단된다')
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
