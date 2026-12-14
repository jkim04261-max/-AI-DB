import type { VercelRequest, VercelResponse } from '@vercel/node'
import { del } from '@vercel/blob'
import { ensureConversationsTables, sql } from '../_lib/db'
import { getSessionUser, buildClearedSessionCookie } from '../_lib/auth'
import { deleteAccountWithRetention, AccountNotFoundError } from '../_lib/accountDeletion'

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
    const urls = attachmentRows.rows.map((r) => r.url)
    if (urls.length > 0) {
      try {
        await del(urls, { token: process.env.NEW_READ_WRITE_TOKEN })
      } catch (err) {
        console.error('[api/account/delete] failed to delete blob files', err)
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
