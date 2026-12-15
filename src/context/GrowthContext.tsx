import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useAuth } from './AuthContext'
import type { ProfessionId } from '../data/characterProfessions'
import type { BuildingType } from '../data/buildingTypes'
import { FINAL_EXAM_PASS_SCORE, type AgeTier } from '../data/characterAge'
import type { MissionType, MissionProgress } from '../data/characterMissions'
import type { KnowledgeCategory } from '../data/knowledgeCategories'

export type CompanionType = 'nuri' | 'duri'

// 지시서(14번 필수 기능 — 최고성장 DB 기록 저장): toddler(8~9살)는
// 모든 캐릭터의 출발점일 뿐 "달성"이 아니라서 제외한다 — 서버
// (api/_lib/db.ts의 character_growth_milestones CHECK 제약)와 반드시
// 같은 값 집합이어야 한다.
export type GrowthMilestoneAgeTier = Exclude<AgeTier, 'toddler'>

export interface GrowthMilestone {
  ageTier: GrowthMilestoneAgeTier
  profession: ProfessionId | null
  customProfessionLabel: string | null
  levelAtAchievement: number
  achievedAt: string
}

export type VerificationStatus = 'appropriate' | 'needs_revision' | 'unverifiable'
// PR #45 checkpoint 3: who/what produced a knowledge entry — the user typed
// it in ('user_taught') or the character generated+self-graded it via
// "스스로 공부하기" ('ai_generated'). Server-trusted only (see
// api/_lib/knowledgeToken.ts); the client never sets this.
export type KnowledgeSource = 'user_taught' | 'ai_generated'

export interface KnowledgeVerification {
  status: VerificationStatus
  explanation: string
  relevance: string
  issues: string
  suggestion: string
}

// 지시서(AI 추천(예시 만들기) 개수에 대한 명확한 지시): "✨ 예시
// 만들어주기" 한 번 클릭이 돌려주는 후보 하나 — 사용자가 이 중 하나를
// 골라야 기존 verifyKnowledge/handleSave 흐름(title/content/verification/
// verificationToken)으로 그대로 이어진다.
export interface StudyDraft {
  knowledge: { title: string; content: string }
  verification: KnowledgeVerification
  verificationToken: string
  ageBlocked: boolean
  requiredAgeTier: AgeTier
}

export interface KnowledgeEntry {
  id: number
  companionType: CompanionType
  profession: ProfessionId
  // PR #65: profession==='custom'일 때만 값이 있다(그 외엔 항상 null).
  customProfessionLabel: string | null
  title: string
  originalContent: string
  finalContent: string
  verificationStatus: VerificationStatus
  verificationExplanation: string
  source: KnowledgeSource
  // PR #65: 지식 카드 10종 분류(선택값) — 안 고르고 저장했으면 null.
  knowledgeCategory: KnowledgeCategory | null
  createdAt: string
}

interface KnowledgeEntryApiRow {
  id: number
  character_id: number
  profession: ProfessionId
  custom_profession_label: string | null
  title: string
  original_content: string
  final_content: string
  verification_status: VerificationStatus
  verification_explanation: string
  source: KnowledgeSource
  knowledge_category: KnowledgeCategory | null
  created_at: string
}

export interface Character {
  id: number
  companionType: CompanionType
  stage: 'child' | 'adult'
  profession: ProfessionId | null
  // PR #65: profession==='custom'일 때만 값이 있다(사용자가 직접 입력한
  // 직업명, 예: "숲해설가") — 그 외엔 항상 null.
  customProfessionLabel: string | null
  // PR #65: 교육·장비 단계에 따라 오르내리는 집중력 게이지(0~100). 지금은
  // 저장/검증 성공·실패에 따른 소폭 가감만 반영한다(api/character.ts).
  focusPercent: number
  // PR #45 checkpoint 4: a game-progression indicator only — level/exp
  // reflect activity inside 누리AI (지식 저장/퀴즈/시험), never the real
  // Gemini model's actual capability. See characterDialogue.ts's
  // KNOWLEDGE_VS_MODEL_DISCLAIMER, shown next to this in the UI.
  level: number
  exp: number
  // PR #63: 더 이상 level에서 클라이언트가 직접 계산하지 않는다(그러면
  // 6미션 게이트로 고정된 상태를 무시하고 레벨만으로 다시 계산해버리게
  // 된다) — 서버가 계산한 "진짜" 연령대를 그대로 쓴다(api/character.ts의
  // toCharacterJson).
  ageTier: AgeTier
  // 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현): 온보딩
  // 화면에서 입력한 "일하는/공부하는 지역"을 여기서 처음으로 실제
  // 저장한다 — 건물을 아직 안 지었으면(buildingBuilt===false) null일
  // 수 있다.
  address: string | null
  buildingBuilt: boolean
  // 지시서(2.5D 우리동네 지도 및 건물 건설·캐릭터 입장 기능 완성):
  // 1단계(PR #152)가 미뤘던 건물 유형·이름·부지 — buildingBuilt가
  // true여도 1단계에서만 건물을 지은 기존 캐릭터는 이 셋이 전부
  // null일 수 있다(화면은 그 경우 범용 라벨로 대체한다).
  buildingType: BuildingType | null
  buildingName: string | null
  buildingPlotId: string | null
  // 지시서(전국 17개 지역 2.5D 우리동네 지도): 부지 id는 지역마다
  // 독립적으로 반복되므로(예: "plot-3"이 서울에도 부산에도 있음),
  // buildingPlotId 하나만으로는 어느 지역인지 알 수 없다 — 이 필드와
  // 함께 봐야 실제 건물 위치가 정해진다. 지역 개념이 없던 기존
  // 캐릭터는 null일 수 있다.
  buildingRegionId: string | null
  // 지시서(프로필 직장·상호·기관명 추가): 직업(profession/
  // customProfessionLabel)과는 별도로 관리하는 선택 입력 — "삼성동
  // 주민센터"처럼 실제 일하는 곳의 이름. 건물 이름 초안과 배경 카테고리
  // 추정에 직업명보다 우선해서 쓰인다(buildingInteriors.ts 참고).
  workplaceLabel: string | null
  createdAt: string
}

export interface QuizQuestion {
  id: string
  text: string
  choices: string[]
}

export interface ExamQuestion {
  id: string
  text: string
  choices: string[]
}

// 지시서(학습 플로우 전면 개편) 2단계 "객관식 2문제" 전용 — QuizQuestion과
// 모양은 같다. 지시서(연령대별 객관식 선택지 개수 동적 변경 및 문제 유형
// 확장) 이후로는 직업별 역사·도구·목적·핵심역량을 Gemini가 매번 새로
// 생성하고(api/_lib/gemini.ts의 generateObjectiveQuizBatch), choices
// 길이도 캐릭터의 지금 연령대에 따라 달라진다 — 타입 자체는 그대로다.
export interface ObjectiveQuizQuestion {
  id: string
  text: string
  choices: string[]
}

// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템): 8~9세
// 6문제(직접입력 3+객관식 2+카드 맞추기 1)를 모두 마친 뒤 보는 "종합
// 최종 시험" — ObjectiveQuizQuestion과 모양은 같지만 완전히 별도
// 토큰(finalExamToken.ts)으로 서명되어 objective-quiz와 서로 바꿔 쓸 수
// 없다.
export interface FinalExamQuestion {
  id: string
  text: string
  choices: string[]
}

export interface FinalExamResult {
  questionId: string
  text: string
  correct: boolean
  correctAnswer: string
  explanation: string
}

export interface GrowthUpdate {
  expAwarded: number
  exp: number
  level: number
  leveledUp: boolean
}

// PR #63: 지식 저장/퀴즈/시험 어느 경로로든 XP가 바뀌면 같은 모양의
// 진화 결과가 따라온다 — "레벨 조건 + 6미션 확정" 둘 다 충족된 바로 그
// 액션의 응답에 실려 온다(별도 폴링 없음).
export interface EvolutionUpdate {
  evolved: boolean
  newAgeTier: AgeTier | null
  newAgeTierLabel: string | null
}

// PR #45 checkpoint 3.6: one line of the persistent conversation log for a
// character (character_messages) — every exchange shown in
// InteractionPanel's dialogue feed, including needs_revision/unverifiable
// attempts that never become a KnowledgeEntry. `content` for a 'character'
// line is always server-generated text (see api/_lib/characterDialogue.ts)
// returned verbatim from verify-knowledge/study-generate/save-knowledge —
// the client never invents or edits it.
export interface CharacterMessage {
  id: number
  companionType: CompanionType
  speaker: 'user' | 'character'
  source: KnowledgeSource
  content: string
  verificationStatus: VerificationStatus | null
  knowledgeEntryId: number | null
  createdAt: string
}

interface CharacterMessageApiRow {
  id: number
  character_id: number
  speaker: 'user' | 'character'
  source: KnowledgeSource
  content: string
  verification_status: VerificationStatus | null
  knowledge_entry_id: number | null
  created_at: string
}

// 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 만능마켓에서 산 "AI
// 추천 충전권"/"지식 검증 충전권"이 쌓이는 계정 단위(캐릭터와 무관) 수량.
// 하루 무료 한도(daily_teach_usage/daily_study_usage)와 달리 자정에
// 리셋되지 않는다.
export interface TicketBalances {
  aiRecommendTickets: number
  knowledgeValidationTickets: number
}

interface GrowthContextValue {
  characters: Character[]
  loading: boolean
  // PR 지시서(만능마켓 구매 즉시 이용권 실시간 연동): getUsage를 부른
  // 적이 없으면 구매 전 기본값(0,0)이다 — InteractionPanel이 마운트
  // 시점에 getUsage를 불러 최신 값으로 덮어쓴다.
  tickets: TicketBalances
  purchaseAiRecommendTicket: () => Promise<TicketBalances>
  purchaseKnowledgeValidationTicket: () => Promise<TicketBalances>
  createCharacter: (companionType: CompanionType) => Promise<Character>
  setProfession: (companionType: CompanionType, profession: ProfessionId, customProfessionLabel?: string, workplaceLabel?: string) => Promise<Character>
  completeBuilding: (
    companionType: CompanionType,
    address?: string,
    building?: { buildingType: BuildingType; buildingName: string; plotId: string; regionId?: string },
  ) => Promise<void>
  verifyKnowledge: (
    companionType: CompanionType,
    title: string,
    content: string,
  ) => Promise<{
    verification: KnowledgeVerification
    verificationToken: string
    characterReply: string
    remaining: number
    dailyTeachLimit: number
    // PR #52: 내용은 적합해도 캐릭터가 아직 이 지식에 필요한 연령대보다
    // 어리면 true — 저장은 서버(save-knowledge)에서도 다시 막히지만,
    // 화면에서 "저장" 버튼을 미리 숨기는 데 쓴다.
    ageBlocked: boolean
    characterAgeTier: AgeTier
    requiredAgeTier: AgeTier
    focusPercent: number
  }>
  studyGenerate: (companionType: CompanionType) => Promise<{
    drafts: StudyDraft[]
    characterReply: string
    remaining: number
    dailyStudyLimit: number
    exampleCount: number
    characterAgeTier: AgeTier
    focusPercent: number
  }>
  saveKnowledge: (
    companionType: CompanionType,
    title: string,
    originalContent: string,
    finalContent: string,
    verificationToken: string,
    missionType?: MissionType,
    knowledgeCategory?: KnowledgeCategory,
  ) => Promise<
    { entry: KnowledgeEntry; savedReply: string; missionProgress: MissionProgress | null; focusPercent: number } & GrowthUpdate & EvolutionUpdate
  >
  getMissionProgress: (companionType: CompanionType) => Promise<MissionProgress>
  listKnowledge: (
    companionType: CompanionType,
    options?: { limit?: number; offset?: number },
  ) => Promise<{ entries: KnowledgeEntry[]; total: number }>
  // 지시서(14번 필수 기능 7번 "마이페이지 '내 AI' 카드와 캐릭터 상세
  // 화면에 성장 이력과 최고 달성 기록을 읽기 전용으로 표시"): 조회
  // 전용 — 저장/변경 기능은 없다(진화 시 서버가 자동으로 기록한다).
  listGrowthMilestones: (companionType: CompanionType) => Promise<GrowthMilestone[]>
  listMessages: (
    companionType: CompanionType,
    options?: { limit?: number; offset?: number },
  ) => Promise<{ messages: CharacterMessage[]; total: number }>
  getQuiz: (companionType: CompanionType) => Promise<{ question: QuizQuestion }>
  submitQuiz: (
    companionType: CompanionType,
    questionId: string,
    answerIndex: number,
  ) => Promise<{ correct: boolean; explanation: string; message: string } & GrowthUpdate & EvolutionUpdate>
  getExam: (companionType: CompanionType) => Promise<{ questions: ExamQuestion[]; alreadyPassed: boolean }>
  // 지시서(학습 플로우 전면 개편) 2단계 — 문제들을 "세트"로 받아서, 세트
  // 전체를 한 번에 제출하고 채점한다(ExamQuestion들의 submitExam처럼
  // 전체 제출이지만, 시험 전체가 아니라 작은 세트라는 점이 다르다).
  // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 세트 크기가 toddler는
  // 2문제, teen은 3문제로 서버가 연령대에 따라 다르게 내려주므로, 고정
  // 2-튜플이 아니라 배열로 받는다.
  getObjectiveQuiz: (companionType: CompanionType) => Promise<{ questions: ObjectiveQuizQuestion[]; quizToken: string }>
  submitObjectiveQuiz: (
    companionType: CompanionType,
    quizToken: string,
    answers: number[],
  ) => Promise<
    { allCorrect: boolean; results: { questionId: string; correct: boolean }[]; message: string; missionProgress: MissionProgress | null } & GrowthUpdate &
      EvolutionUpdate
  >
  // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): CardMatchGame(직업 카드
  // 맞추기)을 클리어했을 때 호출한다 — verifyKnowledge/studyGenerate와
  // 같은 모양(verification + verificationToken)으로 돌아오고, 호출부는
  // 그 토큰을 그대로 saveKnowledge(missionType='card_game')에 넘긴다.
  completeCardGame: (companionType: CompanionType) => Promise<{
    knowledge: { title: string; content: string }
    verificationToken: string
    characterReply: string
  }>
  // 지시서(8세 학습 시스템: 8문제 커리큘럼 재구성): 순서 맞추기/분류하기도
  // completeCardGame과 완전히 같은 모양 — 각자 다른 액션(complete-
  // sequence-game/complete-categorize-game)을 부르는 것만 다르다.
  completeSequenceGame: (companionType: CompanionType) => Promise<{
    knowledge: { title: string; content: string }
    verificationToken: string
    characterReply: string
  }>
  completeCategorizeGame: (companionType: CompanionType) => Promise<{
    knowledge: { title: string; content: string }
    verificationToken: string
    characterReply: string
  }>
  // 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템): 6문제를
  // 모두 마친 toddler만 호출할 수 있다(서버가 재확인) — "1차(전체)"
  // 시험 문제 세트만 이 함수로 받는다. 1차 불합격 뒤의 재시험은 이
  // 함수를 다시 부르지 않고, submitFinalExam의 실패 응답에 실려오는
  // retakeExamToken(틀린 문제만 담은 토큰)을 그대로 submitFinalExam에
  // 다시 넘긴다.
  getFinalExam: (companionType: CompanionType) => Promise<{
    questions: FinalExamQuestion[]
    examToken: string
    // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 이 시험의
    // 제한 시간이 끝나는 절대 시각(ms epoch, 서버 발급). 화면은 이
    // 값과 자기 시계를 비교해 남은 시간을 계산하므로, 새로고침·화면
    // 이탈·모달 재진입으로 다시 이 함수를 불러도(서버가 같은 진행
    // 중인 시험을 그대로 돌려주는 한) 타이머가 다시 늘어나지 않는다.
    examDeadlineAt: number
    attemptNumber: number
    passScore: number
  }>
  submitFinalExam: (
    companionType: CompanionType,
    examToken: string,
    answers: number[],
  ) => Promise<
    {
      passed: boolean
      score: number
      results: FinalExamResult[]
      message: string
      attemptNumber: number
      // 두 번째(마지막) 불합격이면 true — 더 이상 재시험을 볼 수 없고
      // '처음부터 다시 키우기'/'패스권 구매' 중 하나를 골라야 한다.
      blocked: boolean
      missionProgress: MissionProgress | null
      // 1차 불합격(blocked가 아닐 때)에만 값이 있다 — 틀린 문제만 담은
      // 서명 토큰으로, 재시험 제출 시 examToken 자리에 그대로 넣는다.
      retakeExamToken: string | null
      // retakeExamToken과 짝을 이루는, 재시험의 제한 시간 마감 절대
      // 시각(ms epoch) — getFinalExam의 examDeadlineAt과 같은 뜻이다.
      retakeExamDeadlineAt: number | null
      wrongQuestions: { id: string; text: string; choices: string[]; correctAnswer: string; explanation: string }[]
      // 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 합격과
      // 연령대 성장 확정을 분리한 뒤로는, nextAgeTier가 있는(= master_50s가
      // 아닌) 티어에서 합격해도 이 응답만으로는 아직 진화하지 않는다
      // (evolved는 항상 false) — requiresConfirmation이 true면 사용자가
      // "다음 성장 단계로 이동하기"를 눌러 confirmEvolution을 불러야
      // 실제로 진화한다. master_50s(60대 최종 시험)는 다음 단계가 없어
      // 확인할 "성장"이 없으므로 requiresConfirmation이 항상 false다.
      requiresConfirmation: boolean
      isMasterExam: boolean
    } & EvolutionUpdate
  >
  // 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 합격
  // 화면의 "✨ 다음 성장 단계로 이동하기" 버튼 — 실제 DB 진화는 이
  // 함수를 호출해야만 일어난다. 이미 성장해버린 뒤(중복 클릭 등) 다시
  // 불러도 서버가 evolved:false로 조용히 끝낸다(중복 성장 방지).
  confirmEvolution: (companionType: CompanionType) => Promise<
    {
      newAgeTierStageLabel: string | null
      missionProgress: MissionProgress | null
      message: string
    } & EvolutionUpdate
  >
  // 만능마켓의 [8~9세 음서재 패스권] 구매 — 8미션·최종 시험을 전부
  // 건너뛰고 즉시 teen으로 올라간다.
  purchaseFinalExamPass: (companionType: CompanionType) => Promise<{
    evolved: boolean
    newAgeTier: AgeTier | null
    newAgeTierLabel: string | null
    newAgeTierStageLabel: string | null
    missionProgress: MissionProgress | null
    message: string
  }>
  // 최종 시험 2회 불합격 뒤 '처음부터 다시 키우기'를 선택했을 때 호출 —
  // 사용자 확인: 레벨/경험치/진행도만 리셋한다(직업 선택·기존 학습
  // 기록은 유지).
  resetCharacterProgress: (companionType: CompanionType) => Promise<{ character: Character | null; message: string }>
  getUsage: () => Promise<{ teachRemaining: number; teachLimit: number; studyRemaining: number; studyLimit: number }>
  submitExam: (
    companionType: CompanionType,
    answers: { questionId: string; answerIndex: number }[],
  ) => Promise<
    { passed: boolean; score: number; total: number; results: { questionId: string; correct: boolean }[]; message: string } & GrowthUpdate &
      EvolutionUpdate
  >
}

interface CharacterApiRow {
  id: number
  companion_type: CompanionType
  stage: 'child' | 'adult'
  profession: ProfessionId | null
  custom_profession_label: string | null
  level: number
  exp: number
  age_tier: AgeTier
  focus_percent: number
  address?: string | null
  building_built_at?: string | null
  building_type?: BuildingType | null
  building_name?: string | null
  building_plot_id?: string | null
  building_region_id?: string | null
  workplace_label?: string | null
  created_at: string
}

function fromApiRow(row: CharacterApiRow): Character {
  return {
    id: row.id,
    companionType: row.companion_type,
    stage: row.stage,
    profession: row.profession,
    customProfessionLabel: row.custom_profession_label ?? null,
    level: row.level ?? 1,
    exp: row.exp ?? 0,
    ageTier: row.age_tier ?? 'toddler',
    focusPercent: row.focus_percent ?? 90,
    address: row.address ?? null,
    // 이 필드 자체가 응답에 아예 없으면(이 기능을 모르는 기존 모의 API
    // 응답 등) "이미 지어진 것"으로 본다 — 실제 서버는 모든 캐릭터 응답에
    // 항상 이 키를 명시적으로 포함하므로(생성 직후엔 null), 진짜 "아직
    // 안 지음"은 명시적 null로만 구분된다.
    buildingBuilt: row.building_built_at === undefined ? true : row.building_built_at !== null,
    buildingType: row.building_type ?? null,
    buildingName: row.building_name ?? null,
    buildingPlotId: row.building_plot_id ?? null,
    buildingRegionId: row.building_region_id ?? null,
    workplaceLabel: row.workplace_label ?? null,
    createdAt: row.created_at,
  }
}

function fromKnowledgeApiRow(companionType: CompanionType, row: KnowledgeEntryApiRow): KnowledgeEntry {
  return {
    id: row.id,
    companionType,
    profession: row.profession,
    customProfessionLabel: row.custom_profession_label ?? null,
    title: row.title,
    originalContent: row.original_content,
    finalContent: row.final_content,
    verificationStatus: row.verification_status,
    verificationExplanation: row.verification_explanation,
    source: row.source,
    knowledgeCategory: row.knowledge_category ?? null,
    createdAt: row.created_at,
  }
}

function fromMessageApiRow(companionType: CompanionType, row: CharacterMessageApiRow): CharacterMessage {
  return {
    id: row.id,
    companionType,
    speaker: row.speaker,
    source: row.source,
    content: row.content,
    verificationStatus: row.verification_status,
    knowledgeEntryId: row.knowledge_entry_id,
    createdAt: row.created_at,
  }
}

const GrowthContext = createContext<GrowthContextValue | null>(null)

export function GrowthProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [characters, setCharacters] = useState<Character[]>([])
  const [loading, setLoading] = useState(true)
  // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 계정 단위(캐릭터와
  // 무관) 이용권 잔액 — getUsage를 부르기 전까지는 기본값(0,0)이고,
  // getUsage/verifyKnowledge/studyGenerate/구매 액션 중 아무거나 한 번
  // 다녀오면 서버가 보낸 최신 값으로 갱신된다.
  const [tickets, setTickets] = useState<TicketBalances>({ aiRecommendTickets: 0, knowledgeValidationTickets: 0 })

  // Characters are per-user, so the list is cleared and re-fetched whenever
  // the signed-in user changes (including logout) — same reasoning as
  // ChatContext's conversation list.
  useEffect(() => {
    if (!user) {
      setCharacters([])
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    fetch('/api/character')
      .then((res) => res.json())
      .then((data: { characters?: CharacterApiRow[] }) => {
        if (cancelled) return
        setCharacters((data.characters ?? []).map(fromApiRow))
      })
      .catch(() => {
        if (!cancelled) setCharacters([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [user])

  // PR #45 checkpoint 4: the single place that patches a character's
  // level/exp in local state after any XP-granting action (지식 저장,
  // 퀴즈, 시험) — so the Lv./XP shown on the game screen stays in sync
  // without re-fetching the whole character list every time.
  // PR #63: evolved가 true인 액션은 newAgeTier도 함께 넘겨 ageTier까지
  // 같이 갱신한다 — 생략하면(진화하지 않은 보통의 XP 획득) ageTier는
  // 건드리지 않는다(레벨이 올라도 미션 게이트가 안 끝났으면 서버가
  // ageTier를 그대로 유지해 보내주므로, 굳이 다시 계산할 필요가 없다).
  const updateCharacterGrowth = useCallback((companionType: CompanionType, level: number, exp: number, newAgeTier?: AgeTier | null) => {
    setCharacters((prev) =>
      prev.map((c) => (c.companionType === companionType ? { ...c, level, exp, ...(newAgeTier ? { ageTier: newAgeTier } : {}) } : c)),
    )
  }, [])

  // PR #65: verify-knowledge/study-generate/save-knowledge 세 액션 모두
  // 서버가 그때그때 가감한 focusPercent를 응답에 실어 보낸다 — 이걸로
  // 로컬 상태만 갱신한다(전체 캐릭터 목록을 다시 불러오지 않는다).
  const updateFocusPercent = useCallback((companionType: CompanionType, focusPercent: number) => {
    setCharacters((prev) => prev.map((c) => (c.companionType === companionType ? { ...c, focusPercent } : c)))
  }, [])

  // 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템): 최종
  // 시험 합격/패스권 구매는 updateCharacterGrowth와 달리 level/exp가
  // 전혀 바뀌지 않는 순수한 ageTier 전진이라 전용 업데이터를 쓴다.
  const updateCharacterAgeTier = useCallback((companionType: CompanionType, newAgeTier: AgeTier) => {
    setCharacters((prev) => prev.map((c) => (c.companionType === companionType ? { ...c, ageTier: newAgeTier } : c)))
  }, [])

  // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): verifyKnowledge/
  // studyGenerate/getUsage/구매 액션 모두 이 한 곳으로만 tickets를
  // 갱신한다 — 서버 응답에 그 필드가 없으면(예: 무료 횟수로 처리돼
  // 이용권 잔액이 안 바뀐 경우) 해당 값은 그대로 둔다.
  const applyTicketUpdate = useCallback((partial: { aiRecommendTickets?: number; knowledgeValidationTickets?: number }) => {
    setTickets((prev) => ({
      aiRecommendTickets: partial.aiRecommendTickets ?? prev.aiRecommendTickets,
      knowledgeValidationTickets: partial.knowledgeValidationTickets ?? prev.knowledgeValidationTickets,
    }))
  }, [])

  const createCharacter = useCallback(async (companionType: CompanionType) => {
    const res = await fetch('/api/character', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType }),
    })
    const data = (await res.json().catch(() => ({}))) as { character?: CharacterApiRow; error?: string }
    if (!res.ok || !data.character) {
      throw new Error(data.error || '캐릭터를 만드는 중 오류가 발생했어요.')
    }
    const created = fromApiRow(data.character)
    setCharacters((prev) => [...prev, created])
    return created
  }, [])

  // PR #65: profession==='custom'일 때만 customProfessionLabel을 함께
  // 보낸다 — 기존 50개 직업 선택 흐름은 호출부가 세 번째 인자를 안 넘기면
  // 그대로 동작한다(회귀 없음).
  const setProfession = useCallback(async (companionType: CompanionType, profession: ProfessionId, customProfessionLabel?: string, workplaceLabel?: string) => {
    const res = await fetch('/api/character', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType, profession, customProfessionLabel, workplaceLabel }),
    })
    const data = (await res.json().catch(() => ({}))) as { character?: CharacterApiRow; error?: string }
    if (!res.ok || !data.character) {
      throw new Error(data.error || '직업을 저장하는 중 오류가 발생했어요.')
    }
    const updated = fromApiRow(data.character)
    setCharacters((prev) => prev.map((c) => (c.companionType === companionType ? updated : c)))
    return updated
  }, [])

  // 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현): 위치 선정→
  // 건설 애니메이션을 마친 뒤 한 번 호출된다 — 서버가 멱등하게 처리하므로
  // (이미 지었으면 building_built_at을 덮어쓰지 않음) 여러 번 불려도
  // 안전하다.
  const completeBuilding = useCallback(
    async (
      companionType: CompanionType,
      address?: string,
      building?: { buildingType: BuildingType; buildingName: string; plotId: string; regionId?: string },
    ) => {
    const res = await fetch('/api/character?action=complete-building', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companionType,
        address,
        buildingType: building?.buildingType,
        buildingName: building?.buildingName,
        plotId: building?.plotId,
        regionId: building?.regionId,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { character?: CharacterApiRow; error?: string }
    if (!res.ok || !data.character) {
      throw new Error(data.error || '건물을 짓는 중 오류가 발생했어요.')
    }
    const updated = fromApiRow(data.character)
    setCharacters((prev) => prev.map((c) => (c.companionType === companionType ? updated : c)))
    },
    [],
  )

  // Ephemeral — never persists anything, just runs the Gemini check. Only
  // saveKnowledge below writes to the DB, and only once the user confirms.
  const verifyKnowledge = useCallback(async (companionType: CompanionType, title: string, content: string) => {
    const res = await fetch('/api/character?action=verify-knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType, title, content }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      verification?: KnowledgeVerification
      verificationToken?: string
      characterReply?: string
      remaining?: number
      dailyTeachLimit?: number
      ageBlocked?: boolean
      characterAgeTier?: AgeTier
      requiredAgeTier?: AgeTier
      focusPercent?: number
      knowledgeValidationTickets?: number
      error?: string
    }
    if (!res.ok || !data.verification || !data.verificationToken || !data.characterReply) {
      throw new Error(data.error || '지식을 검증하는 중 오류가 발생했어요.')
    }
    if (data.focusPercent !== undefined) updateFocusPercent(companionType, data.focusPercent)
    if (data.knowledgeValidationTickets !== undefined) applyTicketUpdate({ knowledgeValidationTickets: data.knowledgeValidationTickets })
    return {
      verification: data.verification,
      verificationToken: data.verificationToken,
      characterReply: data.characterReply,
      remaining: data.remaining ?? 0,
      dailyTeachLimit: data.dailyTeachLimit ?? 0,
      ageBlocked: data.ageBlocked ?? false,
      characterAgeTier: data.characterAgeTier ?? 'toddler',
      requiredAgeTier: data.requiredAgeTier ?? 'toddler',
      focusPercent: data.focusPercent ?? 90,
    }
  }, [updateFocusPercent, applyTicketUpdate])

  // "스스로 공부하기" — Gemini 호출 1회로 캐릭터가 지금 연령대에 맞는
  // 개수(exampleCount)만큼의 서로 다른 후보를 한 번에 생성하고 각각을
  // 스스로 평가한다(지시서(AI 추천(예시 만들기) 개수에 대한 명확한
  // 지시): 1개씩 여러 번 부르지 않고 한 호출로 N개를 받는다). 이
  // 호출 자체는 아무것도 저장하지 않는다 — 사용자가 drafts 중 하나를
  // 고르고 그 verificationToken을 saveKnowledge에 넘겨야 실제로
  // 저장된다.
  const studyGenerate = useCallback(async (companionType: CompanionType) => {
    const res = await fetch('/api/character?action=study-generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      drafts?: StudyDraft[]
      characterReply?: string
      remaining?: number
      dailyStudyLimit?: number
      exampleCount?: number
      characterAgeTier?: AgeTier
      focusPercent?: number
      aiRecommendTickets?: number
      error?: string
    }
    if (!res.ok || !data.drafts || data.drafts.length === 0 || !data.characterReply) {
      throw new Error(data.error || '스스로 공부하는 중 오류가 발생했어요.')
    }
    if (data.focusPercent !== undefined) updateFocusPercent(companionType, data.focusPercent)
    if (data.aiRecommendTickets !== undefined) applyTicketUpdate({ aiRecommendTickets: data.aiRecommendTickets })
    return {
      drafts: data.drafts,
      characterReply: data.characterReply,
      remaining: data.remaining ?? 0,
      dailyStudyLimit: data.dailyStudyLimit ?? 0,
      exampleCount: data.exampleCount ?? data.drafts.length,
      characterAgeTier: data.characterAgeTier ?? 'toddler',
      focusPercent: data.focusPercent ?? 90,
    }
  }, [updateFocusPercent, applyTicketUpdate])

  // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): CardMatchGame을
  // 클리어했을 때 호출한다 — Gemini도 하루 한도도 전혀 쓰지 않는
  // 결정적인 "완료 확인" 액션이라 verifyKnowledge/studyGenerate와 달리
  // remaining/dailyLimit 같은 필드가 없다. 돌아온 verificationToken을
  // 그대로 saveKnowledge(missionType='card_game')에 넘겨야 실제로
  // 저장(=XP·진화 판정)된다.
  // 지시서(8세 학습 시스템: 8문제 커리큘럼 재구성): 순서 맞추기/분류하기도
  // 같은 모양이라 액션 이름/기본 에러 문구만 받는 제네릭 함수로 합쳤다.
  const completeMinigame = useCallback(async (action: string, companionType: CompanionType, defaultError: string) => {
    const res = await fetch(`/api/character?action=${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      knowledge?: { title: string; content: string }
      verificationToken?: string
      characterReply?: string
      error?: string
    }
    if (!res.ok || !data.knowledge || !data.verificationToken || !data.characterReply) {
      throw new Error(data.error || defaultError)
    }
    return {
      knowledge: data.knowledge,
      verificationToken: data.verificationToken,
      characterReply: data.characterReply,
    }
  }, [])

  const completeCardGame = useCallback(
    (companionType: CompanionType) => completeMinigame('complete-card-game', companionType, '카드 맞추기 완료를 처리하는 중 오류가 발생했어요.'),
    [completeMinigame],
  )
  const completeSequenceGame = useCallback(
    (companionType: CompanionType) => completeMinigame('complete-sequence-game', companionType, '순서 맞추기 완료를 처리하는 중 오류가 발생했어요.'),
    [completeMinigame],
  )
  const completeCategorizeGame = useCallback(
    (companionType: CompanionType) => completeMinigame('complete-categorize-game', companionType, '분류하기 완료를 처리하는 중 오류가 발생했어요.'),
    [completeMinigame],
  )

  const saveKnowledge = useCallback(
    async (
      companionType: CompanionType,
      title: string,
      originalContent: string,
      finalContent: string,
      verificationToken: string,
      missionType?: MissionType,
      knowledgeCategory?: KnowledgeCategory,
    ) => {
      // A fresh key per save attempt — if this exact request somehow reaches
      // the server twice (a retried fetch, a double click that got through
      // before the button disabled), the server recognizes the repeat and
      // returns the original row instead of saving a duplicate. The server
      // no longer trusts a client-sent verification object at all — it
      // only trusts verificationToken, a signature it issued itself.
      const requestId = crypto.randomUUID()
      const res = await fetch('/api/character?action=save-knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType, title, originalContent, finalContent, verificationToken, requestId, missionType, knowledgeCategory }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        entry?: KnowledgeEntryApiRow
        savedReply?: string
        expAwarded?: number
        exp?: number
        level?: number
        leveledUp?: boolean
        missionProgress?: MissionProgress
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        focusPercent?: number
        error?: string
      }
      if (!res.ok || !data.entry || !data.savedReply || data.exp === undefined || data.level === undefined) {
        throw new Error(data.error || '학습 기록을 저장하는 중 오류가 발생했어요.')
      }
      updateCharacterGrowth(companionType, data.level, data.exp, data.newAgeTier)
      if (data.focusPercent !== undefined) updateFocusPercent(companionType, data.focusPercent)
      return {
        entry: fromKnowledgeApiRow(companionType, data.entry),
        savedReply: data.savedReply,
        expAwarded: data.expAwarded ?? 0,
        exp: data.exp,
        level: data.level,
        leveledUp: data.leveledUp ?? false,
        missionProgress: data.missionProgress ?? null,
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
        focusPercent: data.focusPercent ?? 90,
      }
    },
    [updateCharacterGrowth, updateFocusPercent],
  )

  const listKnowledge = useCallback(
    async (companionType: CompanionType, options?: { limit?: number; offset?: number }) => {
      const params = new URLSearchParams({ action: 'knowledge', companionType })
      if (options?.limit) params.set('limit', String(options.limit))
      if (options?.offset) params.set('offset', String(options.offset))
      const res = await fetch(`/api/character?${params.toString()}`)
      const data = (await res.json().catch(() => ({}))) as {
        entries?: KnowledgeEntryApiRow[]
        total?: number
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || '학습 기록을 불러오는 중 오류가 발생했어요.')
      }
      return {
        entries: (data.entries ?? []).map((row) => fromKnowledgeApiRow(companionType, row)),
        total: data.total ?? 0,
      }
    },
    [],
  )

  const listGrowthMilestones = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?action=growth-milestones&companionType=${companionType}`)
    const data = (await res.json().catch(() => ({}))) as {
      milestones?: {
        age_tier: GrowthMilestoneAgeTier
        profession: ProfessionId | null
        custom_profession_label: string | null
        level_at_achievement: number
        achieved_at: string
      }[]
      error?: string
    }
    if (!res.ok) {
      throw new Error(data.error || '성장 기록을 불러오는 중 오류가 발생했어요.')
    }
    return (data.milestones ?? []).map((row) => ({
      ageTier: row.age_tier,
      profession: row.profession,
      customProfessionLabel: row.custom_profession_label,
      levelAtAchievement: row.level_at_achievement,
      achievedAt: row.achieved_at,
    }))
  }, [])

  // PR #45 checkpoint 3.6: the persistent conversation log — every line of
  // InteractionPanel's dialogue feed comes from here on mount, instead of
  // starting empty, so a refresh/re-login no longer loses the conversation.
  const listMessages = useCallback(
    async (companionType: CompanionType, options?: { limit?: number; offset?: number }) => {
      const params = new URLSearchParams({ action: 'messages', companionType })
      if (options?.limit) params.set('limit', String(options.limit))
      if (options?.offset) params.set('offset', String(options.offset))
      const res = await fetch(`/api/character?${params.toString()}`)
      const data = (await res.json().catch(() => ({}))) as {
        messages?: CharacterMessageApiRow[]
        total?: number
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || '대화 기록을 불러오는 중 오류가 발생했어요.')
      }
      return {
        messages: (data.messages ?? []).map((row) => fromMessageApiRow(companionType, row)),
        total: data.total ?? 0,
      }
    },
    [],
  )

  const getQuiz = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'quiz', companionType })}`)
    const data = (await res.json().catch(() => ({}))) as { question?: QuizQuestion; error?: string }
    if (!res.ok || !data.question) {
      throw new Error(data.error || '퀴즈를 불러오는 중 오류가 발생했어요.')
    }
    return { question: data.question }
  }, [])

  const submitQuiz = useCallback(
    async (companionType: CompanionType, questionId: string, answerIndex: number) => {
      const res = await fetch('/api/character?action=quiz-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType, questionId, answerIndex }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        correct?: boolean
        explanation?: string
        message?: string
        expAwarded?: number
        exp?: number
        level?: number
        leveledUp?: boolean
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        error?: string
      }
      if (!res.ok || data.correct === undefined || data.exp === undefined || data.level === undefined) {
        throw new Error(data.error || '퀴즈 채점 중 오류가 발생했어요.')
      }
      updateCharacterGrowth(companionType, data.level, data.exp, data.newAgeTier)
      return {
        correct: data.correct,
        explanation: data.explanation ?? '',
        message: data.message ?? '',
        expAwarded: data.expAwarded ?? 0,
        exp: data.exp,
        level: data.level,
        leveledUp: data.leveledUp ?? false,
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
      }
    },
    [updateCharacterGrowth],
  )

  const getExam = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'exam', companionType })}`)
    const data = (await res.json().catch(() => ({}))) as {
      questions?: ExamQuestion[]
      alreadyPassed?: boolean
      error?: string
    }
    if (!res.ok || !data.questions) {
      throw new Error(data.error || '시험 문제를 불러오는 중 오류가 발생했어요.')
    }
    return { questions: data.questions, alreadyPassed: data.alreadyPassed ?? false }
  }, [])

  // 지시서(학습 플로우 전면 개편) 2단계 — 직업 무관 공통 문제은행에서
  // 매번 새로 2문제를 받는다(틀려서 다시 도전할 때도 이걸 다시 호출해
  // 처음부터 새 세트를 받는다).
  const getObjectiveQuiz = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'objective-quiz', companionType })}`)
    const data = (await res.json().catch(() => ({}))) as {
      questions?: ObjectiveQuizQuestion[]
      quizToken?: string
      error?: string
    }
    if (!res.ok || !data.questions || data.questions.length === 0 || !data.quizToken) {
      throw new Error(data.error || '문제를 불러오는 중 오류가 발생했어요.')
    }
    return {
      questions: data.questions,
      quizToken: data.quizToken,
    }
  }, [])

  const submitObjectiveQuiz = useCallback(
    async (companionType: CompanionType, quizToken: string, answers: number[]) => {
      const requestId = crypto.randomUUID()
      const res = await fetch('/api/character?action=objective-quiz-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType, quizToken, answers, requestId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        allCorrect?: boolean
        results?: { questionId: string; correct: boolean }[]
        message?: string
        expAwarded?: number
        exp?: number
        level?: number
        leveledUp?: boolean
        missionProgress?: MissionProgress | null
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        focusPercent?: number
        error?: string
      }
      if (!res.ok || data.allCorrect === undefined || data.exp === undefined || data.level === undefined) {
        throw new Error(data.error || '채점 중 오류가 발생했어요.')
      }
      updateCharacterGrowth(companionType, data.level, data.exp, data.newAgeTier)
      if (data.focusPercent !== undefined) updateFocusPercent(companionType, data.focusPercent)
      return {
        allCorrect: data.allCorrect,
        results: data.results ?? [],
        message: data.message ?? '',
        expAwarded: data.expAwarded ?? 0,
        exp: data.exp,
        level: data.level,
        leveledUp: data.leveledUp ?? false,
        missionProgress: data.missionProgress ?? null,
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
      }
    },
    [updateCharacterGrowth, updateFocusPercent],
  )

  // 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템): 6문제를
  // 모두 마친 toddler가 보는 종합 최종 시험 — 매번 새 문제 세트를
  // 받는다(재시험도 이 함수를 다시 호출).
  const getFinalExam = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'final-exam', companionType })}`)
    const data = (await res.json().catch(() => ({}))) as {
      questions?: FinalExamQuestion[]
      examToken?: string
      examDeadlineAt?: number
      attemptNumber?: number
      passScore?: number
      error?: string
    }
    if (!res.ok || !data.questions || data.questions.length === 0 || !data.examToken || !data.examDeadlineAt) {
      throw new Error(data.error || '종합 최종 시험 문제를 불러오는 중 오류가 발생했어요.')
    }
    return {
      questions: data.questions,
      examToken: data.examToken,
      examDeadlineAt: data.examDeadlineAt,
      attemptNumber: data.attemptNumber ?? 1,
      passScore: data.passScore ?? FINAL_EXAM_PASS_SCORE,
    }
  }, [])

  const submitFinalExam = useCallback(
    async (companionType: CompanionType, examToken: string, answers: number[]) => {
      const res = await fetch('/api/character?action=final-exam-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType, examToken, answers }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        passed?: boolean
        score?: number
        results?: FinalExamResult[]
        message?: string
        attemptNumber?: number
        blocked?: boolean
        missionProgress?: MissionProgress | null
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        retakeExamToken?: string | null
        retakeExamDeadlineAt?: number | null
        wrongQuestions?: { id: string; text: string; choices: string[]; correctAnswer: string; explanation: string }[]
        requiresConfirmation?: boolean
        isMasterExam?: boolean
        error?: string
      }
      if (!res.ok || data.passed === undefined || data.score === undefined) {
        throw new Error(data.error || '채점 중 오류가 발생했어요.')
      }
      if (data.newAgeTier) updateCharacterAgeTier(companionType, data.newAgeTier)
      return {
        passed: data.passed,
        score: data.score,
        results: data.results ?? [],
        message: data.message ?? '',
        attemptNumber: data.attemptNumber ?? 1,
        blocked: data.blocked ?? false,
        missionProgress: data.missionProgress ?? null,
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
        retakeExamToken: data.retakeExamToken ?? null,
        retakeExamDeadlineAt: data.retakeExamDeadlineAt ?? null,
        wrongQuestions: data.wrongQuestions ?? [],
        requiresConfirmation: data.requiresConfirmation ?? false,
        isMasterExam: data.isMasterExam ?? false,
      }
    },
    [updateCharacterAgeTier],
  )

  const confirmEvolution = useCallback(
    async (companionType: CompanionType) => {
      const res = await fetch('/api/character?action=confirm-evolution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        newAgeTierStageLabel?: string | null
        missionProgress?: MissionProgress | null
        message?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || '성장 처리 중 오류가 발생했어요.')
      }
      if (data.newAgeTier) updateCharacterAgeTier(companionType, data.newAgeTier)
      return {
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
        newAgeTierStageLabel: data.newAgeTierStageLabel ?? null,
        missionProgress: data.missionProgress ?? null,
        message: data.message ?? '',
      }
    },
    [updateCharacterAgeTier],
  )

  const purchaseFinalExamPass = useCallback(
    async (companionType: CompanionType) => {
      const res = await fetch('/api/character?action=purchase-final-exam-pass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        newAgeTierStageLabel?: string | null
        missionProgress?: MissionProgress | null
        message?: string
        error?: string
      }
      if (!res.ok || !data.evolved) {
        throw new Error(data.error || '패스권 구매를 처리하는 중 오류가 발생했어요.')
      }
      if (data.newAgeTier) updateCharacterAgeTier(companionType, data.newAgeTier)
      return {
        evolved: data.evolved,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
        newAgeTierStageLabel: data.newAgeTierStageLabel ?? null,
        missionProgress: data.missionProgress ?? null,
        message: data.message ?? '',
      }
    },
    [updateCharacterAgeTier],
  )

  const resetCharacterProgress = useCallback(async (companionType: CompanionType) => {
    const res = await fetch('/api/character?action=reset-character-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companionType }),
    })
    const data = (await res.json().catch(() => ({}))) as { character?: CharacterApiRow; message?: string; error?: string }
    if (!res.ok) {
      throw new Error(data.error || '초기화하는 중 오류가 발생했어요.')
    }
    const updated = data.character ? fromApiRow(data.character) : null
    if (updated) {
      setCharacters((prev) => prev.map((c) => (c.companionType === companionType ? updated : c)))
    }
    return { character: updated, message: data.message ?? '' }
  }, [])

  const submitExam = useCallback(
    async (companionType: CompanionType, answers: { questionId: string; answerIndex: number }[]) => {
      const res = await fetch('/api/character?action=exam-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companionType, answers }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        passed?: boolean
        score?: number
        total?: number
        results?: { questionId: string; correct: boolean }[]
        message?: string
        expAwarded?: number
        exp?: number
        level?: number
        leveledUp?: boolean
        evolved?: boolean
        newAgeTier?: AgeTier | null
        newAgeTierLabel?: string | null
        error?: string
      }
      if (!res.ok || data.passed === undefined || data.score === undefined || data.total === undefined || data.exp === undefined || data.level === undefined) {
        throw new Error(data.error || '시험 채점 중 오류가 발생했어요.')
      }
      updateCharacterGrowth(companionType, data.level, data.exp, data.newAgeTier)
      return {
        passed: data.passed,
        score: data.score,
        total: data.total,
        results: data.results ?? [],
        message: data.message ?? '',
        expAwarded: data.expAwarded ?? 0,
        exp: data.exp,
        level: data.level,
        leveledUp: data.leveledUp ?? false,
        evolved: data.evolved ?? false,
        newAgeTier: data.newAgeTier ?? null,
        newAgeTierLabel: data.newAgeTierLabel ?? null,
      }
    },
    [updateCharacterGrowth],
  )

  // PR #49: 메인 화면 상단 "행동력" HUD용 — 오늘 남은 가르치기/스스로
  // 공부하기 횟수를 소비 없이 조회만 한다(서버의 peekTeachUsage/
  // peekStudyUsage, 순수 SELECT). 캐릭터별이 아니라 계정 전체 하루
  // 한도라 companionType 파라미터가 없다 — 지시서(AI 추천(예시
  // 만들기) 개수에 대한 명확한 지시)에 따라 studyLimit도 다시 모든
  // 연령대에 똑같은 플랫한 3이다.
  const getUsage = useCallback(async () => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'usage' })}`)
    const data = (await res.json().catch(() => ({}))) as {
      teachRemaining?: number
      teachLimit?: number
      studyRemaining?: number
      studyLimit?: number
      aiRecommendTickets?: number
      knowledgeValidationTickets?: number
      error?: string
    }
    if (!res.ok || data.teachRemaining === undefined || data.studyRemaining === undefined) {
      throw new Error(data.error || '오늘의 행동력 정보를 불러오는 중 오류가 발생했어요.')
    }
    // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 가르치기 패널이
    // 열릴 때마다 getUsage를 부르므로, 여기서도 최신 이용권 잔액을
    // 동기화해둔다(새로고침 없이도 패널을 다시 열면 항상 최신값).
    applyTicketUpdate({ aiRecommendTickets: data.aiRecommendTickets, knowledgeValidationTickets: data.knowledgeValidationTickets })
    return {
      teachRemaining: data.teachRemaining,
      teachLimit: data.teachLimit ?? 0,
      studyRemaining: data.studyRemaining,
      studyLimit: data.studyLimit ?? 0,
    }
  }, [applyTicketUpdate])

  // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 만능마켓에서 "AI 추천
  // 충전권"/"지식 검증 충전권"을 구매했을 때 UniversalMarket→GrowPage가
  // 호출한다 — 응답으로 받은 최신 잔액을 즉시 context 상태에 반영해서,
  // 호출부가 결과를 await한 다음 바로 학습 모달로 돌아가도 "남은
  // 횟수(무료/구매)" 표시와 버튼 동작이 새로고침 없이 맞게 보인다.
  const purchaseAiRecommendTicket = useCallback(async (): Promise<TicketBalances> => {
    const res = await fetch('/api/character?action=purchase-ai-recommend-ticket', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as {
      aiRecommendTickets?: number
      knowledgeValidationTickets?: number
      error?: string
    }
    if (!res.ok || data.aiRecommendTickets === undefined || data.knowledgeValidationTickets === undefined) {
      throw new Error(data.error || 'AI 추천 충전권을 지급하는 중 오류가 발생했어요.')
    }
    const updated = { aiRecommendTickets: data.aiRecommendTickets, knowledgeValidationTickets: data.knowledgeValidationTickets }
    applyTicketUpdate(updated)
    return updated
  }, [applyTicketUpdate])

  const purchaseKnowledgeValidationTicket = useCallback(async (): Promise<TicketBalances> => {
    const res = await fetch('/api/character?action=purchase-knowledge-validation-ticket', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as {
      aiRecommendTickets?: number
      knowledgeValidationTickets?: number
      error?: string
    }
    if (!res.ok || data.aiRecommendTickets === undefined || data.knowledgeValidationTickets === undefined) {
      throw new Error(data.error || '지식 검증 충전권을 지급하는 중 오류가 발생했어요.')
    }
    const updated = { aiRecommendTickets: data.aiRecommendTickets, knowledgeValidationTickets: data.knowledgeValidationTickets }
    applyTicketUpdate(updated)
    return updated
  }, [applyTicketUpdate])

  // PR #63: "가르치기·스스로 공부하기" 패널이 열릴 때(그리고 저장
  // 직후) 지금 연령대의 6개 미션 카드 진행 상태를 보여주기 위한 조회 —
  // 소비 없는 순수 GET이다.
  const getMissionProgress = useCallback(async (companionType: CompanionType) => {
    const res = await fetch(`/api/character?${new URLSearchParams({ action: 'missions', companionType })}`)
    const data = (await res.json().catch(() => ({}))) as { missionProgress?: MissionProgress; error?: string }
    if (!res.ok || !data.missionProgress) {
      throw new Error(data.error || '성장 미션 정보를 불러오는 중 오류가 발생했어요.')
    }
    return data.missionProgress
  }, [])

  return (
    <GrowthContext.Provider
      value={{
        characters,
        loading,
        tickets,
        purchaseAiRecommendTicket,
        purchaseKnowledgeValidationTicket,
        createCharacter,
        setProfession,
        completeBuilding,
        verifyKnowledge,
        studyGenerate,
        completeCardGame,
        completeSequenceGame,
        completeCategorizeGame,
        saveKnowledge,
        getMissionProgress,
        listKnowledge,
        listGrowthMilestones,
        listMessages,
        getQuiz,
        submitQuiz,
        getObjectiveQuiz,
        submitObjectiveQuiz,
        getFinalExam,
        submitFinalExam,
        confirmEvolution,
        purchaseFinalExamPass,
        resetCharacterProgress,
        getExam,
        submitExam,
        getUsage,
      }}
    >
      {children}
    </GrowthContext.Provider>
  )
}

export function useGrowth() {
  const ctx = useContext(GrowthContext)
  if (!ctx) throw new Error('useGrowth must be used within GrowthProvider')
  return ctx
}
