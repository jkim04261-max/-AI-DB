import { useEffect, useRef, useState } from 'react'
import { useGrowth, type CompanionType, type FinalExamQuestion } from '../../context/GrowthContext'
import type { MissionProgress } from '../../data/characterMissions'
import { FINAL_EXAM_PASS_SCORE, type AgeTier } from '../../data/characterAge'
import BottomSheet from './BottomSheet'
import EvolutionConfirmCard from './EvolutionConfirmCard'

const COMPANION_LABEL: Record<CompanionType, string> = { nuri: '누리', duri: '두리' }

// 지시서(8세 학습 총 8문제 제한 및 10대 강제 레벨업 로직 수정): 8~9세
// 8문제(직접입력3+객관식2+카드맞추기1+순서맞추기1+분류하기1)를 모두
// 마치면 뜨는
// "종합 최종 시험" 전용 모달. 지시서(종합 최종 시험 확대 및 명장 AI
// 희소성 강화 — 3번): 합격 기준은 "실제 정답률 90% 이상"(부분 점수
// 허용)이고, 1차 불합격은 틀린 문제만 다시 묻는 재시험으로 이어진다 —
// 이 재시험은 서버가 submitFinalExam 실패 응답에 실어 보낸
// retakeExamToken/wrongQuestions를 그대로 다시 questions/examToken
// 자리에 채워서 같은 "문제 받기 → 답 고르기 → 제출" 화면을 재사용한다
// (별도 GET 호출 없음). 2차 불합격이면 해당 연령 다시 키우기/패스권
// 구매 선택지를 보여준다.
//
// 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 제한 시간은
// 더 이상 고정 5분이 아니라, 서버가 발급 시점에 한 번만 정해 토큰에
// 서명해 넣는 절대 마감 시각(examDeadlineAt, ms epoch)이다 — 이
// 컴포넌트는 그 값과 자기 시계(Date.now())를 매초 비교해 남은 시간을
// "다시 계산"할 뿐, 별도의 카운트다운 상태를 직접 줄여나가지 않는다.
// 그래서 새로고침·화면 이탈(탭 백그라운드로 setTimeout이 지연돼도
// 다음 틱에 실제 경과 시간만큼 한꺼번에 반영됨)·모달을 닫았다 다시
// 여는 것(다시 마운트돼도 getFinalExam이 서버에 남아 있는 같은
// 토큰·같은 마감 시각을 그대로 돌려준다) 중 어느 것으로도 타이머가
// 다시 늘어나지 않는다.
function secondsUntil(deadlineAt: number): number {
  return Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000))
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function FinalExamModal({
  companionType,
  onClose,
  onPassed,
  onEvolutionConfirmed,
  onOpenPassMarket,
  onReset,
}: {
  companionType: CompanionType
  onClose: () => void
  // 합격했을 때(진화 여부와 무관) — 호출부(InteractionPanel)가
  // missionProgress를 다시 반영할 수 있게 한다. master_50s(60대 최종
  // 시험)만 이 시점에 이미 진화(사실상 "마스터 인증")까지 끝나 있다.
  onPassed: (missionProgress: MissionProgress | null) => void
  // 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 사용자가
  // "✨ 다음 성장 단계로 이동하기"를 눌러 실제로 DB 진화가 끝났을 때만
  // 호출된다 — 호출부(InteractionPanel→GrowPage)가 가르치기 패널을
  // 포함한 모든 모달을 닫고 메인 화면으로 돌아가 황금빛 성장 연출을
  // 보여줄 수 있게 한다.
  onEvolutionConfirmed: (newAgeTierStageLabel: string | null) => void
  // "마켓에서 패스권 구매" 선택 — 이 모달을 닫고 기존 "한도 소진" 구매
  // 유도 버튼과 같은 만능마켓 진입점을 그대로 연다(GrowPage의
  // onBuyMoreUses, 학습·교육관 카테고리에 패스권이 있다).
  onOpenPassMarket: () => void
  // 지시서(/grow 화면 최신 반영 및 리셋(#151) 동작 점검): "처음부터
  // 다시 키우기"가 성공했을 때 — 호출부(InteractionPanel)가 자기
  // 안에서 패널이 열릴 때 딱 한 번만 불러오고 캐시해 둔 missionProgress/
  // 학습 기록 목록을 다시 불러오게 한다(서버는 이미 reset_at 기준으로
  // 정확히 계산하지만, 화면이 다시 요청하지 않으면 리셋 전 값이 그대로
  // 남아 보인다).
  onReset: () => void
}) {
  const { getFinalExam, submitFinalExam, confirmEvolution, resetCharacterProgress } = useGrowth()

  const [questions, setQuestions] = useState<FinalExamQuestion[] | null>(null)
  const [examToken, setExamToken] = useState<string | null>(null)
  const [answers, setAnswers] = useState<(number | null)[]>([])
  const [passScore, setPassScore] = useState(FINAL_EXAM_PASS_SCORE)
  // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 서버가 내려준
  // 절대 마감 시각 — 이 값 자체는 새 시험을 받을 때만 바뀐다(재진입·
  // 새로고침으로는 서버가 같은 값을 다시 돌려주므로 안 바뀐다).
  const [examDeadlineAt, setExamDeadlineAt] = useState<number | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [result, setResult] = useState<{
    passed: boolean
    score: number
    attemptNumber: number
    blocked: boolean
    message: string
    retakeExamToken: string | null
    retakeExamDeadlineAt: number | null
    wrongQuestions: { id: string; text: string; choices: string[]; correctAnswer: string; explanation: string }[]
    isMasterExam: boolean
    requiresConfirmation: boolean
    fromAgeTier: AgeTier
    toAgeTier: AgeTier | null
  } | null>(null)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)
  // 지시서(성장 중 중복 클릭 방지): confirmEvolution을 부르는 동안
  // "다음 성장 단계로 이동하기"를 다시 누르지 못하게 한다 — 실제 상태는
  // EvolutionConfirmCard 쪽에서 confirming으로도 막지만, 네트워크 왕복
  // 중 onEvolutionConfirmed가 중복 호출되는 것까지 막으려면 여기서도
  // 한 번 더 막아야 한다.
  const evolvingRef = useRef(false)

  // 제출(자동 제출 포함)이 두 번 일어나지 않도록, 그리고 타이머 effect가
  // 매번 최신 답안을 읽을 수 있도록 ref로도 들고 있는다.
  const submittingRef = useRef(false)
  const answersRef = useRef<(number | null)[]>([])
  answersRef.current = answers

  const loadExam = async () => {
    setLoading(true)
    setLoadError(null)
    setResult(null)
    try {
      const data = await getFinalExam(companionType)
      setQuestions(data.questions)
      setAnswers(data.questions.map(() => null))
      setExamToken(data.examToken)
      setExamDeadlineAt(data.examDeadlineAt)
      setSecondsLeft(secondsUntil(data.examDeadlineAt))
      setPassScore(data.passScore)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '종합 최종 시험 문제를 불러오는 중 오류가 발생했어요.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadExam()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companionType])

  const handleSubmit = async (tokenOverride?: string) => {
    const token = tokenOverride ?? examToken
    if (!token || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
      // 시간이 다 돼서 자동 제출될 때는 아직 안 고른 문제가 있을 수
      // 있다 — -1(어떤 choices index와도 안 겹치는 값)로 채워 "오답"
      // 처리되게 한다.
      const finalAnswers = answersRef.current.map((a) => (a === null ? -1 : a))
      const data = await submitFinalExam(companionType, token, finalAnswers)
      setResult({
        passed: data.passed,
        score: data.score,
        attemptNumber: data.attemptNumber,
        blocked: data.blocked,
        message: data.message,
        retakeExamToken: data.retakeExamToken,
        retakeExamDeadlineAt: data.retakeExamDeadlineAt,
        wrongQuestions: data.wrongQuestions,
        isMasterExam: data.isMasterExam,
        requiresConfirmation: data.requiresConfirmation,
        fromAgeTier: data.missionProgress?.ageTier ?? 'toddler',
        toAgeTier: data.missionProgress?.nextAgeTier ?? null,
      })
      if (data.passed) onPassed(data.missionProgress)
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '채점 중 오류가 발생했어요.')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): 문제를
  // 불러온 뒤(questions가 있고)부터, 아직 결과가 없을 때만 돈다. 매초
  // "1씩 빼는" 대신 examDeadlineAt(서버가 정한 절대 마감 시각)과
  // 지금 시각의 실제 차이를 다시 계산한다 — 탭이 백그라운드에 있다가
  // 돌아와도(그 사이 setTimeout이 밀려도) 실제 경과 시간만큼 정확히
  // 반영되고, 0이 되면 지금까지 고른 답안 그대로 자동 제출한다.
  useEffect(() => {
    if (!questions || result || examDeadlineAt === null) return
    const remaining = secondsUntil(examDeadlineAt)
    setSecondsLeft(remaining)
    if (remaining <= 0) {
      void handleSubmit()
      return
    }
    const timer = setTimeout(() => setSecondsLeft(secondsUntil(examDeadlineAt)), 1000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, result, examDeadlineAt, secondsLeft])

  // 지시서: "불합격하면 틀린문제만 다시 시험" — 새 GET 없이, 방금 받은
  // retakeExamToken/wrongQuestions로 questions/examToken/answers를 그대로
  // 바꿔 끼워 같은 문제-풀이 화면을 재시험용으로 재사용한다.
  const startRetake = () => {
    if (!result?.retakeExamToken || result.retakeExamDeadlineAt === null) return
    const retakeQuestions = result.wrongQuestions.map((w) => ({ id: w.id, text: w.text, choices: w.choices }))
    setQuestions(retakeQuestions)
    setAnswers(retakeQuestions.map(() => null))
    setExamToken(result.retakeExamToken)
    setExamDeadlineAt(result.retakeExamDeadlineAt)
    setSecondsLeft(secondsUntil(result.retakeExamDeadlineAt))
    setResult(null)
  }

  const handleResetProgress = async () => {
    if (resetting) return
    setResetting(true)
    setResetError(null)
    try {
      await resetCharacterProgress(companionType)
      onReset()
      onClose()
    } catch (err) {
      setResetError(err instanceof Error ? err.message : '초기화하는 중 오류가 발생했어요.')
    } finally {
      setResetting(false)
    }
  }

  const allAnswered = answers.length > 0 && answers.every((a) => a !== null)

  const handleConfirmEvolution = async () => {
    if (evolvingRef.current) return
    evolvingRef.current = true
    try {
      const data = await confirmEvolution(companionType)
      onEvolutionConfirmed(data.newAgeTierStageLabel)
    } finally {
      evolvingRef.current = false
    }
  }

  return (
    <BottomSheet title="📝 종합 최종 시험" onClose={onClose} variant="mission">
      {loading && <p className="text-base font-semibold text-cyan-200/60">시험 문제를 불러오는 중...</p>}

      {!loading && (loadError || !questions) && (
        <div className="flex flex-col gap-2">
          <p className="text-base font-bold text-rose-300">{loadError ?? '문제를 불러오지 못했어요.'}</p>
          <button
            type="button"
            onClick={() => void loadExam()}
            className="self-start rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-bold text-slate-200 hover:bg-slate-700"
          >
            다시 시도
          </button>
        </div>
      )}

      {!loading && questions && !result && (
        <div className="flex flex-col gap-4" data-testid="final-exam-step">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-400/5 p-3">
            <p className="text-sm font-semibold text-cyan-200/80">
              {questions.length}문제 중 {passScore}점 이상 맞혀야 합격이에요(100점 만점).
            </p>
            <p
              data-testid="final-exam-timer"
              // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화):
              // 평소엔 cyan, 30초 이하부터는 노란색 경고, 10초 이하부터는
              // 빨간색 점멸(animate-pulse)로 긴장감을 더한다.
              className={`text-lg font-extrabold ${
                secondsLeft <= 10 ? 'animate-pulse text-rose-400' : secondsLeft <= 30 ? 'text-amber-300' : 'text-cyan-200'
              }`}
            >
              ⏱️ {formatTime(secondsLeft)}
            </p>
          </div>

          {questions.map((q, qIdx) => (
            <div key={q.id} data-testid={`final-exam-question-${qIdx}`} className="flex flex-col gap-2">
              <p className="text-base font-bold text-slate-100">
                {qIdx + 1}. {q.text}
              </p>
              <div className={`grid gap-1.5 ${q.choices.length >= 10 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                {q.choices.map((choice, cIdx) => (
                  <button
                    key={cIdx}
                    type="button"
                    data-testid={`final-exam-choice-${qIdx}-${cIdx}`}
                    onClick={() => setAnswers((prev) => prev.map((a, i) => (i === qIdx ? cIdx : a)))}
                    className={`rounded-xl border px-3 py-2 text-left text-sm font-semibold ${
                      answers[qIdx] === cIdx ? 'border-cyan-400 bg-cyan-400/20 text-cyan-100' : 'border-slate-600 bg-slate-900/50 text-slate-200'
                    }`}
                  >
                    {choice}
                  </button>
                ))}
              </div>
            </div>
          ))}

          <button
            type="button"
            data-testid="final-exam-submit-button"
            onClick={() => void handleSubmit()}
            disabled={submitting || !allAnswered}
            className="self-start rounded-xl border-2 border-emerald-300/60 bg-gradient-to-b from-emerald-400/40 to-emerald-600/30 px-5 py-3 text-base font-extrabold text-emerald-100 shadow-[0_3px_0_rgba(16,185,129,0.4)] disabled:opacity-50"
          >
            {submitting ? '채점 중...' : '제출'}
          </button>
          {submitError && <p className="text-base font-bold text-rose-300">{submitError}</p>}
        </div>
      )}

      {result && result.passed && result.requiresConfirmation && result.toAgeTier && (
        <div data-testid="final-exam-passed">
          <EvolutionConfirmCard
            companionType={companionType}
            companionName={COMPANION_LABEL[companionType]}
            fromAgeTier={result.fromAgeTier}
            toAgeTier={result.toAgeTier}
            score={result.score}
            onConfirm={handleConfirmEvolution}
            onLater={onClose}
          />
        </div>
      )}

      {result && result.passed && !result.requiresConfirmation && (
        <div data-testid="final-exam-passed" className="flex flex-col gap-3 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 p-4">
          <p className="text-xl font-extrabold text-emerald-200">🎉 합격이에요!</p>
          <p className="text-base font-semibold text-emerald-100">{result.message}</p>
          <button
            type="button"
            onClick={onClose}
            className="self-start rounded-xl border-2 border-emerald-300/60 bg-emerald-400/20 px-5 py-3 text-base font-extrabold text-emerald-100 hover:bg-emerald-400/30"
          >
            확인
          </button>
        </div>
      )}

      {result && !result.passed && !result.blocked && (
        <div data-testid="final-exam-failed-retry" className="flex flex-col gap-3 rounded-2xl border border-rose-400/40 bg-rose-400/10 p-4">
          <p className="text-lg font-bold text-rose-300">{result.message}</p>
          <div className="flex flex-col gap-2">
            {result.wrongQuestions.map((w, idx) => (
              <div key={idx} data-testid={`final-exam-wrong-${idx}`} className="rounded-xl border border-rose-300/30 bg-rose-400/5 p-3">
                <p className="text-sm font-bold text-rose-100">{w.text}</p>
                <p className="text-sm font-semibold text-rose-200/80">정답: {w.correctAnswer}</p>
                <p className="text-xs font-semibold text-rose-200/60">{w.explanation}</p>
              </div>
            ))}
          </div>
          <button
            type="button"
            data-testid="final-exam-retry-button"
            onClick={startRetake}
            className="self-start rounded-xl border-2 border-rose-300/60 bg-rose-400/20 px-4 py-2 text-sm font-bold text-rose-100 hover:bg-rose-400/30"
          >
            틀린 문제만 다시 시험 보기
          </button>
        </div>
      )}

      {result && !result.passed && result.blocked && (
        <div data-testid="final-exam-blocked-choice" className="flex flex-col gap-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4">
          <p className="text-lg font-bold text-amber-200">{result.message}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              data-testid="final-exam-reset-button"
              onClick={() => void handleResetProgress()}
              disabled={resetting}
              className="flex-1 rounded-xl border-2 border-slate-500/60 bg-slate-800/60 px-4 py-3 text-sm font-bold text-slate-100 hover:bg-slate-700/60 disabled:opacity-50"
            >
              {resetting ? '초기화하는 중...' : '🔄 이 연령대 다시 키우기'}
            </button>
            <button
              type="button"
              data-testid="final-exam-buy-pass-button"
              onClick={onOpenPassMarket}
              className="flex-1 rounded-xl border-2 border-amber-300/60 bg-amber-400/20 px-4 py-3 text-sm font-bold text-amber-100 hover:bg-amber-400/30"
            >
              🎟️ 마켓에서 패스권 구매
            </button>
          </div>
          {resetError && <p className="text-sm font-bold text-rose-300">{resetError}</p>}
        </div>
      )}
    </BottomSheet>
  )
}
