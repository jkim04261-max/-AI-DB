// PR #52: 캐릭터 연령대(Age Tier) — src/data/characterAge.ts와 같은
// 개념의 백엔드 쪽 사본이다(이 저장소의 기존 api//src 중복 패턴과 동일,
// characterProfessions.ts/db.ts의 ProfessionId 관계 참고). DB에는 전혀
// 저장하지 않고 character.level에서 그때그때 계산한다 — 두 파일의
// ageTierForLevel 임계값은 반드시 같아야 한다.
//
// 지시서(누리AI 성장 시스템 강화 및 깜짝 미니게임 확대 최종 수정안 —
// PR 2 선행 확인사항): 50대와 60대는 화면·성장 시스템에서 반드시
// 독립된 연령 단계여야 한다는 사용자 확인에 따라, 기존에 하나였던
// 'master_50s'(50~60대 통합, ageNumber로만 내부 분기)를 'master_50s'
// (50대)와 'master_60s'(60대) 두 개의 진짜 티어로 쪼갰다 — 7단계가
// 됐다. 'master_50s'라는 식별자 자체는 그대로 둬서(DB의
// characters.mission_unlocked_tier='master_50s'인 기존 50~60대
// 사용자는 자동으로 '50대' 티어에 남는다 — 소급 강등이 아니라, 이제
// 그 값이 뜻하는 범위가 "50대"로 좁아졌을 뿐이다), 뒤에 'master_60s'
// 를 새로 추가했다. 기존에 레벨만으로 이미 ageNumber>=60(60대 그림·
// 선택지 개수 등)을 보던 고레벨 사용자는, 이제 60대 전용 종합 최종
// 시험(50대 시험과는 독립)에 합격해야 비로소 'master_60s'로 넘어가고
// 그때부터 60대 전용 그림·명장 인증을 본다 — 이는 "50대/60대를
// 독립된 연령 단계로 구분하라"는 지시의 직접적이고 불가피한 결과라
// 최종 보고서에 투명하게 남긴다.
export type AgeTier = 'toddler' | 'teen' | 'junior_20s' | 'career_30s' | 'veteran_40s' | 'master_50s' | 'master_60s'

export const AGE_TIER_ORDER: AgeTier[] = ['toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s', 'master_60s']

// PR #52 후속 5차: toddler 라벨을 2~3살 → 8~9살로 상향(프런트 사본과
// 반드시 일치해야 한다). 내부 식별자 'toddler'/레벨 임계값은 그대로.
export const AGE_TIER_LABEL: Record<AgeTier, string> = {
  toddler: '8~9살',
  teen: '10대',
  junior_20s: '20대',
  career_30s: '30대',
  veteran_40s: '40대',
  master_50s: '50대',
  master_60s: '60대',
}

// PR #53 후속: 진화 메시지(characterDialogue.ts)용 — src/data/characterAge.ts
// AGE_TIER_STAGE_LABEL의 백엔드 사본. 두 파일은 반드시 같은 값이어야 한다.
// 지시서(성장 시스템 강화): 60대 종합 최종 시험 합격 시 "명장AI 완성"
// 이라는 지시에 따라 master_60s의 스테이지 라벨을 '명장'으로 둔다
// (master_50s의 기존 '마스터'는 그대로 유지 — 50대 자체도 여전히
// 마스터 단계다. 둘 다 "실제 국가자격증·공인 전문가 인증과 혼동되지
// 않도록" 플랫폼 내부 타이틀일 뿐이라는 점을 화면 문구에서 명확히
// 한다).
export const AGE_TIER_STAGE_LABEL: Record<AgeTier, string> = {
  toddler: '초등 저학년',
  teen: '청소년',
  junior_20s: '청년',
  career_30s: '중급 전문가',
  veteran_40s: '베테랑',
  master_50s: '마스터',
  master_60s: '명장',
}

// 각 연령대가 시작되는 최소 레벨 — ageTierForLevel이 바로 이 값들로
// 판정하므로(아래), 여기 숫자만 바꾸면 두 로직이 항상 같이 움직인다.
// master_60s=50은 기존에 ageNumber(아래 AGE_NUMBER_*)가 60대로 넘어가던
// 지점과 맞춰 고른 값이다 — 실제 "진화 여부"는 이제 레벨이 아니라
// 미션 완료+시험 합격만으로 결정되므로(긴급 수정 PR), 이 값은 오직
// "한 번도 티어가 고정된 적 없는 캐릭터의 최초 1회 자리 잡기"에만
// 쓰인다.
export const AGE_TIER_MIN_LEVEL: Record<AgeTier, number> = {
  toddler: 1,
  teen: 5,
  junior_20s: 10,
  career_30s: 20,
  veteran_40s: 30,
  master_50s: 40,
  master_60s: 50,
}

export function ageTierForLevel(level: number): AgeTier {
  // AGE_TIER_ORDER는 연령 낮은 순이므로 뒤에서부터 훑어 레벨이 그 단계의
  // 최소 레벨 이상인 첫 번째 단계를 고른다(= level이 속하는 가장 높은 단계).
  for (let i = AGE_TIER_ORDER.length - 1; i >= 0; i--) {
    const tier = AGE_TIER_ORDER[i]
    if (level >= AGE_TIER_MIN_LEVEL[tier]) return tier
  }
  return 'toddler'
}

function ageTierIndex(tier: AgeTier): number {
  return AGE_TIER_ORDER.indexOf(tier)
}

// PR #52 후속 5차 요청 3번(src/data/characterAge.ts)의 백엔드 사본 —
// 머리 위 나이 뱃지와 똑같은 "티어 안에서 레벨을 나이로 선형 매핑"
// 계산이, 아래 dailyStudyLimitForTier에도 필요해서 가져왔다. 두 파일의
// 레벨/나이 구간은 반드시 같아야 한다.
//
// 지시서(성장 시스템 강화 — 50대/60대 독립 분리): master_50s/master_60s
// 가 이제 진짜 두 티어라, 예전에 하나의 master_50s 구간(레벨40~65,
// 나이50~65)을 ageNumber로 내부 분기하던 방식을 걷어내고 각 티어마다
// 정상적인 구간을 하나씩 준다.
const AGE_NUMBER_LEVEL_RANGE: Record<AgeTier, [number, number]> = {
  toddler: [1, 4],
  teen: [5, 9],
  junior_20s: [10, 19],
  career_30s: [20, 29],
  veteran_40s: [30, 39],
  master_50s: [40, 49],
  master_60s: [50, 65],
}
const AGE_NUMBER_AGE_RANGE: Record<AgeTier, [number, number]> = {
  toddler: [8, 9],
  teen: [10, 19],
  junior_20s: [20, 29],
  career_30s: [30, 39],
  veteran_40s: [40, 49],
  master_50s: [50, 59],
  master_60s: [60, 65],
}

export function ageNumberForTier(tier: AgeTier, level: number): number {
  const [lvLo, lvHi] = AGE_NUMBER_LEVEL_RANGE[tier]
  const [ageLo, ageHi] = AGE_NUMBER_AGE_RANGE[tier]
  const clampedLevel = Math.min(Math.max(level, lvLo), lvHi)
  const ratio = lvHi === lvLo ? 0 : (clampedLevel - lvLo) / (lvHi - lvLo)
  return Math.round(ageLo + ratio * (ageHi - ageLo))
}

// 지시서(연령대별 AI 추천(예시) 개수 1개씩 점진적 증가 로직으로 수정):
// "✨ 예시 만들어주기" 버튼을 한 번 누를 때 한꺼번에 생성되는 예시
// 개수가 연령대가 올라갈수록 1개씩 늘어난다 — 8~9살(toddler)=1(아이가
// 부담을 느끼지 않도록 최소화), 10대=3, 20대=4, 30대=5, 40대=6, 50대=7,
// 60대=8.
//
// 지시서(성장 시스템 강화 — 50대/60대 독립 분리): master_60s가 이제
// 진짜 티어라 더 이상 ageNumber로 분기하지 않고 테이블에 직접 값을
// 둔다(이전의 MASTER_TIER_60S_SELF_STUDY_DRAFT_COUNT 특례 분기를
// 제거).
export const SELF_STUDY_DRAFT_COUNT_BY_TIER: Record<AgeTier, number> = {
  toddler: 1,
  teen: 3,
  junior_20s: 4,
  career_30s: 5,
  veteran_40s: 6,
  master_50s: 7,
  master_60s: 8,
}

export function selfStudyDraftCountForTier(tier: AgeTier): number {
  return SELF_STUDY_DRAFT_COUNT_BY_TIER[tier]
}

// 지시서(연령대별 객관식 선택지 개수 동적 변경 및 문제 유형 확장): "객관식"
// 미션 단계에서 문제 1개당 보여줄 보기 개수 — 위
// SELF_STUDY_DRAFT_COUNT_BY_TIER와 똑같은 연령대별 숫자(8~9살=3, 10대=5,
// 20대=7, 30대=9, 40대=11, 50대=13, 60대=15)지만 전혀 다른 용도라
// (한쪽은 "클릭당 예시 개수", 이쪽은 "문제 1개의 선택지 개수") 별도
// 테이블로 둔다.
//
// 지시서(성장 시스템 강화 — 50대/60대 독립 분리): master_60s 전용 값을
// 테이블에 직접 두고(이전의 ageNumber 특례 분기 제거).
export const OBJECTIVE_QUIZ_CHOICE_COUNT_BY_TIER: Record<AgeTier, number> = {
  toddler: 3,
  teen: 5,
  junior_20s: 7,
  career_30s: 9,
  veteran_40s: 11,
  master_50s: 13,
  master_60s: 15,
}

export function objectiveQuizChoiceCountForTier(tier: AgeTier): number {
  return OBJECTIVE_QUIZ_CHOICE_COUNT_BY_TIER[tier]
}

// 다음 연령대 — 마지막 단계(master_60s)면 null.
export function nextAgeTier(tier: AgeTier): AgeTier | null {
  const idx = ageTierIndex(tier)
  return idx >= 0 && idx < AGE_TIER_ORDER.length - 1 ? AGE_TIER_ORDER[idx + 1] : null
}

// PR #63: "지식 적합 저장 개수가 쌓이면 조기 진화"하던 예전
// EVOLUTION_KNOWLEDGE_COUNT/cumulativeEvolutionThreshold 가속 장치를
// 완전히 대체한다 — 더 이상 개수만 세지 않고, 유형별(객관식/주관식/
// 노하우) 균형을 요구하는 진짜 게이트로 바뀐다. 실제 집계/진화 판정
// 로직은 api/_lib/characterMissions.ts에 있다(이 파일은 상수만 둔다).
export type MissionType = 'objective' | 'subjective' | 'knowhow' | 'card_game' | 'sequence_order' | 'categorize'
export const MISSION_TYPES: MissionType[] = ['objective', 'subjective', 'knowhow', 'card_game', 'sequence_order', 'categorize']

const LEGACY_SPLIT_TYPES: MissionType[] = ['objective', 'subjective', 'knowhow']
function splitMissionsRequiredByType(total: number): Record<MissionType, number> {
  const base = Math.floor(total / LEGACY_SPLIT_TYPES.length)
  const remainder = total - base * LEGACY_SPLIT_TYPES.length
  const result = { objective: 0, subjective: 0, knowhow: 0, card_game: 0, sequence_order: 0, categorize: 0 } as Record<MissionType, number>
  LEGACY_SPLIT_TYPES.forEach((type, i) => {
    result[type] = base + (i < remainder ? 1 : 0)
  })
  return result
}

// 지시서(누리AI 성장 시스템 고도화 및 직업별 명장 AI 육성 프로젝트,
// PR A — 기존 시스템 조사 및 연령별 미션 수량·시험 시간 정비): 10대
// ~60대 필수 미션 총량을 새 사양표(48/60/70/80/80/90, 합계 428)에
// 맞춘다. 유형별 정식 배분(직접입력/객관식/카드·낱말/깜짝미니게임/
// 내노하우 5종, PR B~D 범위)은 아직 반영하지 않았다 — 지금은 기존
// 3유형(objective/subjective/knowhow) 구조를 그대로 두고 knowhow
// 버킷만 늘려 "총량"만 먼저 맞춘 잠정 분배다(차이 = 새 총량 - 기존
// 총량을 knowhow에 그대로 더함). PR B가 이 표를 직접입력/객관식/
// 카드·낱말 3종으로, PR C/D가 깜짝미니게임/내노하우를 새 유형으로
// 분리해 다시 채운다 — 최종 보고서에 이 잠정 상태를 투명하게 남긴다.
// 8세(toddler)는 "기존 8세 정상 작동 콘텐츠는 최대한 보존한다"는
// 지시에 따라 전혀 건드리지 않는다.
//
// 50대/60대 독립 분리 이후로는 "60대 누적 기준"이 아니라 각 티어마다
// 자기 자신의 값을 쓴다 — "각각 독립적인 학습 진행률"이라는 지시와
// 일치한다.
//   50대(master_50s) 잠정 분배: 선택형6 + AI추천7 + 직접작성67 = 80
//   60대(master_60s) 잠정 분배: 선택형6 + AI추천8 + 직접작성76 = 90
const MISSIONS_REQUIRED_PER_TYPE_OVERRIDE: Partial<Record<AgeTier, Record<MissionType, number>>> = {
  toddler: { knowhow: 4, objective: 2, subjective: 0, card_game: 1, sequence_order: 1, categorize: 0 },
  teen: { knowhow: 38, objective: 4, subjective: 3, card_game: 1, sequence_order: 1, categorize: 1 },
  junior_20s: { knowhow: 50, objective: 5, subjective: 5, card_game: 0, sequence_order: 0, categorize: 0 },
  career_30s: { knowhow: 59, objective: 5, subjective: 6, card_game: 0, sequence_order: 0, categorize: 0 },
  veteran_40s: { knowhow: 68, objective: 6, subjective: 6, card_game: 0, sequence_order: 0, categorize: 0 },
  master_50s: { knowhow: 67, objective: 6, subjective: 7, card_game: 0, sequence_order: 0, categorize: 0 },
  master_60s: { knowhow: 76, objective: 6, subjective: 8, card_game: 0, sequence_order: 0, categorize: 0 },
}

export const MISSIONS_REQUIRED_PER_TYPE_BY_TIER: Record<AgeTier, Record<MissionType, number>> = Object.fromEntries(
  AGE_TIER_ORDER.map((tier) => [tier, MISSIONS_REQUIRED_PER_TYPE_OVERRIDE[tier] ?? splitMissionsRequiredByType(8)]),
) as Record<AgeTier, Record<MissionType, number>>

// MISSIONS_REQUIRED_TOTAL_BY_TIER는 위 표에서 자동으로 계산한다(손으로
// 중복 관리하지 않음) — 유형별 합계와 전체 합계가 어긋나는 회귀를
// 구조적으로 막는다.
export const MISSIONS_REQUIRED_TOTAL_BY_TIER: Record<AgeTier, number> = Object.fromEntries(
  AGE_TIER_ORDER.map((tier) => [tier, MISSION_TYPES.reduce((sum, type) => sum + MISSIONS_REQUIRED_PER_TYPE_BY_TIER[tier][type], 0)]),
) as Record<AgeTier, number>

// 지금 연령대가 특정 연령대"이상"인지 — 지식 난이도 게이팅(가르치기 검증)
// 에 쓴다. 캐릭터의 실제 연령대가 지식이 요구하는 연령대보다 낮으면
// false — 호출부(handleVerifyKnowledge)가 저장 전에 거절한다.
export function meetsAgeTier(current: AgeTier, required: AgeTier): boolean {
  return ageTierIndex(current) >= ageTierIndex(required)
}

export const ageBlockedMessage = (requiredLabel: string): string =>
  `아직은 너무 어려워서 이해하기 힘들어요! ${requiredLabel}가 되면 다시 가르쳐 주세요~`

// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템): "종합
// 최종 시험"에 불합격(재시험도 불합격)하면 마켓에서 살 수 있는 "음서재
// 패스권" 가격표 — 연령대가 올라갈수록 비싸진다. 사용자 확인("8~9세만
// 실제 구현")에 따라 지금은 toddler만 실제로 구매 가능하고(api/
// character.ts의 handlePurchaseFinalExamPass), 나머지는 그 연령대의
// 종합 최종 시험 자체가 아직 없어 향후 확장용으로만 값을 준비해 둔다.
export const FINAL_EXAM_PASS_PRICE_BY_TIER: Record<AgeTier, number> = {
  toddler: 30_000,
  teen: 50_000,
  junior_20s: 70_000,
  career_30s: 100_000,
  veteran_40s: 150_000,
  master_50s: 200_000,
  master_60s: 250_000,
}

// 지시서: "60대 최종 시험은 패스권 적용 불가(구매 차단) 로직을 미리
// 설계해 두세요" — master_60s(진짜 마지막 티어)는 패스권을 막는다.
// 지시서(PR 2 선행 확인사항 — 50대/60대 독립 분리) 이후로는
// ageNumber 분기가 필요 없어졌다 — master_60s 자체가 그 뜻이다.
export function isFinalExamPassBlockedForTier(tier: AgeTier): boolean {
  return tier === 'master_60s'
}

// 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정): "종합
// 최종 시험 8개 모두 합격해야 10살로 넘어감" — 랜덤 3~5문제가 아니라,
// 이번 단계에서 실제로 저장한 학습 기록 전부(최대
// MISSIONS_REQUIRED_TOTAL_BY_TIER[tier]개)를 1:1로 복습한다. 몇 개를
// 복습할지는 handleGetFinalExam이 실제 저장 개수로 직접 정하므로 이
// 함수는 더 이상 쓰지 않는다(삭제).
//
// 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 3번 "합격 및
// 재시험 기준 변경"): 합격 기준을 "전부 정답"에서 "실제 정답률 90%
// 이상"으로 낮췄다 — 문제 수가 최대 60문제까지 늘어나면서 "전부
// 정답"을 요구하면 명장 AI 육성이 지나치게 가혹해진다. 화면 표시용
// 환산 점수(scoreFinalExam)는 그대로 Math.round를 쓰지만, 합격 여부는
// 반올림한 표시 점수와 비교하지 않는다(사용자 지시: "반올림에 따른
// 부당한 합격은 금지" — 예: 89.5% 정답률을 Math.round로 90점으로
// 올려버리면 89.5%짜리 사용자가 부당하게 합격한다). isFinalExamPassing이
// 정수 비교(correctCount*100 >= FINAL_EXAM_PASS_SCORE*totalCount)로
// 반올림을 거치지 않고 "진짜 90% 이상"만 통과시킨다.
export const FINAL_EXAM_PASS_SCORE = 90
export function scoreFinalExam(correctCount: number, totalCount: number): number {
  if (totalCount <= 0) return 0
  return Math.round((correctCount / totalCount) * 100)
}
export function isFinalExamPassing(correctCount: number, totalCount: number): boolean {
  if (totalCount <= 0) return false
  return correctCount * 100 >= FINAL_EXAM_PASS_SCORE * totalCount
}

// 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 2번 "연령별 필수
// 미션 및 종합 최종 시험 변경", 사용자 승인으로 최종 확정): 연령대별
// 시험 문제 수 — 미션 총량과는 별개의 고정 값이다. 10대17+20대30+
// 30대40+40대50+50대50+60대60 = 247문제(필수 미션 428개 + 247 = 675개).
// toddler(8세)는 "기존 8세 정상 작동 콘텐츠는 보존" 지시에 따라 기존
// 8문제(미션 총량과 동일한 1:1 복습) 그대로 둔다 — api/character.ts의
// handleGetFinalExam이 toddler만 예외로 이 표 대신 미션 총량을 쓴다.
export const FINAL_EXAM_QUESTION_COUNT_BY_TIER: Record<AgeTier, number> = {
  toddler: 8,
  teen: 17,
  junior_20s: 30,
  career_30s: 40,
  veteran_40s: 50,
  master_50s: 50,
  master_60s: 60,
}
