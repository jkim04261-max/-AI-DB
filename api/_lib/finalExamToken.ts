import { createHmac, timingSafeEqual } from 'node:crypto'
import { type AgeTier, FINAL_EXAM_QUESTION_COUNT_BY_TIER } from './characterAge'

// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템) — 종합
// 최종 시험 전용 서명 토큰. api/_lib/objectiveQuizToken.ts와 완전히
// 같은 원칙(같은 AUTH_SECRET에서 목적별로 다른 레이블로 파생한 HMAC
// 키, 생성된 문제 전체를 토큰에 직접 서명해 넣어 correctIndex가
// 클라이언트 응답에는 내려가지 않게 함)이지만, 완전히 별도 토큰이라
// 서로 바꿔 쓸 수 없다(objective-quiz 토큰으로 final-exam을 채점하려
// 하거나 그 반대를 시도해도 서명이 안 맞아 거부된다).
// 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 토큰 자체의
// 서명 유효 기간(exp)은 더 이상 고정 10분이 아니라 실제 시험 제한
// 시간(deadlineAt)에 맞춰 동적으로 정해진다(SUBMIT_GRACE_MS 참고) —
// 아래 signFinalExamToken 참고.
const SUBMIT_GRACE_MS = 20 * 1000

// 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 2번 "연령별 필수
// 미션 및 종합 최종 시험 변경"): 연령대별 "풀세트 시험"의 고정 제한
// 시간(초) — 사양표 그대로(8~9세 90초, 10대 180초, 20대 360초, 30대
// 540초, 40대 600초, 50대 780초, 60대 1080초, 사용자 승인으로 최종
// 확정: "최종 시험 247문제, 필수 미션 428개, 전체 675개"). 40대(600초)
// 보다 50대(780초)가 더 길어 문제당 초가 연령이 오를수록 매끄럽게
// 증가하지는 않지만, 사용자가 명시한 표 값을 그대로 못박는다.
const FINAL_EXAM_DURATION_SECONDS_BY_TIER: Record<AgeTier, number> = {
  toddler: 90,
  teen: 180,
  junior_20s: 360,
  career_30s: 540,
  veteran_40s: 600,
  master_50s: 780,
  master_60s: 1080,
}

export function finalExamDurationSecondsForTier(tier: AgeTier): number {
  return FINAL_EXAM_DURATION_SECONDS_BY_TIER[tier]
}

// 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 4번 "제한 시간 및
// 시험 보안: 재시험 시간은 해당 연령의 문제당 평균 시간과 오답 문항
// 수에 비례, 재시험 최소 제한 시간은 30초"): 이 티어의 풀세트 시험이
// 쓰는 "문제당 평균 초"(고정 제한 시간 ÷ 그 티어의 정식 문제 수)를
// 오답 문항 수에 곱해 올림하되, 결과가 30초 미만이면 30초로 올린다
// (오답이 한두 개뿐이라 비례 계산 값이 너무 짧아 응시 자체가 무의미해
// 지는 것을 막는다). toddler는 예외적으로 미션 총량만큼 1:1 복습하므로
// (characterAge.ts의 "기존 8세 콘텐츠 보존" 참고)
// FINAL_EXAM_QUESTION_COUNT_BY_TIER가 아니라 fullQuestionCount를 그대로
// 받아 단가를 구한다.
const FINAL_EXAM_RETAKE_MIN_SECONDS = 30
export function finalExamRetakeDurationSeconds(tier: AgeTier, fullQuestionCount: number, retakeQuestionCount: number): number {
  const fullDuration = FINAL_EXAM_DURATION_SECONDS_BY_TIER[tier]
  const perQuestionSeconds = fullDuration / Math.max(1, fullQuestionCount || FINAL_EXAM_QUESTION_COUNT_BY_TIER[tier])
  return Math.max(FINAL_EXAM_RETAKE_MIN_SECONDS, Math.ceil(retakeQuestionCount * perQuestionSeconds))
}

export interface FinalExamTokenQuestion {
  id: string
  text: string
  choices: string[]
  correctIndex: number
  explanation: string
}

export interface FinalExamTokenPayload {
  userId: number
  characterId: number
  companionType: string
  // 지시서(전 연령대 종합 최종 시험 시스템 — 중복 응시/중복 보상
  // 방지): 이 시험이 어느 연령대 것인지 토큰에 못박는다. 토큰 발급
  // 뒤 같은 캐릭터가 이미 진화해버린 상태에서(예: 뒤로가기로 캐시된
  // 낡은 시험을 다시 제출) 제출하면, 제출 시점의 현재 티어와 이
  // 값이 달라 거부된다 — 그렇지 않으면 이미 지나간 티어의 합격
  // 처리가 다음(실제로는 아직 안 치른) 티어에 잘못 적용될 수 있다.
  tier: string
  questions: FinalExamTokenQuestion[]
  // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 이 시험의
  // 제한 시간이 끝나는 절대 시각(ms epoch) — 서버가 발급 시점에
  // 한 번만 정해 토큰에 서명해 넣는다. 클라이언트는 이 값과 자기
  // 시계를 비교해 남은 시간을 계산할 뿐이라, 새로고침·화면 이탈·
  // 모달 재진입으로 다시 마운트돼도(= 같은 토큰을 그대로 들고 있는
  // 한) 타이머가 다시 늘어나지 않는다.
  deadlineAt: number
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret) {
    throw new Error('AUTH_SECRET_MISSING')
  }
  return secret
}

function getTokenSecret(): string {
  return createHmac('sha256', getAuthSecret()).update('final-exam-token-v1').digest('base64url')
}

function sign(data: string): string {
  return createHmac('sha256', getTokenSecret()).update(data).digest('base64url')
}

export function signFinalExamToken(payload: FinalExamTokenPayload): string {
  // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 토큰 서명
  // 유효 기간은 화면에 보이는 제한 시간(payload.deadlineAt)이 끝난
  // 뒤에도 SUBMIT_GRACE_MS만큼 더 살아 있어야 한다 — 그래야 0초가
  // 되는 순간 클라이언트가 보내는 자동 제출이 네트워크 지연으로
  // 조금 늦게 서버에 닿아도 "시험이 만료되었어요" 오류 없이 정상
  // 채점된다. 자동 제출은 미응답 문항을 전부 오답으로 채워 보내므로
  // 이 유예 시간 동안 사용자가 추가로 답을 바꿀 길은 없다.
  const body = { ...payload, exp: payload.deadlineAt + SUBMIT_GRACE_MS }
  const data = Buffer.from(JSON.stringify(body)).toString('base64url')
  return `${data}.${sign(data)}`
}

export function verifyFinalExamToken(token: unknown): FinalExamTokenPayload | null {
  if (typeof token !== 'string') return null
  const [data, signature] = token.split('.')
  if (!data || !signature) return null

  let expectedSignature: string
  try {
    expectedSignature = sign(data)
  } catch {
    return null
  }

  const sigBuf = Buffer.from(signature)
  const expectedBuf = Buffer.from(expectedSignature)
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Record<string, unknown>
    const isValidQuestion = (q: unknown): q is FinalExamTokenQuestion => {
      if (!q || typeof q !== 'object') return false
      const o = q as Record<string, unknown>
      return (
        typeof o.id === 'string' &&
        typeof o.text === 'string' &&
        Array.isArray(o.choices) &&
        o.choices.every((c) => typeof c === 'string') &&
        typeof o.correctIndex === 'number' &&
        Number.isInteger(o.correctIndex) &&
        o.correctIndex >= 0 &&
        o.correctIndex < o.choices.length &&
        typeof o.explanation === 'string'
      )
    }
    if (
      typeof parsed.userId !== 'number' ||
      typeof parsed.characterId !== 'number' ||
      typeof parsed.companionType !== 'string' ||
      typeof parsed.tier !== 'string' ||
      !Array.isArray(parsed.questions) ||
      parsed.questions.length === 0 ||
      !parsed.questions.every(isValidQuestion) ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.deadlineAt !== 'number'
    ) {
      return null
    }
    if (Date.now() > parsed.exp) return null

    return {
      userId: parsed.userId,
      characterId: parsed.characterId,
      companionType: parsed.companionType,
      tier: parsed.tier,
      questions: parsed.questions as FinalExamTokenQuestion[],
      deadlineAt: parsed.deadlineAt,
    }
  } catch {
    return null
  }
}
