import type { VercelRequest, VercelResponse } from '@vercel/node'
import { del } from '@vercel/blob'
import { ensureConversationsTables, sql } from '../_lib/db'
import { getSessionUser, buildClearedSessionCookie } from '../_lib/auth'
import { deleteAccountWithRetention, AccountNotFoundError } from '../_lib/accountDeletion'
import { isTrustedBlobUrl, recordBlobDeletionEvent } from '../_lib/blobAudit'

// 지시서(Preview 전용 Blob 저장소 연동): api/blob/upload.ts와 같은 조건·
// 같은 원칙 — 격리된 Solar/장기기억 Preview에서는 테스트 전용 Blob
// 토큰만 쓰고, 없으면 운영 토큰으로 넘어가지 않고 삭제 자체를 건너뛴다
// (각 파일이 독립적으로 같은 판단을 하도록 일부러 중복한다 — 이
// 저장소의 isAdminEmail 중복과 같은 이유).
const isolatedBlobPreview = process.env.VERCEL_ENV === 'preview' &&
  (process.env.NURI_MEMORY_ENABLED === 'true' || process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true')

// nuri-preview-blob 저장소의 store id — api/blob/upload.ts와 동일(같은
// 이유로 독립 중복). 실제 Vercel Store ID는 store_nYHXm88tFowSmp5T
// (대소문자 섞임)이지만, 이 상수는 항상 소문자 기준값이고 토큰에서
// 뽑은 storeId는 비교 전 .toLowerCase()한다 — api/blob/upload.ts의
// 같은 주석 참고(URL 호스트는 이미 소문자로 내려오므로 그쪽은 그대로
// 비교해도 된다).
const EXPECTED_PREVIEW_BLOB_STORE_ID = 'nyhxm88tfowsmp5t'

function extractBlobStoreIdFromReadWriteToken(token: string): string {
  const [, , , storeId = ''] = token.split('_')
  return storeId.toLowerCase()
}

function resolveBlobReadWriteToken(): string | undefined {
  if (!isolatedBlobPreview) return process.env.NEW_READ_WRITE_TOKEN
  const testToken = process.env.NURI_TEST_BLOB_READ_WRITE_TOKEN
  if (!testToken || !testToken.startsWith('vercel_blob_rw_')) return undefined
  if (extractBlobStoreIdFromReadWriteToken(testToken) !== EXPECTED_PREVIEW_BLOB_STORE_ID) return undefined
  return testToken
}

// Permanently deletes the signed-in user's account and all of their data.
// The caller's identity comes only from the session cookie (session.sub) —
// never from the request body — so this can only ever delete the account
// that's actually logged in.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'DELETE') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  try {
    await ensureConversationsTables()

    // Collect the user's attachment Blob URLs before the DB rows that
    // reference them are gone, so they can still be deleted from Blob
    // storage afterward.
    const attachmentRows = await sql<{ url: string }>`
      SELECT a.url
      FROM message_attachments a
      JOIN messages m ON m.id = a.message_id
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.user_id = ${session.sub}
    `

    // 지시서(회원 탈퇴 시 법정 거래기록 분리 보존 기능 개발): 실제
    // "회원 데이터 삭제"는 deleteAccountWithRetention(api/_lib/
    // accountDeletion.ts)이 맡는다 — 전자상거래법상 보존 대상인
    // billing_orders 행을 retained_billing_records로 먼저 안전하게
    // 옮긴 뒤에만(그리고 그 개수가 맞는지 확인한 뒤에만) users 행을
    // 지운다. 이전에는 이 함수가 DELETE FROM users를 직접 실행해
    // billing_orders까지 CASCADE로 그냥 사라지게 했었다 — 지금은 그
    // 대신 보존 로직을 거친다. 그 외 동작(먼저 Blob URL을 모아두고,
    // 탈퇴 뒤 베스트에포트로 Blob 파일을 지우고, 세션 쿠키를 지우는 것)
    // 은 전혀 바꾸지 않았다.
    const result = await deleteAccountWithRetention(session.sub, session.email)

    // The account record itself (the data this endpoint promises to
    // delete) is already gone at this point. Deleting the now-orphaned
    // Blob files is a best-effort cleanup on top of that — a Blob service
    // hiccup here shouldn't make account deletion appear to have failed.
    const allUrls = attachmentRows.rows.map((r) => r.url)
    // 지시서(첨부파일 손실 위험 개선 2번째 라운드 — "안전한 삭제
    // 검증"): DB에 들어 있는 값을 그대로 del()에 넘기지 않고, 우리
    // Blob 스토어 소유 URL인지 먼저 검증한다. 정상적인 적법한 탈퇴
    // 요청이므로 신뢰되는 파일은 지연 없이 바로 지운다(휴지통 없음) —
    // 다만 형식이 깨진/신뢰할 수 없는 URL은 조용히 삭제 시도하지 않고
    // "건너뜀"으로 집계해 감사 로그에 남긴다.
    const trustedUrls = allUrls.filter(isTrustedBlobUrl)
    const skippedUntrustedCount = allUrls.length - trustedUrls.length
    let deletedCount = 0
    let deletionFailed = false
    const blobToken = resolveBlobReadWriteToken()
    if (trustedUrls.length > 0 && isolatedBlobPreview && !blobToken) {
      // 격리된 Preview인데 테스트 전용 Blob 토큰이 없다 — del()에 token을
      // undefined로 넘기면 @vercel/blob이 자체적으로 BLOB_READ_WRITE_TOKEN
      // 환경변수를 찾아 운영 저장소로 조용히 넘어갈 수 있으므로, 아예
      // del()을 호출하지 않고 "실패"로 집계한다(계정 자체 삭제는 이미
      // 끝난 뒤이므로 전체 탈퇴 처리는 막지 않는다).
      console.error('[api/account/delete] isolated preview Blob store not configured — skipping blob cleanup')
      deletionFailed = true
    } else if (trustedUrls.length > 0) {
      try {
        await del(trustedUrls, { token: blobToken })
        deletedCount = trustedUrls.length
      } catch (err) {
        console.error('[api/account/delete] failed to delete blob files', err)
        deletionFailed = true
      }
    }
    if (allUrls.length > 0) {
      try {
        await recordBlobDeletionEvent({
          trigger: 'account_deletion',
          attemptedCount: allUrls.length,
          deletedCount,
          skippedUntrustedCount,
          failed: deletionFailed,
        })
      } catch (err) {
        console.error('[api/account/delete] failed to record blob deletion audit log', err)
      }
    }

    res.setHeader('Set-Cookie', buildClearedSessionCookie())
    res.status(200).json({ deleted: true, billingRecordsArchived: result.billingRecordsArchived })
  } catch (err) {
    if (err instanceof AccountNotFoundError) {
      res.status(404).json({ error: '계정을 찾을 수 없어요.' })
      return
    }
    console.error('[api/account/delete] unexpected error', err)
    res.status(500).json({ error: '계정을 삭제하는 중 오류가 발생했어요.' })
  }
}
