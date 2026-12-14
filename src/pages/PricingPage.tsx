import { Link } from 'react-router-dom'
import { BILLING_PLANS, AI_PASS_PRODUCTS } from '../data/billingPlans'

const formatPrice = (price: number | null) =>
  price === null ? '무료' : `${price.toLocaleString('ko-KR')}원`

export default function PricingPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-8 space-y-3">
        <p className="text-sm font-semibold text-indigo-600">누리AI 상품 안내</p>
        <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">요금제와 AI 추가 이용권</h1>
        <p className="text-sm leading-6 text-slate-600">
          로그인하지 않아도 상품명·가격·혜택을 확인할 수 있습니다. 현재 표시 가격은 정식 판매 전 기획 가격이며,
          결제·제공 조건은 정식 오픈 전에 확정하여 안내합니다.
        </p>
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          현재 결제창은 테스트 모드입니다. 실제 요금 청구와 월정액 자동결제는 아직 활성화되지 않았습니다.
        </p>
      </div>

      <section aria-labelledby="membership-title">
        <h2 id="membership-title" className="mb-4 text-lg font-bold text-slate-900">월정액 요금제</h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {BILLING_PLANS.map((plan) => (
            <article key={plan.id} className={`flex flex-col rounded-2xl border bg-white p-5 shadow-sm ${plan.highlight ? 'border-indigo-400' : 'border-slate-200'}`}>
              <h3 className="font-bold text-slate-900">{plan.name}</h3>
              <p className="mt-1 min-h-10 text-xs text-slate-500">{plan.tagline}</p>
              <p className="mt-3 text-xl font-extrabold text-indigo-600">
                {plan.monthlyPriceKrw === null ? '무료' : `월 ${formatPrice(plan.monthlyPriceKrw)}`}
              </p>
              <ul className="mt-4 flex-1 list-disc space-y-2 pl-4 text-sm text-slate-600">
                {plan.features.map((feature) => <li key={feature}>{feature}</li>)}
              </ul>
              <Link to={plan.id === 'free' ? '/signup' : '/mypage/billing'}
                className="mt-5 rounded-xl border border-indigo-200 px-4 py-2.5 text-center text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                {plan.id === 'free' ? '무료로 시작하기' : '결제관리에서 보기'}
              </Link>
            </article>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">유료 플랜의 정확한 질문 횟수·사용 한도·갱신 조건은 정식 판매 전에 확정합니다. 유료 요금제는 AI 키우기의 필수 학습·시험 합격 요건을 면제하지 않습니다.</p>
      </section>

      <section aria-labelledby="pass-title" className="mt-10">
        <h2 id="pass-title" className="mb-4 text-lg font-bold text-slate-900">AI 질문 추가 이용권 · 일회성 상품</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {AI_PASS_PRODUCTS.map((product) => (
            <article key={product.id} className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="font-bold text-slate-900">{product.name}</h3>
              <p className="mt-2 text-sm text-slate-600">{product.description}</p>
              <p className="mt-4 text-lg font-bold text-indigo-600">{formatPrice(product.priceKrw)}</p>
              <p className="mt-2 text-xs text-slate-500">일회성 이용권 · 표시된 사용 조건 및 유효기간은 결제 전 반드시 확인</p>
              <Link to="/mypage/billing" className="mt-4 inline-block text-sm font-semibold text-indigo-600 underline">결제관리에서 보기</Link>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
        <h2 className="text-lg font-bold text-slate-900">구매 전 확인사항</h2>
        <p className="mt-3 leading-6">정식 월정액 자동갱신·결제수단 등록·해지·환불 절차는 현재 준비 중입니다. 실제 판매 개시 전에 정확한 갱신일, 해지 효력, 디지털 콘텐츠 제공 시점과 청약철회 제한 조건을 결제 화면에 개별 고지합니다.</p>
        <p className="mt-3 leading-6">의상·성장 부스터 등 AI 키우기 아이템은 별도 만능마켓에서 안내합니다. 학습 또는 시험 통과를 구매로 대체할 수 없습니다.</p>
        <div className="mt-4 flex flex-wrap gap-4">
          <Link to="/refund-policy" className="font-semibold text-indigo-600 underline">취소·환불 규정</Link>
          <Link to="/terms" className="font-semibold text-indigo-600 underline">이용약관</Link>
          <Link to="/privacy" className="font-semibold text-indigo-600 underline">개인정보처리방침</Link>
        </div>
      </section>
    </div>
  )
}
