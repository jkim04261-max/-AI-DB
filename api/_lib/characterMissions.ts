import { sql, type CharacterRow } from './db'
import {
  type AgeTier,
  type MissionType,
  MISSION_TYPES,
  MISSIONS_REQUIRED_PER_TYPE_BY_TIER,
  AGE_TIER_MIN_LEVEL,
  AGE_TIER_LABEL,
  AGE_TIER_STAGE_LABEL,
  ageTierForLevel,
  nextAgeTier,
} from './characterAge'

// PR #63: "학습 단계 진화" 게이트 — 한 연령대에서 유형별(객관식/주관식/
// 노하우) 2개씩 총 6개의 지식을 확정(save-knowledge) 저장해야만 다음
// 연령대로 진화한다. 캐릭터의 "진짜" 연령대는 더 이상 character.level의
// 순수 파생값이 아니다 — characters.mission_unlocked_tier가 NULL이면
// (모든 기존 캐릭터 + 아직 게이트를 한 번도 평가받지 않은 캐릭터) 지금
// 까지와 똑같이 레벨에서 계산하고, 이 값이 한 번이라도 채워지면 그
// 때부터는 이 값이 상한선이 된다 — 레벨이 아무리 올라도 이 티어의
// 6미션을 끝내기 전까지는 다음 단계로 못 넘어간다.
export function effectiveAgeTier(character: Pick<CharacterRow, 'level' | 'mission_unlocked_tier'>): AgeTier {
  return character.mission_unlocked_tier ?? ageTierForLevel(character.level)
}

export interface MissionTypeProgress {
  type: MissionType
  confirmed: number
  required: number
  complete: boolean
}

export interface MissionProgress {
  ageTier: AgeTier
  ageTierLabel: string
  byType: Record<MissionType, MissionTypeProgress>
  confirmedTotal: number
  requiredTotal: number
  allConfirmed: boolean
  nextAgeTier: AgeTier | null
  nextAgeTierLabel: string | null
  // 지시서(전 연령대 종합 최종 시험 시스템): 이 tier의 종합 최종 시험에
  // 이미 합격했는지 — characters.final_exam_passed를 그대로 실어
  // 보낸다. nextAgeTier가 있는 티어는 합격 즉시 maybeEvolveAgeTier가
  // 다음 티어로 진화시키면서 이 값을 다시 false로 되돌리므로(그 다음
  // 티어의 시험을 다시 봐야 함), 사실상 "이 화면을 보는 순간 이미
  // 합격해 있다"는 일은 nextAgeTier가 없는 마지막 티어(master_50s,
  // 60대 최종 마스터 시험)에서만 관찰된다 — 그 경우 화면은 시험
  // 버튼 대신 합격 트로피를 보여준다.
  finalExamPassed: boolean
}

// 현재(또는 지정한) 연령대에서, 유형별로 몇 개를 확정했는지 센다.
// age_tier_at_save가 이 티어와 정확히 같은 행만 집계하므로 — 이전
// 단계에서 쌓은 저장이나, 이 컬럼이 생기기 전(NULL)의 예전 저장은
// 어느 단계의 집계에도 섞여 들어가지 않는다(완전히 새 시작).
//
// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템):
// resetAt을 넘기면("처음부터 다시 키우기"를 한 캐릭터) 그 시각 이전에
// 저장된 항목은 세지 않는다 — 기존 지식 기록을 실제로 지우지 않고도
// (사용자 확인: "레벨/경험치/진행도만 리셋") 진행도만 0부터 다시
// 시작하게 하는 소프트 리셋이다. resetAt이 null이면(모든 기존
// 캐릭터) 지금까지와 똑같이 전부 센다.
export async function getMissionProgress(
  userId: number,
  characterId: number,
  tier: AgeTier,
  resetAt: string | null = null,
  finalExamPassed: boolean = false,
): Promise<MissionProgress> {
  const result = await sql<{ mission_type: MissionType; count: number }>`
    SELECT mission_type, COUNT(*)::int AS count
    FROM character_knowledge_entries
    WHERE character_id = ${characterId} AND user_id = ${userId}
      AND age_tier_at_save = ${tier} AND mission_type IS NOT NULL
      AND (${resetAt}::timestamptz IS NULL OR created_at > ${resetAt}::timestamptz)
    GROUP BY mission_type
  `
  const counts = new Map(result.rows.map((r) => [r.mission_type, r.count]))

  // 지시서(연령대별 스테이지 볼륨업): 유형별 필요 개수가 더 이상 모든
  // 연령대에 동일하지 않고 이 tier 기준으로 결정된다(characterAge.ts의
  // MISSIONS_REQUIRED_PER_TYPE_BY_TIER 참고).
  const requiredPerType = MISSIONS_REQUIRED_PER_TYPE_BY_TIER[tier]
  const byType = {} as Record<MissionType, MissionTypeProgress>
  let confirmedTotal = 0
  let requiredTotal = 0
  for (const type of MISSION_TYPES) {
    const required = requiredPerType[type]
    const confirmed = Math.min(counts.get(type) ?? 0, required)
    confirmedTotal += confirmed
    requiredTotal += required
    byType[type] = { type, confirmed, required, complete: confirmed >= required }
  }
  const next = nextAgeTier(tier)

  return {
    ageTier: tier,
    ageTierLabel: AGE_TIER_LABEL[tier],
    byType,
    confirmedTotal,
    requiredTotal,
    allConfirmed: MISSION_TYPES.every((type) => byType[type].complete),
    nextAgeTier: next,
    nextAgeTierLabel: next ? AGE_TIER_LABEL[next] : null,
    finalExamPassed,
  }
}

export interface EvolveResult {
  evolved: boolean
  newAgeTier: AgeTier | null
  newAgeTierLabel: string | null
  newAgeTierStageLabel: string | null
  effectiveTier: AgeTier
  missionProgress: MissionProgress
}

// 저장/퀴즈/시험 등 XP가 바뀔 수 있는 모든 액션 뒤에 공통으로 호출한다.
// level은 그 액션의 XP 반영이 끝난 *이후* 값을 넘겨야 한다(applyExpGain의
// 결과) — teen 이후 단계는 레벨 조건(AGE_TIER_MIN_LEVEL)과 미션 조건(6개
// 확정) 둘 다 만족해야만 실제로 진화한다(사용자 승인: "레벨 조건 유지 +
// 미션 게이트 추가").
//
// 지시서 #03(8~9살 시험 시스템 전면 개편): toddler(8~9살)→teen(10대) 첫
// 진화만은 예외 — 유형별(예시 문제 풀이형=subjective/객관식=objective/
// 노하우 설계형=knowhow) 2개씩 총 6개를 확정 저장하면, 레벨이 얼마든
// (AGE_TIER_MIN_LEVEL.teen=5에 못 미쳐도) 그 즉시 진화한다. 그 다음
// 단계(teen→junior_20s 이후)는 명시적으로 요청받은 범위 밖이라 기존
// 레벨+미션 이중 게이트를 그대로 둔다.
//
// pinnedTier가 null(아직 한 번도 이 게이트를 평가받은 적 없는 캐릭터 —
// 이 기능이 생기기 전부터 있던 모든 캐릭터 포함)이면, 그 "첫 평가" 시점의
// ageTierForLevel(level)을 그 즉시 한 번만 고정해 박아넣는다 — 레벨이
// 이미 높은 기존 캐릭터를 소급 강등시키지 않으면서도(요청 1번 "레벨 조건
// 유지"), 그 순간부터는 더 이상 레벨만으로 재계산하지 않고 오직 이
// 함수(미션 확정)만이 값을 전진시킨다. 이렇게 "최초 1회는 레벨로 자리를
// 잡고, 그 뒤로는 미션으로만 전진"해야, 레벨이 한 번에 여러 단계
// 임계값을 건너뛰어도(예: 시험 +50XP) 중간 단계 미션이 조용히 생략되는
// 일이 없다 — 최초 고정 이후로는 아래 while 루프가 한 단계씩만 전진
// 시키기 때문이다(한 번의 XP로 여러 단계를 건너뛸 수 있는 레벨과 달리,
// 진화는 항상 한 단계씩).
//
// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템):
// toddler→teen 전환만은 6미션(allConfirmed)에 더해 finalExamPassed도
// true여야 한다 — 종합 최종 시험 합격(api/character.ts의
// handleSubmitFinalExam) 또는 패스권 구매(handlePurchaseFinalExamPass)
// 둘 중 하나가 characters.final_exam_passed를 true로 바꾼 뒤 이 함수를
// 다시 부르면, 그제서야 실제로 진화한다 — 두 경로가 완전히 같은 진화
// 로직을 공유해서 "패스권=시험을 본 것으로 쳐준다"는 뜻이 코드로도
// 그대로 드러난다. 6/6을 막 채웠지만 아직 시험을 안 봤다면 이 루프는
// 여기서 멈추고(evolved:false) toddler에 머무른다 — 그 "멈춘" 상태를
// InteractionPanel이 "종합 최종 시험 보기" 진입점으로 보여준다.
export async function maybeEvolveAgeTier(
  userId: number,
  characterId: number,
  level: number,
  pinnedTier: AgeTier | null,
  finalExamPassed: boolean,
  resetAt: string | null = null,
): Promise<EvolveResult> {
  let tier = pinnedTier
  if (tier === null) {
    tier = ageTierForLevel(level)
    await sql`
      UPDATE characters SET mission_unlocked_tier = ${tier}
      WHERE id = ${characterId} AND user_id = ${userId}
    `
  }

  // 지시서(전 연령대 종합 최종 시험 시스템): toddler→teen만 보던
  // finalExamPassed 게이트를 모든 전환에 적용한다 — 루프 안에서 매번
  // 소비(cleared)해야, 한 번의 시험 합격이 그 뒤로도 영원히 "합격한
  // 것"으로 남아 다음 티어까지 덩달아 건너뛰는 일이 없다.
  let examPassedForCurrentTier = finalExamPassed
  let evolved = false
  let newTier: AgeTier | null = null
  for (;;) {
    const next = nextAgeTier(tier)
    if (!next) break
    // 지시서 #03: toddler → teen 진입만은 레벨 조건을 보지 않는다.
    const levelSatisfied = tier === 'toddler' ? true : level >= AGE_TIER_MIN_LEVEL[next]
    if (!levelSatisfied) break
    const progress = await getMissionProgress(userId, characterId, tier, resetAt)
    if (!progress.allConfirmed) break
    if (!examPassedForCurrentTier) break
    await sql`
      UPDATE characters SET mission_unlocked_tier = ${next}, final_exam_attempts = 0, final_exam_passed = false
      WHERE id = ${characterId} AND user_id = ${userId}
    `
    tier = next
    evolved = true
    newTier = next
    // 다음 루프 반복(한 번의 큰 XP 지급으로 레벨이 여러 단계를 한꺼번에
    // 건너뛴 경우)은 이 새 티어의 시험을 아직 안 봤으므로 다시 false —
    // 그 티어 차례에서 다시 멈춘다.
    examPassedForCurrentTier = false
  }

  const missionProgress = await getMissionProgress(userId, characterId, tier, resetAt, examPassedForCurrentTier)
  return {
    evolved,
    newAgeTier: newTier,
    newAgeTierLabel: newTier ? AGE_TIER_LABEL[newTier] : null,
    newAgeTierStageLabel: newTier ? AGE_TIER_STAGE_LABEL[newTier] : null,
    effectiveTier: tier,
    missionProgress,
  }
}
