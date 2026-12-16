import { sql } from './db'

// 지시서(오픈 전 필수 보완 — AI API 토큰 사용량 및 비용 통제): Gemini
// 호출마다 토큰 사용량·추정 비용을 기록하고, 월간 전체 지출이 운영자가
// 정한 예산에 도달하면 신규 Gemini 호출 자체를 막는다.
//
// 이 파일은 "대화 원문·API 키·비밀번호 등 민감정보"를 전혀 다루지
// 않는다 — 아래 두 테이블 모두 숫자(토큰 수·금액)와 feature/model 이름
// 문자열만 저장하며, 프롬프트나 응답 본문은 어디에도 넘기지 않는다.

let aiUsageTablesReady: Promise<unknown> | null = null

export function ensureAiUsageTables() {
  if (!aiUsageTablesReady) {
    aiUsageTablesReady = (async () => {
      // 호출 1건당 1행 — 사용자·기능(feature)·모델별 토큰 사용량 집계의
      // 원천 데이터. user_id는 회원 탈퇴 후에도 전체 비용 통계가 깨지지
      // 않도록 ON DELETE SET NULL(결제기록과 달리 법정 보존 대상은
      // 아니지만, 집계 목적상 행 자체를 지우지 않는 편이 안전).
      await sql`
        CREATE TABLE IF NOT EXISTS ai_usage_events (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          feature TEXT NOT NULL,
          model TEXT NOT NULL,
          input_tokens INTEGER NOT NULL DEFAULT 0,
          output_tokens INTEGER NOT NULL DEFAULT 0,
          total_tokens INTEGER NOT NULL DEFAULT 0,
          estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS ai_usage_events_user_created_idx
          ON ai_usage_events (user_id, created_at DESC)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS ai_usage_events_created_idx
          ON ai_usage_events (created_at DESC)
      `

      // 월간(UTC 달력월) 전체 지출 러닝 합계 — reserveBudget()의 원자적
      // UPDATE가 동시 요청에도 예산 상한을 넘기지 않도록 하는 유일한
      // 근거가 되는 행이다.
      await sql`
        CREATE TABLE IF NOT EXISTS ai_usage_budget_ledger (
          period TEXT PRIMARY KEY,
          spent_usd NUMERIC(12, 6) NOT NULL DEFAULT 0
        )
      `

      // 예산 초과로 실제 차단된 요청 기록 — 관리자 화면의 "제한 발생
      // 내역"용. 여기도 feature/model/시각만 남기고 민감정보는 없다.
      await sql`
        CREATE TABLE IF NOT EXISTS ai_usage_budget_blocks (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          feature TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
    })().catch((err) => {
      aiUsageTablesReady = null
      throw err
    })
  }
  return aiUsageTablesReady
}

// 모델별 1천 토큰당 단가(USD) — 운영자가 환경변수로 덮어쓸 수 있는
// "서버 측 설정"(지시서 5번). 아래 기본값은 실제 Google 과금과
// 분리된 추정치이며, 정확한 금액이 확인되기 전까지는 예산 계산의
// 안전 마진 용도로만 쓰인다.
const DEFAULT_INPUT_PRICE_PER_1K_USD = 0.0001
const DEFAULT_OUTPUT_PRICE_PER_1K_USD = 0.0004

function pricePerThousand(envName: string, fallback: number): number {
  const raw = process.env[envName]
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

export function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  const inputPrice = pricePerThousand('GEMINI_PRICE_INPUT_PER_1K_USD', DEFAULT_INPUT_PRICE_PER_1K_USD)
  const outputPrice = pricePerThousand('GEMINI_PRICE_OUTPUT_PER_1K_USD', DEFAULT_OUTPUT_PRICE_PER_1K_USD)
  return (inputTokens / 1000) * inputPrice + (outputTokens / 1000) * outputPrice
}

// 호출 전 예산을 예약할 때 쓰는 보수적 추정 1건 비용 — 실제 응답
// 토큰을 알기 전이므로, 일반적인 한 번의 대화 턴보다 넉넉하게 잡아
// "예산을 턱걸이로 넘기는 동시 요청 여러 건"에도 안전하도록 한다.
export function perCallReserveUsd(): number {
  const raw = process.env.AI_PER_CALL_RESERVE_USD
  const parsed = raw ? Number(raw) : NaN
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.01
}

// 지시서(실시간 웹 검색 및 AI 답변 정확성 개선): Gemini의 Google Search
// Grounding은 검색 쿼리 1회 실행당 토큰과는 별도로 과금되는 것으로
// 알려져 있으나, 이 저장소는 그 정확한 단가를 공식 문서로 직접
// 확인하지 못했다(이 세션의 네트워크 정책상 ai.google.dev에 접근할
// 수 없었음) — 아래 기본값은 공개적으로 알려진 범위를 참고한 보수적
// 추정치일 뿐이며, 운영자가 실제 Google 요금을 확인해 이 환경변수로
// 정확한 값을 설정해야 한다. 검색 도구가 호출에 실려 나갈 때마다 이
// 금액을 예산에서 추가로 예약해, 검색 기능이 기존 월간 예산 상한을
// 우회하지 못하게 한다(토큰 비용만으로 예산을 계산하면 실제 지출을
// 과소평가해 예산 상한의 의미가 없어진다).
export function searchGroundingFeeUsd(): number {
  const raw = process.env.AI_SEARCH_GROUNDING_FEE_USD
  const parsed = raw ? Number(raw) : NaN
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.035
}

function currentBudgetPeriod(): string {
  const now = new Date()
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
}

// 운영자가 설정하지 않으면(AI_MONTHLY_BUDGET_USD 미설정) 예산 차단
// 기능 자체가 꺼진다 — 사용량 기록은 계속되지만 호출을 막지는 않는다.
// 다른 피처 플래그(dailyLimit.ts의 DAILY_QUESTION_LIMIT_ENABLED 등)와
// 동일한 "명시적으로 켜야 작동" 원칙.
export function monthlyBudgetUsd(): number | null {
  const raw = process.env.AI_MONTHLY_BUDGET_USD
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export class AiBudgetExceededError extends Error {
  constructor() {
    super('이번 달 AI 서비스 이용량이 많아 잠시 새로운 요청을 받을 수 없어요. 내일 다시 시도해주시거나 잠시 후 다시 확인해주세요.')
    this.name = 'AiBudgetExceededError'
  }
}

export interface BudgetReservation {
  enforced: boolean
  period: string
}

// 호출 전에 먼저 예약한다 — 실패하면(예산 초과) Gemini를 아예 호출하지
// 않으므로 그 요청의 실제 비용은 0이다. 동시 요청 N개가 동시에 들어와도
// Postgres가 같은 행에 대한 UPDATE를 직렬화하므로, "모두 합이 예산 이하"
// 인 요청만 통과한다 — 읽고-나중에-쓰는 방식이 아니라 매 요청이 자기
// 몫을 원자적으로 더하려 시도하는 방식이라 레이스가 없다.
export async function reserveBudget(
  userId: number,
  feature: string,
  extraReserveUsd = 0,
): Promise<BudgetReservation> {
  const budget = monthlyBudgetUsd()
  if (budget === null) {
    return { enforced: false, period: currentBudgetPeriod() }
  }
  await ensureAiUsageTables()
  const period = currentBudgetPeriod()
  const reserve = perCallReserveUsd() + extraReserveUsd

  const result = await sql<{ spent_usd: string }>`
    INSERT INTO ai_usage_budget_ledger (period, spent_usd)
    VALUES (${period}, ${reserve})
    ON CONFLICT (period) DO UPDATE
      SET spent_usd = ai_usage_budget_ledger.spent_usd + ${reserve}
      WHERE ai_usage_budget_ledger.spent_usd + ${reserve} <= ${budget}
    RETURNING spent_usd
  `

  if (result.rows.length === 0) {
    await sql`
      INSERT INTO ai_usage_budget_blocks (user_id, feature)
      VALUES (${userId}, ${feature})
    `
    throw new AiBudgetExceededError()
  }

  return { enforced: true, period }
}

// 호출이 끝난 뒤 예약했던 추정치를 실제 금액으로 맞춘다. 호출이
// 실패해서 실제 비용이 0이면 delta는 음수(-reserve)가 되어 예약분을
// 그대로 환불하는 효과를 낸다.
export async function settleBudget(reservation: BudgetReservation, deltaUsd: number) {
  if (!reservation.enforced || deltaUsd === 0) return
  await sql`
    UPDATE ai_usage_budget_ledger
    SET spent_usd = GREATEST(0, spent_usd + ${deltaUsd})
    WHERE period = ${reservation.period}
  `
}

export interface RecordUsageInput {
  userId: number | null
  feature: string
  model: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
}

export async function recordAiUsageEvent(input: RecordUsageInput) {
  await ensureAiUsageTables()
  await sql`
    INSERT INTO ai_usage_events (user_id, feature, model, input_tokens, output_tokens, total_tokens, estimated_cost_usd)
    VALUES (${input.userId}, ${input.feature}, ${input.model}, ${input.inputTokens}, ${input.outputTokens}, ${input.totalTokens}, ${input.costUsd})
  `
}

export interface AiCostSummaryRow {
  total_tokens: string | number | null
  estimated_cost_usd: string | number | null
  call_count: string | number | null
}

export interface AiCostByModelRow {
  model: string
  total_tokens: string | number | null
  estimated_cost_usd: string | number | null
  call_count: string | number | null
}

export interface AiBudgetBlockRow {
  id: number
  user_id: number | null
  feature: string
  created_at: string
}

// 관리자 화면(지시서 9번 "사용량, 모델별 토큰, 추정 비용, 제한 발생
// 내역을 조회")이 쓸 단 하나의 조회 — 기존 api/admin/ai-usage.ts의
// 응답에 합쳐 넣을 수 있도록 한 번에 묶어서 반환한다.
export async function getAiCostSummary() {
  await ensureAiUsageTables()
  const period = currentBudgetPeriod()

  const [todayResult, monthResult, byModelResult, ledgerResult, blocksResult] = await Promise.all([
    sql<AiCostSummaryRow>`
      SELECT COALESCE(SUM(total_tokens), 0) AS total_tokens, COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd, COUNT(*) AS call_count
      FROM ai_usage_events
      WHERE created_at >= date_trunc('day', now())
    `,
    sql<AiCostSummaryRow>`
      SELECT COALESCE(SUM(total_tokens), 0) AS total_tokens, COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd, COUNT(*) AS call_count
      FROM ai_usage_events
      WHERE created_at >= date_trunc('month', now())
    `,
    sql<AiCostByModelRow>`
      SELECT model, COALESCE(SUM(total_tokens), 0) AS total_tokens, COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd, COUNT(*) AS call_count
      FROM ai_usage_events
      WHERE created_at >= date_trunc('month', now())
      GROUP BY model
      ORDER BY estimated_cost_usd DESC
    `,
    sql<{ spent_usd: string }>`
      SELECT spent_usd FROM ai_usage_budget_ledger WHERE period = ${period}
    `,
    sql<AiBudgetBlockRow>`
      SELECT id, user_id, feature, created_at FROM ai_usage_budget_blocks
      ORDER BY created_at DESC
      LIMIT 20
    `,
  ])

  const budgetCap = monthlyBudgetUsd()
  return {
    today: todayResult.rows[0],
    month: monthResult.rows[0],
    byModel: byModelResult.rows,
    budget: {
      enforced: budgetCap !== null,
      capUsd: budgetCap,
      spentUsd: ledgerResult.rows[0]?.spent_usd ?? 0,
      period,
    },
    recentBlocks: blocksResult.rows,
  }
}
