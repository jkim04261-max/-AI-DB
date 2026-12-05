import { useState } from 'react'
import type { CompanionType } from '../../context/GrowthContext'
import { AGE_TIER_LABEL, type AgeTier } from '../../data/characterAge'
import { fullBodyPortraitSrc } from '../../data/characterFullBody'

// 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 종합 최종
// 시험에 합격한 직후(score가 있음) 또는 "나중에 성장하기"를 고른 뒤
// 패널을 다시 열었을 때(score 없이, 이미 저장된 합격 상태를 다시 보여줄
// 때) 모두 이 카드 하나를 재사용한다 — 실제 DB 성장은 사용자가 직접
// "다음 성장 단계로 이동하기"를 눌러야만 일어나고(onConfirm),
// "나중에 성장하기"(onLater)를 눌러도 합격 기록(final_exam_passed)은
// 서버에 그대로 남는다.
export default function EvolutionConfirmCard({
  companionType,
  companionName,
  fromAgeTier,
  toAgeTier,
  score,
  onConfirm,
  onLater,
}: {
  companionType: CompanionType
  companionName: string
  fromAgeTier: AgeTier
  toAgeTier: AgeTier
  // 방금 합격한 직후에만 전달된다 — 재방문 시(이미 합격 상태를 다시
  // 보여줄 때)는 undefined라 점수 줄이 보이지 않는다.
  score?: number
  onConfirm: () => Promise<void>
  onLater: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fromLabel = AGE_TIER_LABEL[fromAgeTier]
  const toLabel = AGE_TIER_LABEL[toAgeTier]

  const handleConfirm = async () => {
    // 지시서(성장 중 중복 클릭 방지): 버튼 자체를 비활성화해, 응답이
    // 오기 전에 두 번 눌러도 요청이 한 번만 나간다.
    if (confirming) return
    setConfirming(true)
    setError(null)
    try {
      await onConfirm()
    } catch (err) {
      setError(err instanceof Error ? err.message : '성장 처리 중 오류가 발생했어요.')
    } finally {
      setConfirming(false)
    }
  }

  return (
    <div
      data-testid="evolution-confirm-card"
      className="flex flex-col gap-3 rounded-2xl border-2 border-amber-300/50 bg-gradient-to-b from-amber-400/10 to-amber-600/5 p-4"
    >
      <p className="text-lg font-extrabold text-amber-200">🎉 축하합니다! 종합 최종 시험에 합격했습니다!</p>
      {score !== undefined && <p className="text-sm font-semibold text-amber-100/90">시험 점수: {score}점</p>}
      <p className="text-base font-bold text-amber-100">
        {companionName}가 {fromLabel}에서 {toLabel}로 성장합니다.
      </p>

      <div className="flex items-center justify-center gap-3 rounded-xl border border-amber-300/20 bg-slate-950/30 p-3 sm:gap-6">
        <div className="flex flex-col items-center gap-1">
          <img
            src={fullBodyPortraitSrc(companionType, fromAgeTier)}
            alt={`${companionName} ${fromLabel} 성장 전`}
            data-testid="evolution-before-portrait"
            className="h-28 w-24 object-contain object-bottom sm:h-36 sm:w-32"
          />
          <span className="text-xs font-semibold text-amber-200/70">{fromLabel}</span>
        </div>
        <span className="text-2xl font-extrabold text-amber-300">→</span>
        <div className="flex flex-col items-center gap-1">
          <img
            src={fullBodyPortraitSrc(companionType, toAgeTier)}
            alt={`${companionName} ${toLabel} 성장 후`}
            data-testid="evolution-after-portrait"
            className="h-28 w-24 object-contain object-bottom drop-shadow-[0_0_18px_rgba(252,211,77,0.6)] sm:h-36 sm:w-32"
          />
          <span className="text-xs font-bold text-amber-200">{toLabel}</span>
        </div>
      </div>

      <p className="text-sm font-semibold text-amber-100/90">다음 성장 단계로 넘어가시겠습니까?</p>

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          data-testid="confirm-evolution-button"
          onClick={() => void handleConfirm()}
          disabled={confirming}
          className="flex-1 rounded-xl border-2 border-emerald-300/60 bg-gradient-to-b from-emerald-400/40 to-emerald-600/30 px-5 py-3 text-base font-extrabold text-emerald-100 shadow-[0_3px_0_rgba(16,185,129,0.4)] disabled:opacity-50"
        >
          {confirming ? '성장하는 중...' : '✨ 다음 성장 단계로 이동하기'}
        </button>
        <button
          type="button"
          data-testid="later-evolution-button"
          onClick={onLater}
          disabled={confirming}
          className="flex-1 rounded-xl border-2 border-slate-500/60 bg-slate-800/60 px-4 py-3 text-sm font-bold text-slate-100 hover:bg-slate-700/60 disabled:opacity-50"
        >
          나중에 성장하기
        </button>
      </div>
      {error && <p className="text-sm font-bold text-rose-300">{error}</p>}
    </div>
  )
}
