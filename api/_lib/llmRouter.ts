import { AiBudgetExceededError, monthlyBudgetUsd, perCallReserveUsd, recordAiUsageEvent, reserveBudget, settleBudget } from './aiUsage'
import { buildCurrentDateSystemInstruction } from './currentDateContext'
import { getGeminiReply, type GeminiChatReply, type GeminiHistoryMessage, type GeminiImageAttachment, type GeminiUsageContext } from './gemini'
import { shouldAttemptSearch } from './searchGrounding'

const MODEL = 'solar-mini-4-5'
const URL = 'https://api.upstage.ai/v1/chat/completions'
const MAX_OUTPUT_TOKENS = 2048
const MAX_INPUT_BYTES = 24_000
const TIMEOUT_MS = 8_000
const FAILURE_MESSAGE = 'AI 응답을 받지 못했어요. 잠시 후 다시 시도해주세요.'

export type ChatProvider = 'Gemini' | 'Solar'
export interface LLMChatReply extends GeminiChatReply { provider: ChatProvider }

class SolarUnavailableError extends Error {}
class SolarResponseError extends Error {}

// Preview only, with explicitly allowlisted synthetic test accounts. Production
// is not enabled even if the flag is accidentally set there.
export function isSolarPreviewUser(userId: number): boolean {
  return process.env.VERCEL_ENV === 'preview'
    && process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true'
    && (process.env.NURI_SOLAR_PREVIEW_USER_IDS ?? '').split(',').map(id => id.trim()).includes(String(userId))
    && Boolean(process.env.UPSTAGE_API_KEY)
    && monthlyBudgetUsd() !== null
    && perCallReserveUsd() > 0
}

export function estimateSolarCostUsd(input: number, output: number): number {
  // Use undiscounted published rates for conservative accounting; do not
  // assume the launch discount continues.
  return input / 1_000_000 * 0.10 + output / 1_000_000 * 0.40
}

type SolarMessage = { role: 'system' | 'user' | 'assistant'; content: string }
type SolarResponse = {
  choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }>
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown }
}

function validTokens(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000
}

async function callSolar(messages: SolarMessage[], context: GeminiUsageContext): Promise<LLMChatReply> {
  const reserve = perCallReserveUsd()
  // Existing ledger's initial INSERT can bypass its UPDATE predicate.
  // Do not issue a Solar request if even one reservation exceeds the cap.
  if ((monthlyBudgetUsd() ?? 0) < reserve) throw new AiBudgetExceededError()
  const reservation = await reserveBudget(context.userId, context.feature)
  let data: SolarResponse | undefined
  let providerError: Error | undefined
  try {
    let response: Response
    try {
      response = await fetch(URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.UPSTAGE_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, messages, stream: false, reasoning_effort: 'none', max_tokens: MAX_OUTPUT_TOKENS }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      })
    } catch {
      throw new SolarUnavailableError(FAILURE_MESSAGE)
    }
    if (!response.ok) {
      if ([401, 403, 408, 429].includes(response.status) || response.status >= 500) {
        throw new SolarUnavailableError(FAILURE_MESSAGE)
      }
      throw new SolarResponseError(FAILURE_MESSAGE)
    }
    try {
      data = await response.json() as SolarResponse
    } catch {
      throw new SolarUnavailableError(FAILURE_MESSAGE)
    }
    if (data?.choices?.[0]?.finish_reason === 'content_filter') throw new SolarResponseError(FAILURE_MESSAGE)
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw new SolarUnavailableError(FAILURE_MESSAGE)
  } catch (err) {
    providerError = err instanceof Error ? err : new SolarResponseError(FAILURE_MESSAGE)
  }

  // Account for possibly billable calls even if the network/usage report
  // failed. Keep the reservation when usage is unknown rather than refunding
  // it and silently allowing a second untracked provider call.
  const input = data?.usage?.prompt_tokens
  const output = data?.usage?.completion_tokens
  const total = data?.usage?.total_tokens
  const known = validTokens(input) && validTokens(output)
  const cost = known ? estimateSolarCostUsd(input, output) : reserve
  await recordAiUsageEvent({
    userId: context.userId, feature: context.feature, model: MODEL,
    inputTokens: known ? input : 0, outputTokens: known ? output : 0,
    totalTokens: known ? (validTokens(total) ? total : input + output) : 0, costUsd: cost,
  })
  await settleBudget(reservation, cost - reserve)
  if (providerError) throw providerError
  return { text: data!.choices![0].message!.content as string, sources: null, provider: 'Solar' }
}

export async function callLLM(
  message: string,
  history: GeminiHistoryMessage[],
  attachments: GeminiImageAttachment[] | undefined,
  usage: GeminiUsageContext,
  documentContext?: string,
  recalledMemories: string[] = [],
  memoryEnabled = false,
): Promise<LLMChatReply> {
  const gemini = async (): Promise<LLMChatReply> => ({
    ...await getGeminiReply(message, history, attachments, usage, documentContext, recalledMemories),
    provider: 'Gemini',
  })
  // Existing consent only names Gemini. Until new consent is designed,
  // memory-enabled accounts and recalled data never go to Solar.
  // All attachments and requests likely to need web grounding remain Gemini.
  if (!isSolarPreviewUser(usage.userId) || memoryEnabled || recalledMemories.length
      || attachments?.length || documentContext || shouldAttemptSearch(message)
      || /검색|인터넷|웹\s?검색|\b(search|browse|latest|weather|news|today|current)\b/i.test(message)) return gemini()
  const messages: SolarMessage[] = [
    { role: 'system', content: buildCurrentDateSystemInstruction() + ' 웹 검색 도구가 없습니다. 검색하거나 확인한 것처럼 주장하지 마세요.' },
    ...history.map(m => ({ role: m.role === 'user' ? 'user' as const : 'assistant' as const, content: m.text })),
    { role: 'user', content: message },
  ]
  const bytes = Buffer.byteLength(JSON.stringify(messages), 'utf8')
  if (bytes > MAX_INPUT_BYTES || estimateSolarCostUsd(bytes, MAX_OUTPUT_TOKENS) > perCallReserveUsd()) return gemini()
  try {
    return await callSolar(messages, usage)
  } catch (err) {
    // Only provider outages trigger fallback; budget/DB errors must not be bypassed.
    if (!(err instanceof SolarUnavailableError)) throw err
    console.warn('[llm] Solar unavailable; using Gemini')
    return gemini()
  }
}
