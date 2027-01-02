import { sql } from './db'

// 지시서(백업·복구 안전성 보완 2번째 라운드 — 첨부파일 손실 위험 개선):
// Vercel Blob 파일을 실제로 지우는 유일한 코드 경로(api/account/
// delete.ts)에 (1) 삭제 전 URL이 우리 Blob 스토어 소유인지 검증하고
// (2) 삭제 시도·성공·건너뜀 건수를 감사 로그로 남긴다. 로그에는 파일
// URL이나 내용은 전혀 담지 않는다 — 숫자(건수)와 트리거 이름뿐이다.
// (api/conversations/[id].ts도 같은 호스트 검증 함수를 자체적으로
// 갖고 있다 — 서로 다른 목적의 독립된 코드라 공유하지 않고 그대로
// 둔다. 기존 관리자 파일들이 isAdminEmail을 의도적으로 복제해 쓰는
// 것과 같은 이유다.)
// 지시서(Preview 전용 Blob 저장소 연동 2차 검증): api/conversations/
// [id].ts의 isTrustedBlobUrl과 같은 이유로 같은 조건을 독립적으로 둔다
// — 격리된 Solar/장기기억 Preview에서는 삭제 대상도 테스트 전용
// 저장소 하나로 좁혀, 운영 Blob 파일은 애초에 "신뢰됨" 판정조차 받지
// 못하게 한다(del() 호출에 넘어갈 일이 없다).
const isolatedBlobPreview = process.env.VERCEL_ENV === 'preview' &&
  (process.env.NURI_MEMORY_ENABLED === 'true' || process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true')
const ISOLATED_PREVIEW_BLOB_HOST = 'nyhxm88tfowsmp5t.public.blob.vercel-storage.com'

export function isTrustedBlobUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    if (protocol !== 'https:') return false
    if (isolatedBlobPreview) return hostname === ISOLATED_PREVIEW_BLOB_HOST
    return hostname.endsWith('.public.blob.vercel-storage.com')
  } catch {
    return false
  }
}

let blobDeletionLogTableReady: Promise<unknown> | null = null

export function ensureBlobDeletionLogTable() {
  if (!blobDeletionLogTableReady) {
    blobDeletionLogTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS blob_deletion_events (
          id SERIAL PRIMARY KEY,
          trigger TEXT NOT NULL,
          attempted_count INTEGER NOT NULL,
          deleted_count INTEGER NOT NULL,
          skipped_untrusted_count INTEGER NOT NULL,
          failed BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS blob_deletion_events_created_idx
          ON blob_deletion_events (created_at DESC)
      `
    })().catch((err) => {
      blobDeletionLogTableReady = null
      throw err
    })
  }
  return blobDeletionLogTableReady
}

export interface BlobDeletionOutcome {
  trigger: string
  attemptedCount: number
  deletedCount: number
  skippedUntrustedCount: number
  failed: boolean
}

// 감사 로그 기록 실패가 실제 탈퇴/삭제 처리를 막아서는 안 된다 —
// 호출부에서 이미 try/catch로 감싸 쓰는 것을 전제로, 여기서는 그대로
// 두어 호출부가 최종 책임을 지게 한다(account/delete.ts의 최상위
// try/catch가 전체를 감싸고 있어 이중 보호가 된다).
export async function recordBlobDeletionEvent(outcome: BlobDeletionOutcome) {
  await ensureBlobDeletionLogTable()
  await sql`
    INSERT INTO blob_deletion_events (trigger, attempted_count, deleted_count, skipped_untrusted_count, failed)
    VALUES (${outcome.trigger}, ${outcome.attemptedCount}, ${outcome.deletedCount}, ${outcome.skippedUntrustedCount}, ${outcome.failed})
  `
}

export interface BlobDeletionEventRow {
  id: number
  trigger: string
  attempted_count: number
  deleted_count: number
  skipped_untrusted_count: number
  failed: boolean
  created_at: string
}

// 관리자 화면(지시서 5번 "감사 로그")이 쓸 조회 — 최근 N건만.
export async function listRecentBlobDeletionEvents(limit = 20) {
  await ensureBlobDeletionLogTable()
  const result = await sql<BlobDeletionEventRow>`
    SELECT id, trigger, attempted_count, deleted_count, skipped_untrusted_count, failed, created_at
    FROM blob_deletion_events
    ORDER BY created_at DESC
    LIMIT ${limit}
  `
  return result.rows
}
