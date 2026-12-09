import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, Check, CreditCard, Receipt, Gift, Sparkles, Mail } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useComingSoonNotice } from '../lib/comingSoon'
import ComingSoonToast from '../components/ComingSoonToast'
import {
  BILLING_PLANS,
  AI_PASS_PRODUCTS,
  ITEM_SHOP_PRODUCTS,
  GROWTH_BOOSTER_PRODUCTS,
  type StoreProduct,
} from '../data/billingPlans'

// 지시서(누리AI 결제시스템 1단계 — 마이페이지 결제관리 UI 구축): 이
// 화면 전체가 "UI 구조만" 구현하는 1단계 범위다 — 실제 PG 연동·카드
// 정보 수집·실결제·자동결제는 전혀 하지 않는다. 모든 버튼은 아직
// 없는 기능이라는 뜻의 공용 "준비 중" 토스트(useComingSoonNotice)만
// 띄우고, 가짜 결제 성공·잔액은 어디에도 표시하지 않는다(지시서 "임의의
// 결제 성공 내역이나 잔액을 실제 데이터처럼 표시하지 말 것") — 결제
// 내역·보유 이용권·성장 포인트는 전부 "아직 없음/준비 중" 빈 상태로만
// 보여준다. 로그인·대화·AI 키우기 기능과 기존 DB·인증 로직은 이 PR에서
// 전혀 건드리지 않았다.
function formatKrw(amount: number | null): string {
  if (amount === null) return '가격 미정'
  return `월 ${amount.toLocaleString('ko-KR')}원`
}

function ProductCard({
  product,
  icon,
  onBuy,
}: {
  product: StoreProduct
  icon: React.ReactNode
  onBuy: () => void
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500 dark:bg-indigo-500/10 dark:text-indigo-300">
        {icon}
      </span>
      <div>
        <p className="text-sm font-semibold text-slate-900 dark:text-white">{product.name}</p>
        <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{product.description}</p>
      </div>
      <div className="mt-auto flex items-center justify-between pt-1">
        <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          {product.priceKrw === null ? '가격 미정' : `${product.priceKrw.toLocaleString('ko-KR')}원`}
        </span>
        <button
          type="button"
          onClick={onBuy}
          className="rounded-full bg-gradient-to-r from-indigo-600 to-purple-600 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
        >
          구매하기
        </button>
      </div>
    </div>
  )
}

export default function BillingPage() {
  const { user, dailyQuestionLimit, remainingQuestions } = useAuth()
  const navigate = useNavigate()
  const { notice, showComingSoon } = useComingSoonNotice()
  const [receiptEmail, setReceiptEmail] = useState(user?.email ?? '')

  // 지시서("무료 AI 이용 10회 정책을 기준으로 구성하되 기존 정책과
  // 충돌 여부 확인"): 실제 정책(api/_lib/dailyLimit.ts 기준)을 그대로
  // 읽어온다 — 기능 플래그가 꺼져 있으면(dailyQuestionLimit이 null)
  // "제한 없음"으로, 켜져 있으면 실제 한도/잔여값을 그대로 보여줘서
  // 이 화면이 실제 정책과 다른 숫자를 지어내지 않게 한다.
  const currentPlan = BILLING_PLANS[0] // 결제 기능이 없으므로 모든 사용자는 항상 FREE

  const handleReceiptEmailSave = (e: FormEvent) => {
    e.preventDefault()
    showComingSoon()
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 lg:max-w-4xl xl:px-10">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/mypage')}
          aria-label="마이페이지로 돌아가기"
          className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <ChevronLeft size={20} />
        </button>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">결제관리</h1>
      </div>

      {/* 현재 구독 요금제 + 다음 결제 예정일 + 남은 AI 이용량 */}
      <div className="flex flex-col gap-4 rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-600 via-indigo-500 to-purple-600 p-5 text-white shadow-lg shadow-indigo-500/20">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-indigo-100">현재 구독 요금제</p>
            <p className="mt-1 text-2xl font-extrabold">{currentPlan.name}</p>
          </div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
            {currentPlan.monthlyPriceKrw === null ? '무료' : formatKrw(currentPlan.monthlyPriceKrw)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-white/10 p-3">
            <p className="text-xs text-indigo-100">다음 결제 예정일</p>
            <p className="mt-1 font-semibold">해당 없음</p>
          </div>
          <div className="rounded-xl bg-white/10 p-3">
            <p className="text-xs text-indigo-100">남은 AI 이용량</p>
            <p className="mt-1 font-semibold">
              {dailyQuestionLimit != null && remainingQuestions != null
                ? `${remainingQuestions} / ${dailyQuestionLimit}회`
                : '제한 없음'}
            </p>
          </div>
        </div>
      </div>

      {/* 보유 유료 이용권 + 보유 성장 포인트 — 둘 다 실제 데이터가 없어
          가짜 숫자를 보여주지 않고 "준비 중" 빈 상태만 표시한다. */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-400 dark:text-slate-500">보유 유료 이용권</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white">0개</p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">준비 중인 기능이에요</p>
        </div>
        <div className="flex flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-400 dark:text-slate-500">보유 성장 포인트</p>
          <p className="text-lg font-bold text-slate-900 dark:text-white">0P</p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">유료 이용권과는 별도로 운영돼요</p>
        </div>
      </div>

      {/* 요금제 비교 및 업그레이드 */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">요금제 비교 및 업그레이드</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {BILLING_PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`flex flex-col gap-3 rounded-2xl border p-4 ${
                plan.highlight
                  ? 'border-indigo-300 bg-indigo-50 ring-2 ring-indigo-200 dark:border-indigo-500 dark:bg-indigo-500/10 dark:ring-indigo-500/30'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{plan.name}</p>
                <p className="text-xs text-slate-400 dark:text-slate-500">{plan.tagline}</p>
              </div>
              <p className="text-base font-extrabold text-indigo-600 dark:text-indigo-300">
                {plan.monthlyPriceKrw === null ? '무료' : formatKrw(plan.monthlyPriceKrw)}
              </p>
              <ul className="flex flex-1 flex-col gap-1.5">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Check size={14} className="mt-0.5 shrink-0 text-indigo-500 dark:text-indigo-300" />
                    {feature}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={showComingSoon}
                disabled={plan.id === currentPlan.id}
                className={`mt-1 rounded-xl py-2 text-xs font-semibold transition disabled:cursor-default disabled:opacity-60 ${
                  plan.id === currentPlan.id
                    ? 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                    : 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white hover:opacity-90'
                }`}
              >
                {plan.id === currentPlan.id ? '이용 중인 요금제' : '이 요금제로 변경'}
              </button>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 dark:text-slate-500">
          표시된 가격은 아직 확정되지 않은 기획 가격이며, 연간 구독·할인 정책은 추후 추가될 수 있어요.
        </p>
      </div>

      {/* AI 추가 이용권 / 아이템 상점 / 성장 부스터 — 서로 다른 독립
          상품 유형이라는 지시서 요구에 따라 섹션을 분리한다. */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">AI 추가 이용권 구매</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {AI_PASS_PRODUCTS.map((p) => (
            <ProductCard key={p.id} product={p} icon={<Sparkles size={18} />} onBuy={showComingSoon} />
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">아이템 상점</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {ITEM_SHOP_PRODUCTS.map((p) => (
            <ProductCard key={p.id} product={p} icon={<Gift size={18} />} onBuy={showComingSoon} />
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">성장 부스터 구매</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {GROWTH_BOOSTER_PRODUCTS.map((p) => (
            <ProductCard key={p.id} product={p} icon={<Sparkles size={18} />} onBuy={showComingSoon} />
          ))}
        </div>
      </div>

      {/* 결제수단 관리 */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          <CreditCard size={16} />
          결제수단 관리
        </h2>
        <p className="text-sm text-slate-400 dark:text-slate-500">등록된 결제수단이 없어요.</p>
        <button
          type="button"
          onClick={showComingSoon}
          className="self-start rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          결제수단 추가
        </button>
      </div>

      {/* 결제내역 및 영수증 + 결제 취소 및 환불 */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          <Receipt size={16} />
          결제내역 및 영수증
        </h2>
        <p className="text-sm text-slate-400 dark:text-slate-500">아직 결제 내역이 없어요.</p>
        <p className="text-[11px] text-slate-400 dark:text-slate-500">
          결제 취소 및 환불 신청은 결제내역이 생긴 뒤부터 각 내역에서 할 수 있도록 준비 중이에요.
        </p>
      </div>

      {/* 구독 변경 및 해지 */}
      <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">구독 변경 및 해지</h2>
        <p className="text-sm text-slate-400 dark:text-slate-500">현재 무료 요금제를 이용 중이라 해지할 구독이 없어요.</p>
      </div>

      {/* 영수증 이메일 설정 */}
      <form
        onSubmit={handleReceiptEmailSave}
        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          <Mail size={16} />
          영수증 이메일 설정
        </h2>
        <input
          type="email"
          value={receiptEmail}
          onChange={(e) => setReceiptEmail(e.target.value)}
          placeholder="영수증을 받을 이메일"
          className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
        />
        <button
          type="submit"
          className="self-start rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
        >
          저장
        </button>
      </form>

      <ComingSoonToast message={notice} />
    </div>
  )
}
