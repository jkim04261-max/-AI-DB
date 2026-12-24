import { randomUUID } from 'node:crypto'
import { sql } from './db'
import { reserveBudget, settleBudget, perCallReserveUsd, recordAiUsageEvent, monthlyBudgetUsd } from './aiUsage'

export const MEMORY_MODEL = 'gemini-embedding-2'
export const MEMORY_DIMENSIONS = 768
const MAX_TEXT = 4000
const MAX_RESULTS = 4
const FEATURE = 'memory_embedding'

export function memoryAvailable() {
  return process.env.NURI_MEMORY_ENABLED === 'true'
}

export function memoryText(text: string) {
  return text.trim().slice(0, MAX_TEXT)
}

// Stores only rows explicitly linked to a user-authored source message.
// Consent revision prevents an older in-flight request from saving after opt-out/re-enable.
export async function getMemoryConsent(userId: number): Promise<string | null> {
  if (!memoryAvailable()) return null
  const result = await sql<{ revision: string }>`
    SELECT revision FROM public.nuri_memory_preferences
    WHERE user_id = ${userId} AND enabled = true
  `
  return result.rows[0]?.revision ?? null
}

export async function getMemoryPreference(userId: number) {
  const exists = await sql<{ table_name: string | null }>`
    SELECT to_regclass('public.nuri_memory_preferences')::text AS table_name
  `
  if (!exists.rows[0]?.table_name) return { available: false, enabled: false }
  const result = await sql<{ enabled: boolean }>`
    SELECT enabled FROM public.nuri_memory_preferences WHERE user_id = ${userId}
  `
  return { available: memoryAvailable(), enabled: result.rows[0]?.enabled === true }
}

export async function setMemoryPreference(userId: number, enabled: boolean) {
  if (enabled && !memoryAvailable()) throw new Error('MEMORY_UNAVAILABLE')
  const revision = randomUUID()
  await sql`
    INSERT INTO public.nuri_memory_preferences (user_id, enabled, revision)
    VALUES (${userId}, ${enabled}, ${revision})
    ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled,
      revision = EXCLUDED.revision, updated_at = now()
  `
  // Any concurrent write must lock the preference row and match its revision.
  // Once disabled, older writes cannot pass. Also works while global flag is off.
  if (!enabled) {
    await sql`DELETE FROM public.nuri_memories WHERE user_id = ${userId}`
  }
  return { available: memoryAvailable(), enabled }
}

export function vectorLiteral(values: unknown): string {
  if (!Array.isArray(values) || values.length !== MEMORY_DIMENSIONS ||
      !values.every((v) => typeof v === 'number' && Number.isFinite(v)) ||
      !values.some((v) => v !== 0)) {
    throw new Error('INVALID_MEMORY_VECTOR')
  }
  return JSON.stringify(values)
}

// Gemini Embedding 2 uses asymmetric text prefixes instead of taskType.
// No attachments, documents or AI-generated replies are embedded.
export async function embedMemory(text: string, purpose: 'query' | 'document', userId: number): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey || !memoryAvailable()) throw new Error('MEMORY_UNAVAILABLE')
  const value = memoryText(text)
  if (!value) throw new Error('EMPTY_MEMORY_TEXT')
  const formatted = purpose === 'query'
    ? `task: search result | query: ${value}`
    : `title: none | text: ${value}`
  // EmbedContent does not consistently report token count. UTF-8 byte count is
  // a deliberately conservative usage estimate; exact billing is provider-side.
  const estimatedTokens = Buffer.byteLength(formatted, 'utf8')
  const configuredPrice = Number(process.env.GEMINI_EMBEDDING_PRICE_PER_1M_USD || '0.20')
  const price = Number.isFinite(configuredPrice) && configuredPrice >= 0 ? configuredPrice : 0.20
  const costUsd = estimatedTokens * price / 1_000_000
  const reserve = perCallReserveUsd()
  const extra = Math.max(0, costUsd - reserve)
  const budget = monthlyBudgetUsd()
  if (budget !== null && reserve + extra > budget) throw new Error('MEMORY_BUDGET_EXCEEDED')
  const reservation = await reserveBudget(userId, FEATURE, extra)
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MEMORY_MODEL}:embedContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ content: { parts: [{ text: formatted }] }, outputDimensionality: MEMORY_DIMENSIONS }),
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) throw new Error('MEMORY_EMBEDDING_FAILED')
    const data = await response.json() as { embedding?: { values?: unknown } }
    return vectorLiteral(data.embedding?.values)
  } finally {
    // Account conservatively even when the upstream result is unknown.
    await recordAiUsageEvent({ userId, feature: FEATURE, model: MEMORY_MODEL,
      inputTokens: estimatedTokens, outputTokens: 0, totalTokens: estimatedTokens, costUsd })
      .catch(() => console.warn('[memory] embedding usage record failed'))
    await settleBudget(reservation, costUsd - reserve - extra)
      .catch(() => console.warn('[memory] embedding budget settlement failed'))
  }
}

export async function recallMemory(userId: number, conversationId: number, revision: string, text: string): Promise<string[]> {
  if (!memoryAvailable() || !memoryText(text)) return []
  // Avoid an extra provider call until another conversation has saved memory.
  const prior = await sql<{ id: number }>`
    SELECT n.id FROM public.nuri_memories n
    JOIN public.messages m ON m.id = n.message_id
    JOIN public.conversations c ON c.id = m.conversation_id AND c.user_id = n.user_id
    JOIN public.nuri_memory_preferences p ON p.user_id = n.user_id
    WHERE n.user_id = ${userId} AND p.enabled AND p.revision = ${revision}
      AND n.memory_type = 'chat' AND n.embedding_model = ${MEMORY_MODEL}
      AND c.id <> ${conversationId} AND m.role = 'user'
    LIMIT 1
  `
  if (!prior.rows.length) return []
  const vector = await embedMemory(text, 'query', userId)
  const result = await sql<{ content: string; distance: number }>`
    SELECT n.content, n.embedding <=> ${vector}::vector AS distance
    FROM public.nuri_memories n
    JOIN public.messages m ON m.id = n.message_id
    JOIN public.conversations c ON c.id = m.conversation_id AND c.user_id = n.user_id
    JOIN public.nuri_memory_preferences p ON p.user_id = n.user_id
    WHERE n.user_id = ${userId} AND p.enabled AND p.revision = ${revision}
      AND n.memory_type = 'chat' AND n.embedding_model = ${MEMORY_MODEL}
      AND c.id <> ${conversationId} AND m.role = 'user'
    ORDER BY n.embedding <=> ${vector}::vector
    LIMIT ${MAX_RESULTS}
  `
  return result.rows.filter((r) => Number.isFinite(r.distance) && r.distance <= 0.45)
    .map((r) => r.content.slice(0, 1000))
}

export async function rememberMessage(userId: number, conversationId: number, messageId: number, revision: string, text: string) {
  const content = memoryText(text)
  if (!memoryAvailable() || !content) return
  const vector = await embedMemory(content, 'document', userId)
  // Enforce ownership at insertion, not just when the API loads the conversation.
  // Lock consent row so an opt-out can delete any completed insert afterwards.
  await sql`
    WITH consent AS (
      SELECT user_id FROM public.nuri_memory_preferences
      WHERE user_id = ${userId} AND enabled AND revision = ${revision}
      FOR UPDATE
    )
    INSERT INTO public.nuri_memories
      (user_id, memory_type, source_key, content, embedding_model, embedding, message_id)
    SELECT c.user_id, 'chat', m.id::text, ${content}, ${MEMORY_MODEL}, ${vector}::vector, m.id
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    JOIN consent p ON p.user_id = c.user_id
    WHERE m.id = ${messageId} AND c.id = ${conversationId} AND c.user_id = ${userId} AND m.role = 'user'
    ON CONFLICT (user_id, memory_type, source_key, embedding_model) DO NOTHING
  `
}

// Memory is optional: a missing migration, quota failure or unavailable
// embedding service must never prevent an existing chat from responding.
export async function prepareMemory(userId: number, conversationId: number, text: string) {
  if (!memoryAvailable() || !memoryText(text)) return { revision: null, recalled: [] as string[] }
  try {
    const revision = await getMemoryConsent(userId)
    if (!revision) return { revision: null, recalled: [] as string[] }
    const recalled = await recallMemory(userId, conversationId, revision, text).catch(() => {
      console.warn('[memory] recall unavailable')
      return [] as string[]
    })
    return { revision, recalled }
  } catch {
    console.warn('[memory] consent unavailable')
    return { revision: null, recalled: [] as string[] }
  }
}

export async function saveMemorySafely(userId: number, conversationId: number, messageId: number, revision: string | null, text: string) {
  if (!revision) return
  try {
    if (await getMemoryConsent(userId) === revision) {
      await rememberMessage(userId, conversationId, messageId, revision, text)
    }
  } catch {
    console.warn('[memory] save unavailable')
  }
}
