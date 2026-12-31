// 지시서(Preview 전용 Blob 저장소 연동 2차 검증) 2번: 격리된 Solar/
// 장기기억 Preview에서는 api/conversations/[id].ts·api/_lib/
// blobAudit.ts의 isTrustedBlobUrl이 운영 Blob 저장소 전체가 아니라
// 테스트 전용 저장소 하나(nyhxm88tfowsmp5t.public.blob.vercel-storage.com)
// 만 신뢰하는지 검증한다 — 혹시 다른 호스트의 Blob URL이 메시지에
// 들어오더라도 격리 Preview가 그 파일을 가져와 분석하지 못하게
// 막는다(이중 방어선).
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.GEMINI_API_KEY = 'fake-key-for-ci-only'
  process.env.DAILY_QUESTION_LIMIT_ENABLED = 'false'

  const t = new Tracker('blob-attachment-host-isolation')
  const savedEnv = {}
  for (const k of ['VERCEL_ENV', 'NURI_SOLAR_PREVIEW_ENABLED', 'NURI_MEMORY_ENABLED', 'NURI_TEST_POSTGRES_URL', 'AI_MONTHLY_BUDGET_USD']) {
    savedEnv[k] = process.env[k]
  }

  try {
    process.env.VERCEL_ENV = 'preview'
    process.env.NURI_SOLAR_PREVIEW_ENABLED = 'true'
    process.env.AI_MONTHLY_BUDGET_USD = '10'
    process.env.NURI_TEST_POSTGRES_URL = 'postgresql://user:pass@ep-royal-mouse-avtv9xzm-pooler.us-east-1.aws.neon.tech/neondb'

    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    global.fetch = async (url) => {
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'mock answer' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(50, { tokenVersion: 0 })
    mock.seedConversation(500, 50)
    const cookie = cookieHeaderFor(auth, 50, 0)

    // --- 1. 격리 Preview에서 테스트 전용 저장소 호스트는 그대로
    // 신뢰된다(회귀 확인) ---
    {
      const res = mockRes()
      await convHandler(
        {
          method: 'POST',
          query: { id: '500' },
          body: {
            text: '사진 봐줘',
            attachments: [{ url: 'https://nyhxm88tfowsmp5t.public.blob.vercel-storage.com/a.png', mimeType: 'image/png', name: 'a.png' }],
          },
          headers: { cookie, host: 'test.local' },
        },
        res,
      )
      t.assert(res.statusCode === 201, '격리 Preview에서도 테스트 전용 저장소 호스트의 첨부파일은 정상 접수된다(201)')
    }

    // --- 2. 격리 Preview에서 "다른" Blob 호스트(운영 저장소라고
    // 가정)는 신뢰되지 않아 요청 자체가 거부된다 ---
    {
      const res = mockRes()
      await convHandler(
        {
          method: 'POST',
          query: { id: '500' },
          body: {
            text: '이 운영 파일 좀 봐줘',
            attachments: [{ url: 'https://prod-store-abc123.public.blob.vercel-storage.com/secret.png', mimeType: 'image/png', name: 'secret.png' }],
          },
          headers: { cookie, host: 'test.local' },
        },
        res,
      )
      t.assert(res.statusCode === 400, '격리 Preview에서는 운영 Blob 호스트의 첨부파일이 거부된다(400) — 분석 자체가 시작되지 않는다')
    }

    // --- 3. 일반 환경(격리 아님)에서는 지금까지처럼 .public.blob.
    // vercel-storage.com 전체가 신뢰된다(회귀 확인) ---
    delete process.env.VERCEL_ENV
    delete process.env.NURI_SOLAR_PREVIEW_ENABLED
    mock.reset()
    const normalConvHandler = bundle('api/conversations/[id].ts').default
    mock.seedUser(51, { tokenVersion: 0 })
    mock.seedConversation(510, 51)
    const cookie2 = cookieHeaderFor(auth, 51, 0)
    {
      const res = mockRes()
      await normalConvHandler(
        {
          method: 'POST',
          query: { id: '510' },
          body: {
            text: '사진 봐줘',
            attachments: [{ url: 'https://any-store-xyz.public.blob.vercel-storage.com/a.png', mimeType: 'image/png', name: 'a.png' }],
          },
          headers: { cookie: cookie2, host: 'test.local' },
        },
        res,
      )
      t.assert(res.statusCode === 201, '일반 환경(Production·비격리 Preview)에서는 임의의 운영 Blob 호스트가 그대로 신뢰된다(회귀 없음)')
    }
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
