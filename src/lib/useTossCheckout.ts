import { useCallback, useState } from 'react'

// 지시서(누리AI PR #188 — PG 테스트 결제 연동): 토스페이먼츠 결제창은
// 토스 도메인에서 뜨고 카드 입력도 그 안에서 끝난다 — 우리 프런트
// 코드는 결제창을 "띄우는" 역할만 하고 카드번호·CVC를 한 번도 만지지
// 않는다(지시서 9번). SDK는 npm 설치 없이 CDN에서 한 번만 불러온다.
const TOSS_SDK_URL = 'https://js.tosspayments.com/v1/payment'

declare global {
  interface Window {
    TossPayments?: (clientKey: string) => {
      requestPayment: (method: string, params: Record<string, unknown>) => Promise<void>
    }
  }
}

let sdkLoadPromise: Promise<void> | null = null
function loadTossSdk(): Promise<void> {
  if (window.TossPayments) return Promise.resolve()
  if (!sdkLoadPromise) {
    sdkLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = TOSS_SDK_URL
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('TOSS_SDK_LOAD_FAILED'))
      document.head.appendChild(script)
    })
  }
  return sdkLoadPromise
}

export interface CheckoutProduct {
  productType: 'subscription' | 'ai_pass'
  productId: string
}

// 지시서(누리AI PR #189 — 토스 API 키와 SDK 호환성 점검): 이 파일의
// loadTossSdk + TossPayments(clientKey).requestPayment('카드', {...})는
// SDK v1의 "결제창"(일반결제, 개별 연동) 전용 호출이다 — 공식 문서
// 기준 그 연동은 test_ck_*/live_ck_* 클라이언트 키 짝만 쓴다.
// 결제위젯(주문서형) 전용 키인 test_gck_*/live_gck_*는 SDK 초기화
// 방식 자체가 달라(v1 PaymentWidget() 또는 v2 widgets API) 이
// requestPayment 호출로는 쓸 수 없다 — v1/v2 SDK를 섞어 쓰는 것도
// 토스 쪽에서 막혀 있다. 서버(api/_lib/tossPayments.ts)도 같은
// 기준으로 시크릿 키 접두어를 검사하므로, 두 쪽 다 "결제창" 키 짝이
// 아니면 안전하게 비활성화된다(지시서 5번 "프런트·서버 키가 동일한
// 상점의 한 쌍인지 검증"의 코드 쪽 절반 — 나머지 절반인 "같은
// 상점인지"는 실제 테스트 결제를 한 번 해봐야 확인되므로, 두 키가
// 다른 상점에서 발급됐다면 이 검사를 통과하더라도 결제 승인
// 단계에서 실패로 드러난다).
export function getTossClientKey(): string | null {
  const key = import.meta.env.VITE_TOSS_CLIENT_KEY
  if (!key) return null
  if (!key.startsWith('test_ck_') && !key.startsWith('live_ck_')) {
    console.error(
      '[useTossCheckout] VITE_TOSS_CLIENT_KEY가 결제창(개별 연동) 키(test_ck_/live_ck_)가 아니에요 — ' +
        '결제위젯(test_gck_/live_gck_) 키는 지금 연동 방식과 호환되지 않아 결제 기능을 비활성화합니다.',
    )
    return null
  }
  return key
}

export function isTossCheckoutAvailable(): boolean {
  return getTossClientKey() !== null
}

export function useTossCheckout() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 지시서(5번 "결제 승인 결과를 서버에서 검증하고 주문번호·결제금액·
  // 회원 ID를 대조"): 여기서 하는 일은 "서버가 발급한 주문을 토스
  // 결제창에 넘기는 것"뿐이다 — 실제 승인/검증은 전부
  // /api/billing/confirm(서버)에서 일어난다(BillingPage의 콜백 처리
  // 참고). successUrl/failUrl은 항상 지금 페이지(마이페이지 결제관리)
  // 로 돌아오게 해, 토스가 쿼리 파라미터로 붙여주는 paymentKey/
  // orderId/amount를 그 화면이 받아 confirm을 호출한다.
  const startCheckout = useCallback(async (product: CheckoutProduct, customerEmail?: string) => {
    setError(null)
    const clientKey = getTossClientKey()
    if (!clientKey) {
      setError('결제 기능을 사용할 수 없어요.')
      return
    }
    setLoading(true)
    try {
      const checkoutRes = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(product),
      })
      const checkoutData = (await checkoutRes.json().catch(() => ({}))) as {
        orderNo?: string
        amountKrw?: number
        orderName?: string
        error?: string
      }
      if (!checkoutRes.ok || !checkoutData.orderNo) {
        throw new Error(checkoutData.error || '주문을 생성하지 못했어요.')
      }

      await loadTossSdk()
      const tossPayments = window.TossPayments?.(clientKey)
      if (!tossPayments) throw new Error('결제창을 불러오지 못했어요.')

      const returnUrl = `${window.location.origin}/mypage/billing`
      await tossPayments.requestPayment('카드', {
        amount: checkoutData.amountKrw,
        orderId: checkoutData.orderNo,
        orderName: checkoutData.orderName,
        customerEmail,
        successUrl: returnUrl,
        failUrl: returnUrl,
      })
      // requestPayment가 성공하면 브라우저가 successUrl로 즉시
      // 이동하므로(토스 결제창 자체 동작) 이 아래로는 보통 내려오지
      // 않는다 — 사용자가 결제창에서 직접 닫은 경우에만 여기로 돌아와
      // loading을 되돌린다.
      setLoading(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : '결제를 시작하지 못했어요.')
      setLoading(false)
    }
  }, [])

  return { startCheckout, loading, error }
}
