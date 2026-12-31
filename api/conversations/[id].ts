import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  ensureConversationsTables,
  sql,
  type ConversationRow,
  type MessageAttachmentRow,
  type MessageRow,
  type GroundingSource,
} from '../_lib/db'
import { getSessionUser, requireVerifiedEmail } from '../_lib/auth'
import {
  GeminiApiError,
  GeminiConfigError,
  type GeminiImageAttachment,
} from '../_lib/gemini'
import { callLLM, type ChatProvider } from '../_lib/llmRouter'
import { AiBudgetExceededError } from '../_lib/aiUsage'
import { prepareMemory, saveMemorySafely } from '../_lib/memory'
import {
  DAILY_QUESTION_LIMIT,
  ensureDailyUsageTable,
  isDailyLimitEnabled,
  refundQuestion,
  reserveQuestion,
  type ReserveResult,
} from '../_lib/dailyLimit'
import { DOCX_MIME_TYPE, DocumentExtractionError, buildDocumentContext, extractDocxText } from '../_lib/documentExtraction'

// 지시서(첨부 파일 확장): 이미지·PDF·TXT는 Gemini의 generateContent가
// inlineData로 직접 받는 타입이라(이미지·PDF·오디오·비디오·text/plain만
// 지원) 그대로 전달한다. DOCX는 Gemini가 바이너리를 못 읽어 서버에서
// mammoth로 텍스트를 먼저 추출한 뒤 일반 텍스트로 전달한다(아래
// fetchDocumentContext 참고) — XLSX는 npm의 공개 패키지들이 전부 이
// 저장소가 추가하기에 안전하지 않은 수준의 보안 권고(암호화되지 않은
// zip 추출 취약점, 패치되지 않은 ReDoS/프로토타입 오염)를 가지고 있어
// 이번 범위에서 제외했다(별도 PR·검토 필요 — src/lib/attachments.ts 참고).
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  DOCX_MIME_TYPE,
])

const MAX_ATTACHMENTS_PER_MESSAGE = 10

interface IncomingAttachment {
  url: string
  mimeType: string
  name: string
}

// 지시서(Preview 전용 Blob 저장소 연동 2차 검증): api/_lib/db.ts의
// isolatedMemoryPreview와 같은 조건. 격리된 Solar/장기기억 Preview에서는
// "운영 Blob 저장소 전체"가 아니라 테스트 전용 저장소 하나만 신뢰한다
// — 혹시 DB(이미 격리돼 있음)에 운영 Blob URL이 어떤 경로로든 섞여
// 들어오더라도, 이 Preview가 그 운영 파일을 가져오거나(Gemini 분석에
// 포함시키거나) 삭제하지 못하도록 막는 이중 방어선이다.
const isolatedBlobPreview = process.env.VERCEL_ENV === 'preview' &&
  (process.env.NURI_MEMORY_ENABLED === 'true' || process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true')
const ISOLATED_PREVIEW_BLOB_HOST = 'nyhxm88tfowsmp5t.public.blob.vercel-storage.com'

// Only ever fetch attachment bytes from our own Vercel Blob store, never an
// arbitrary client-supplied URL — otherwise an authenticated user could turn
// this endpoint into an SSRF proxy against internal/private addresses.
function isTrustedBlobUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    if (protocol !== 'https:') return false
    if (isolatedBlobPreview) return hostname === ISOLATED_PREVIEW_BLOB_HOST
    return hostname.endsWith('.public.blob.vercel-storage.com')
  } catch {
    return false
  }
}

// Validates the raw `attachments` field from a request body. Returns null
// (rather than throwing) on anything malformed so the caller can respond
// with a single, generic 400 — the exact shape of a bad payload isn't
// something the client needs back.
function parseIncomingAttachments(raw: unknown): IncomingAttachment[] | null {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > MAX_ATTACHMENTS_PER_MESSAGE) return null

  const attachments: IncomingAttachment[] = []
  for (const item of raw) {
    const a = item as Partial<IncomingAttachment>
    if (
      typeof a.url !== 'string' ||
      typeof a.mimeType !== 'string' ||
      typeof a.name !== 'string' ||
      !ALLOWED_ATTACHMENT_MIME_TYPES.has(a.mimeType) ||
      !isTrustedBlobUrl(a.url)
    ) {
      return null
    }
    attachments.push({ url: a.url, mimeType: a.mimeType, name: a.name })
  }
  return attachments
}

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024 // matches api/blob/upload.ts's upload-time limit, per file
// Gemini's generateContent REST API caps a request's total inline (base64)
// payload at roughly 20MB, and base64 inflates raw bytes by ~4/3 — so the
// *raw*, pre-encoding total across all of a message's attachments needs to
// stay well under that to leave room for the base64 overhead and the rest
// of the request body.
const MAX_TOTAL_ATTACHMENT_BYTES = 15 * 1024 * 1024

// Unlike the Gemini call, this has no retry — a stuck blob fetch would
// otherwise hang until Vercel's own maxDuration kills the function, which
// looks like a silent "no response" to the user instead of a clean error.
const ATTACHMENT_FETCH_TIMEOUT_MS = 10_000

// Gemini's inlineData part needs the actual base64-encoded bytes, not a URL
// (fileData/fileUri only works with files uploaded through Gemini's own
// Files API), so we fetch the blob server-side before calling Gemini.
async function fetchImageAttachment(
  attachment: IncomingAttachment,
): Promise<{ attachment: GeminiImageAttachment; byteLength: number }> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), ATTACHMENT_FETCH_TIMEOUT_MS)

  let res: Response
  try {
    res = await fetch(attachment.url, { signal: controller.signal })
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError'
    console.error('[api/conversations/[id]] attachment fetch failed', err)
    throw new Error(
      isTimeout ? '첨부 파일을 불러오는 데 시간이 너무 오래 걸려요.' : '첨부 파일을 불러오지 못했어요.',
    )
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    throw new Error('첨부 파일을 불러오지 못했어요.')
  }
  const buffer = await res.arrayBuffer()
  if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error('첨부 파일이 너무 커요.')
  }
  return {
    attachment: { mimeType: attachment.mimeType, data: Buffer.from(buffer).toString('base64') },
    byteLength: buffer.byteLength,
  }
}

// Fetches every attachment in parallel (bounded by ATTACHMENT_FETCH_TIMEOUT_MS
// regardless of count, since they run concurrently, not one after another),
// then enforces the combined-size cap Gemini's inline payload needs.
async function fetchImageAttachments(
  attachments: IncomingAttachment[],
): Promise<GeminiImageAttachment[]> {
  // DOCX는 inlineData로 보내지 않는다 — fetchDocumentContext가 별도로
  // 텍스트를 추출해 전달한다.
  const inlineAttachments = attachments.filter((a) => a.mimeType !== DOCX_MIME_TYPE)
  if (inlineAttachments.length === 0) return []

  const fetched = await Promise.all(inlineAttachments.map(fetchImageAttachment))
  const totalBytes = fetched.reduce((sum, f) => sum + f.byteLength, 0)
  if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
    throw new Error(
      `첨부 파일 전체 용량이 너무 커요 (최대 ${Math.floor(MAX_TOTAL_ATTACHMENT_BYTES / (1024 * 1024))}MB). 파일 수를 줄이거나 더 작은 파일로 시도해주세요.`,
    )
  }
  return fetched.map((f) => f.attachment)
}

// DOCX는 Gemini가 직접 읽지 못하므로 서버에서 mammoth로 텍스트를 추출해
// 하나의 문맥 문자열로 합친다. 신뢰된 Blob 호스트에서만 가져오고(SSRF
// 방지), 실제 바이트의 매직 넘버로 진짜 ZIP(.docx)인지 확인한 뒤에만
// mammoth로 파싱한다(클라이언트가 보낸 mimeType·확장자는 신뢰하지
// 않음 — 악성 파일 방어).
async function fetchDocumentContext(attachments: IncomingAttachment[]): Promise<string | undefined> {
  const docxAttachments = attachments.filter((a) => a.mimeType === DOCX_MIME_TYPE)
  if (docxAttachments.length === 0) return undefined

  const contexts: string[] = []
  for (const a of docxAttachments) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), ATTACHMENT_FETCH_TIMEOUT_MS)
    let buffer: Buffer
    try {
      const res = await fetch(a.url, { signal: controller.signal })
      if (!res.ok) throw new Error('첨부 파일을 불러오지 못했어요.')
      const arrayBuffer = await res.arrayBuffer()
      if (arrayBuffer.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('첨부 파일이 너무 커요.')
      buffer = Buffer.from(arrayBuffer)
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError'
      if (isTimeout) throw new Error('첨부 파일을 불러오는 데 시간이 너무 오래 걸려요.')
      throw err
    } finally {
      clearTimeout(timeout)
    }

    try {
      const doc = await extractDocxText(buffer)
      contexts.push(buildDocumentContext(a.name, doc))
    } catch (err) {
      if (err instanceof DocumentExtractionError) {
        throw new Error(`${a.name}: ${err.message}`)
      }
      throw err
    }
  }
  return contexts.join('\n\n')
}

// GeminiConfigError/GeminiApiError already carry a Korean, user-facing
// message (see api/_lib/gemini.ts); anything else (e.g. our own attachment
// fetch failing) is unexpected, so fall back to a generic message instead
// of risking a raw/English error reaching the chat UI.
function resolveGeminiFailureMessage(err: unknown): string {
  if (err instanceof AiBudgetExceededError) {
    return err.message
  }
  if (err instanceof GeminiConfigError) {
    console.error('[api/conversations/[id]] GEMINI_API_KEY is not configured')
    return '서버에 GEMINI_API_KEY가 설정되지 않았어요.'
  }
  if (err instanceof GeminiApiError) {
    console.error('[api/conversations/[id]] gemini error', err)
    return err.message
  }
  console.error('[api/conversations/[id]] gemini error', err)
  return err instanceof Error ? err.message : 'Gemini 응답을 받지 못했어요.'
}

// Explicit ceiling instead of relying on the platform default: comfortably
// above the Gemini call's worst case for a message with image attachments —
// a fast-failing first attempt (429/5xx), a short backoff, then a second
// attempt that runs the full 45s image timeout (see IMAGE_REQUEST_TIMEOUT_MS
// in api/_lib/gemini.ts; a timeout itself never retries, so two full
// timeouts back to back can't happen) — plus fetching up to
// MAX_ATTACHMENTS_PER_MESSAGE attachments in parallel (bounded by
// ATTACHMENT_FETCH_TIMEOUT_MS regardless of how many) and the handful of DB
// round trips this route makes, so a genuinely slow request gets a clean
// error response instead of the platform killing the function mid-request.
export const config = { maxDuration: 90 }

// GET fetches a conversation with its messages; POST appends a user message
// and the AI reply. Both live in one file (instead of GET in [id]/index.ts
// and POST in [id]/messages.ts) because Vercel's zero-config function router
// resolved POST /api/conversations/:id/messages to the GET-only handler when
// [id] existed as both a file and a sibling directory — merging removes any
// chance of that ambiguity.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  if (!requireVerifiedEmail(session, res)) return

  const id = Number(req.query.id)
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: '잘못된 대화 ID예요.' })
    return
  }

  if (req.method === 'GET') {
    await handleGet(req, res, id, session.sub)
    return
  }

  if (req.method === 'POST') {
    const body = (req.body ?? {}) as { retry?: unknown }
    if (body.retry === true) {
      await handleRetry(res, id, session.sub)
    } else {
      await handlePost(req, res, id, session.sub)
    }
    return
  }

  if (req.method === 'DELETE') {
    await handleDelete(res, id, session.sub)
    return
  }

  res.status(405).json({ error: 'Method not allowed' })
}

async function handleGet(_req: VercelRequest, res: VercelResponse, id: number, userId: number) {
  try {
    await ensureConversationsTables()

    const convResult = await sql<
      Pick<ConversationRow, 'id' | 'title' | 'created_at' | 'updated_at'>
    >`
      SELECT id, title, created_at, updated_at FROM conversations
      WHERE id = ${id} AND user_id = ${userId}
    `
    const conversation = convResult.rows[0]
    if (!conversation) {
      res.status(404).json({ error: '대화를 찾을 수 없어요.' })
      return
    }

    // @vercel/postgres's sql tag only accepts primitive params (no arrays),
    // so this can't do "attachments WHERE message_id = ANY($1)" as a second
    // query — one LEFT JOIN instead, filtered by the single conversation_id,
    // producing one row per (message, attachment) pair (or one row with
    // null attachment columns for a message with none).
    const rows = await sql<{
      message_id: number
      role: MessageRow['role']
      content: string
      ai_provider: string | null
      is_error: boolean
      attachment_url: string | null
      attachment_mime_type: string | null
      attachment_name: string | null
      grounding_sources: GroundingSource[] | null
    }>`
      SELECT m.id AS message_id, m.role, m.content, m.ai_provider, m.is_error,
        a.url AS attachment_url, a.mime_type AS attachment_mime_type, a.name AS attachment_name,
        m.grounding_sources
      FROM messages m
      LEFT JOIN message_attachments a ON a.message_id = m.id
      WHERE m.conversation_id = ${id}
      ORDER BY m.created_at ASC, m.id ASC, a.position ASC
    `

    interface BuiltMessage {
      role: MessageRow['role']
      text: string
      ai: string | undefined
      error: boolean
      attachments: { url: string; mimeType: string | null; name: string | null }[]
      sources: GroundingSource[] | null
    }
    const messagesById = new Map<number, BuiltMessage>()
    const orderedMessageIds: number[] = []
    for (const row of rows.rows) {
      let msg = messagesById.get(row.message_id)
      if (!msg) {
        msg = {
          role: row.role,
          text: row.content,
          ai: row.ai_provider ?? undefined,
          error: row.is_error,
          attachments: [],
          sources: row.grounding_sources ?? null,
        }
        messagesById.set(row.message_id, msg)
        orderedMessageIds.push(row.message_id)
      }
      if (row.attachment_url) {
        msg.attachments.push({
          url: row.attachment_url,
          mimeType: row.attachment_mime_type,
          name: row.attachment_name,
        })
      }
    }

    res.status(200).json({
      conversation: {
        ...conversation,
        messages: orderedMessageIds.map((messageId) => {
          const msg = messagesById.get(messageId)!
          return {
            ...msg,
            attachments: msg.attachments.length > 0 ? msg.attachments : undefined,
            sources: msg.sources && msg.sources.length > 0 ? msg.sources : undefined,
          }
        }),
      },
    })
  } catch (err) {
    console.error('[api/conversations/[id]] unexpected error', err)
    res.status(500).json({ error: '대화를 불러오는 중 오류가 발생했어요.' })
  }
}

const DAILY_LIMIT_REACHED_MESSAGE =
  '오늘의 무료 질문 10회를 모두 사용했습니다. 내일 다시 이용할 수 있습니다.'

interface ReplayResult {
  userMessage: { role: 'user'; text: string; attachments: IncomingAttachment[] }
  aiMessage: { role: 'ai'; ai: string; text: string; error: boolean }
}

// If `requestId` was already fully processed for this conversation (a user
// message row carrying it, plus the AI reply that followed), returns that
// same result instead of letting the caller insert a duplicate user message
// and reserve a second question for what is really one request replayed —
// by a flaky network retry, a double-tapped send button, etc. Returns null
// for "not seen before" (the normal case), so the caller proceeds as usual.
async function findReplay(conversationId: number, requestId: string): Promise<ReplayResult | null> {
  const userRow = await sql<{ id: number; content: string }>`
    SELECT id, content FROM messages
    WHERE conversation_id = ${conversationId} AND client_request_id = ${requestId} AND role = 'user'
  `
  const userMessage = userRow.rows[0]
  if (!userMessage) return null

  const attachmentsResult = await sql<MessageAttachmentRow>`
    SELECT message_id, position, url, mime_type, name
    FROM message_attachments
    WHERE message_id = ${userMessage.id}
    ORDER BY position
  `
  const attachments: IncomingAttachment[] = attachmentsResult.rows.map((a) => ({
    url: a.url,
    mimeType: a.mime_type ?? '',
    name: a.name ?? '',
  }))

  const aiRow = await sql<{ content: string; ai_provider: string | null; is_error: boolean }>`
    SELECT content, ai_provider, is_error FROM messages
    WHERE conversation_id = ${conversationId} AND role = 'ai' AND id > ${userMessage.id}
    ORDER BY id ASC
    LIMIT 1
  `
  const aiMessage = aiRow.rows[0]
  // No AI reply yet almost certainly means the earlier request never
  // finished (e.g. the function crashed between the two inserts) rather
  // than "still in flight" — a single request handles both inserts
  // synchronously. Returning null here means the retry falls through to
  // the normal insert path, which will hit the unique index on
  // (conversation_id, client_request_id) and fail with a clean 500 rather
  // than silently reprocessing — rare enough not to special-case further.
  if (!aiMessage) return null

  return {
    userMessage: { role: 'user', text: userMessage.content, attachments },
    aiMessage: {
      role: 'ai',
      ai: aiMessage.ai_provider ?? 'Gemini',
      text: aiMessage.content,
      error: aiMessage.is_error,
    },
  }
}

async function handlePost(req: VercelRequest, res: VercelResponse, id: number, userId: number) {
  const { text, attachments, requestId: rawRequestId } = (req.body ?? {}) as {
    text?: unknown
    attachments?: unknown
    requestId?: unknown
  }
  if (typeof text !== 'string') {
    res.status(400).json({ error: '메시지를 입력해주세요.' })
    return
  }
  const messageText = text.trim()
  // Client-generated idempotency key (see findReplay above). Absent or
  // malformed is treated as "no key" — the request is processed normally,
  // it just isn't protected against being replayed.
  const requestId = typeof rawRequestId === 'string' && rawRequestId ? rawRequestId : null

  const incomingAttachments = parseIncomingAttachments(attachments)
  if (incomingAttachments === null) {
    res.status(400).json({ error: '첨부 파일이 올바르지 않아요.' })
    return
  }

  // Text is required unless an image is attached — a caption-less image
  // should still be sendable.
  if (!messageText && incomingAttachments.length === 0) {
    res.status(400).json({ error: '메시지를 입력해주세요.' })
    return
  }

  try {
    await ensureConversationsTables()

    const convResult = await sql<Pick<ConversationRow, 'id'>>`
      SELECT id FROM conversations
      WHERE id = ${id} AND user_id = ${userId}
    `
    if (convResult.rows.length === 0) {
      res.status(404).json({ error: '대화를 찾을 수 없어요.' })
      return
    }

    const limitEnabled = isDailyLimitEnabled()

    if (limitEnabled && requestId) {
      await ensureDailyUsageTable()
      const replay = await findReplay(id, requestId)
      if (replay) {
        res.status(201).json(replay)
        return
      }
    }

    // Reserved *before* anything else is written, so a request that's over
    // the daily cap leaves no trace (no user message row, no attachment
    // rows) instead of saving a question that will never get an answer.
    // If this throws (DB outage, etc.), the outer catch below rejects the
    // request with a 500 — Gemini is never reached, so a DB failure here
    // can't result in unmetered calls.
    let reserved: ReserveResult | null = null
    if (limitEnabled) {
      reserved = await reserveQuestion(userId)
      if (!reserved.ok) {
        res.status(429).json({
          error: DAILY_LIMIT_REACHED_MESSAGE,
          remaining: 0,
          dailyQuestionLimit: DAILY_QUESTION_LIMIT,
        })
        return
      }
    }

    // Cap what we send Gemini as context to the most recent messages: an
    // unbounded history means both the DB round trip and the prompt (and
    // so Gemini's response time) grow with every message a conversation
    // ever had, instead of staying roughly constant per turn.
    const historyResult = await sql<Pick<MessageRow, 'role' | 'content'>>`
      SELECT role, content FROM (
        SELECT role, content, created_at, id FROM messages
        WHERE conversation_id = ${id}
        ORDER BY created_at DESC, id DESC
        LIMIT 20
      ) recent
      ORDER BY created_at ASC, id ASC
    `
    const history = historyResult.rows.map((m) => ({ role: m.role, text: m.content }))

    // Two separate INSERTs (rather than one with a conditionally-included
    // column) so this never references messages.client_request_id unless
    // the feature flag is on — that column only exists once
    // ensureDailyUsageTable() has run at least once, which only happens
    // when limitEnabled is true. With the flag off, a fresh database that
    // has never had it on must still be able to insert a plain message.
    let userMessageId: number
    if (limitEnabled) {
      const insertResult = await sql<{ id: number }>`
        INSERT INTO messages (conversation_id, role, content, client_request_id)
        VALUES (${id}, 'user', ${messageText}, ${requestId})
        RETURNING id
      `
      userMessageId = insertResult.rows[0].id
    } else {
      const insertResult = await sql<{ id: number }>`
        INSERT INTO messages (conversation_id, role, content)
        VALUES (${id}, 'user', ${messageText})
        RETURNING id
      `
      userMessageId = insertResult.rows[0].id
    }
    for (const [position, a] of incomingAttachments.entries()) {
      await sql`
        INSERT INTO message_attachments (message_id, position, url, mime_type, name)
        VALUES (${userMessageId}, ${position}, ${a.url}, ${a.mimeType}, ${a.name})
      `
    }

    const memory = await prepareMemory(userId, id, incomingAttachments.length ? '' : messageText)
    let replyText: string
    let sources: GroundingSource[] | null = null
    let isError = false
    let provider: ChatProvider = 'Gemini'
    try {
      const imageAttachments = await fetchImageAttachments(incomingAttachments)
      const documentContext = await fetchDocumentContext(incomingAttachments)
      const reply = await callLLM(messageText, history, imageAttachments, { userId, feature: 'chat' }, documentContext, memory.recalled, Boolean(memory.revision))
      replyText = reply.text
      sources = reply.sources
      provider = reply.provider
    } catch (err) {
      isError = true
      replyText = resolveGeminiFailureMessage(err)
      // The question wasn't actually answered, so it shouldn't count
      // against today's limit — give the reservation back.
      if (limitEnabled && reserved) {
        await refundQuestion(userId)
      }
    }

    await sql`
      INSERT INTO messages (conversation_id, role, ai_provider, content, is_error, grounding_sources)
      VALUES (${id}, 'ai', ${provider}, ${replyText}, ${isError}, ${sources ? JSON.stringify(sources) : null})
    `
    await sql`UPDATE conversations SET updated_at = now() WHERE id = ${id}`

    if (!isError) await saveMemorySafely(userId, id, userMessageId, memory.revision, messageText)

    const responseBody: {
      userMessage: { role: 'user'; text: string; attachments: IncomingAttachment[] }
      aiMessage: { role: 'ai'; ai: string; text: string; error: boolean; sources: GroundingSource[] | null }
      dailyQuestionLimit?: number
      remaining?: number
    } = {
      userMessage: { role: 'user', text: messageText, attachments: incomingAttachments },
      aiMessage: { role: 'ai', ai: provider, text: replyText, error: isError, sources },
    }
    if (limitEnabled && reserved) {
      responseBody.dailyQuestionLimit = DAILY_QUESTION_LIMIT
      // The refund above (if it ran) already put the DB count back, so the
      // count the client should show is one higher than what the initial
      // reservation returned.
      responseBody.remaining = isError ? reserved.remaining + 1 : reserved.remaining
    }
    res.status(201).json(responseBody)
  } catch (err) {
    console.error('[api/conversations/[id]] unexpected error', err)
    res.status(500).json({ error: '메시지를 처리하는 중 오류가 발생했어요.' })
  }
}

// Re-attempts the Gemini call for a conversation's last message without
// creating a new user message row — a retry is "try that same turn again",
// not a new turn, so the existing failed AI message row is updated in
// place instead of appending a duplicate user/AI pair.
async function handleRetry(res: VercelResponse, id: number, userId: number) {
  try {
    await ensureConversationsTables()

    const convResult = await sql<Pick<ConversationRow, 'id'>>`
      SELECT id FROM conversations
      WHERE id = ${id} AND user_id = ${userId}
    `
    if (convResult.rows.length === 0) {
      res.status(404).json({ error: '대화를 찾을 수 없어요.' })
      return
    }

    const lastRows = await sql<MessageRow>`
      SELECT * FROM messages
      WHERE conversation_id = ${id}
      ORDER BY created_at DESC, id DESC
      LIMIT 2
    `
    const [lastMessage, userMessage] = lastRows.rows
    if (!lastMessage || lastMessage.role !== 'ai' || !lastMessage.is_error) {
      res.status(400).json({ error: '다시 시도할 메시지가 없어요.' })
      return
    }
    if (!userMessage || userMessage.role !== 'user') {
      res.status(400).json({ error: '다시 시도할 메시지가 없어요.' })
      return
    }

    // Reserved only after confirming there's actually something to retry —
    // a retry on an already-succeeded or nonexistent turn is rejected above
    // without touching the quota. The original attempt for this same turn
    // never counted (it failed, and handlePost refunds on failure), so this
    // reservation is for that same logical question, not a new one.
    const limitEnabled = isDailyLimitEnabled()
    let reserved: ReserveResult | null = null
    if (limitEnabled) {
      reserved = await reserveQuestion(userId)
      if (!reserved.ok) {
        res.status(429).json({
          error: DAILY_LIMIT_REACHED_MESSAGE,
          remaining: 0,
          dailyQuestionLimit: DAILY_QUESTION_LIMIT,
        })
        return
      }
    }

    const historyResult = await sql<Pick<MessageRow, 'role' | 'content'>>`
      SELECT role, content FROM (
        SELECT role, content, created_at, id FROM messages
        WHERE conversation_id = ${id} AND id NOT IN (${lastMessage.id}, ${userMessage.id})
        ORDER BY created_at DESC, id DESC
        LIMIT 20
      ) recent
      ORDER BY created_at ASC, id ASC
    `
    const history = historyResult.rows.map((m) => ({ role: m.role, text: m.content }))

    const attachmentsResult = await sql<MessageAttachmentRow>`
      SELECT message_id, position, url, mime_type, name
      FROM message_attachments
      WHERE message_id = ${userMessage.id}
      ORDER BY position
    `
    const incomingAttachments: IncomingAttachment[] = attachmentsResult.rows.map((a) => ({
      url: a.url,
      mimeType: a.mime_type ?? '',
      name: a.name ?? '',
    }))

    const memory = await prepareMemory(userId, id, incomingAttachments.length ? '' : userMessage.content)
    let replyText: string
    let sources: GroundingSource[] | null = null
    let isError = false
    let provider: ChatProvider = 'Gemini'
    try {
      const imageAttachments = await fetchImageAttachments(incomingAttachments)
      const documentContext = await fetchDocumentContext(incomingAttachments)
      const reply = await callLLM(
        userMessage.content,
        history,
        imageAttachments,
        { userId, feature: 'chat' },
        documentContext,
        memory.recalled,
        Boolean(memory.revision),
      )
      replyText = reply.text
      sources = reply.sources
      provider = reply.provider
    } catch (err) {
      isError = true
      replyText = resolveGeminiFailureMessage(err)
      if (limitEnabled && reserved) {
        await refundQuestion(userId)
      }
    }

    await sql`
      UPDATE messages SET content = ${replyText}, is_error = ${isError}, grounding_sources = ${sources ? JSON.stringify(sources) : null}, ai_provider = ${provider}
      WHERE id = ${lastMessage.id}
    `
    await sql`UPDATE conversations SET updated_at = now() WHERE id = ${id}`

    if (!isError) await saveMemorySafely(userId, id, userMessage.id, memory.revision, userMessage.content)

    const responseBody: {
      aiMessage: { role: 'ai'; ai: string; text: string; error: boolean; sources: GroundingSource[] | null }
      dailyQuestionLimit?: number
      remaining?: number
    } = {
      aiMessage: { role: 'ai', ai: provider, text: replyText, error: isError, sources },
    }
    if (limitEnabled && reserved) {
      responseBody.dailyQuestionLimit = DAILY_QUESTION_LIMIT
      responseBody.remaining = isError ? reserved.remaining + 1 : reserved.remaining
    }
    res.status(200).json(responseBody)
  } catch (err) {
    console.error('[api/conversations/[id]] unexpected error on retry', err)
    res.status(500).json({ error: '메시지를 처리하는 중 오류가 발생했어요.' })
  }
}

// Deletes a conversation the caller owns. messages and message_attachments
// cascade-delete via their FK constraints (ON DELETE CASCADE — see
// ensureConversationsTables in api/_lib/db.ts), so this single statement is
// enough on the DB side. It does NOT delete the underlying Vercel Blob
// files for any image attachments — see the follow-up note in the PR this
// shipped in; that's a deliberate, reported scope boundary, not an
// oversight.
async function handleDelete(res: VercelResponse, id: number, userId: number) {
  try {
    await ensureConversationsTables()

    // Scoping the DELETE itself to user_id (rather than a separate
    // ownership SELECT first) is both the ownership check and the delete in
    // one round trip — a row only ever comes back if the caller owns it.
    const result = await sql<{ id: number }>`
      DELETE FROM conversations
      WHERE id = ${id} AND user_id = ${userId}
      RETURNING id
    `
    if (result.rows.length === 0) {
      res.status(404).json({ error: '대화를 찾을 수 없어요.' })
      return
    }

    res.status(200).json({ deleted: true })
  } catch (err) {
    console.error('[api/conversations/[id]] unexpected error on delete', err)
    res.status(500).json({ error: '대화를 삭제하는 중 오류가 발생했어요.' })
  }
}
