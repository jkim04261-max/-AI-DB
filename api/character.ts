import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  ensureCharacterTables,
  ensureKnowledgeTable,
  ensureCharacterMessagesTable,
  ensureGrowthTables,
  ensurePersonalKnowledgeLogTables,
  sql,
  type CharacterRow,
  type KnowledgeEntryRow,
  type CharacterMessageRow,
  type PersonalKnowledgeLogRow,
  type PersonalKnowledgeLogAttachmentRow,
} from './_lib/db'
import { getSessionUser } from './_lib/auth'
import {
  GeminiApiError,
  GeminiConfigError,
  verifyKnowledge,
  generateSelfStudyBatch,
  generateObjectiveQuizBatch,
  generateFinalExamBatch,
  type KnowledgeVerificationResult,
} from './_lib/gemini'
import { DAILY_TEACH_LIMIT, reserveTeach, refundTeach, peekTeachUsage } from './_lib/knowledgeLimit'
import { DAILY_STUDY_LIMIT, reserveStudy, refundStudy, peekStudyUsage } from './_lib/studyLimit'
import {
  peekTickets,
  consumeAiRecommendTicket,
  refundAiRecommendTicket,
  consumeKnowledgeValidationTicket,
  refundKnowledgeValidationTicket,
  addAiRecommendTickets,
  addKnowledgeValidationTickets,
} from './_lib/ticketLimit'
import { signKnowledgeVerification, verifyKnowledgeVerificationToken } from './_lib/knowledgeToken'
import {
  buildTeachReply,
  buildSavedReply,
  buildQuizResultMessage,
  buildExamResultMessage,
  buildObjectiveQuizResultMessage,
  buildFinalExamResultMessage,
} from './_lib/characterDialogue'
import {
  KNOWLEDGE_SAVE_EXP,
  QUIZ_CORRECT_EXP,
  EXAM_PASS_EXP,
  EXAM_PASS_THRESHOLD,
  levelForExp,
} from './_lib/characterGrowth'
import { getQuestionsForProfession, getQuestionById } from './_lib/examQuestions'
import { signObjectiveQuizToken, verifyObjectiveQuizToken } from './_lib/objectiveQuizToken'
import { signFinalExamToken, verifyFinalExamToken, finalExamDurationSecondsForTier, finalExamRetakeDurationSeconds } from './_lib/finalExamToken'
import {
  meetsAgeTier,
  AGE_TIER_LABEL,
  AGE_TIER_STAGE_LABEL,
  MISSION_TYPES,
  type MissionType,
  ageBlockedMessage,
  selfStudyDraftCountForTier,
  objectiveQuizChoiceCountForTier,
  scoreFinalExam,
  isFinalExamPassing,
  FINAL_EXAM_PASS_SCORE,
  isFinalExamPassBlockedForTier,
  MISSIONS_REQUIRED_TOTAL_BY_TIER,
  MISSIONS_REQUIRED_PER_TYPE_BY_TIER,
  FINAL_EXAM_QUESTION_COUNT_BY_TIER,
  nextAgeTier,
} from './_lib/characterAge'
import { effectiveAgeTier, getMissionProgress, maybeEvolveAgeTier } from './_lib/characterMissions'

const COMPANION_TYPES = new Set(['nuri', 'duri'])
// PR #51(직업 선택 제한 해제, 2026-11-01): 처음엔 회계사·가수 2개만
// 목표 직업으로 저장할 수 있었지만, 이제 src/data/characterProfessions.ts
// 의 50개 직업 전체를 저장할 수 있다(api/_lib/db.ts의 CHECK 제약도
// 같이 넓혔다) — 가르치기/스스로 공부하기는 Gemini에 직업명만 문자열로
// 넘기므로 어떤 직업이든 그대로 동작한다.
// PR #65('최종 통합 개발 명령서'): 'custom'은 사용자가 직접 입력한 자유
// 직업(예: "숲해설가")의 sentinel 값 — 기존 50개는 그대로 두고 51번째로
// 추가했다. 이 값으로 저장될 때는 customProfessionLabel도 함께 받아
// characters.custom_profession_label에 저장한다(아래 handlePatch).
const PROFESSIONS = new Set([
  'accountant', 'singer', 'developer', 'designer', 'data-scientist', 'pm',
  'security-engineer', 'devops', 'game-developer', 'qa-engineer', 'lawyer',
  'tax-accountant', 'financial-analyst', 'patent-attorney', 'actuary',
  'consultant', 'realtor', 'doctor', 'nurse', 'pharmacist',
  'physical-therapist', 'dietitian', 'dentist', 'veterinarian', 'psychologist',
  'teacher', 'professor', 'researcher', 'librarian', 'translator', 'tutor',
  'curriculum-developer', 'linguist', 'actor', 'musician', 'writer',
  'illustrator', 'photographer', 'film-director', 'architect',
  'fashion-designer', 'chef', 'barista', 'flight-attendant', 'firefighter',
  'police-officer', 'civil-servant', 'social-worker', 'event-planner',
  'massage-therapist', 'custom',
])
const CUSTOM_PROFESSION_MAX_LENGTH = 30
// 지시서(프로필 직장·상호·기관명 추가): 직업과 별도로 저장하는
// 선택 입력 필드 — 길이 제한만 두고 내용은 자유 텍스트다.
const WORKPLACE_LABEL_MAX_LENGTH = 40
// PR #65: 지식 카드 10종 분류 — api/_lib/db.ts의 KnowledgeCategory와
// 반드시 같은 값이어야 한다.
const KNOWLEDGE_CATEGORIES = new Set([
  'basic_knowledge', 'expert_info', 'hands_on_experience', 'personal_knowhow',
  'skilled_technique', 'problem_solving_case', 'job_tip', 'failure_lesson',
  'training_experience', 'life_experience',
])
const PROFESSION_LABEL: Record<string, string> = {
  accountant: '회계사',
  singer: '가수',
  developer: '개발자',
  designer: 'UX/UI 디자이너',
  'data-scientist': '데이터 사이언티스트',
  pm: '기획자(PM)',
  'security-engineer': '보안 엔지니어',
  devops: '데브옵스 엔지니어',
  'game-developer': '게임 개발자',
  'qa-engineer': 'QA 엔지니어',
  lawyer: '변호사',
  'tax-accountant': '세무사',
  'financial-analyst': '금융 애널리스트',
  'patent-attorney': '변리사',
  actuary: '보험계리사',
  consultant: '경영 컨설턴트',
  realtor: '공인중개사',
  doctor: '의사',
  nurse: '간호사',
  pharmacist: '약사',
  'physical-therapist': '물리치료사',
  dietitian: '영양사',
  dentist: '치과의사',
  veterinarian: '수의사',
  psychologist: '심리상담사',
  teacher: '교사',
  professor: '교수',
  researcher: '연구원',
  librarian: '사서',
  translator: '번역가',
  tutor: '과외교사',
  'curriculum-developer': '교육 콘텐츠 기획자',
  linguist: '언어학자',
  actor: '배우',
  musician: '연주자',
  writer: '작가',
  illustrator: '일러스트레이터',
  photographer: '사진작가',
  'film-director': '영화감독',
  architect: '건축가',
  'fashion-designer': '패션 디자이너',
  chef: '요리사',
  barista: '바리스타',
  'flight-attendant': '승무원',
  firefighter: '소방관',
  'police-officer': '경찰관',
  'civil-servant': '공무원',
  'social-worker': '사회복지사',
  'event-planner': '이벤트 기획자',
  'massage-therapist': '마사지 테라피스트',
  custom: '사용자 지정 직업',
}
// PR #65: profession='custom'일 때는 PROFESSION_LABEL 대신 캐릭터가 그때
// 입력한 실제 직업명(custom_profession_label)을 Gemini 프롬프트/표시에
// 쓴다 — verify-knowledge/study-generate 두 곳 모두 이 함수를 거친다.
function resolveProfessionLabel(character: CharacterRow): string {
  if (character.profession === 'custom') {
    return character.custom_profession_label ?? PROFESSION_LABEL.custom
  }
  return PROFESSION_LABEL[character.profession ?? ''] ?? character.profession ?? ''
}
// "문제 풀기"(퀴즈/시험)는 사람이 직접 쓴 문제은행(api/_lib/examQuestions.ts)
// 에 묶여 있고, 그건 여전히 회계사·가수 2개뿐이다(법률·헬스케어 등은
// 틀리면 안 되는 영역이라 임의로 대량 생성할 수 없음) — handleGetQuiz
// 등 4개 핸들러가 이 집합으로 가드한다.
const EXAM_SUPPORTED_PROFESSIONS = new Set(['accountant', 'singer'])
const EXAM_NOT_SUPPORTED_MESSAGE = '이 직업은 아직 문제 풀기를 지원하지 않아요. 지금은 회계사·가수만 가능해요.'
// getQuestionsForProfession/getQuestionById는 여전히 'accountant' | 'singer'
// 만 받는다 — 이 가드를 타입 내로잉으로도 써서, 아래 4개 핸들러가 더 넓은
// ProfessionId를 두 값으로 좁힌 다음에만 그 함수들을 호출하게 한다.
function isExamSupportedProfession(profession: string): profession is 'accountant' | 'singer' {
  return EXAM_SUPPORTED_PROFESSIONS.has(profession)
}

const MAX_TITLE_LENGTH = 100
const MAX_CONTENT_LENGTH = 2000
const DEFAULT_LIST_LIMIT = 20
const MAX_LIST_LIMIT = 50
// 대화 기록(character_messages)은 학습 기록보다 훨씬 자주 쌓이는
// 데이터라 기본/최대 조회 개수를 더 넉넉하게 둔다.
const DEFAULT_MESSAGES_LIMIT = 50
const MAX_MESSAGES_LIMIT = 200

// 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 하루 무료 한도도 다
// 쓰고, 구매한 이용권도 없을 때만 보여준다 — 둘 중 하나라도 남아있으면
// 이 메시지 대신 그걸로 계속 진행된다.
const NO_AI_RECOMMEND_TICKETS_MESSAGE =
  '오늘의 무료 횟수를 모두 사용했고, 구매한 이용권도 없습니다. 만능마켓에서 구매 후 이용해 주세요.'
const NO_KNOWLEDGE_VALIDATION_TICKETS_MESSAGE =
  '오늘의 무료 검증 횟수를 모두 사용했고, 구매한 이용권도 없습니다. 만능마켓에서 구매 후 이용해 주세요.'
// study-generate가 중복 생성을 피하려고 Gemini에 보내는 "이미 아는 제목"
// 목록의 최대 길이 — 프롬프트 크기(=비용)를 제한하면서도 최근에 배운
// 것 위주로 충분히 참고할 수 있는 수.
const SELF_STUDY_KNOWN_TITLES_LIMIT = 20

// PR #65: 집중력 게이지(characters.focus_percent)의 1차 최소 반영 —
// "교육·장비" 단계 자체는 PR #66에서 다루므로, 지금은 실제로 지식을
// 완성 저장했는지(성공=집중력 소폭 상승)와 검증에서 막혔는지(수정
// 필요·검증 불가=집중력 소폭 하락)만으로 가감한다. 증감 폭을 작게 둔
// 이유는 한 번의 성공/실패가 게이지를 급격히 흔들지 않게 하기 위해서다.
const FOCUS_UP_ON_SAVE = 2
const FOCUS_DOWN_ON_STRUGGLE = 2

// 0~100 범위를 SQL 레벨에서 직접 클램프한다(동시 요청에도 범위를
// 벗어나지 않는 원자적 UPDATE) — characters.focus_percent의 CHECK 제약과
// 같은 경계.
async function adjustFocusPercent(userId: number, characterId: number, delta: number): Promise<number> {
  const updated = await sql<{ focus_percent: number }>`
    UPDATE characters
    SET focus_percent = LEAST(100, GREATEST(0, focus_percent + ${delta}))
    WHERE id = ${characterId} AND user_id = ${userId}
    RETURNING focus_percent
  `
  return updated.rows[0]?.focus_percent ?? 90
}

// Worst case for the verify-knowledge action: 2 Gemini attempts at
// KNOWLEDGE_VERIFICATION_TIMEOUT_MS each plus a short backoff (see
// api/_lib/gemini.ts) — comfortably above that so a genuinely slow request
// gets a clean error response instead of the platform killing the
// function mid-request. Every other action here (character/profession
// CRUD, listing knowledge) finishes in a fraction of this; the limit is
// just a ceiling, not something those paths wait for.
export const config = { maxDuration: 45 }

// GET lists the caller's characters (or, with ?action=knowledge, one
// character's learning records); POST creates a character (or, with
// ?action=verify-knowledge / save-knowledge, runs/confirms a Gemini
// knowledge check); PATCH sets/changes a character's profession. All of
// this lives in one file (the same "merge instead of add a new endpoint
// file" pattern as api/conversations/[id].ts and api/auth/password-reset.ts)
// because the Vercel Hobby plan caps this project at 12 serverless
// functions — see docs/design/PR41-plan.md.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }

  const action = typeof req.query?.action === 'string' ? req.query.action : undefined

  if (req.method === 'GET') {
    if (action === 'knowledge') {
      await handleListKnowledge(req, res, session.sub)
      return
    }
    if (action === 'messages') {
      await handleListMessages(req, res, session.sub)
      return
    }
    if (action === 'quiz') {
      await handleGetQuiz(req, res, session.sub)
      return
    }
    if (action === 'objective-quiz') {
      await handleGetObjectiveQuiz(req, res, session.sub)
      return
    }
    if (action === 'final-exam') {
      await handleGetFinalExam(req, res, session.sub)
      return
    }
    if (action === 'exam') {
      await handleGetExam(req, res, session.sub)
      return
    }
    if (action === 'usage') {
      await handleGetUsage(res, session.sub)
      return
    }
    if (action === 'missions') {
      await handleGetMissions(req, res, session.sub)
      return
    }
    // 지시서(실제 업무·연구·비법·노하우 기록 시스템): "지식 기록장" —
    // AI 캐릭터(누리/두리)와 전혀 무관한, 유저 본인의 개인 기록이다.
    // 새 서버리스 함수 파일을 만들 수 없는 Vercel Hobby 12개 함수
    // 한도 때문에 이 파일에 얹었을 뿐, companionType/character와는
    // 아무 관계가 없다(아래 handleListKnowledgeLog 등 참고).
    if (action === 'knowledge-log') {
      await handleListKnowledgeLog(req, res, session.sub)
      return
    }
    await handleGet(res, session.sub)
    return
  }

  if (req.method === 'POST') {
    if (action === 'verify-knowledge') {
      await handleVerifyKnowledge(req, res, session.sub)
      return
    }
    if (action === 'save-knowledge') {
      await handleSaveKnowledge(req, res, session.sub)
      return
    }
    if (action === 'study-generate') {
      await handleGenerateStudy(req, res, session.sub)
      return
    }
    if (action === 'complete-card-game') {
      await handleCompleteCardGame(req, res, session.sub)
      return
    }
    if (action === 'complete-sequence-game') {
      await handleCompleteSequenceGame(req, res, session.sub)
      return
    }
    if (action === 'complete-categorize-game') {
      await handleCompleteCategorizeGame(req, res, session.sub)
      return
    }
    if (action === 'quiz-submit') {
      await handleSubmitQuiz(req, res, session.sub)
      return
    }
    if (action === 'objective-quiz-submit') {
      await handleSubmitObjectiveQuiz(req, res, session.sub)
      return
    }
    if (action === 'final-exam-submit') {
      await handleSubmitFinalExam(req, res, session.sub)
      return
    }
    if (action === 'purchase-final-exam-pass') {
      await handlePurchaseFinalExamPass(req, res, session.sub)
      return
    }
    if (action === 'confirm-evolution') {
      await handleConfirmEvolution(req, res, session.sub)
      return
    }
    if (action === 'reset-character-progress') {
      await handleResetCharacterProgress(req, res, session.sub)
      return
    }
    if (action === 'complete-building') {
      await handleCompleteBuilding(req, res, session.sub)
      return
    }
    if (action === 'exam-submit') {
      await handleSubmitExam(req, res, session.sub)
      return
    }
    if (action === 'purchase-ai-recommend-ticket') {
      await handlePurchaseAiRecommendTicket(res, session.sub)
      return
    }
    if (action === 'purchase-knowledge-validation-ticket') {
      await handlePurchaseKnowledgeValidationTicket(res, session.sub)
      return
    }
    if (action === 'knowledge-log-save') {
      await handleSaveKnowledgeLog(req, res, session.sub)
      return
    }
    if (action === 'knowledge-log-delete') {
      await handleDeleteKnowledgeLog(req, res, session.sub)
      return
    }
    await handlePost(req, res, session.sub)
    return
  }

  if (req.method === 'PATCH') {
    await handlePatch(req, res, session.sub)
    return
  }

  res.status(405).json({ error: 'Method not allowed' })
}

// Looks up the caller's own character by companionType — every knowledge
// action needs this same (ownership check + profession lookup) before
// doing anything else, so it's shared rather than repeated three times.
async function findOwnCharacter(userId: number, companionType: unknown): Promise<CharacterRow | null> {
  if (typeof companionType !== 'string' || !COMPANION_TYPES.has(companionType)) return null

  const result = await sql<CharacterRow>`
    SELECT id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, final_exam_attempts, final_exam_passed, active_final_exam_token, reset_at, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
    FROM characters
    WHERE user_id = ${userId} AND companion_type = ${companionType}
  `
  return result.rows[0] ?? null
}

// PR #63: 캐릭터 행을 JSON으로 내보낼 때마다 effectiveAgeTier를 함께
// 계산해 age_tier 필드로 얹는다 — 프런트가 더 이상 character.level로
// 연령대를 직접 계산하지 않고(그러면 미션 게이트로 고정된 상태를 다시
// 레벨로 무시해버리게 된다) 이 값을 그대로 쓰게 하기 위해서다.
function toCharacterJson(row: CharacterRow) {
  return { ...row, age_tier: effectiveAgeTier(row) }
}

async function handleGet(res: VercelResponse, userId: number) {
  try {
    await ensureCharacterTables()

    const result = await sql<CharacterRow>`
      SELECT id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, final_exam_attempts, final_exam_passed, active_final_exam_token, reset_at, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
      FROM characters
      WHERE user_id = ${userId}
      ORDER BY created_at ASC
    `
    res.status(200).json({ characters: result.rows.map(toCharacterJson) })
  } catch (err) {
    console.error('[api/character] unexpected error on GET', err)
    res.status(500).json({ error: '캐릭터 정보를 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #63: 지금 캐릭터의 연령대 미션 진행상황(카드 6개 UI용) — 소비 없는
// 순수 조회라 몇 번을 열어봐도 아무것도 바뀌지 않는다(peekTeachUsage와
// 같은 원칙).
async function handleGetMissions(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    const progress = await getMissionProgress(userId, character.id, effectiveAgeTier(character), character.reset_at, character.final_exam_passed)
    res.status(200).json({ missionProgress: progress })
  } catch (err) {
    console.error('[api/character] unexpected error on missions', err)
    res.status(500).json({ error: '성장 미션 정보를 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #49: 메인 화면 상단 "행동력" HUD용 — 오늘 남은 가르치기/스스로
// 공부하기 횟수를 소비 없이 조회만 한다(peekTeachUsage/peekStudyUsage는
// 순수 SELECT). 새 테이블/스키마 변경 없음, 기존 reserveTeach/
// reserveStudy 로직은 전혀 건드리지 않았다. 지시서(AI 추천(예시
// 만들기) 개수에 대한 명확한 지시)에 따라 이 하루 클릭 한도는 다시
// 모든 연령대에 똑같은 플랫한 3이다 — 연령대별로 달라지는 건 클릭
// 1번이 만들어내는 예시 개수(study-generate 응답의 exampleCount)뿐.
async function handleGetUsage(res: VercelResponse, userId: number) {
  try {
    const [teach, study, tickets] = await Promise.all([peekTeachUsage(userId), peekStudyUsage(userId), peekTickets(userId)])
    res.status(200).json({
      teachRemaining: teach.remaining,
      teachLimit: DAILY_TEACH_LIMIT,
      studyRemaining: study.remaining,
      studyLimit: DAILY_STUDY_LIMIT,
      aiRecommendTickets: tickets.aiRecommendTickets,
      knowledgeValidationTickets: tickets.knowledgeValidationTickets,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on GET usage', err)
    res.status(500).json({ error: '오늘의 행동력 정보를 불러오는 중 오류가 발생했어요.' })
  }
}

// 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 만능마켓에서 "AI 추천
// 충전권"/"지식 검증 충전권"을 구매했을 때 호출한다 — 클라이언트가
// 보낸 수량은 신뢰하지 않고 항상 1을 더한다(exampleDraftsLimit.ts의
// purchase 액션과 같은 방어 원칙). 응답에 양쪽 이용권 수량을 함께
// 돌려줘서, 호출부가 새로고침이나 별도 재조회 없이 바로 최신 값으로
// 상태를 맞출 수 있게 한다.
async function handlePurchaseAiRecommendTicket(res: VercelResponse, userId: number) {
  try {
    const tickets = await addAiRecommendTickets(userId, 1)
    res.status(200).json({
      aiRecommendTickets: tickets.aiRecommendTickets,
      knowledgeValidationTickets: tickets.knowledgeValidationTickets,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on purchase-ai-recommend-ticket', err)
    res.status(500).json({ error: 'AI 추천 충전권을 지급하는 중 오류가 발생했어요.' })
  }
}

async function handlePurchaseKnowledgeValidationTicket(res: VercelResponse, userId: number) {
  try {
    const tickets = await addKnowledgeValidationTickets(userId, 1)
    res.status(200).json({
      aiRecommendTickets: tickets.aiRecommendTickets,
      knowledgeValidationTickets: tickets.knowledgeValidationTickets,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on purchase-knowledge-validation-ticket', err)
    res.status(500).json({ error: '지식 검증 충전권을 지급하는 중 오류가 발생했어요.' })
  }
}

async function handlePost(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }
  if (typeof companionType !== 'string' || !COMPANION_TYPES.has(companionType)) {
    res.status(400).json({ error: '누리 또는 두리 중 하나를 선택해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()

    // `stage` is never taken from the request — every account today is a
    // free account (there is no plan/payment system yet), and a free
    // account's character always starts as a child. The UNIQUE
    // (user_id, companion_type) constraint is both the "already has one"
    // check and the insert, in one round trip — the same pattern
    // api/conversations/[id].ts's handleDelete uses for ownership checks.
    const inserted = await sql<CharacterRow>`
      INSERT INTO characters (user_id, companion_type, stage)
      VALUES (${userId}, ${companionType}, 'child')
      ON CONFLICT (user_id, companion_type) DO NOTHING
      RETURNING id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
    `
    const character = inserted.rows[0]
    if (!character) {
      res.status(409).json({ error: '이미 만든 캐릭터예요.' })
      return
    }

    res.status(201).json({ character: toCharacterJson(character) })
  } catch (err) {
    console.error('[api/character] unexpected error on POST', err)
    res.status(500).json({ error: '캐릭터를 만드는 중 오류가 발생했어요.' })
  }
}

// Sets or changes which profession a character has — never touches the
// character row itself beyond that one column, so this can never delete or
// reset a character (matches the "직업 변경 시 캐릭터 자체는 삭제하지
// 않는다" requirement). `companionType` + `userId` together are both the
// ownership check and the update target in one round trip, the same
// pattern handlePost's insert and api/conversations/[id].ts's delete use —
// a request naming another user's character simply matches no row.
async function handlePatch(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, profession, customProfessionLabel, workplaceLabel } = (req.body ?? {}) as {
    companionType?: unknown
    profession?: unknown
    customProfessionLabel?: unknown
    workplaceLabel?: unknown
  }
  if (typeof companionType !== 'string' || !COMPANION_TYPES.has(companionType)) {
    res.status(400).json({ error: '누리 또는 두리 중 하나를 선택해주세요.' })
    return
  }
  if (typeof profession !== 'string' || !PROFESSIONS.has(profession)) {
    res.status(400).json({ error: '직업을 선택해주세요.' })
    return
  }
  if (workplaceLabel !== undefined && (typeof workplaceLabel !== 'string' || workplaceLabel.trim().length > WORKPLACE_LABEL_MAX_LENGTH)) {
    res.status(400).json({ error: `직장·상호·기관명을 ${WORKPLACE_LABEL_MAX_LENGTH}자 이내로 입력해주세요.` })
    return
  }

  // PR #65: profession='custom'일 때만 실제 입력 텍스트가 필요하다 —
  // 그 외 49개 직업에서는 (혹시 보내졌더라도) 항상 NULL로 저장해, 이전에
  // custom으로 저장했던 라벨이 다른 직업으로 바꾼 뒤에도 남아있는 걸
  // 막는다.
  let normalizedCustomLabel: string | null = null
  if (profession === 'custom') {
    if (typeof customProfessionLabel !== 'string' || !customProfessionLabel.trim() || customProfessionLabel.trim().length > CUSTOM_PROFESSION_MAX_LENGTH) {
      res.status(400).json({ error: `직업명을 ${CUSTOM_PROFESSION_MAX_LENGTH}자 이내로 입력해주세요.` })
      return
    }
    normalizedCustomLabel = customProfessionLabel.trim()
  }
  // 지시서(프로필 직장·상호·기관명 추가): 직업과 별도로 관리되는
  // 필드라, 이 PATCH(직업 변경)를 다시 호출해도 비워 보내면(=호출부가
  // 아예 안 보내면) 기존에 저장된 직장명을 지우지 않는다(건물명/
  // 주소와 같은 "처음 쓴 값 유지" 원칙 — COALESCE).
  const normalizedWorkplace = typeof workplaceLabel === 'string' ? workplaceLabel.trim().slice(0, WORKPLACE_LABEL_MAX_LENGTH) : undefined

  try {
    await ensureCharacterTables()

    const updated = await sql<CharacterRow>`
      UPDATE characters
      SET profession = ${profession}, custom_profession_label = ${normalizedCustomLabel},
          workplace_label = COALESCE(${normalizedWorkplace || null}, workplace_label)
      WHERE user_id = ${userId} AND companion_type = ${companionType}
      RETURNING id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, final_exam_attempts, final_exam_passed, active_final_exam_token, reset_at, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
    `
    const character = updated.rows[0]
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    res.status(200).json({ character: toCharacterJson(character) })
  } catch (err) {
    console.error('[api/character] unexpected error on PATCH', err)
    res.status(500).json({ error: '직업을 저장하는 중 오류가 발생했어요.' })
  }
}

// Same classification api/conversations/[id].ts's resolveGeminiFailureMessage
// uses: GeminiConfigError/GeminiApiError already carry a Korean, user-facing
// message, anything else is unexpected and gets a generic one instead of a
// raw/English error reaching the client.
function resolveGeminiFailureMessage(err: unknown): { status: number; message: string } {
  if (err instanceof GeminiConfigError) {
    console.error('[api/character] GEMINI_API_KEY is not configured')
    return { status: 500, message: '서버에 GEMINI_API_KEY가 설정되지 않았어요.' }
  }
  if (err instanceof GeminiApiError) {
    console.error('[api/character] gemini knowledge verification error', err)
    return { status: err.status >= 400 && err.status < 600 ? err.status : 502, message: err.message }
  }
  console.error('[api/character] unexpected error calling gemini', err)
  return { status: 502, message: 'Gemini 응답을 받지 못했어요.' }
}

export interface ExpGainResult {
  exp: number
  oldLevel: number
  newLevel: number
  leveledUp: boolean
}

// PR #45 checkpoint 4: the single place that ever changes characters.exp —
// every XP-granting action (knowledge save, quiz, exam) routes through
// this. `oldLevel` is passed in by the caller (already has the character
// row from findOwnCharacter, fetched *before* this gain) rather than
// re-queried here, so the before/after comparison is exact. exp and level
// are both scoped by `user_id = ${userId} AND id = ${characterId}` — same
// ownership guarantee as every other write in this file.
async function applyExpGain(userId: number, characterId: number, oldLevel: number, delta: number): Promise<ExpGainResult> {
  const updated = await sql<{ exp: number }>`
    UPDATE characters
    SET exp = exp + ${delta}
    WHERE id = ${characterId} AND user_id = ${userId}
    RETURNING exp
  `
  const exp = updated.rows[0]?.exp ?? 0
  const newLevel = levelForExp(exp)
  if (newLevel !== oldLevel) {
    await sql`UPDATE characters SET level = ${newLevel} WHERE id = ${characterId} AND user_id = ${userId}`
  }
  return { exp, oldLevel, newLevel, leveledUp: newLevel > oldLevel }
}

// Runs a Gemini check on a piece of knowledge the user wants to teach a
// character — never writes to character_knowledge_entries. Saving only
// happens in handleSaveKnowledge, and only once the user has reviewed this
// result and explicitly confirmed it ("검증이 끝났다는 이유만으로 자동
// 저장하지 않는다").
async function handleVerifyKnowledge(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, title, content } = (req.body ?? {}) as {
    companionType?: unknown
    title?: unknown
    content?: unknown
  }

  if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TITLE_LENGTH) {
    res.status(400).json({ error: `지식 제목을 ${MAX_TITLE_LENGTH}자 이내로 입력해주세요.` })
    return
  }
  if (typeof content !== 'string' || !content.trim() || content.trim().length > MAX_CONTENT_LENGTH) {
    res.status(400).json({ error: `지식 내용을 ${MAX_CONTENT_LENGTH}자 이내로 입력해주세요.` })
    return
  }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    // Reserved *before* calling Gemini — a request already over today's cap
    // never reaches Gemini at all, so going over the limit can never cost
    // anything. Same ordering as api/conversations/[id].ts's chat quota.
    // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): 하루 무료 한도를 다
    // 썼으면(reserved.ok===false) 곧바로 막지 않고, 구매한 "지식 검증
    // 충전권"이 있는지부터 확인한다 — 있으면 1장 깎아서 이번 한 번은
    // 그대로 진행시킨다. 둘 다 없을 때만 진짜로 차단한다. 어느 쪽을
    // 썼는지(usedTicket)를 기억해둬서, 아래에서 실패 시 정확히 그
    // 카운터만 되돌린다.
    const reserved = await reserveTeach(userId)
    let usedTicket = false
    let ticketsRemaining = 0
    if (!reserved.ok) {
      const ticket = await consumeKnowledgeValidationTicket(userId)
      if (!ticket.ok) {
        res.status(429).json({
          error: NO_KNOWLEDGE_VALIDATION_TICKETS_MESSAGE,
          remaining: 0,
          dailyTeachLimit: DAILY_TEACH_LIMIT,
          knowledgeValidationTickets: 0,
        })
        return
      }
      usedTicket = true
      ticketsRemaining = ticket.remaining
    }
    const refundReservation = () => (usedTicket ? refundKnowledgeValidationTicket(userId) : refundTeach(userId))

    let verification: KnowledgeVerificationResult
    try {
      verification = await verifyKnowledge(resolveProfessionLabel(character), title.trim(), content.trim())
    } catch (err) {
      // The call itself failed (config/timeout/network/non-2xx) — nothing
      // usable came back, so this attempt shouldn't count against today's
      // cap. A successful-but-malformed response (handled inside
      // verifyKnowledge itself, returned as a normal 'unverifiable' result
      // rather than thrown) is NOT refunded — see knowledgeLimit.ts.
      await refundReservation()
      const { status, message } = resolveGeminiFailureMessage(err)
      res.status(status).json({ error: message })
      return
    }

    // PR #52: 캐릭터의 "지금" 연령대와, Gemini가 이 지식에 매긴 "필요한
    // 최소 연령대"를 비교한다. 내용 자체는 적합(appropriate)해도 캐릭터가
    // 아직 너무 어리면 저장을 막는다.
    // PR #63: character.level의 순수 파생값이 아니라 effectiveAgeTier를
    // 쓴다 — 레벨은 이미 다음 단계에 닿았어도 6미션 게이트에 아직 막혀
    // 있는 캐릭터라면, 나이 제한도 그 "진짜" 연령대 기준으로 걸려야
    // 일관된다(화면엔 toddler 뱃지인데 teen 수준 지식은 통과하는 모순 방지).
    const characterAgeTier = effectiveAgeTier(character)
    const ageBlocked = verification.status === 'appropriate' && !meetsAgeTier(characterAgeTier, verification.requiredAgeTier)

    // Signed server-side, over the exact (user, character, title, content)
    // just graded — save-knowledge below requires this token instead of
    // trusting a client-resent verification object, so neither the status
    // nor the content can be altered between verifying and saving.
    // requiredAgeTier도 함께 서명해서, handleSaveKnowledge가 저장 시점의
    // 최신 캐릭터 레벨과 다시 비교할 수 있게 한다(토큰을 그대로 재전송해
    // 연령 게이트를 우회할 수 없다).
    const verificationToken = signKnowledgeVerification({
      userId,
      characterId: character.id,
      companionType: companionType as string,
      title: title.trim(),
      content: content.trim(),
      status: verification.status,
      explanation: verification.explanation,
      relevance: verification.relevance,
      issues: verification.issues,
      suggestion: verification.suggestion,
      source: 'user_taught',
      requiredAgeTier: verification.requiredAgeTier,
    })

    // PR #45 checkpoint 3.6: this exchange is persisted to character_messages
    // *regardless* of verification.status — a needs_revision/unverifiable
    // attempt never becomes a character_knowledge_entries row (see
    // handleSaveKnowledge), but it still happened in the conversation and
    // must survive a refresh. The character's reply text is built here
    // (server-side), not trusted from the client, so what's persisted is
    // exactly what the server actually decided to say.
    // 나이 제한에 막혔으면 기존 buildTeachReply(적합/수정 필요/검증 불가
    // 문구)를 쓰지 않고, 요청하신 아동 말투의 거절 메시지를 보여준다.
    const characterReply = ageBlocked ? ageBlockedMessage(AGE_TIER_LABEL[verification.requiredAgeTier]) : buildTeachReply(verification)

    // PR #65: 수정 필요/검증 불가 — 내용을 다듬어야 했던 시도라 집중력을
    // 소폭 낮춘다(ageBlocked는 내용 자체는 적합 판정이라 제외).
    const focusPercent =
      verification.status !== 'appropriate' ? await adjustFocusPercent(userId, character.id, -FOCUS_DOWN_ON_STRUGGLE) : character.focus_percent

    try {
      await ensureCharacterMessagesTable()
      await sql`
        INSERT INTO character_messages (user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id)
        VALUES (${userId}, ${character.id}, 'user', 'user_taught', ${`${title.trim()}\n${content.trim()}`}, ${null}, ${null})
      `
      await sql`
        INSERT INTO character_messages (user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id)
        VALUES (${userId}, ${character.id}, 'character', 'user_taught', ${characterReply}, ${verification.status}, ${null})
      `
    } catch (err) {
      // The verification result itself is real and already cost a Gemini
      // call, but if we can't persist the exchange we must not claim it
      // succeeded (요청 조건 8) — refund the reservation (same accounting
      // as a failed Gemini call above) and fail cleanly instead of
      // returning a result the client would show but that won't survive a
      // refresh.
      console.error('[api/character] failed to persist character_messages for verify-knowledge', err)
      await refundReservation()
      res.status(500).json({ error: '대화를 저장하는 중 오류가 발생했어요.' })
      return
    }

    res.status(200).json({
      verification,
      verificationToken,
      characterReply,
      remaining: usedTicket ? 0 : reserved.remaining,
      knowledgeValidationTickets: usedTicket ? ticketsRemaining : undefined,
      dailyTeachLimit: DAILY_TEACH_LIMIT,
      ageBlocked,
      characterAgeTier,
      requiredAgeTier: verification.requiredAgeTier,
      focusPercent,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on verify-knowledge', err)
    res.status(500).json({ error: '지식을 검증하는 중 오류가 발생했어요.' })
  }
}

// "스스로 공부하기" — 사용자가 아무것도 입력하지 않아도, 캐릭터가 자기
// 직업과 관련된 새 지식 1개를 스스로 만들고 스스로 평가한다(Gemini 호출
// 1회, generateSelfStudy). 결과는 handleVerifyKnowledge와 완전히 동일한
// 모양의 verification + 서명 토큰으로 내려가므로, 저장은 기존
// save-knowledge 액션을 그대로 재사용한다 — 새 저장 경로를 만들지 않는다.
async function handleGenerateStudy(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    // 지식 검증(하루 10회)과 완전히 별도인 한도 — 이 호출이 Gemini에
    // 닿기 전에 먼저 예약하므로, 한도 초과 요청은 비용이 전혀 들지
    // 않는다. 지시서(AI 추천(예시 만들기) 개수에 대한 명확한 지시)에
    // 따라 이 "클릭 1번" 한도는 연령대와 무관하게 플랫한 3회 그대로다
    // — 연령대별로 달라지는 건 이 클릭 1번이 만들어내는 예시 개수뿐.
    // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): handleVerifyKnowledge와
    // 같은 원칙 — 하루 무료 한도를 다 썼으면 구매한 "AI 추천 충전권"이
    // 있는지 확인하고, 있으면 1장 깎아 이번 한 번은 그대로 진행한다.
    const reserved = await reserveStudy(userId)
    let usedTicket = false
    let ticketsRemaining = 0
    if (!reserved.ok) {
      const ticket = await consumeAiRecommendTicket(userId)
      if (!ticket.ok) {
        res.status(429).json({
          error: NO_AI_RECOMMEND_TICKETS_MESSAGE,
          remaining: 0,
          dailyStudyLimit: DAILY_STUDY_LIMIT,
          aiRecommendTickets: 0,
        })
        return
      }
      usedTicket = true
      ticketsRemaining = ticket.remaining
    }
    const refundReservation = () => (usedTicket ? refundAiRecommendTicket(userId) : refundStudy(userId))

    const knownTitlesResult = await sql<{ title: string }>`
      SELECT title FROM character_knowledge_entries
      WHERE character_id = ${character.id} AND user_id = ${userId}
      ORDER BY created_at DESC
      LIMIT ${SELF_STUDY_KNOWN_TITLES_LIMIT}
    `

    const characterAgeTier = effectiveAgeTier(character)
    // 지시서(AI 추천(예시 만들기) 개수에 대한 명확한 지시): 이 캐릭터의
    // 지금 연령대가 몇 개의 예시를 한 번에 받을지 정한다(characterAge.ts의
    // selfStudyDraftCountForTier) — 1개씩 exampleCount번 호출하지 않고
    // 프롬프트에 "exampleCount개를 한 번에"라고 요청해 Gemini 호출은
    // 여전히 1번만 쓴다(지시서가 명시한 비용 절감 요구).
    const exampleCount = selfStudyDraftCountForTier(characterAgeTier)

    let studies
    try {
      // PR #52 후속: 생성 단계부터 캐릭터의 지금 연령대 눈높이로 만들어
      // 달라고 요청한다 — 사후 판정(ageBlocked)만으로는 "다 만들고 나서
      // 막혀서 하루 한도만 날린다"는 진도 막힘을 못 막는다.
      studies = await generateSelfStudyBatch(
        resolveProfessionLabel(character),
        knownTitlesResult.rows.map((r) => r.title),
        characterAgeTier,
        exampleCount,
      )
    } catch (err) {
      // 생성 자체가 실패했거나(설정/타임아웃/네트워크/비2xx) 응답을 해석할
      // 수 없었던 경우(SelfStudyParseError) — 둘 다 쓸 수 있는 결과가
      // 없으므로 오늘 한도에서 제외한다. handleVerifyKnowledge와 같은
      // 회계 원칙.
      await refundReservation()
      const { status, message } = resolveGeminiFailureMessage(err)
      res.status(status).json({ error: message })
      return
    }

    // PR #52: 스스로 공부하기도 같은 연령 게이트를 적용한다 — 캐릭터가
    // 아직 어린데 스스로 전문 자격증 수준 지식을 만들어 저장하는 건
    // 일관성이 없다고 판단했다(handleVerifyKnowledge와 동일한 로직).
    // 후보마다 requiredAgeTier가 다를 수 있어 각자 따로 판정한다.
    const drafts = studies.map((study) => {
      const ageBlocked = study.status === 'appropriate' && !meetsAgeTier(characterAgeTier, study.requiredAgeTier)
      const verificationToken = signKnowledgeVerification({
        userId,
        characterId: character.id,
        companionType: companionType as string,
        title: study.title,
        content: study.content,
        status: study.status,
        explanation: study.explanation,
        relevance: study.relevance,
        issues: study.issues,
        suggestion: study.suggestion,
        source: 'ai_generated',
        requiredAgeTier: study.requiredAgeTier,
      })
      return {
        knowledge: { title: study.title, content: study.content },
        verification: {
          status: study.status,
          explanation: study.explanation,
          relevance: study.relevance,
          issues: study.issues,
          suggestion: study.suggestion,
        },
        verificationToken,
        ageBlocked,
        requiredAgeTier: study.requiredAgeTier,
      }
    })

    // PR #45 checkpoint 3.6: only one line here (no "user" line — the user
    // didn't type anything yet, the character only generated candidates),
    // but the same rule applies: persisted regardless of status, refunded
    // on log failure so a result the client can't later reload is never
    // presented as if it happened. 후보가 여럿이라 더 이상 특정 제목 하나를
    // 언급하지 않고, "몇 개를 만들었으니 골라보라"는 안내로 통일한다 —
    // 실제로 무엇을 배웠다는 말은 사용자가 그중 하나를 골라 저장했을 때
    // (save-knowledge의 savedReply)에만 한다.
    const characterReply = `예시 ${drafts.length}개를 만들었어요! 마음에 드는 걸 골라보세요. ✨`

    // PR #65: handleVerifyKnowledge와 동일한 집중력 반영 규칙을 배치로
    // 일반화한다 — 후보 중 하나라도 적합(appropriate)하면 평소처럼
    // 집중력을 건드리지 않고, 전부 다 적합하지 않을 때만(이번 클릭이
    // 통째로 쓸모없었을 때) 떨어뜨린다.
    const anyAppropriate = studies.some((s) => s.status === 'appropriate')
    const focusPercent = anyAppropriate ? character.focus_percent : await adjustFocusPercent(userId, character.id, -FOCUS_DOWN_ON_STRUGGLE)

    try {
      await ensureCharacterMessagesTable()
      await sql`
        INSERT INTO character_messages (user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id)
        VALUES (${userId}, ${character.id}, 'character', 'ai_generated', ${characterReply}, ${anyAppropriate ? 'appropriate' : 'unverifiable'}, ${null})
      `
    } catch (err) {
      console.error('[api/character] failed to persist character_messages for study-generate', err)
      await refundReservation()
      res.status(500).json({ error: '대화를 저장하는 중 오류가 발생했어요.' })
      return
    }

    res.status(200).json({
      drafts,
      characterReply,
      remaining: usedTicket ? 0 : reserved.remaining,
      aiRecommendTickets: usedTicket ? ticketsRemaining : undefined,
      dailyStudyLimit: DAILY_STUDY_LIMIT,
      exampleCount,
      characterAgeTier,
      focusPercent,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on study-generate', err)
    res.status(500).json({ error: '스스로 공부하기 중 오류가 발생했어요.' })
  }
}

// 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): CardMatchGame(직업 카드
// 맞추기 미니게임, src/components/games/CardMatchGame.tsx)을 1세트
// 클리어했을 때 호출한다 — 검증할 사용자 콘텐츠가 전혀 없는(고정 문구)
// 결정적인 "완료 확인" 액션이라 Gemini를 부르지 않고, 하루 검증/공부
// 한도도 전혀 소비하지 않는다. verify-knowledge/study-generate와 똑같은
// 모양(verification + 서명된 verificationToken)으로 응답해서, 프런트가
// 그 토큰을 기존 save-knowledge(missionType='card_game')에 그대로
// 넘기기만 하면 되도록 한다 — XP 지급·집중력 반영·진화 판정·대화 로그
// 저장을 전부 그 기존 경로가 처리한다(새 저장 경로를 만들지 않는다).
const CARD_GAME_COMPLETION_TITLE = '직업 카드 맞추기 완료'
const CARD_GAME_COMPLETION_CONTENT = '직업 카드와 도구 카드를 모두 맞춰서 한 세트를 클리어했습니다.'

// 지시서(8세 학습 시스템: 8문제 커리큘럼 재구성): 순서 맞추기/분류하기도
// card_game과 완전히 같은 성격("검증할 사용자 입력이 없는 완료 확인형
// 미니게임")이라, 이름만 다른 세 함수를 만드는 대신 하나의 제네릭
// 핸들러로 합쳤다 — Gemini를 부르지 않고 하루 한도도 쓰지 않으며,
// verify-knowledge/study-generate와 똑같은 모양(verification + 서명된
// verificationToken)으로 응답해서 프런트가 그대로 기존
// saveKnowledge(missionType=...)에 넘기기만 하면 되도록 한다.
async function handleCompleteMinigame(
  req: VercelRequest,
  res: VercelResponse,
  userId: number,
  opts: { title: string; content: string; explanation: string; characterReply: string; errorLabel: string },
) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    const verification: KnowledgeVerificationResult = {
      status: 'appropriate',
      explanation: opts.explanation,
      relevance: '',
      issues: '',
      suggestion: '',
      requiredAgeTier: 'toddler',
    }
    const verificationToken = signKnowledgeVerification({
      userId,
      characterId: character.id,
      companionType: companionType as string,
      title: opts.title,
      content: opts.content,
      status: verification.status,
      explanation: verification.explanation,
      relevance: verification.relevance,
      issues: verification.issues,
      suggestion: verification.suggestion,
      source: 'user_taught',
      requiredAgeTier: verification.requiredAgeTier,
    })

    res.status(200).json({
      knowledge: { title: opts.title, content: opts.content },
      verification,
      verificationToken,
      characterReply: opts.characterReply,
    })
  } catch (err) {
    console.error(`[api/character] unexpected error on ${opts.errorLabel}`, err)
    res.status(500).json({ error: `${opts.errorLabel}을 처리하는 중 오류가 발생했어요.` })
  }
}

async function handleCompleteCardGame(req: VercelRequest, res: VercelResponse, userId: number) {
  await handleCompleteMinigame(req, res, userId, {
    title: CARD_GAME_COMPLETION_TITLE,
    content: CARD_GAME_COMPLETION_CONTENT,
    explanation: '모든 카드를 맞췄어요!',
    characterReply: '우와, 카드를 다 맞췄어요! 정말 멋져요!',
    errorLabel: '카드 맞추기 완료',
  })
}

const SEQUENCE_GAME_COMPLETION_TITLE = '순서 맞추기 완료'
const SEQUENCE_GAME_COMPLETION_CONTENT = '하루 일과를 올바른 순서대로 맞춰서 한 세트를 클리어했습니다.'

async function handleCompleteSequenceGame(req: VercelRequest, res: VercelResponse, userId: number) {
  await handleCompleteMinigame(req, res, userId, {
    title: SEQUENCE_GAME_COMPLETION_TITLE,
    content: SEQUENCE_GAME_COMPLETION_CONTENT,
    explanation: '순서를 전부 맞췄어요!',
    characterReply: '순서를 완벽하게 맞췄어요! 대단해요!',
    errorLabel: '순서 맞추기 완료',
  })
}

const CATEGORIZE_GAME_COMPLETION_TITLE = '분류하기 완료'
const CATEGORIZE_GAME_COMPLETION_CONTENT = '여러 물건을 올바른 무리로 모두 나눠서 한 세트를 클리어했습니다.'

async function handleCompleteCategorizeGame(req: VercelRequest, res: VercelResponse, userId: number) {
  await handleCompleteMinigame(req, res, userId, {
    title: CATEGORIZE_GAME_COMPLETION_TITLE,
    content: CATEGORIZE_GAME_COMPLETION_CONTENT,
    explanation: '전부 올바르게 분류했어요!',
    characterReply: '다 올바른 무리로 나눴어요! 정말 똑똑해요!',
    errorLabel: '분류하기 완료',
  })
}

// Persists a knowledge entry the user has reviewed and confirmed. Only
// ever inserts a row when a *signed* verification token (minted by
// handleVerifyKnowledge above, over the exact user/character/title/content
// it graded) says 'appropriate' — a client can no longer save a
// 'needs_revision'/'unverifiable' result, or any result at all, by simply
// sending a different status or editing the content after verifying,
// because the token's signature only matches the content it was issued
// for. This replaces the earlier design, which trusted a client-resent
// verification object; see PR #44's follow-up fix for the reasoning.
async function handleSaveKnowledge(req: VercelRequest, res: VercelResponse, userId: number) {
  const body = (req.body ?? {}) as {
    companionType?: unknown
    title?: unknown
    originalContent?: unknown
    finalContent?: unknown
    verificationToken?: unknown
    requestId?: unknown
    missionType?: unknown
    knowledgeCategory?: unknown
  }
  const { companionType, title, originalContent, finalContent, verificationToken } = body
  const requestId = typeof body.requestId === 'string' && body.requestId ? body.requestId : null
  // PR #65: 지식 카드 10종 분류(선택값) — 안 보내면 그냥 NULL로 저장되고
  // 어떤 기존 동작도 바뀌지 않는다(missionType과 같은 "선택적 태그" 패턴).
  const knowledgeCategory =
    typeof body.knowledgeCategory === 'string' && KNOWLEDGE_CATEGORIES.has(body.knowledgeCategory) ? body.knowledgeCategory : null
  // PR #63: 어느 미션 카드(① 선택지 고르기=objective ② AI 추천=subjective
  // ③ 직접 입력=knowhow)로 저장했는지 — 선택값이라 안 보내도(예: 기존
  // e2e가 쓰는 "그냥 저장") 저장 자체는 그대로 성공하고, 그저 어느
  // 미션에도 집계되지 않을 뿐이다(source/profession과 같은 "저장 당시
  // 값을 스냅샷"하는 트러스트 모델 — 클라이언트가 어느 입력 경로를 썼는지
  // 그대로 신뢰한다).
  const missionType = typeof body.missionType === 'string' && (MISSION_TYPES as string[]).includes(body.missionType) ? (body.missionType as MissionType) : null

  if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TITLE_LENGTH) {
    res.status(400).json({ error: `지식 제목을 ${MAX_TITLE_LENGTH}자 이내로 입력해주세요.` })
    return
  }
  if (typeof originalContent !== 'string' || !originalContent.trim() || originalContent.trim().length > MAX_CONTENT_LENGTH) {
    res.status(400).json({ error: `지식 내용을 ${MAX_CONTENT_LENGTH}자 이내로 입력해주세요.` })
    return
  }
  // finalContent may differ from originalContent (the user edited it, or
  // adopted Gemini's suggestion) but is never *silently* substituted by
  // this endpoint — the client must send whichever text the user actually
  // confirmed, including if that's the unedited original. Either way, both
  // must match the verification token's bound content exactly (checked
  // below) — this endpoint never saves text Gemini hasn't actually graded.
  if (typeof finalContent !== 'string' || !finalContent.trim() || finalContent.trim().length > MAX_CONTENT_LENGTH) {
    res.status(400).json({ error: `저장할 지식 내용을 ${MAX_CONTENT_LENGTH}자 이내로 입력해주세요.` })
    return
  }

  const tokenPayload = verifyKnowledgeVerificationToken(verificationToken)
  if (!tokenPayload) {
    res.status(400).json({ error: '검증 결과가 만료되었거나 올바르지 않아요. 다시 검증해주세요.' })
    return
  }
  if (tokenPayload.status !== 'appropriate') {
    res.status(400).json({ error: '적합 판정을 받은 지식만 저장할 수 있어요. 수정 후 다시 검증해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    // PR #52: verify-knowledge에서 이미 한 번 막았어도, 서명된 토큰만으로
    // 저장을 직접 시도하는 우회를 막기 위해 저장 시점에도 다시 검사한다
    // (캐릭터의 "현재" 레벨 기준 — verify 이후 레벨이 바뀌었을 수도 있다).
    if (!meetsAgeTier(effectiveAgeTier(character), tokenPayload.requiredAgeTier)) {
      res.status(400).json({ error: ageBlockedMessage(AGE_TIER_LABEL[tokenPayload.requiredAgeTier]) })
      return
    }

    // The core fix: the token must have been issued for this exact user,
    // character, title and content. Any mismatch — a tampered status, a
    // token replayed against another character, or content edited after
    // verifying — fails here rather than silently saving something Gemini
    // never actually graded.
    if (
      tokenPayload.userId !== userId ||
      tokenPayload.characterId !== character.id ||
      tokenPayload.companionType !== companionType ||
      tokenPayload.title !== title.trim() ||
      tokenPayload.content !== originalContent.trim() ||
      tokenPayload.content !== finalContent.trim()
    ) {
      res.status(400).json({ error: '검증 당시의 내용과 달라요. 내용을 바꾼 뒤에는 다시 검증해주세요.' })
      return
    }

    // Idempotency: if this exact save was already processed (double-click,
    // a retried request), return the existing row instead of inserting a
    // duplicate — same two-step "look for a prior match, else insert"
    // shape as findReplay in api/conversations/[id].ts.
    if (requestId) {
      const existing = await sql<KnowledgeEntryRow>`
        SELECT id, user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, source, mission_type, age_tier_at_save, knowledge_category, created_at
        FROM character_knowledge_entries
        WHERE character_id = ${character.id} AND client_request_id = ${requestId}
      `
      if (existing.rows[0]) {
        // A repeat of an already-processed save — XP was already granted
        // the first time (that INSERT only ever happens once per
        // requestId), so this response reports the character's *current*
        // level/exp without granting anything again or re-announcing a
        // level-up that already happened.
        res.status(200).json({
          entry: existing.rows[0],
          savedReply: buildSavedReply(existing.rows[0].source, false, character.level),
          expAwarded: 0,
          exp: character.exp,
          level: character.level,
          leveledUp: false,
          focusPercent: character.focus_percent,
        })
        return
      }
    }

    const explanationParts = [
      tokenPayload.explanation ? `설명: ${tokenPayload.explanation}` : null,
      tokenPayload.relevance ? `관련성: ${tokenPayload.relevance}` : null,
      tokenPayload.issues ? `문제점: ${tokenPayload.issues}` : null,
      tokenPayload.suggestion ? `제안: ${tokenPayload.suggestion}` : null,
    ].filter((p): p is string => typeof p === 'string')
    const verificationExplanation = explanationParts.join('\n') || '적합'

    // PR #63: 이 저장이 적용되는 "지금" 연령대 — INSERT/진화 판정 둘 다
    // 이 값을 쓴다(이번 저장 자체가 주는 XP로 레벨이 바뀌기 *전* 스냅샷,
    // profession과 같은 "행위 당시 값을 그대로 박아둔다" 원칙).
    const tierAtSaveStart = effectiveAgeTier(character)

    const inserted = await sql<KnowledgeEntryRow>`
      INSERT INTO character_knowledge_entries
        (user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, client_request_id, source, mission_type, age_tier_at_save, knowledge_category)
      VALUES
        (${userId}, ${character.id}, ${character.profession}, ${character.custom_profession_label}, ${title.trim()}, ${originalContent.trim()}, ${finalContent.trim()}, 'appropriate', ${verificationExplanation}, ${requestId}, ${tokenPayload.source}, ${missionType}, ${tierAtSaveStart}, ${knowledgeCategory})
      RETURNING id, user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, source, mission_type, age_tier_at_save, knowledge_category, created_at
    `
    const entry = inserted.rows[0]

    // PR #45 checkpoint 4: XP for a verified knowledge save — granted
    // exactly once per entry, because this line only runs on the genuine
    // INSERT path above (the idempotent-replay branch for a repeated
    // requestId already returned earlier, before ever reaching here). No
    // separate dedup table needed: the existing client_request_id unique
    // index is what makes the INSERT above itself happen at most once.
    const expResult = await applyExpGain(userId, character.id, character.level, KNOWLEDGE_SAVE_EXP)

    // PR #63: "지식 적합 저장 개수가 쌓이면 조기 진화"하던 예전 로직을
    // 대체한다 — 이번 저장 덕분에 레벨 조건(필요하다면)과 6미션 조건을
    // 둘 다 만족했는지 확인하고, 만족하면 다음 연령대로 진화시킨다.
    const evolveResult = await maybeEvolveAgeTier(userId, character.id, expResult.newLevel, character.mission_unlocked_tier, character.final_exam_passed, character.reset_at)

    // PR #65: 지식이 실제로 완성 저장된 성공 신호 — 집중력을 소폭 올린다.
    const focusPercent = await adjustFocusPercent(userId, character.id, FOCUS_UP_ON_SAVE)

    // PR #45 checkpoint 3.6: unlike verify-knowledge/study-generate, the
    // knowledge entry above is the thing that matters and it has already
    // committed successfully — a client must never be told "저장 실패"
    // for something that genuinely saved. So this log line is best-effort:
    // on failure, log server-side and still return 201 with the real
    // entry, rather than failing (or refunding anything) for a save that
    // actually worked.
    const savedReply = buildSavedReply(tokenPayload.source, expResult.leveledUp, expResult.newLevel, evolveResult.newAgeTierStageLabel)
    try {
      await ensureCharacterMessagesTable()
      await sql`
        INSERT INTO character_messages (user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id)
        VALUES (${userId}, ${character.id}, 'character', ${tokenPayload.source}, ${savedReply}, 'appropriate', ${entry.id})
      `
    } catch (err) {
      console.error('[api/character] failed to persist character_messages for save-knowledge (entry already saved)', err)
    }

    res.status(201).json({
      entry,
      savedReply,
      expAwarded: KNOWLEDGE_SAVE_EXP,
      exp: expResult.exp,
      level: expResult.newLevel,
      leveledUp: expResult.leveledUp,
      missionProgress: evolveResult.missionProgress,
      evolved: evolveResult.evolved,
      newAgeTier: evolveResult.newAgeTier,
      newAgeTierLabel: evolveResult.newAgeTierLabel,
      focusPercent,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on save-knowledge', err)
    res.status(500).json({ error: '학습 기록을 저장하는 중 오류가 발생했어요.' })
  }
}

// Lists one character's saved knowledge entries, newest first, scoped to
// both character_id and user_id (defense in depth, same reasoning as the
// growth-system design doc's 7절) — a companionType naming another user's
// character simply matches no character at all via findOwnCharacter.
async function handleListKnowledge(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType
  const rawLimit = Number(req.query.limit)
  const rawOffset = Number(req.query.offset)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), MAX_LIST_LIMIT) : DEFAULT_LIST_LIMIT
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    // 지시서(8세 학습 기존 데이터 강제 삭제 및 8문제 순서 강제 고정):
    // missionProgress(getMissionProgress)는 이미 reset_at 이후 저장만
    // 집계하는데, 이 "학습 기록" 목록/총개수는 reset_at과 무관하게 항상
    // 전체 이력을 보여주고 있었다 — "처음부터 다시 키우기"를 눌러 진행도
    // (X/8)는 0으로 돌아가도 "학습 기록 (N개)"는 그대로라 리셋이 전혀
    // 안 된 것처럼 보이는 혼동의 실제 원인이었다. 소프트 리셋 전 기록은
    // DB에서 삭제하지 않지만(사용자 확인: "기존 지식 기록은 유지"),
    // 이 목록에는 더 이상 보이지 않게 한다.
    const [entries, countResult] = await Promise.all([
      sql<KnowledgeEntryRow>`
        SELECT id, user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, source, mission_type, age_tier_at_save, knowledge_category, created_at
        FROM character_knowledge_entries
        WHERE character_id = ${character.id} AND user_id = ${userId}
          AND (${character.reset_at}::timestamptz IS NULL OR created_at > ${character.reset_at}::timestamptz)
        ORDER BY created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ count: number }>`
        SELECT COUNT(*)::int AS count
        FROM character_knowledge_entries
        WHERE character_id = ${character.id} AND user_id = ${userId}
          AND (${character.reset_at}::timestamptz IS NULL OR created_at > ${character.reset_at}::timestamptz)
      `,
    ])

    res.status(200).json({ entries: entries.rows, total: countResult.rows[0].count })
  } catch (err) {
    console.error('[api/character] unexpected error on list knowledge', err)
    res.status(500).json({ error: '학습 기록을 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #45 checkpoint 3.6: returns one character's full conversation log
// (가르치기/스스로 공부하기 교환 전부, needs_revision/unverifiable 포함),
// oldest first so the client can render it top-to-bottom like a chat —
// unlike handleListKnowledge, this is *not* restricted to 'appropriate'
// results, because it's a conversation record, not the knowledge base.
// Scoped identically to handleListKnowledge: character_id AND user_id,
// via findOwnCharacter, so a companionType naming another user's
// character matches nothing (404).
async function handleListMessages(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType
  const rawLimit = Number(req.query.limit)
  const rawOffset = Number(req.query.offset)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), MAX_MESSAGES_LIMIT) : DEFAULT_MESSAGES_LIMIT
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0

  try {
    await ensureCharacterTables()
    await ensureCharacterMessagesTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    const [messages, countResult] = await Promise.all([
      sql<CharacterMessageRow>`
        SELECT id, user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id, created_at
        FROM character_messages
        WHERE character_id = ${character.id} AND user_id = ${userId}
        ORDER BY created_at ASC
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ count: number }>`
        SELECT COUNT(*)::int AS count
        FROM character_messages
        WHERE character_id = ${character.id} AND user_id = ${userId}
      `,
    ])

    res.status(200).json({ messages: messages.rows, total: countResult.rows[0].count })
  } catch (err) {
    console.error('[api/character] unexpected error on list messages', err)
    res.status(500).json({ error: '대화 기록을 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #45 checkpoint 4: returns one random quiz question for the
// character's profession, with the answer stripped — grading always
// happens in handleSubmitQuiz, never on the client (요청 조건 4).
async function handleGetQuiz(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }
    if (!isExamSupportedProfession(character.profession)) {
      res.status(400).json({ error: EXAM_NOT_SUPPORTED_MESSAGE })
      return
    }

    const questions = getQuestionsForProfession(character.profession)
    const question = questions[Math.floor(Math.random() * questions.length)]
    res.status(200).json({ question: { id: question.id, text: question.text, choices: question.choices } })
  } catch (err) {
    console.error('[api/character] unexpected error on quiz', err)
    res.status(500).json({ error: '퀴즈를 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #45 checkpoint 4: grades a single quiz question server-side against
// api/_lib/examQuestions.ts's answer key (the client only ever sends an
// answerIndex, never a claimed "correct" flag). XP (+5) is granted only
// the *first* time this character answers this specific question_id
// correctly — character_quiz_firsts' PRIMARY KEY is the atomic guard
// (INSERT ... ON CONFLICT DO NOTHING) that makes repeated submissions,
// retries, or refreshes unable to grant XP more than once per question
// (요청 조건 3). Every attempt (first or not, correct or not) is still
// logged to character_exam_attempts for history.
async function handleSubmitQuiz(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, questionId, answerIndex } = (req.body ?? {}) as {
    companionType?: unknown
    questionId?: unknown
    answerIndex?: unknown
  }

  if (typeof questionId !== 'string' || !questionId) {
    res.status(400).json({ error: '잘못된 문제예요.' })
    return
  }
  if (typeof answerIndex !== 'number' || !Number.isInteger(answerIndex) || answerIndex < 0) {
    res.status(400).json({ error: '답을 선택해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()
    await ensureGrowthTables()
    await ensureCharacterMessagesTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }
    if (!isExamSupportedProfession(character.profession)) {
      res.status(400).json({ error: EXAM_NOT_SUPPORTED_MESSAGE })
      return
    }

    const question = getQuestionById(questionId)
    if (!question || question.profession !== character.profession) {
      res.status(400).json({ error: '이 캐릭터의 직업과 맞지 않는 문제예요.' })
      return
    }

    const correct = answerIndex === question.correctIndex

    let expAwarded = 0
    if (correct) {
      const firstTime = await sql<{ character_id: number }>`
        INSERT INTO character_quiz_firsts (character_id, question_id)
        VALUES (${character.id}, ${questionId})
        ON CONFLICT DO NOTHING
        RETURNING character_id
      `
      if (firstTime.rows[0]) {
        expAwarded = QUIZ_CORRECT_EXP
      }
    }

    const expResult =
      expAwarded > 0
        ? await applyExpGain(userId, character.id, character.level, expAwarded)
        : { exp: character.exp, oldLevel: character.level, newLevel: character.level, leveledUp: false }

    await sql`
      INSERT INTO character_exam_attempts (user_id, character_id, kind, profession, question_id, score, passed, exp_awarded)
      VALUES (${userId}, ${character.id}, 'quiz', ${character.profession}, ${questionId}, ${null}, ${correct}, ${expAwarded})
    `

    // PR #63: 퀴즈 XP만으로도(6미션은 이미 끝났는데 레벨만 모자랐던 경우)
    // 진화 조건을 채울 수 있다 — save-knowledge와 같은 공통 판정을 쓴다.
    const evolveResult = await maybeEvolveAgeTier(userId, character.id, expResult.newLevel, character.mission_unlocked_tier, character.final_exam_passed, character.reset_at)

    const message = buildQuizResultMessage(correct, question.explanation, expAwarded, expResult.leveledUp, expResult.newLevel, evolveResult.newAgeTierStageLabel)

    res.status(200).json({
      correct,
      explanation: question.explanation,
      expAwarded,
      exp: expResult.exp,
      level: expResult.newLevel,
      leveledUp: expResult.leveledUp,
      message,
      evolved: evolveResult.evolved,
      newAgeTier: evolveResult.newAgeTier,
      newAgeTierLabel: evolveResult.newAgeTierLabel,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on quiz-submit', err)
    res.status(500).json({ error: '퀴즈 채점 중 오류가 발생했어요.' })
  }
}

// 지시서(학습 플로우 전면 개편) 2단계 "객관식 2문제" — 원래는 직업과
// 무관한 고정 생활상식 문제은행(objectiveQuizQuestions.ts)에서 2문제를
// 무작위로 뽑았다(기존 getQuiz/getExam과 달리 EXAM_SUPPORTED_PROFESSIONS
// 가드 없이 50개 직업 전체에서 동작).
//
// 지시서(연령대별 객관식 선택지 개수 동적 변경 및 문제 유형 확장): 이제는
// 그 자리에서 직업별 역사·도구·목적·핵심역량을 묻는 문제를 Gemini가 매번
// 새로 만든다(generateObjectiveQuizBatch) — 선택지 개수도 캐릭터의 지금
// 연령대에 맞춰 늘어난다(objectiveQuizChoiceCountForTier, selfStudy의
// "예시 개수"와 같은 연령대별 표를 공유). 사용자 확인: 의사·변호사·약사
// 같은 전문직도 포함해 전체 적용하기로 했다 — 정답(correctIndex)은
// 여전히 응답에 내려가지 않고, 생성된 문제 전체를 서명된 quizToken에
// 담아(objectiveQuizToken.ts) 채점 시 그 서명만 신뢰한다.
async function handleGetObjectiveQuiz(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    // 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정):
    // 한 세트의 문제 수는 더 이상 티어별로 따로 하드코딩하지 않고,
    // characterAge.ts의 미션 필요 개수(MISSIONS_REQUIRED_PER_TYPE_BY_TIER
    // [tier].objective)를 그대로 쓴다 — 이렇게 해야 "한 세트를 모두
    // 맞히면 그 티어의 objective 요구치가 정확히 다 채워진다"는 게
    // 항상 보장된다(두 값이 따로 하드코딩돼 있으면, 한쪽만 바뀌었을 때
    // "세트는 2문제인데 필요 개수는 3개"처럼 어긋나는 회귀가 생긴다 —
    // 8~9세 요구치를 2→3으로 올렸을 때 실제로 겪은 버그). 클라이언트가
    // 보낸 값은 신뢰하지 않고 서버가 "지금" 연령대로 직접 정한다(연령
    // 게이트와 같은 신뢰 모델).
    const characterAgeTier = effectiveAgeTier(character)
    const objectiveQuizCount = MISSIONS_REQUIRED_PER_TYPE_BY_TIER[characterAgeTier].objective
    const choiceCount = objectiveQuizChoiceCountForTier(characterAgeTier)

    let generated
    try {
      generated = await generateObjectiveQuizBatch(resolveProfessionLabel(character), characterAgeTier, objectiveQuizCount, choiceCount)
    } catch (err) {
      const { status, message } = resolveGeminiFailureMessage(err)
      res.status(status).json({ error: message })
      return
    }

    const questions = generated.map((g, idx) => ({
      id: `q-${idx}`,
      text: g.text,
      choices: g.choices,
      correctIndex: g.correctIndex,
      explanation: g.explanation,
    }))
    const quizToken = signObjectiveQuizToken({
      userId,
      characterId: character.id,
      companionType: String(companionType),
      questions,
    })

    res.status(200).json({
      questions: questions.map((q) => ({ id: q.id, text: q.text, choices: q.choices })),
      quizToken,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on objective-quiz', err)
    res.status(500).json({ error: '문제를 불러오는 중 오류가 발생했어요.' })
  }
}

// 지시서(학습 플로우 전면 개편) 2단계 채점 — "세트를 전부 맞혀야만"
// 통과한다(요청 2번: 하나라도 틀리면 통과 못함). 통과하면 문제마다
// character_knowledge_entries에 mission_type='objective'로 저장해(일반
// 가르치기 저장과 똑같은 XP·집중력·진화 판정 경로를 그대로 탄다) 이
// 단계가 끝났다는 사실이 서버 쪽 진짜 상태(미션 집계)에 반영되게 한다
// — 틀리면 아무것도 저장하지 않고 "앗, 틀렸어요! 다시 도전해 볼까요?"
// 만 돌려줘, 클라이언트가 새 GET 호출로 새 문제 세트를 다시 받아
// 처음부터 반복하게 한다(요청 3번: 세트 단위 무한 반복). 지시서(10대
// 커리큘럼: 직업 카드 맞추기 통합): 세트 크기가 toddler는 2문제,
// teen은 3문제로 서버가 연령대에 따라 정한다(handleGetObjectiveQuiz).
async function handleSubmitObjectiveQuiz(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, quizToken, answers, requestId } = (req.body ?? {}) as {
    companionType?: unknown
    quizToken?: unknown
    answers?: unknown
    requestId?: unknown
  }

  if (!Array.isArray(answers) || answers.length === 0 || answers.some((a) => typeof a !== 'number' || !Number.isInteger(a) || a < 0)) {
    res.status(400).json({ error: '모든 문제의 답을 선택해주세요.' })
    return
  }

  const tokenPayload = verifyObjectiveQuizToken(quizToken)
  if (!tokenPayload) {
    res.status(400).json({ error: '문제가 만료되었거나 올바르지 않아요. 다시 받아주세요.' })
    return
  }
  // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 문제 수가 더 이상
  // 항상 2로 고정되지 않으므로, 토큰이 실제로 출제한 문제 수와 제출한
  // 답의 개수가 정확히 같은지부터 확인한다.
  if (answers.length !== tokenPayload.questions.length) {
    res.status(400).json({ error: '모든 문제의 답을 선택해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }
    if (tokenPayload.userId !== userId || tokenPayload.characterId !== character.id || tokenPayload.companionType !== companionType) {
      res.status(400).json({ error: '이 캐릭터에게 출제된 문제가 아니에요. 다시 받아주세요.' })
      return
    }

    // 지시서(연령대별 객관식 선택지 개수 동적 변경 및 문제 유형 확장):
    // 더 이상 id로 문제은행을 다시 찾지 않는다 — 서명된 토큰 자체가
    // 문제 전체(정답 인덱스 포함)를 담고 있으므로, 토큰 검증을 통과했다는
    // 사실이 곧 "이 문제들이 실제로 출제됐다"는 보증이다.
    const resolvedQuestions = tokenPayload.questions

    const results = resolvedQuestions.map((q, idx) => ({ questionId: q.id, correct: answers[idx] === q.correctIndex }))
    const allCorrect = results.every((r) => r.correct)

    const normalizedRequestId = typeof requestId === 'string' && requestId ? requestId : null

    if (!allCorrect) {
      res.status(200).json({
        allCorrect: false,
        results,
        message: buildObjectiveQuizResultMessage(false, 0, false, character.level),
        expAwarded: 0,
        exp: character.exp,
        level: character.level,
        leveledUp: false,
        missionProgress: null,
        evolved: false,
        newAgeTier: null,
        newAgeTierLabel: null,
      })
      return
    }

    // Idempotency: a retried submit of the exact same (already-passed)
    // attempt returns the current state instead of inserting the 2 entries
    // (and granting XP) a second time — same client_request_id-based guard
    // save-knowledge uses.
    if (normalizedRequestId) {
      const existing = await sql<{ id: number }>`
        SELECT id FROM character_knowledge_entries
        WHERE character_id = ${character.id} AND client_request_id = ${`${normalizedRequestId}:0`}
      `
      if (existing.rows[0]) {
        const progress = await getMissionProgress(userId, character.id, effectiveAgeTier(character), character.reset_at, character.final_exam_passed)
        res.status(200).json({
          allCorrect: true,
          results,
          message: buildObjectiveQuizResultMessage(true, 0, false, character.level),
          expAwarded: 0,
          exp: character.exp,
          level: character.level,
          leveledUp: false,
          missionProgress: progress,
          evolved: false,
          newAgeTier: null,
          newAgeTierLabel: null,
        })
        return
      }
    }

    const tierAtSaveStart = effectiveAgeTier(character)

    for (const [idx, q] of resolvedQuestions.entries()) {
      await sql`
        INSERT INTO character_knowledge_entries
          (user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, client_request_id, source, mission_type, age_tier_at_save, knowledge_category)
        VALUES
          (${userId}, ${character.id}, ${character.profession}, ${character.custom_profession_label}, ${q.text}, ${q.explanation}, ${q.explanation}, 'appropriate', ${q.explanation}, ${normalizedRequestId ? `${normalizedRequestId}:${idx}` : null}, ${'user_taught'}, ${'objective'}, ${tierAtSaveStart}, ${null})
      `
    }

    // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 예전엔 항상 정확히
    // 2문제라 applyExpGain/adjustFocusPercent를 두 번 직접 썼지만, 세트
    // 크기가 가변이 되었으므로 저장한 문제 수만큼 반복한다 — 문제 하나당
    // 정확히 한 번씩 XP·집중력이 오르는 건 기존과 동일하다.
    let runningLevel = character.level
    let runningExp = character.exp
    let anyLeveledUp = false
    for (let i = 0; i < resolvedQuestions.length; i++) {
      const gain = await applyExpGain(userId, character.id, runningLevel, KNOWLEDGE_SAVE_EXP)
      runningLevel = gain.newLevel
      runningExp = gain.exp
      anyLeveledUp = anyLeveledUp || gain.leveledUp
    }
    const evolveResult = await maybeEvolveAgeTier(userId, character.id, runningLevel, character.mission_unlocked_tier, character.final_exam_passed, character.reset_at)
    let focusPercent = character.focus_percent
    for (let i = 0; i < resolvedQuestions.length; i++) {
      focusPercent = await adjustFocusPercent(userId, character.id, FOCUS_UP_ON_SAVE)
    }

    const expAwarded = KNOWLEDGE_SAVE_EXP * resolvedQuestions.length
    const message = buildObjectiveQuizResultMessage(true, expAwarded, anyLeveledUp, runningLevel, evolveResult.newAgeTierStageLabel)

    res.status(201).json({
      allCorrect: true,
      results,
      message,
      expAwarded,
      exp: runningExp,
      level: runningLevel,
      leveledUp: anyLeveledUp,
      missionProgress: evolveResult.missionProgress,
      evolved: evolveResult.evolved,
      newAgeTier: evolveResult.newAgeTier,
      newAgeTierLabel: evolveResult.newAgeTierLabel,
      focusPercent,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on objective-quiz-submit', err)
    res.status(500).json({ error: '채점 중 오류가 발생했어요.' })
  }
}

// 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정): 8미션을
// 모두 끝낸(allConfirmed) toddler만 볼 수 있다 — 그 전에는 아직 "다음
// 단계" 진입점 자체가 안 보인다(InteractionPanel의 toddlerStep==='complete').
// 이 GET은 "1차(전체)" 시험만 발급한다 — 1차 불합격 뒤의 재시험은 새로
// GET을 부르지 않고, handleSubmitFinalExam이 그 응답에 실어 보낸
// retakeExamToken(틀린 문제만 담은 서명 토큰)을 그대로 써서 제출한다
// (사용자 확인: "불합격하면 틀린문제만 다시 시험"). 두 번째 불합격
// 이후엔 '처음부터 다시 키우기'/'패스권 구매' 중 하나를 선택해야 한다
// (handleResetCharacterProgress/handlePurchaseFinalExamPass). 문제는 이
// 캐릭터가 toddler 단계에서 실제로 저장한 학습 기록(title/final_content)
// 전부를 1:1로 복습하는 내용으로만 생성한다(자유 주제·랜덤 개수 아님).
async function handleGetFinalExam(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType

  try {
    await ensureCharacterTables()
    await ensureKnowledgeTable()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }

    // 지시서(전 연령대 종합 최종 시험 시스템, 50대/60대 독립 티어
    // 분리): toddler 전용이던 제한을 없애고 7개 연령대(toddler~
    // master_60s) 전부에서 종합 최종 시험을 볼 수 있게 한다 —
    // nextAgeTier가 있는 6개는 "합격하면 다음 연령대로", nextAgeTier가
    // 없는 마지막(master_60s, 60대)은 "합격하면 명장AI 완성"으로
    // 끝난다(아래 통과 후 재응시 차단 참고).
    const tier = effectiveAgeTier(character)
    if (!nextAgeTier(tier) && character.final_exam_passed) {
      res.status(400).json({ error: '이미 최종 마스터 시험에 합격했어요. 더 이상 볼 시험이 없어요.' })
      return
    }
    // 지시서(시험 합격과 연령대 성장 확정 분리): nextAgeTier가 있는
    // 티어에서 이미 합격해 성장 확인을 기다리는 중이라면(아직 "다음
    // 성장 단계로 이동하기"를 누르지 않음) 새 시험을 다시 내주지 않는다
    // — 중복 응시 방지. 프런트는 이 상태를 missions 응답의
    // finalExamPassed로 미리 감지해 시험 버튼 대신 성장 확인 카드를
    // 보여주지만, 이 가드는 그 화면을 거치지 않고 직접 API를 다시
    // 부르는 경우에도 동일하게 막는다.
    if (nextAgeTier(tier) && character.final_exam_passed) {
      res.status(400).json({ error: '이미 종합 최종 시험에 합격했어요. 다음 성장 단계로 이동해주세요.' })
      return
    }
    if (character.final_exam_attempts >= 2) {
      res.status(400).json({ error: '재시험 기회를 모두 사용했어요. 마켓에서 패스권을 구매하거나 처음부터 다시 키워주세요.' })
      return
    }

    // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화 "새로고침·
    // 화면 이탈·모달 재진입으로 시험 시간이 초기화되지 않도록"): 이미
    // 발급해 둔(그리고 아직 제출하지 않은) 시험 토큰이 남아 있고, 그
    // 토큰이 지금 티어의 것이며 아직 서명 유효기간이 지나지 않았다면
    // — 새 문제를 다시 뽑지 않고 그 토큰을 그대로 돌려준다. 그래야
    // 같은 질문·같은 마감 시각(deadlineAt)이 유지되어, 사용자가
    // 새로고침하거나 모달을 닫았다 다시 열어도 타이머가 처음부터
    // 다시 시작되지 않는다.
    const activeToken = verifyFinalExamToken(character.active_final_exam_token)
    if (activeToken && activeToken.userId === userId && activeToken.characterId === character.id && activeToken.tier === tier) {
      res.status(200).json({
        questions: activeToken.questions.map((q) => ({ id: q.id, text: q.text, choices: q.choices })),
        examToken: character.active_final_exam_token,
        examDeadlineAt: activeToken.deadlineAt,
        attemptNumber: character.final_exam_attempts + 1,
        passScore: FINAL_EXAM_PASS_SCORE,
      })
      return
    }

    const progress = await getMissionProgress(userId, character.id, tier, character.reset_at, character.final_exam_passed)
    if (!progress.allConfirmed) {
      res.status(400).json({ error: `${MISSIONS_REQUIRED_TOTAL_BY_TIER[tier]}개 학습을 모두 끝내야 종합 최종 시험을 볼 수 있어요.` })
      return
    }

    const entriesResult = await sql<{ title: string; final_content: string }>`
      SELECT title, final_content FROM character_knowledge_entries
      WHERE character_id = ${character.id} AND user_id = ${userId}
        AND age_tier_at_save = ${tier}
        AND (${character.reset_at}::timestamptz IS NULL OR created_at > ${character.reset_at}::timestamptz)
      ORDER BY created_at ASC
    `
    if (entriesResult.rows.length === 0) {
      res.status(400).json({ error: '복습할 학습 기록을 찾을 수 없어요.' })
      return
    }
    // 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정):
    // "종합 최종 시험 8개"는 3~5개 랜덤이 아니라, 저장한 학습 기록을
    // 1:1로 복습한다 — 혹시 더 많이 저장됐어도(재시도 등) 요구 개수만큼
    // 만 가져와 시험 문제 수가 커리큘럼 총 개수를 넘지 않게 한다.
    //
    // 지시서(PR 2, 종합 최종 시험 100점제): 연령대가 올라가면서 미션
    // 총량(예: teen 17개)과 시험 문제 수(teen 5문제)가 더 이상 같지
    // 않다 — FINAL_EXAM_QUESTION_COUNT_BY_TIER가 정한 고정 문제 수만큼만
    // 복습 대상으로 쓴다(그래도 "저장한 학습 기록을 그대로 복습"이라는
    // 원칙은 유지 — 임의로 새 주제를 만들지 않는다). 지시서(CLAUDE.md
    // "기존 8세 정상 작동 콘텐츠는 보존"): toddler는 이미 "8문제=8미션
    // 전부 1:1 복습"으로 정상 작동 중인 기존 기능이라, 새 사양표의
    // "8세 3문제"를 그대로 적용하면 이 보존 지시와 정면으로 충돌한다 —
    // toddler만 예외로 기존 동작(미션 총량 그대로)을 유지하고, 이
    // 충돌은 최종 보고서에 투명하게 남긴다.
    const examQuestionCount =
      tier === 'toddler'
        ? Math.min(MISSIONS_REQUIRED_TOTAL_BY_TIER[tier], entriesResult.rows.length)
        : Math.min(FINAL_EXAM_QUESTION_COUNT_BY_TIER[tier], entriesResult.rows.length)
    const savedEntries = entriesResult.rows.slice(0, examQuestionCount).map((r) => ({ title: r.title, content: r.final_content }))

    const questionCount = savedEntries.length
    const choiceCount = objectiveQuizChoiceCountForTier(tier)

    let generated
    try {
      generated = await generateFinalExamBatch(resolveProfessionLabel(character), tier, savedEntries, questionCount, choiceCount)
    } catch (err) {
      const { status, message } = resolveGeminiFailureMessage(err)
      res.status(status).json({ error: message })
      return
    }

    const questions = generated.map((g, idx) => ({
      id: `fe-${idx}`,
      text: g.text,
      choices: g.choices,
      correctIndex: g.correctIndex,
      explanation: g.explanation,
    }))
    // 지시서(누리AI 성장 시스템 고도화 11번): 연령대별 고정 제한
    // 시간(예: 10대 135초)을 여기서 한 번만 정해 토큰에 서명해 넣는다.
    const examDeadlineAt = Date.now() + finalExamDurationSecondsForTier(tier) * 1000
    const examToken = signFinalExamToken({
      userId,
      characterId: character.id,
      companionType: String(companionType),
      tier,
      questions,
      deadlineAt: examDeadlineAt,
    })
    // 새로고침·화면 이탈·모달 재진입에도 같은 시험(같은 질문·같은
    // 마감 시각)을 그대로 돌려줄 수 있도록 서버에 기억해 둔다 — 위의
    // "이미 발급된 토큰 재사용" 분기가 다음 요청부터 이 값을 읽는다.
    await sql`UPDATE characters SET active_final_exam_token = ${examToken} WHERE id = ${character.id} AND user_id = ${userId}`

    res.status(200).json({
      questions: questions.map((q) => ({ id: q.id, text: q.text, choices: q.choices })),
      examToken,
      examDeadlineAt,
      attemptNumber: character.final_exam_attempts + 1,
      passScore: FINAL_EXAM_PASS_SCORE,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on final-exam', err)
    res.status(500).json({ error: '종합 최종 시험 문제를 불러오는 중 오류가 발생했어요.' })
  }
}

// 합격하면 이 즉시(final_exam_passed=true → maybeEvolveAgeTier) teen으로
// 진화한다 — 패스권 구매(handlePurchaseFinalExamPass)와 똑같은 진화
// 호출을 공유한다(둘 다 "시험을 통과한 것으로 친다"). 합격 기준은 "전부
// 정답"이다(사용자 확인: "8개 모두 합격해야 10살로 넘어감") — 부분
// 점수를 인정하지 않는다. 불합격은 1차/2차를 final_exam_attempts로
// 구분한다: 1차 불합격(0→1)은 틀린 문제만 다시 묻는 재시험을 볼 수
// 있다 — 이 핸들러가 직접 그 틀린 문제들만 담은 retakeExamToken을
// 서명해 응답에 실어 보내므로, 재시험은 handleGetFinalExam을 다시
// 부르지 않고(전체를 다시 랜덤 생성하면 "틀린 문제만" 요구사항과
// 맞지 않는다) 이 토큰을 그대로 들고 이 핸들러에 다시 제출하면 된다.
// 2차 불합격(1→2) 이후엔 retakeExamToken 없이 blocked:true만 돌려줘,
// 클라이언트가 '처음부터 다시 키우기'/'패스권 구매' 선택 모달을
// 띄우게 한다.
async function handleSubmitFinalExam(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, examToken, answers } = (req.body ?? {}) as {
    companionType?: unknown
    examToken?: unknown
    answers?: unknown
  }

  if (!Array.isArray(answers) || answers.length === 0 || answers.some((a) => typeof a !== 'number' || !Number.isInteger(a) || a < 0)) {
    res.status(400).json({ error: '모든 문제의 답을 선택해주세요.' })
    return
  }

  const tokenPayload = verifyFinalExamToken(examToken)
  if (!tokenPayload) {
    res.status(400).json({ error: '시험이 만료되었거나 올바르지 않아요. 다시 받아주세요.' })
    return
  }
  if (answers.length !== tokenPayload.questions.length) {
    res.status(400).json({ error: '모든 문제의 답을 선택해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (tokenPayload.userId !== userId || tokenPayload.characterId !== character.id || tokenPayload.companionType !== companionType) {
      res.status(400).json({ error: '이 캐릭터에게 출제된 시험이 아니에요. 다시 받아주세요.' })
      return
    }

    const tier = effectiveAgeTier(character)
    // 지시서(중복 응시/중복 보상 방지): 토큰을 받은 뒤 이 캐릭터가 이미
    // 다른 경로(재시험, 패스권 구매 등)로 진화해버려 지금 티어가 토큰
    // 발급 당시와 다르면 거부한다 — 그렇지 않으면 지나간 티어의 합격
    // 처리가 다음(아직 안 치른) 티어에 잘못 적용될 수 있다.
    if (tokenPayload.tier !== tier) {
      res.status(400).json({ error: '이미 처리된 시험이에요. 다시 받아주세요.' })
      return
    }
    if (!nextAgeTier(tier) && character.final_exam_passed) {
      res.status(400).json({ error: '이미 최종 마스터 시험에 합격했어요. 더 이상 볼 시험이 없어요.' })
      return
    }
    if (character.final_exam_attempts >= 2) {
      res.status(400).json({ error: '재시험 기회를 모두 사용했어요. 마켓에서 패스권을 구매하거나 처음부터 다시 키워주세요.' })
      return
    }

    const resolvedQuestions = tokenPayload.questions
    const results = resolvedQuestions.map((q, idx) => ({
      questionId: q.id,
      text: q.text,
      correct: answers[idx] === q.correctIndex,
      correctAnswer: q.choices[q.correctIndex],
      explanation: q.explanation,
    }))
    const correctCount = results.filter((r) => r.correct).length
    const score = scoreFinalExam(correctCount, resolvedQuestions.length)
    // 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 3번): 합격
    // 기준은 "실제 정답률 90% 이상"이다. 화면 표시용 환산 점수
    // (scoreFinalExam, Math.round)와는 별개로, 반올림 오차로 89.5%가
    // 부당하게 합격하지 않도록 isFinalExamPassing이 정수 비교로 직접
    // 판정한다(최초 시험·재시험 동일 기준 — 재시험도 90% 이상 필요).
    const passed = isFinalExamPassing(correctCount, resolvedQuestions.length)

    if (passed) {
      // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 합격하면
      // 더 이상 다시 제출할 일이 없으므로, 재진입 시 재사용하던 활성
      // 토큰도 함께 지운다(안 지우면 이미 합격한 뒤에도 "이어서
      // 풀 시험"이 남아 있는 것처럼 보일 수 있다).
      await sql`UPDATE characters SET final_exam_passed = true, active_final_exam_token = NULL WHERE id = ${character.id} AND user_id = ${userId}`
      // 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 시험
      // 합격과 연령대 성장 확정을 분리한다 — 합격 직후 바로
      // maybeEvolveAgeTier를 불러 진화시키지 않고, final_exam_passed만
      // true로 남겨둔다. 실제 진화는 사용자가 합격 화면에서 "다음 성장
      // 단계로 이동하기"를 눌러 handleConfirmEvolution을 호출할 때만
      // 일어난다("나중에 성장하기"를 눌러도 합격 기록은 그대로 남아,
      // 새로고침·재로그인 후에도 다시 성장 확인 화면으로 들어갈 수
      // 있다). 지시서(50대/60대 독립 티어 분리): nextAgeTier가 없는
      // 티어(이제는 master_60s, 60대 최종 시험)는 다음 연령대가 없어
      // 확인할 "성장"이 없으므로 예외적으로 이 자리에서 즉시 마무리한다
      // (지시서: "60대 최종 시험 합격 후 명장AI 완성").
      const isMasterExam = !nextAgeTier(tier)
      if (isMasterExam) {
        const evolveResult = await maybeEvolveAgeTier(userId, character.id, character.level, character.mission_unlocked_tier, true, character.reset_at)
        // 지시서(60대 최종 시험 합격 시 기존 전문가·명장·명예 인증
        // 시스템과 연동): 이 저장소에는 별도의 "전문가 인증/명예" DB·
        // 배지 시스템이 없다 — 가장 가까운 기존 개념인
        // AGE_TIER_STAGE_LABEL.master_60s('명장')과, 합격 즉시
        // 영구적으로 유지되는 final_exam_passed 플래그(이 티어는 다음이
        // 없어 evolve로 소비되지 않는다)를 그대로 활용해 "명장AI 완성"
        // 문구로 연결한다. 전용 포인트·뱃지·랭킹이 필요하면 별도 기능으로
        // 설계해야 한다(최종 보고서에 명시). 이 명장 인증은 누리AI
        // 플랫폼 내부 타이틀일 뿐, 실제 국가 자격증·공인 전문 자격과는
        // 무관하다.
        const message = `🏆 60대 최종 시험 합격이에요! ${score}점(90점 이상)을 받았어요. ${AGE_TIER_STAGE_LABEL.master_60s}AI로 공식 인증되었습니다!`
        res.status(200).json({
          passed: true,
          score,
          results,
          message,
          attemptNumber: character.final_exam_attempts + 1,
          blocked: false,
          missionProgress: evolveResult.missionProgress,
          evolved: evolveResult.evolved,
          newAgeTier: evolveResult.newAgeTier,
          newAgeTierLabel: evolveResult.newAgeTierLabel,
          isMasterExam: true,
          requiresConfirmation: false,
        })
        return
      }

      const missionProgress = await getMissionProgress(userId, character.id, tier, character.reset_at, true)
      const message = buildFinalExamResultMessage(true, score, character.final_exam_attempts + 1, null)
      res.status(200).json({
        passed: true,
        score,
        results,
        message,
        attemptNumber: character.final_exam_attempts + 1,
        blocked: false,
        missionProgress,
        evolved: false,
        newAgeTier: null,
        newAgeTierLabel: null,
        isMasterExam: false,
        requiresConfirmation: true,
      })
      return
    }

    const newAttempts = character.final_exam_attempts + 1
    const blocked = newAttempts >= 2
    const message = buildFinalExamResultMessage(false, score, newAttempts, null)

    // 지시서: 1차 불합격(아직 blocked가 아님)이면 틀린 문제만 담은 새
    // 서명 토큰을 발급한다 — 전체 질문 중 틀린 것만 뽑아도 각 질문의
    // correctIndex는 원래 토큰 그대로 보존되므로(클라이언트에는 여전히
    // text/choices만 내려가고 정답 인덱스는 노출하지 않는다), 재시험
    // 제출도 이 핸들러가 그대로 채점할 수 있다.
    const wrongQuestionsFull = resolvedQuestions.filter((q, idx) => answers[idx] !== q.correctIndex)
    // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 재시험도
    // 이 티어의 문제당 초(고정 제한 시간 ÷ 정식 문제 수)를 그대로
    // 재사용해 제한 시간을 새로 정한다 — 오답 문제 수가 원래 시험보다
    // 적으므로 재시험 제한 시간도 그만큼 짧다. 재시험이 지금부터
    // "진행 중인 시험"이 되므로, 재사용 저장소(active_final_exam_token)
    // 도 이 토큰으로 갈아끼운다(2차 불합격으로 막히면 더 볼 시험이
    // 없으니 NULL로 지운다).
    const retakeExamDeadlineAt = blocked ? null : Date.now() + finalExamRetakeDurationSeconds(tier, resolvedQuestions.length, wrongQuestionsFull.length) * 1000
    const retakeExamToken =
      blocked || !retakeExamDeadlineAt
        ? null
        : signFinalExamToken({
            userId,
            characterId: character.id,
            companionType: String(companionType),
            tier,
            questions: wrongQuestionsFull,
            deadlineAt: retakeExamDeadlineAt,
          })
    await sql`
      UPDATE characters SET final_exam_attempts = ${newAttempts}, active_final_exam_token = ${retakeExamToken}
      WHERE id = ${character.id} AND user_id = ${userId}
    `

    res.status(200).json({
      passed: false,
      score,
      results,
      message,
      attemptNumber: newAttempts,
      blocked,
      retakeExamToken,
      retakeExamDeadlineAt,
      wrongQuestions: wrongQuestionsFull.map((q) => ({ id: q.id, text: q.text, choices: q.choices, correctAnswer: q.choices[q.correctIndex], explanation: q.explanation })),
    })
  } catch (err) {
    console.error('[api/character] unexpected error on final-exam-submit', err)
    res.status(500).json({ error: '채점 중 오류가 발생했어요.' })
  }
}

// 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 합격 화면의
// "✨ 다음 성장 단계로 이동하기" 버튼이 부르는 핸들러 — 실제 진화(DB
// 저장)는 여기서만 일어난다. character.final_exam_passed가 이미 서버에
// 저장돼 있으므로("나중에 성장하기"를 고른 뒤 새로고침·재로그인해도
// 유지), 이 요청 자체는 그 값을 다시 true로 만들지 않고 그대로 읽어
// 쓴다 — 두 번 연속 호출해도(중복 클릭·네트워크 재시도) 첫 호출에서
// maybeEvolveAgeTier가 이미 mission_unlocked_tier를 다음 티어로 옮기고
// final_exam_passed를 false로 리셋해두므로, 두 번째 호출은
// effectiveAgeTier가 가리키는 "다음" 티어에서 nextAgeTier/게이트 조건을
// 다시 평가해 evolved:false로 조용히 끝난다(중복 성장·중복 보상 없음).
async function handleConfirmEvolution(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    if (!character.final_exam_passed) {
      res.status(400).json({ error: '아직 종합 최종 시험에 합격하지 않았어요.' })
      return
    }

    const tier = effectiveAgeTier(character)
    if (!nextAgeTier(tier)) {
      res.status(400).json({ error: '이미 마지막 연령대예요. 더 성장할 단계가 없어요.' })
      return
    }

    const evolveResult = await maybeEvolveAgeTier(
      userId,
      character.id,
      character.level,
      character.mission_unlocked_tier,
      character.final_exam_passed,
      character.reset_at,
    )

    const message = evolveResult.evolved
      ? `축하합니다! ${evolveResult.newAgeTierStageLabel}(으)로 성장했어요! 🎉`
      : '이미 다음 연령대로 성장했어요.'

    res.status(200).json({
      evolved: evolveResult.evolved,
      newAgeTier: evolveResult.newAgeTier,
      newAgeTierLabel: evolveResult.newAgeTierLabel,
      newAgeTierStageLabel: evolveResult.newAgeTierStageLabel,
      missionProgress: evolveResult.missionProgress,
      message,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on confirm-evolution', err)
    res.status(500).json({ error: '성장 처리 중 오류가 발생했어요.' })
  }
}

// 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템) 2번:
// 만능마켓에서 [8~9세 음서재 패스권]을 구매하면 8~9세 학습(8미션+최종
// 시험)을 전부 건너뛰고 즉시 teen으로 진화한다 — maybeEvolveAgeTier의
// 일반 미션 게이트(allConfirmed)를 그대로 타면 "건너뛴다"는 요구사항과
// 맞지 않으므로, 이 핸들러만은 mission_unlocked_tier를 직접 'teen'으로
// 못박는다(토들러→10대는 nextAgeTier('toddler')==='teen' 고정이라 이
// 핸들러의 범위에서는 하드코딩이 안전하다). final_exam_passed도 true로
// 같이 남겨, 이후 어떤 경로로 다시 조회해도 "시험을 통과한 것"과 동일하게
// 취급되게 한다. (향후 확장용) isFinalExamPassBlockedForTier로 60대 이상
// 패스권 구매를 미리 차단해둔다 — 지금은 toddler만 실제 구현 범위라 항상
// false를 반환하지만, 다음 연령대 패스권을 추가할 때 이 한 줄만으로 60대
// 차단이 이미 적용되어 있다.
async function handlePurchaseFinalExamPass(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    const tier = effectiveAgeTier(character)
    if (tier !== 'toddler') {
      res.status(400).json({ error: '지금은 8~9세 단계에서만 패스권을 구매할 수 있어요.' })
      return
    }
    if (isFinalExamPassBlockedForTier(tier)) {
      res.status(400).json({ error: '이 단계는 패스권을 사용할 수 없어요.' })
      return
    }

    await sql`
      UPDATE characters SET final_exam_passed = true, mission_unlocked_tier = 'teen', active_final_exam_token = NULL
      WHERE id = ${character.id} AND user_id = ${userId}
    `
    const missionProgress = await getMissionProgress(userId, character.id, 'teen', character.reset_at)

    res.status(200).json({
      evolved: true,
      newAgeTier: 'teen',
      newAgeTierLabel: AGE_TIER_LABEL.teen,
      newAgeTierStageLabel: AGE_TIER_STAGE_LABEL.teen,
      missionProgress,
      message: '패스권을 사용해서 10대로 올라갔어요! 새로운 모험을 시작해볼까요?',
    })
  } catch (err) {
    console.error('[api/character] unexpected error on purchase-final-exam-pass', err)
    res.status(500).json({ error: '패스권 구매를 처리하는 중 오류가 발생했어요.' })
  }
}

// 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 3번 "합격 및
// 재시험 기준 변경"): "재시험 불합격 시 해당 연령의 필수 학습 미션을
// 다시 수행한다" + "이전 연령의 정상적인 합격 및 성장 기록은 유지한다"
// — 예전에는(완전 초기화, level=1 + mission_unlocked_tier=NULL) 이
// 두 번째 불합격 경로가 캐릭터를 통째로 toddler로 되돌려 이전에 이미
// 합격해 올라온 연령대의 성장 기록을 전부 지워버렸다. 이제는 "해당
// 연령(현재 티어)만 다시 키우기"로 바꾼다 — level/exp/
// mission_unlocked_tier는 전혀 건드리지 않고, reset_at만 지금 시각으로
// 갱신해 getMissionProgress가 그 이후 저장분만 다시 세도록 한다(기존
// character_knowledge_entries 원본도 삭제하지 않는 소프트 리셋 — 노하우
// 원본·포인트·아이템·이전 연령 진화 기록은 전혀 건드리지 않는다). 두
// 번째 불합격(final_exam_attempts>=2) 뒤에만 선택 가능 — 그 전에는
// 재시험이 먼저다.
async function handleResetCharacterProgress(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType } = (req.body ?? {}) as { companionType?: unknown }

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    if (character.final_exam_attempts < 2) {
      res.status(400).json({ error: '최종 시험에 두 번 불합격한 뒤에만 다시 키울 수 있어요.' })
      return
    }

    const updated = await sql<CharacterRow>`
      UPDATE characters
      SET final_exam_attempts = 0, final_exam_passed = false, active_final_exam_token = NULL, reset_at = NOW()
      WHERE id = ${character.id} AND user_id = ${userId}
      RETURNING id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, final_exam_attempts, final_exam_passed, active_final_exam_token, reset_at, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
    `
    const row = updated.rows[0]

    res.status(200).json({
      character: row ? toCharacterJson(row) : null,
      message: '이 연령대 학습을 다시 시작해요! 새로운 마음으로 다시 가르쳐 볼까요?',
    })
  } catch (err) {
    console.error('[api/character] unexpected error on reset-character-progress', err)
    res.status(500).json({ error: '초기화하는 중 오류가 발생했어요.' })
  }
}

// 지시서(누리AI 우리동네 2.5D 지도 적용 및 건물 입장 화면 개선)에서
// 병원·약국 분리 + 종교시설 추가로 8종이 됐다. src/data/buildingTypes.ts
// 의 BuildingType과 반드시 같은 값이어야 한다(이 파일의 기존 "행 타입은
// 여기서 직접 리터럴로 적는다" 관례).
// 지시서(건물 종류별 크기 차등 적용 + 공공기관 건물 유형 추가):
// 지하철역·철도역을 위한 'transit', 주민센터·구청 등 공공기관을
// 위한 'public_institution' 추가.
// 지시서(건물 짓기 메뉴에 자가(집) 추가): 학생·취업준비생·프리랜서·
// 재택근무자·은퇴자 등 직업과 무관하게 고를 수 있는 'home' 추가 —
// 직업 분류와 건물 유형은 독립적으로 관리한다(실제 주택 소유 여부와
// 무관한 가상의 집).
const BUILDING_TYPES = [
  'store',
  'office',
  'school',
  'hospital',
  'pharmacy',
  'factory',
  'religious',
  'restaurant',
  'transit',
  'public_institution',
  'home',
  'other',
] as const
// 지시서(건물 크기 확대 및 명칭 가독성 개선 2번 "긴 명칭을 말줄임표로
// 생략하지 마세요"): 프런트(TownBuildingScreen의 건물 이름 입력란
// maxLength)와 반드시 같은 값이어야 한다 — 간판이 자동 줄바꿈으로
// 바뀌면서 실제 기관명 길이를 더 넉넉히 받을 수 있도록 30자에서
// 60자로 늘렸다.
const MAX_BUILDING_NAME_LENGTH = 60
const MAX_PLOT_ID_LENGTH = 40
const MAX_REGION_ID_LENGTH = 20
// 지시서(건물 종류별 크기 차등 적용): src/data/buildingTypes.ts의
// BUILDING_SIZE_TIER와 반드시 같은 값이어야 한다(이 파일은 src/를
// import하지 않는 기존 관례상 값을 그대로 복제). 서버는 이 값으로
// "요청한 부지가 다른 캐릭터의 건물과 겹치는지"만 검증하고, 실제
// 소형 부지 좌표·그룹 구조는 모른다 — 그래서 겹침 검사는 "같은
// anchor plotId를 공유하는 경우"만 정확히 잡아내고, 서로 다른
// anchor에서 시작한 건물끼리 칸이 겹치는 경우(그룹 안쪽 어딘가)는
// 클라이언트의 부지 그룹 계산에 맡긴다(아래 handleCompleteBuilding
// 주석 참고).
const BUILDING_SIZE_TIER: Record<(typeof BUILDING_TYPES)[number], number> = {
  store: 1,
  restaurant: 1,
  pharmacy: 1,
  home: 1,
  other: 1,
  office: 2,
  religious: 2,
  school: 3,
  hospital: 3,
  factory: 3,
  public_institution: 3,
  transit: 4,
}

// anchor plotId("plot-3" 또는 "plot-3-7")와 칸 수(span)로부터, 그
// 건물이 차지하는 소형 부지 id 전부를 계산한다 — 그룹의 첫 번째
// 칸(sub-index 0)은 접미사 없이 "plot-N" 그대로, 나머지는
// "plot-N-M"(M=2..10) 형태라는 townRegions.ts의 고정 규칙에만
// 의존하므로, 서버가 실제 좌표를 몰라도 칸 집합을 복원할 수 있다.
function plotSpanIdsFromAnchor(anchorPlotId: string, span: number): string[] {
  const match = /^(plot-\d+)-(\d+)$/.exec(anchorPlotId)
  const groupId = match ? match[1] : anchorPlotId
  const anchorIndex = match ? Number(match[2]) - 1 : 0
  const ids: string[] = []
  for (let i = anchorIndex; i < anchorIndex + span && i < 10; i++) {
    ids.push(i === 0 ? groupId : `${groupId}-${i + 1}`)
  }
  return ids
}

// 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현, 1단계 →
// 2.5D 우리동네 지도 및 건물 건설·캐릭터 입장 기능 완성, 2단계): 위치
// 선정 → 건물 유형·이름 입력 → 건설 애니메이션을 끝낸 뒤 한 번만
// 호출된다 — 멱등이라 building_built_at이 이미 있으면 그대로 두고
// (덮어써서 "다시 짓는" 시나리오를 만들지 않는다) 현재 상태만
// 돌려준다. address는 매번 갱신할 수 있게 둔다(온보딩에서 비워뒀다가
// 여기서 처음 채우는 흐름과, 나중에 "다른 위치 보기"로 바꾸는 흐름
// 둘 다 같은 액션 하나로 충분) — 반면 buildingType/buildingName/
// plotId는 건물 자체를 가리키므로 address와 달리 "최초 1회만" 저장
// 한다(COALESCE(기존값, 새값) — building_built_at과 같은 멱등 패턴).
// "이미 건물이 있는 부지에 중복 건설 금지"는 부지 배치 자체가 클라
// 이언트 쪽 고정 상수(캐릭터마다 독립된 1인용 마을이라 서버가 부지
// 점유 여부를 따로 검증할 공유 상태가 없다)라, 서버는 보낸 plotId를
// 그대로 신뢰해 저장만 한다.
async function handleCompleteBuilding(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, address, buildingType, buildingName, plotId, regionId } = (req.body ?? {}) as {
    companionType?: unknown
    address?: unknown
    buildingType?: unknown
    buildingName?: unknown
    plotId?: unknown
    regionId?: unknown
  }

  if (address !== undefined && typeof address !== 'string') {
    res.status(400).json({ error: '올바르지 않은 주소예요.' })
    return
  }
  if (buildingType !== undefined && (typeof buildingType !== 'string' || !(BUILDING_TYPES as readonly string[]).includes(buildingType))) {
    res.status(400).json({ error: '올바르지 않은 건물 유형이에요.' })
    return
  }
  if (buildingName !== undefined && (typeof buildingName !== 'string' || !buildingName.trim() || buildingName.trim().length > MAX_BUILDING_NAME_LENGTH)) {
    res.status(400).json({ error: `건물 이름을 ${MAX_BUILDING_NAME_LENGTH}자 이내로 입력해주세요.` })
    return
  }
  if (plotId !== undefined && (typeof plotId !== 'string' || !plotId.trim() || plotId.trim().length > MAX_PLOT_ID_LENGTH)) {
    res.status(400).json({ error: '올바르지 않은 부지예요.' })
    return
  }
  if (regionId !== undefined && (typeof regionId !== 'string' || !regionId.trim() || regionId.trim().length > MAX_REGION_ID_LENGTH)) {
    res.status(400).json({ error: '올바르지 않은 지역이에요.' })
    return
  }
  const normalizedAddress = typeof address === 'string' ? address.trim().slice(0, 200) : undefined
  const normalizedBuildingType = typeof buildingType === 'string' ? buildingType : undefined
  const normalizedBuildingName = typeof buildingName === 'string' ? buildingName.trim() : undefined
  const normalizedPlotId = typeof plotId === 'string' ? plotId.trim() : undefined
  const normalizedRegionId = typeof regionId === 'string' ? regionId.trim() : undefined

  try {
    await ensureCharacterTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    // 지시서(가상 마을 건설 부지 확장 → 건물 종류별 크기 차등 적용):
    // 같은 사용자의 누리·두리가 같은 소형 부지에 동시에 건설하지
    // 않도록 서버에서도 검증한다 — 아직 이 캐릭터 자신의 건물이
    // 없을 때(최초 건설 시도)만 검사한다. 이미 건물이 있으면
    // (character.building_built_at) 아래 UPDATE가 어차피 COALESCE라
    // plotId를 바꾸지 않으므로 검사가 필요 없다. 큰 건물(지하철역 등)은
    // 소형 부지 여러 칸을 차지하므로, 정확히 같은 plotId가 아니어도
    // 차지하는 칸이 겹치면 막아야 한다 — plotId 문자열 패턴
    // ("plot-N" 또는 "plot-N-M")만으로 그룹·순서를 복원해 칸 집합을
    // 계산한다(townRegions.ts의 SUBPLOT_OFFSETS와 같은 순서 규칙).
    // (지시서 8번과 달리, 캐릭터마다 독립된 1인용 마을이라 다른
    // 사용자의 건물과는 애초에 부지를 공유하지 않는다 — 회원 간
    // 마을 공유는 이번 작업 범위 밖이다.)
    if (!character.building_built_at && normalizedPlotId && normalizedRegionId) {
      const requestedSpan = plotSpanIdsFromAnchor(normalizedPlotId, normalizedBuildingType ? BUILDING_SIZE_TIER[normalizedBuildingType as (typeof BUILDING_TYPES)[number]] : 1)
      const siblings = await sql<{ id: number; building_plot_id: string | null; building_type: string | null }>`
        SELECT id, building_plot_id, building_type FROM characters
        WHERE user_id = ${userId} AND id != ${character.id}
          AND building_region_id = ${normalizedRegionId} AND building_plot_id IS NOT NULL
      `
      const conflict = siblings.rows.some((row) => {
        const siblingSpan = plotSpanIdsFromAnchor(row.building_plot_id as string, BUILDING_SIZE_TIER[(row.building_type ?? 'other') as (typeof BUILDING_TYPES)[number]] ?? 1)
        return siblingSpan.some((id) => requestedSpan.includes(id))
      })
      if (conflict) {
        res.status(409).json({ error: '이미 다른 캐릭터가 건설한 부지와 겹쳐요. 다른 부지를 선택해주세요.' })
        return
      }
    }

    const updated = await sql<CharacterRow>`
      UPDATE characters
      SET address = COALESCE(${normalizedAddress ?? null}, address),
          building_built_at = COALESCE(building_built_at, NOW()),
          building_type = COALESCE(building_type, ${normalizedBuildingType ?? null}),
          building_name = COALESCE(building_name, ${normalizedBuildingName ?? null}),
          building_plot_id = COALESCE(building_plot_id, ${normalizedPlotId ?? null}),
          building_region_id = COALESCE(building_region_id, ${normalizedRegionId ?? null})
      WHERE id = ${character.id} AND user_id = ${userId}
      RETURNING id, user_id, companion_type, stage, profession, custom_profession_label, level, exp, mission_unlocked_tier, focus_percent, final_exam_attempts, final_exam_passed, active_final_exam_token, reset_at, address, building_built_at, building_type, building_name, building_plot_id, building_region_id, workplace_label, created_at
    `
    const row = updated.rows[0]
    if (!row) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }

    res.status(200).json({ character: toCharacterJson(row) })
  } catch (err) {
    console.error('[api/character] unexpected error on complete-building', err)
    res.status(500).json({ error: '건물을 짓는 중 오류가 발생했어요.' })
  }
}

// PR #45 checkpoint 4: returns every question for the character's
// profession (3~5문항, no answers) plus whether this character has
// already passed this profession's exam before (so the UI can show that
// without a separate history endpoint).
async function handleGetExam(req: VercelRequest, res: VercelResponse, userId: number) {
  const companionType = req.query.companionType

  try {
    await ensureCharacterTables()
    await ensureGrowthTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }
    if (!isExamSupportedProfession(character.profession)) {
      res.status(400).json({ error: EXAM_NOT_SUPPORTED_MESSAGE })
      return
    }

    const questions = getQuestionsForProfession(character.profession)
    const alreadyPassed = await sql<{ character_id: number }>`
      SELECT character_id FROM character_exam_firsts
      WHERE character_id = ${character.id} AND profession = ${character.profession}
    `

    res.status(200).json({
      questions: questions.map((q) => ({ id: q.id, text: q.text, choices: q.choices })),
      alreadyPassed: alreadyPassed.rows.length > 0,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on exam', err)
    res.status(500).json({ error: '시험 문제를 불러오는 중 오류가 발생했어요.' })
  }
}

// PR #45 checkpoint 4: grades the full exam server-side. Requires an
// answer for *every* question in the character's profession bank (no
// partial submissions) — score = fraction correct, passed if it meets
// EXAM_PASS_THRESHOLD. +50XP only on this character's *first* pass of
// this profession's exam, guarded the same atomic way as quizzes
// (character_exam_firsts' PRIMARY KEY + ON CONFLICT DO NOTHING) — retries,
// refreshes, or repeated submissions after already passing can never grant
// it again (요청 조건 3).
async function handleSubmitExam(req: VercelRequest, res: VercelResponse, userId: number) {
  const { companionType, answers } = (req.body ?? {}) as {
    companionType?: unknown
    answers?: unknown
  }

  if (!Array.isArray(answers)) {
    res.status(400).json({ error: '답안을 제출해주세요.' })
    return
  }

  try {
    await ensureCharacterTables()
    await ensureGrowthTables()

    const character = await findOwnCharacter(userId, companionType)
    if (!character) {
      res.status(404).json({ error: '캐릭터를 찾을 수 없어요.' })
      return
    }
    if (!character.profession) {
      res.status(400).json({ error: '먼저 직업을 선택해주세요.' })
      return
    }
    if (!isExamSupportedProfession(character.profession)) {
      res.status(400).json({ error: EXAM_NOT_SUPPORTED_MESSAGE })
      return
    }

    const questions = getQuestionsForProfession(character.profession)
    const answerMap = new Map<string, number>()
    for (const a of answers) {
      if (
        a &&
        typeof a === 'object' &&
        typeof (a as { questionId?: unknown }).questionId === 'string' &&
        typeof (a as { answerIndex?: unknown }).answerIndex === 'number'
      ) {
        answerMap.set((a as { questionId: string }).questionId, (a as { answerIndex: number }).answerIndex)
      }
    }
    const allAnswered = questions.every((q) => answerMap.has(q.id))
    if (!allAnswered || answerMap.size !== questions.length) {
      res.status(400).json({ error: '모든 문항에 답해주세요.' })
      return
    }

    const results = questions.map((q) => ({ questionId: q.id, correct: answerMap.get(q.id) === q.correctIndex }))
    const score = results.filter((r) => r.correct).length
    const total = questions.length
    const passed = score / total >= EXAM_PASS_THRESHOLD

    let expAwarded = 0
    if (passed) {
      const firstTime = await sql<{ character_id: number }>`
        INSERT INTO character_exam_firsts (character_id, profession)
        VALUES (${character.id}, ${character.profession})
        ON CONFLICT DO NOTHING
        RETURNING character_id
      `
      if (firstTime.rows[0]) {
        expAwarded = EXAM_PASS_EXP
      }
    }

    const expResult =
      expAwarded > 0
        ? await applyExpGain(userId, character.id, character.level, expAwarded)
        : { exp: character.exp, oldLevel: character.level, newLevel: character.level, leveledUp: false }

    await sql`
      INSERT INTO character_exam_attempts (user_id, character_id, kind, profession, question_id, score, passed, exp_awarded)
      VALUES (${userId}, ${character.id}, 'exam', ${character.profession}, ${null}, ${score}, ${passed}, ${expAwarded})
    `

    // PR #63: 시험 XP도 퀴즈와 같은 이유로 진화 판정을 공유한다.
    const evolveResult = await maybeEvolveAgeTier(userId, character.id, expResult.newLevel, character.mission_unlocked_tier, character.final_exam_passed, character.reset_at)

    const message = buildExamResultMessage(passed, score, total, expAwarded, expResult.leveledUp, expResult.newLevel, evolveResult.newAgeTierStageLabel)

    res.status(200).json({
      passed,
      score,
      total,
      results,
      expAwarded,
      exp: expResult.exp,
      level: expResult.newLevel,
      leveledUp: expResult.leveledUp,
      message,
      evolved: evolveResult.evolved,
      newAgeTier: evolveResult.newAgeTier,
      newAgeTierLabel: evolveResult.newAgeTierLabel,
    })
  } catch (err) {
    console.error('[api/character] unexpected error on exam-submit', err)
    res.status(500).json({ error: '시험 채점 중 오류가 발생했어요.' })
  }
}

// ============================================================
// 지시서(실제 업무·연구·비법·노하우 기록 시스템) — "지식 기록장"
//
// 위의 모든 핸들러와 달리 characters/companionType과 전혀 무관하다 —
// userId만으로 유저 본인의 개인 기록을 읽고 쓴다. Vercel Hobby 플랜의
// 12개 서버리스 함수 한도(이 파일 처음 부분의 "merge instead of add"
// 설명 참고) 때문에 새 함수 파일을 못 만들어 여기 이어붙였을 뿐이다.
// ============================================================

// src/data/personalKnowledgeLog.ts의 프런트엔드 사본과 반드시 같은 값이어야
// 한다(이 저장소의 기존 api//src 중복 패턴, characterAge.ts와 동일).
const KNOWLEDGE_LOG_CATEGORIES = new Set(['work_log', 'research_note', 'success_case', 'failure_case', 'tip'])
const KNOWLEDGE_LOG_VISIBILITIES = new Set(['private', 'partial', 'public'])
const KNOWLEDGE_LOG_ATTACHMENT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
])
const MAX_KNOWLEDGE_LOG_ATTACHMENTS = 5
const MAX_KNOWLEDGE_LOG_BUSINESS_NAME_LENGTH = 100
const MAX_KNOWLEDGE_LOG_TAGS_LENGTH = 200
const MAX_KNOWLEDGE_LOG_CONTENT_LENGTH = 5000
// YYYY-MM-DD만 허용 — Postgres DATE 컬럼에 그대로 바인딩한다. 모양만
// 보는 정규식(자릿수만 확인)으로는 "2026-13-99"처럼 달력에 없는 날짜도
// 통과시켜 저장 시점에 Postgres 에러(500)로서야 드러나므로, 실제
// 연/월/일 범위와 Date로 되돌렸을 때 입력과 정확히 일치하는지까지
// (2월 30일처럼 JS의 날짜 롤오버를 역으로 이용해) 확인한다.
const ENTRY_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
function isValidEntryDate(value: string): boolean {
  const match = ENTRY_DATE_PATTERN.exec(value)
  if (!match) return false
  const [, yearStr, monthStr, dayStr] = match
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

interface IncomingKnowledgeLogAttachment {
  url: string
  mimeType: string
  name: string | null
}

// api/conversations/[id].ts의 isTrustedBlobUrl과 같은 이유(SSRF 방지) —
// 이 핸들러는 첨부 바이트를 직접 fetch하지는 않지만, DB에 저장하는
// url이 우리 Blob 스토어가 아니면 다른 사람이 아무 외부 URL이나 "첨부"
// 로 등록해 지식 기록장을 임의 링크 저장소처럼 악용할 수 있다.
function isTrustedBlobUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && hostname.endsWith('.public.blob.vercel-storage.com')
  } catch {
    return false
  }
}

function parseIncomingKnowledgeLogAttachments(raw: unknown): IncomingKnowledgeLogAttachment[] | null {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > MAX_KNOWLEDGE_LOG_ATTACHMENTS) return null

  const attachments: IncomingKnowledgeLogAttachment[] = []
  for (const item of raw) {
    const a = item as Partial<IncomingKnowledgeLogAttachment>
    if (
      typeof a.url !== 'string' ||
      typeof a.mimeType !== 'string' ||
      !KNOWLEDGE_LOG_ATTACHMENT_MIME_TYPES.has(a.mimeType) ||
      !isTrustedBlobUrl(a.url)
    ) {
      return null
    }
    attachments.push({ url: a.url, mimeType: a.mimeType, name: typeof a.name === 'string' ? a.name : null })
  }
  return attachments
}

function toKnowledgeLogJson(row: PersonalKnowledgeLogRow, attachments: PersonalKnowledgeLogAttachmentRow[]) {
  return {
    id: row.id,
    entryDate: row.entry_date,
    businessName: row.business_name,
    category: row.category,
    tags: row.tags,
    content: row.content,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    attachments: attachments.map((a) => ({ url: a.url, mimeType: a.mime_type, name: a.name })),
  }
}

// 목록 조회 — 최신순. 삭제 전까지는 몇 번을 조회해도 데이터가 바뀌지
// 않는 순수 읽기다(peekTeachUsage 등과 같은 원칙).
async function handleListKnowledgeLog(req: VercelRequest, res: VercelResponse, userId: number) {
  try {
    await ensurePersonalKnowledgeLogTables()

    // @vercel/postgres의 sql 태그는 배열 파라미터를 못 받으므로(위
    // api/conversations/[id].ts의 같은 주석 참고) "로그 목록 먼저 →
    // 그 id들로 ANY($1) 조회" 두 단계가 아니라, user_id 하나로 거르는
    // LEFT JOIN 한 번으로 (로그, 첨부) 쌍을 전부 받아온다(첨부가 없는
    // 로그는 첨부 컬럼이 전부 null인 행 하나로 온다).
    const rows = await sql<{
      log_id: number
      entry_date: string
      business_name: string | null
      category: PersonalKnowledgeLogRow['category']
      tags: string | null
      content: string
      visibility: PersonalKnowledgeLogRow['visibility']
      created_at: string
      updated_at: string
      attachment_url: string | null
      attachment_mime_type: string | null
      attachment_name: string | null
    }>`
      SELECT l.id AS log_id, l.entry_date, l.business_name, l.category, l.tags, l.content, l.visibility,
        l.created_at, l.updated_at,
        a.url AS attachment_url, a.mime_type AS attachment_mime_type, a.name AS attachment_name
      FROM personal_knowledge_logs l
      LEFT JOIN personal_knowledge_log_attachments a ON a.log_id = l.id
      WHERE l.user_id = ${userId}
      ORDER BY l.entry_date DESC, l.created_at DESC, l.id DESC, a.position ASC
    `

    interface BuiltEntry {
      id: number
      entryDate: string
      businessName: string | null
      category: PersonalKnowledgeLogRow['category']
      tags: string | null
      content: string
      visibility: PersonalKnowledgeLogRow['visibility']
      createdAt: string
      updatedAt: string
      attachments: { url: string; mimeType: string | null; name: string | null }[]
    }
    const entriesById = new Map<number, BuiltEntry>()
    const orderedIds: number[] = []
    for (const row of rows.rows) {
      let entry = entriesById.get(row.log_id)
      if (!entry) {
        entry = {
          id: row.log_id,
          entryDate: row.entry_date,
          businessName: row.business_name,
          category: row.category,
          tags: row.tags,
          content: row.content,
          visibility: row.visibility,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          attachments: [],
        }
        entriesById.set(row.log_id, entry)
        orderedIds.push(row.log_id)
      }
      if (row.attachment_url) {
        entry.attachments.push({ url: row.attachment_url, mimeType: row.attachment_mime_type, name: row.attachment_name })
      }
    }

    res.status(200).json({ entries: orderedIds.map((id) => entriesById.get(id)) })
  } catch (err) {
    console.error('[api/character] unexpected error on knowledge-log', err)
    res.status(500).json({ error: '지식 기록을 불러오는 중 오류가 발생했어요.' })
  }
}

// 등록/수정 — body에 id가 있으면(그리고 그 id가 실제로 이 유저 소유면)
// UPDATE, 없으면 INSERT. 첨부는 매번 통째로 다시 쓴다(UPDATE 시 기존
// 행을 지우고 새로 넣는다) — 순서 변경·삭제까지 한 번에 반영되는 가장
// 단순한 방법이고, 어차피 한 번에 최대 5개뿐이라 비용도 작다.
async function handleSaveKnowledgeLog(req: VercelRequest, res: VercelResponse, userId: number) {
  const { id, entryDate, businessName, category, tags, content, visibility, attachments } = (req.body ?? {}) as {
    id?: unknown
    entryDate?: unknown
    businessName?: unknown
    category?: unknown
    tags?: unknown
    content?: unknown
    visibility?: unknown
    attachments?: unknown
  }

  if (typeof entryDate !== 'string' || !isValidEntryDate(entryDate)) {
    res.status(400).json({ error: '날짜를 올바르게 입력해주세요.' })
    return
  }
  if (typeof category !== 'string' || !KNOWLEDGE_LOG_CATEGORIES.has(category)) {
    res.status(400).json({ error: '주제(카테고리)를 선택해주세요.' })
    return
  }
  if (typeof content !== 'string' || !content.trim() || content.trim().length > MAX_KNOWLEDGE_LOG_CONTENT_LENGTH) {
    res.status(400).json({ error: `내용을 ${MAX_KNOWLEDGE_LOG_CONTENT_LENGTH}자 이내로 입력해주세요.` })
    return
  }
  if (businessName !== undefined && businessName !== null) {
    if (typeof businessName !== 'string' || businessName.length > MAX_KNOWLEDGE_LOG_BUSINESS_NAME_LENGTH) {
      res.status(400).json({ error: `직장/상호명은 ${MAX_KNOWLEDGE_LOG_BUSINESS_NAME_LENGTH}자 이내로 입력해주세요.` })
      return
    }
  }
  if (tags !== undefined && tags !== null) {
    if (typeof tags !== 'string' || tags.length > MAX_KNOWLEDGE_LOG_TAGS_LENGTH) {
      res.status(400).json({ error: `태그는 ${MAX_KNOWLEDGE_LOG_TAGS_LENGTH}자 이내로 입력해주세요.` })
      return
    }
  }
  const resolvedVisibility = typeof visibility === 'string' && KNOWLEDGE_LOG_VISIBILITIES.has(visibility) ? visibility : 'private'
  const parsedAttachments = parseIncomingKnowledgeLogAttachments(attachments)
  if (parsedAttachments === null) {
    res.status(400).json({ error: `첨부 파일은 최대 ${MAX_KNOWLEDGE_LOG_ATTACHMENTS}개까지, 허용된 사진·동영상 형식만 가능해요.` })
    return
  }

  try {
    await ensurePersonalKnowledgeLogTables()

    const resolvedBusinessName = typeof businessName === 'string' && businessName.trim() ? businessName.trim() : null
    const resolvedTags = typeof tags === 'string' && tags.trim() ? tags.trim() : null

    let logId: number
    if (typeof id === 'number') {
      // 소유자 확인을 UPDATE 쿼리 자체의 WHERE 조건으로 걸어, 남의
      // 기록을 id만 바꿔 보내는 시도를 막는다(건물 등록 PR의 owner_user_id
      // 패턴과 동일).
      const updated = await sql<{ id: number }>`
        UPDATE personal_knowledge_logs
        SET entry_date = ${entryDate}, business_name = ${resolvedBusinessName}, category = ${category},
            tags = ${resolvedTags}, content = ${content.trim()}, visibility = ${resolvedVisibility}, updated_at = now()
        WHERE id = ${id} AND user_id = ${userId}
        RETURNING id
      `
      if (!updated.rows[0]) {
        res.status(404).json({ error: '지식 기록을 찾을 수 없어요.' })
        return
      }
      logId = updated.rows[0].id
      await sql`DELETE FROM personal_knowledge_log_attachments WHERE log_id = ${logId}`
    } else {
      const inserted = await sql<{ id: number }>`
        INSERT INTO personal_knowledge_logs (user_id, entry_date, business_name, category, tags, content, visibility)
        VALUES (${userId}, ${entryDate}, ${resolvedBusinessName}, ${category}, ${resolvedTags}, ${content.trim()}, ${resolvedVisibility})
        RETURNING id
      `
      logId = inserted.rows[0].id
    }

    for (let i = 0; i < parsedAttachments.length; i++) {
      const a = parsedAttachments[i]
      await sql`
        INSERT INTO personal_knowledge_log_attachments (log_id, position, url, mime_type, name)
        VALUES (${logId}, ${i}, ${a.url}, ${a.mimeType}, ${a.name})
      `
    }

    const savedResult = await sql<PersonalKnowledgeLogRow>`
      SELECT id, user_id, entry_date, business_name, category, tags, content, visibility, created_at, updated_at
      FROM personal_knowledge_logs
      WHERE id = ${logId}
    `
    const attachmentsResult = await sql<PersonalKnowledgeLogAttachmentRow>`
      SELECT id, log_id, position, url, mime_type, name, created_at
      FROM personal_knowledge_log_attachments
      WHERE log_id = ${logId}
      ORDER BY position
    `

    res.status(200).json({ entry: toKnowledgeLogJson(savedResult.rows[0], attachmentsResult.rows) })
  } catch (err) {
    console.error('[api/character] unexpected error on knowledge-log-save', err)
    res.status(500).json({ error: '지식 기록을 저장하는 중 오류가 발생했어요.' })
  }
}

// 삭제 — ON DELETE CASCADE로 첨부 행도 함께 지워진다. 소유자 확인을
// DELETE 쿼리 자체의 WHERE 조건으로 건다(위 저장 핸들러와 같은 원칙).
async function handleDeleteKnowledgeLog(req: VercelRequest, res: VercelResponse, userId: number) {
  const { id } = (req.body ?? {}) as { id?: unknown }
  if (typeof id !== 'number') {
    res.status(400).json({ error: '삭제할 기록을 찾을 수 없어요.' })
    return
  }

  try {
    await ensurePersonalKnowledgeLogTables()

    const deleted = await sql<{ id: number }>`
      DELETE FROM personal_knowledge_logs WHERE id = ${id} AND user_id = ${userId} RETURNING id
    `
    if (!deleted.rows[0]) {
      res.status(404).json({ error: '지식 기록을 찾을 수 없어요.' })
      return
    }
    res.status(200).json({ ok: true })
  } catch (err) {
    console.error('[api/character] unexpected error on knowledge-log-delete', err)
    res.status(500).json({ error: '지식 기록을 삭제하는 중 오류가 발생했어요.' })
  }
}
