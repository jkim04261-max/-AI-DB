// PR #52: 캐릭터 6단계 연령대(Age Tier) — src/data/characterAge.ts와 같은
// 개념의 백엔드 쪽 사본이다(이 저장소의 기존 api//src 중복 패턴과 동일,
// characterProfessions.ts/db.ts의 ProfessionId 관계 참고). DB에는 전혀
// 저장하지 않고 character.level에서 그때그때 계산한다 — 두 파일의
// ageTierForLevel 임계값은 반드시 같아야 한다.
export type AgeTier = 'toddler' | 'teen' | 'junior_20s' | 'career_30s' | 'veteran_40s' | 'master_50s'

export const AGE_TIER_ORDER: AgeTier[] = ['toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s']

// PR #52 후속 5차: toddler 라벨을 2~3살 → 8~9살로 상향(프런트 사본과
// 반드시 일치해야 한다). 내부 식별자 'toddler'/레벨 임계값은 그대로.
export const AGE_TIER_LABEL: Record<AgeTier, string> = {
  toddler: '8~9살',
  teen: '10대',
  junior_20s: '20대',
  career_30s: '30대',
  veteran_40s: '40대',
  master_50s: '50~60대',
}

// PR #53 후속: 진화 메시지(characterDialogue.ts)용 — src/data/characterAge.ts
// AGE_TIER_STAGE_LABEL의 백엔드 사본. 두 파일은 반드시 같은 값이어야 한다.
export const AGE_TIER_STAGE_LABEL: Record<AgeTier, string> = {
  toddler: '초등 저학년',
  teen: '청소년',
  junior_20s: '청년',
  career_30s: '중급 전문가',
  veteran_40s: '베테랑',
  master_50s: '마스터',
}

// 각 연령대가 시작되는 최소 레벨 — ageTierForLevel이 바로 이 값들로
// 판정하므로(아래), 여기 숫자만 바꾸면 두 로직이 항상 같이 움직인다.
export const AGE_TIER_MIN_LEVEL: Record<AgeTier, number> = {
  toddler: 1,
  teen: 5,
  junior_20s: 10,
  career_30s: 20,
  veteran_40s: 30,
  master_50s: 40,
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
// 계산이, 아래 dailyStudyLimitForTier의 50~60대 분기에도 필요해서
// 가져왔다. 두 파일의 레벨/나이 구간은 반드시 같아야 한다.
const AGE_NUMBER_LEVEL_RANGE: Record<AgeTier, [number, number]> = {
  toddler: [1, 4],
  teen: [5, 9],
  junior_20s: [10, 19],
  career_30s: [20, 29],
  veteran_40s: [30, 39],
  master_50s: [40, 65],
}
const AGE_NUMBER_AGE_RANGE: Record<AgeTier, [number, number]> = {
  toddler: [8, 9],
  teen: [10, 19],
  junior_20s: [20, 29],
  career_30s: [30, 39],
  veteran_40s: [40, 49],
  master_50s: [50, 65],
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
// 부담을 느끼지 않도록 최소화 — 지시서는 "1개(또는 2개)"로 범위를
// 줬지만, "최소화" 쪽을 택해 1로 정했다), 10대=3, 20대=4, 30대=5,
// 40대=6, 50대=7, 60대 이상(master_50s 안에서 ageNumber>=60)=8. 60대
// 분기는 기존 포트레이트 이미지의 50/60대 분기(characterWalking.ts/
// characterEating.ts의 MASTER_TIER_60S_*)와 똑같은 ageNumber 기준을
// 재사용한다.
//
// (PR #124("AI 추천(예시 만들기) 개수에 대한 명확한 지시")에서는 이 표가
// 8~9살=3 ~ 60대=15로, 2개씩 늘어나는 값이었다. 이번 지시서가 "1개씩
// 점진적 증가"로 다시 정정해 전체 값을 교체한다 — 하루 무료 클릭 횟수
// (studyLimit.ts의 DAILY_STUDY_LIMIT=3)는 이번에도 건드리지 않는다.)
export const SELF_STUDY_DRAFT_COUNT_BY_TIER: Record<AgeTier, number> = {
  toddler: 1,
  teen: 3,
  junior_20s: 4,
  career_30s: 5,
  veteran_40s: 6,
  master_50s: 7,
}
const MASTER_TIER_60S_SELF_STUDY_DRAFT_COUNT = 8

export function selfStudyDraftCountForTier(tier: AgeTier, ageNumber?: number): number {
  if (tier === 'master_50s' && ageNumber !== undefined && ageNumber >= 60) {
    return MASTER_TIER_60S_SELF_STUDY_DRAFT_COUNT
  }
  return SELF_STUDY_DRAFT_COUNT_BY_TIER[tier]
}

// 지시서(연령대별 객관식 선택지 개수 동적 변경 및 문제 유형 확장): "객관식"
// 미션 단계(toddler 2문제/teen 3문제, api/character.ts의
// handleGetObjectiveQuiz 참고)에서 문제 1개당 보여줄 보기 개수 — 위
// SELF_STUDY_DRAFT_COUNT_BY_TIER와 똑같은 연령대별 숫자(8~9살=3, 10대=5,
// 20대=7, 30대=9, 40대=11, 50대=13, 60대 이상=15)지만 전혀 다른 용도라
// (한쪽은 "클릭당 예시 개수", 이쪽은 "문제 1개의 선택지 개수") 별도
// 테이블로 둔다.
export const OBJECTIVE_QUIZ_CHOICE_COUNT_BY_TIER: Record<AgeTier, number> = {
  toddler: 3,
  teen: 5,
  junior_20s: 7,
  career_30s: 9,
  veteran_40s: 11,
  master_50s: 13,
}
const MASTER_TIER_60S_OBJECTIVE_QUIZ_CHOICE_COUNT = 15

export function objectiveQuizChoiceCountForTier(tier: AgeTier, ageNumber?: number): number {
  if (tier === 'master_50s' && ageNumber !== undefined && ageNumber >= 60) {
    return MASTER_TIER_60S_OBJECTIVE_QUIZ_CHOICE_COUNT
  }
  return OBJECTIVE_QUIZ_CHOICE_COUNT_BY_TIER[tier]
}

// 다음 연령대 — 마지막 단계(master_50s)면 null.
export function nextAgeTier(tier: AgeTier): AgeTier | null {
  const idx = ageTierIndex(tier)
  return idx >= 0 && idx < AGE_TIER_ORDER.length - 1 ? AGE_TIER_ORDER[idx + 1] : null
}

// PR #63: "지식 적합 저장 개수가 쌓이면 조기 진화"하던 예전
// EVOLUTION_KNOWLEDGE_COUNT/cumulativeEvolutionThreshold 가속 장치를
// 완전히 대체한다 — 더 이상 개수만 세지 않고, 유형별(객관식/주관식/
// 노하우) 균형을 요구하는 진짜 게이트로 바뀐다. 실제 집계/진화 판정
// 로직은 api/_lib/characterMissions.ts에 있다(이 파일은 상수만 둔다).
//
// 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 'card_game'을 네 번째
// 유형으로 추가했다 — character_knowledge_entries.mission_type의 DB
// CHECK 제약도 함께 넓혔다(db.ts). 10대(teen)에서만 실제로 요구되고
// (아래 override), 다른 모든 연령대는 card_game:0을 명시해 기존 숫자가
// 전혀 바뀌지 않는다(splitMissionsRequiredByType는 여전히 기존 3종만
// 나눈다 — 아래 참고).
// 지시서(8세 학습 시스템: 8문제 커리큘럼 재구성): 'sequence_order'(순서
// 맞추기)/'categorize'(분류하기) 2종을 추가했다 — card_game과 완전히
// 같은 성격("검증할 사용자 입력이 없는, 클리어하면 바로 확정되는
// 미니게임")이라 같은 패턴(handleCompleteCardGame류)을 그대로 따른다.
// toddler(8~9살)에서만 실제로 요구되고(아래 override), 다른 모든
// 연령대는 0을 명시해 기존 숫자를 전혀 바꾸지 않는다.
export type MissionType = 'objective' | 'subjective' | 'knowhow' | 'card_game' | 'sequence_order' | 'categorize'
export const MISSION_TYPES: MissionType[] = ['objective', 'subjective', 'knowhow', 'card_game', 'sequence_order', 'categorize']

// 지시서(연령대별 스테이지 볼륨업): "한 연령대를 졸업하려면 유형별
// 균형(PR #63)을 갖춘 지식을 몇 개 확정해야 하는지"가 더 이상 모든
// 연령대에 똑같이 6개가 아니라, 연령대가 올라갈수록 늘어난다 —
// 8~9살(toddler)=6, 10대(teen)=10, 20대(junior_20s)=20,
// 30대(career_30s)=30, 40대(veteran_40s)=40, 50~60대(master_50s)=50.
// master_50s는 다음 연령대가 없으므로(nextAgeTier가 null) 이 50개는
// "다음 단계로의 진화 조건"이 아니라 "60대 최종 마스터 시험"
// 자체를 뜻한다 — allConfirmed가 true가 되는 순간이 곧 마스터 시험
// 통과 시점이다(src/components/grow/InteractionPanel.tsx 참고).
// 지시서(8세 학습 시스템: 8문제 커리큘럼 재구성): toddler만 6→8로
// 올린다(직접입력 3 + 객관식 2 + 카드 맞추기 1 + 신유형 미니게임 2) —
// teen 이상은 이번 지시서 범위 밖이라 그대로 둔다. (이 총량 자체는
// 이제 아래 MISSIONS_REQUIRED_PER_TYPE_BY_TIER에서 자동 계산한다 —
// 과거 설명을 남겨두되 숫자 출처는 그쪽이 기준이다.)
//
// 유형별(객관식/주관식/노하우) 균형 요구는 그대로 유지하면서, 총합이
// 위 표와 정확히 일치하도록 3유형에 최대한 고르게 나눈다(나머지는
// 순서대로 +1씩) — 예: teen(10) → [4, 3, 3].
// 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 이 함수는 일부러
// MISSION_TYPES(4종)가 아니라 기존 3종(LEGACY_SPLIT_TYPES)만 나눈다 —
// card_game은 override가 없는 모든 티어(junior_20s 이상)에서 항상 0으로
// 고정해야, card_game을 추가한 것 자체가 그 티어들의 기존 숫자를 바꿔버
// 리는 회귀를 만들지 않는다.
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

// 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정, 8~9세
// 문제 유형 변경 및 종합 최종 시험/패스권 시스템 지시서를 수정, 이후
// 8세 학습 시스템: 8문제 커리큘럼 재구성으로 분배를 재조정): toddler
// (8~9살)의 커리큘럼은 "① 직접입력 3문제 → ② 객관식 2문제(세트 전부
// 정답 필요) → ③ 직업 카드 맞추기 1개 → ④ 순서 맞추기 1개 → ⑤ 분류
// 하기 1개"로 정확히 8문제다(knowhow 3 + objective 2 + card_game 1 +
// sequence_order 1 + categorize 1 = 8, MISSIONS_REQUIRED_TOTAL_BY_TIER
// .toddler와 동일). ③~⑤는 모두 card_game과 같은 "검증할 사용자 입력이
// 없는 완료 확인형 미니게임" 패턴이다. 8/8을 채워도 그 즉시 진화하지
// 않는다 — maybeEvolveAgeTier가 toddler→teen 전환에서
// final_exam_passed도 함께 확인한다(아래 종합 최종 시험 참고. 사용자
// 확인: "8문제 모두 풀고 최종시험 8개 모두 합격해야 10살로 넘어감").
//
// 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): teen(10대)도 더 이상
// 균등분배가 아니라 고정 순서 흐름이다 — "①직접입력 3 → ②직업 카드
// 맞추기 1 → ③직접입력 1 → ④객관식 3 → ⑤개인 꿀팁/노하우 2"
// (지시서 원문의 ③·⑤는 "주관식 텍스트 입력"이라고 썼지만, 입력
// 방식이 기존 "직접 입력하기" 카드와 완전히 같고 라벨도 "직접
// 입력하기"/"노하우"이므로 knowhow로 집계한다 — subjective는
// "AI 추천 받기"(스스로 공부하기) 전용 집계라 이 커리큘럼에는 쓰지
// 않는다). knowhow 3+1+2=6, objective 3, card_game 1 → 합계 10
// (MISSIONS_REQUIRED_TOTAL_BY_TIER.teen과 동일). junior_20s 이상은
// 이번 지시서의 범위 밖이라(사용자 승인: "일단은 10대 커리큘럼부터
// 완벽히 구현") 기존 균등분배 공식을 그대로 둔다.
// 지시서(8세 학습 커리큘럼 순서 강제 고정 및 브라우저 기존 데이터
// 강제 초기화): toddler의 8문제를 고정 순서(1·2·6·8번 직접입력,
// 3번 카드 맞추기, 4·5번 객관식, 7번 순서 맞추기)로 다시 섞으면서
// 유형별 필요 개수도 knowhow 3→4, sequence_order/categorize 1+1→
// sequence_order만 1(신유형 미니게임 자리가 7번 하나뿐이라 둘 중
// 하나만 쓴다 — 사용자 확인)로 바꾼다. categorize는 0으로 내려
// 당분간 이 커리큘럼에서 안 쓰지만(코드/DB 값은 그대로 둔다),
// subjective는 여전히 0이고 합계는 그대로 8(4+2+1+1=8)이다.
// 지시서(누리AI 10대 성장 커리큘럼 개선 및 학습 기능 복구): teen(10대)의
// 10문제를 "①~③ 직접입력(역사/목적/자격) → ④카드맞추기 → ⑤~⑥객관식
// (전문지식/실무판단, 세트 2문제) → ⑦직접입력(노하우) → ⑧순서맞추기
// → ⑨분류하기 → ⑩직접입력(핵심지식)"으로 다시 섞는다 — toddler가 이미
// 쓰는 card_game/sequence_order/categorize 패턴을 그대로 재사용한다.
// knowhow 3(①②③)+1(⑦)+1(⑩)=5, objective 2(⑤⑥), card_game 1,
// sequence_order 1, categorize 1 → 합계 10(MISSIONS_REQUIRED_TOTAL_BY_TIER
// .teen과 동일, 바뀌지 않음). subjective는 여전히 0 — "AI 추천 받기"
// (스스로 공부하기)도 이 직접입력 자리와 같은 knowhow로 집계한다(PR
// #154에서 고친 규칙을 그대로 따른다).
// 지시서(누리AI 성장 시스템 강화 및 깜짝 미니게임 확대 최종 수정안)
// PR 1(연령별 미션 수량 확장): 선택형(objective)/AI추천(subjective)/
// 직접작성(knowhow) 세 유형의 요구 개수를 사양표대로 대폭 늘린다 —
// "기존 미니게임"(card_game/sequence_order/categorize)과 "깜짝
// 미니게임"(아직 존재하지 않는 새 유형, PR 3에서 구현)은 이번 PR
// 범위 밖이라, 기존에 이미 요구하던 개수를 그대로 둔다(toddler/teen의
// 고정 순서 커리큘럼이 깨지지 않도록). 8세(toddler)는 "기존 8세 정상
// 작동 콘텐츠는 최대한 보존한다"는 지시에 따라 이번 PR에서 전혀
// 건드리지 않는다.
//
// master_50s(50~60대)는 아직 티어를 둘로 쪼개지 않고(사용자 확인:
// "master_50s 내부 2단계 체크포인트로 처리") 하나의 티어로 유지하되,
// 이번 PR에서는 그 안의 두 단계(50대 100개/60대 120개 누적) 중 더 큰
// 쪽인 60대 누적 기준(선택형6+AI추천8+직접작성80=94, 미니게임 제외)을
// 최종 요구 개수로 반영한다 — 50대 체크포인트 자체(중간 시험)는 종합
// 최종 시험 체계를 다루는 PR 2에서 구현한다.
const MISSIONS_REQUIRED_PER_TYPE_OVERRIDE: Partial<Record<AgeTier, Record<MissionType, number>>> = {
  toddler: { knowhow: 4, objective: 2, subjective: 0, card_game: 1, sequence_order: 1, categorize: 0 },
  teen: { knowhow: 7, objective: 4, subjective: 3, card_game: 1, sequence_order: 1, categorize: 1 },
  junior_20s: { knowhow: 20, objective: 5, subjective: 5, card_game: 0, sequence_order: 0, categorize: 0 },
  career_30s: { knowhow: 35, objective: 5, subjective: 6, card_game: 0, sequence_order: 0, categorize: 0 },
  veteran_40s: { knowhow: 50, objective: 6, subjective: 6, card_game: 0, sequence_order: 0, categorize: 0 },
  master_50s: { knowhow: 80, objective: 6, subjective: 8, card_game: 0, sequence_order: 0, categorize: 0 },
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
}

// 지시서: "60대 최종 시험은 패스권 적용 불가(구매 차단) 로직을 미리
// 설계해 두세요" — master_50s 티어 안에서도 ageNumber(selfStudyDraftCount
// ForTier 등이 쓰는 것과 같은 50/60대 분기 기준)가 60 이상이면 패스권을
// 막는다. toddler~veteran_40s는 ageNumber 조건 없이 항상 구매 가능하다.
export function isFinalExamPassBlockedForTier(tier: AgeTier, ageNumber?: number): boolean {
  return tier === 'master_50s' && ageNumber !== undefined && ageNumber >= 60
}

// 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정): "종합
// 최종 시험 8개 모두 합격해야 10살로 넘어감" — 랜덤 3~5문제가 아니라,
// 이번 단계에서 실제로 저장한 학습 기록 전부(최대
// MISSIONS_REQUIRED_TOTAL_BY_TIER[tier]개)를 1:1로 복습한다. 몇 개를
// 복습할지는 handleGetFinalExam이 실제 저장 개수로 직접 정하므로 이
// 함수는 더 이상 쓰지 않는다(삭제).
//
// 100점 만점 점수는 화면 표시용으로 남겨두되(scoreFinalExam), 합격
// 기준은 더 이상 "80점 이상"이 아니라 "전부 정답"이다 — 재시험은
// 전체를 다시 보는 게 아니라 틀린 문제만 다시 보는 구조(아래 참고)라,
// 부분 점수를 허용하면 "틀린 문제만 재시험"이라는 요구 자체가 의미가
// 없어진다. FINAL_EXAM_PASS_SCORE=100으로 두어, scoreFinalExam의 환산
// 점수와 비교하는 기존 호출부(handleSubmitFinalExam)가 그대로
// "score >= FINAL_EXAM_PASS_SCORE"만으로 "전부 정답"과 동치가 되게 한다
// (정답 1개라도 빠지면 환산 점수가 100에 못 미친다).
export const FINAL_EXAM_PASS_SCORE = 100
export function scoreFinalExam(correctCount: number, totalCount: number): number {
  if (totalCount <= 0) return 0
  return Math.round((correctCount / totalCount) * 100)
}
