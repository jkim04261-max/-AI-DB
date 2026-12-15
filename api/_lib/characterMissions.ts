import { sql, ensureCharacterGrowthMilestonesTable, type CharacterRow } from './db'
import {
  type AgeTier,
  type MissionType,
  MISSION_TYPES,
  MISSIONS_REQUIRED_PER_TYPE_BY_TIER,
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
// 결과) — level 인자는 pinnedTier가 null인 캐릭터의 "최초 1회" 티어
// 고정(아래 참고)에만 쓰이고, 그 뒤로는 연령대 전환 여부를 전혀 좌우하지
// 않는다.
//
// 지시서(긴급 수정: 전 연령대 학습 완료 후 레벨 부족으로 종합 최종 시험
// 및 성장 불가 문제): toddler→teen뿐 아니라 teen→junior_20s 이후 모든
// 전환에서도 레벨 조건(AGE_TIER_MIN_LEVEL)을 완전히 제거했다 — 해당
// 티어의 필수 학습 미션을 전부 확정(allConfirmed)하기만 하면 레벨과
// 무관하게 종합 최종 시험에 응시할 수 있고, 합격하면 레벨과 무관하게
// 성장한다. 레벨업 자체(XP 지급·레벨 계산)는 전혀 건드리지 않았다 —
// 단지 연령대 성장의 게이트에서 빠졌을 뿐이다.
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
  companionType: string,
  level: number,
  pinnedTier: AgeTier | null,
  finalExamPassed: boolean,
  resetAt: string | null = null,
): Promise<EvolveResult> {
  await ensureCharacterGrowthMilestonesTable()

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
    // 지시서(긴급 수정: 전 연령대 학습 완료 후 레벨 부족으로 종합 최종
    // 시험 및 성장 불가 문제): 모든 전환(toddler→teen 포함)에서 레벨
    // 조건을 완전히 제외한다 — 연령대 성장의 유일한 게이트는 "해당
    // 티어의 필수 학습 미션을 전부 확정"과 "종합 최종 시험 합격" 둘
    // 뿐이다. 레벨/XP 자체는 여전히 정상적으로 쌓이고 표시되지만(레벨
    // 시스템 자체를 삭제하지 말라는 지시서), 더 이상 시험 응시나 성장
    // 여부를 좌우하지 않는다 — teen→junior_20s 이상에서 레벨이 미션
    // 완료 속도보다 느리게 올라 "미션은 다 했는데 레벨이 모자라
    // 성장이 안 된다"는 문제를 근본적으로 없앤다.
    const progress = await getMissionProgress(userId, characterId, tier, resetAt)
    if (!progress.allConfirmed) break
    if (!examPassedForCurrentTier) break
    // 지시서(14번 필수 기능 4번 "명장 AI 최종 합격 시에는 기존 시험
    // 합격 처리와 동일한 트랜잭션으로 최초 달성 기록을 저장"): 사실
    // master_60s뿐 아니라 teen~master_60s 모든 전환이 이 자리 하나를
    // 지나므로, 모든 전환에 대해 "진화 UPDATE"와 "최초 달성 기록
    // INSERT"를 하나의 CTE 문으로 묶어 원자적으로 처리한다 — Postgres가
    // 이 전체를 한 문장(암묵적 트랜잭션)으로 실행하므로 둘 중 하나만
    // 성공하는 절반짜리 상태가 생기지 않는다. ON CONFLICT DO NOTHING이
    // UNIQUE(user_id, character_id, age_tier) 제약과 맞물려 중복 저장을
    // 막는다(db.ts의 ensureCharacterGrowthMilestonesTable 주석 참고).
    await sql`
      WITH evolved AS (
        UPDATE characters SET mission_unlocked_tier = ${next}, final_exam_attempts = 0, final_exam_passed = false
        WHERE id = ${characterId} AND user_id = ${userId}
        RETURNING profession, custom_profession_label, level
      )
      INSERT INTO character_growth_milestones (user_id, character_id, companion_type, age_tier, profession, custom_profession_label, level_at_achievement)
      SELECT ${userId}, ${characterId}, ${companionType}, ${next}, profession, custom_profession_label, level FROM evolved
      ON CONFLICT (user_id, character_id, age_tier) DO NOTHING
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
