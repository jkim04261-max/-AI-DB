import type { VercelRequest, VercelResponse } from '@vercel/node'
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client'
import { getSessionUser, requireVerifiedEmail } from '../_lib/auth'

// 지시서(첨부 파일 확장): api/conversations/[id].ts의
// ALLOWED_ATTACHMENT_MIME_TYPES와 반드시 같은 목록이어야 한다 — 여기서
// 막힌 타입은 업로드 자체가 안 되므로, 둘 중 하나만 넓히면 업로드는
// 성공했는데 전송은 거부되는(또는 그 반대) 불일치가 생긴다.
const ALLOWED_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 // 8MB

// 지시서(Preview 전용 Blob 저장소 연동): Solar/장기기억 Preview는
// api/_lib/db.ts의 isolatedMemoryPreview와 정확히 같은 조건으로 켜진다
// — 같은 조건일 때만 Blob도 격리된 테스트 전용 저장소를 쓰도록
// 맞춘다. 이 조건이 아니면(일반 Preview·Production) 지금까지와 동일하게
// 운영 저장소(NEW_READ_WRITE_TOKEN)를 그대로 쓴다.
const isolatedBlobPreview = process.env.VERCEL_ENV === 'preview' &&
  (process.env.NURI_MEMORY_ENABLED === 'true' || process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true')

// nuri-preview-blob 저장소(Public, iad1)의 store id. 실제 Vercel
// Store ID는 store_nYHXm88tFowSmp5T(대소문자 섞임)이지만, 토큰·URL
// 비교는 모두 소문자로 정규화해서 한다 — URL 호스트는
// nyhxm88tfowsmp5t.public.blob.vercel-storage.com처럼 항상 소문자로
// 내려오고(URL 파서가 호스트명을 소문자화), 토큰에 박힌 storeId는
// 원래 대소문자(nYHXm88tFowSmp5T)를 그대로 담고 있어 둘을 대소문자
// 그대로 비교하면 항상 불일치한다. 이 상수는 항상 소문자 기준값이고,
// 토큰에서 뽑은 storeId는 비교 전에 반드시 .toLowerCase()한다.
const EXPECTED_PREVIEW_BLOB_STORE_ID = 'nyhxm88tfowsmp5t'

// Vercel Blob의 RW 토큰은 'vercel_blob_rw_<storeId>_<secret>' 형식이고,
// 어느 저장소에 접근하는지는 접두어가 아니라 이 storeId로 정해진다
// (@vercel/blob 자신의 parseStoreIdFromReadWriteToken과 같은 파싱 —
// node_modules/@vercel/blob/dist/chunk-YYMLUMXS.js의
// `const [, , , storeId = ""] = token.split("_")`를 그대로 따른다).
// 접두어만 맞는 "형식은 맞지만 다른 저장소"의 토큰을 막으려면 접두어
// 검사만으로는 부족하고, 이 storeId까지 비교해야 한다. 토큰 ID 검증
// (대소문자 섞인 원문을 소문자로 정규화해 비교)과 URL 호스트 검증
// (URL 파서가 이미 소문자로 내려주는 hostname을 그대로 비교)은 서로
// 다른 입력 형태라 각각 다르게 다룬다 — 이 함수는 토큰 쪽만 맡는다.
function extractBlobStoreIdFromReadWriteToken(token: string): string {
  const [, , , storeId = ''] = token.split('_')
  return storeId.toLowerCase()
}

// 격리 Preview에서 테스트 전용 Blob 토큰(NURI_TEST_BLOB_READ_WRITE_TOKEN)
// 이 없거나, 형식이 올바르지 않거나, 형식은 맞지만 nuri-preview-blob이
// 아닌 다른 저장소의 토큰이면, 운영 토큰으로 조용히 대체하지 않고
// 업로드 토큰 발급 자체를 막는다(db.ts가 테스트 DB 연결 정보가 잘못되면
// 운영 DB로 넘어가지 않고 차단하는 것과 같은 원칙). 토큰 값 자체는
// 어디에도 출력하지 않는다.
function resolveBlobReadWriteToken(): string | undefined {
  if (!isolatedBlobPreview) return process.env.NEW_READ_WRITE_TOKEN
  const testToken = process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN
  if (!testToken || !testToken.startsWith('vercel_blob_rw_')) {
    throw new Error('Isolated preview Blob store not configured')
  }
  if (extractBlobStoreIdFromReadWriteToken(testToken) !== EXPECTED_PREVIEW_BLOB_STORE_ID) {
    throw new Error('Isolated preview Blob store token does not match the expected test store')
  }
  return testToken
}

// Generates short-lived client tokens for direct browser -> Vercel Blob
// uploads (see src/pages/ChatPage.tsx), so image bytes never have to pass
// through this serverless function's own request body.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  if (!requireVerifiedEmail(session, res)) return

  try {
    const body = req.body as HandleUploadBody
    const jsonResponse = await handleUpload({
      // The Blob store connected to this project generates env vars with a
      // "NEW_" prefix instead of the SDK's default `BLOB_READ_WRITE_TOKEN`
      // (Vercel adds that prefix automatically when a name would collide,
      // and it isn't editable from the dashboard) — pass it explicitly
      // rather than relying on handleUpload()'s implicit env lookup, which
      // only ever checks `BLOB_READ_WRITE_TOKEN`. Falls back to that
      // default name (via handleUpload's own env lookup) when unset, so
      // local dev can still use the standard `BLOB_READ_WRITE_TOKEN`.
      // 격리된 Solar/장기기억 Preview에서는 위 resolveBlobReadWriteToken()
      // 이 대신 테스트 전용 토큰을 돌려준다(없으면 여기서 throw해 아래
      // catch로 빠져 400으로 안전하게 차단된다).
      token: resolveBlobReadWriteToken(),
      body,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ALLOWED_CONTENT_TYPES,
        maximumSizeInBytes: MAX_UPLOAD_BYTES,
        addRandomSuffix: true,
      }),
      onUploadCompleted: async ({ blob }) => {
        console.log('[api/blob/upload] upload completed', blob.pathname)
      },
    })
    res.status(200).json(jsonResponse)
  } catch (err) {
    console.error('[api/blob/upload] error', err)
    res.status(400).json({ error: err instanceof Error ? err.message : '업로드에 실패했어요.' })
  }
}
