import { useCallback, useRef, useState } from 'react'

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

// 지시서("테스트 키가 준비되지 않았다면 임의의 키를 만들지 말고 필요한
// 설정 항목만 보고하세요"): VITE_TOSS_CLIENT_KEY(공개 가능한 클라이언트
// 키 — 토스 공식 문서상 프런트에 노출해도 되는 키)가 빌드 환경에 없으면
// 절대 지어내지 않고 null — 호출부가 "결제 기능을 쓸 수 없음"으로
// 처리한다.
//
// 지시서(PR #189 추가 점검 — "토스 API 키와 SDK v1 호환성"): 위
// TOSS_SDK_URL이 로드하는 결제창 SDK v1은 개별 연동 클라이언트 키
// (test_ck_.../live_ck_...)와만 짝을 맞춘다 — 결제위젯(주문서형) 키
// (test_gck_.../live_gck_...)는 SDK v2(결제위젯) 전용이라 이 SDK로는
// 결제창 자체가 못 뜨거나 바로 실패한다(실제 값은 콘솔에 남기지 않고
// 접두어만 검사한다). 형식이 다르면 "결제 기능을 쓸 수 없음"과 같은
// 경로로 비활성화해, 실제로는 못 쓸 키로 체크아웃을 시도하다가
// 주문만 쌓이는 일을 막는다(api/_lib/tossPayments.ts의 getTossConfig
// 서버 쪽 검증과 같은 판단 기준).
function isIndividualIntegrationKeyFormat(key: string): boolean {
  return /^(test|live)_ck_/.test(key)
}

export function getTossClientKey(): string | null {
  const key = import.meta.env.VITE_TOSS_CLIENT_KEY || null
  if (key && !isIndividualIntegrationKeyFormat(key)) {
    console.error('[useTossCheckout] VITE_TOSS_CLIENT_KEY가 개별 연동 키 형식(test_ck_/live_ck_)이 아니에요 — 결제창 SDK v1과 호환되지 않아 결제 기능을 비활성화합니다.')
    return null
  }
  return key
}

export function isTossCheckoutAvailable(): boolean {
  return getTossClientKey() !== null
}

// 지시서(요금제 결제 버튼 오류 수정 — "명확한 오류 문구"): fetch 실패나
// 스크립트 로드 실패 시 브라우저가 그대로 주는 기술적 영문 메시지
// ("Failed to fetch", "NetworkError when attempting to fetch resource.")
// 를 사용자에게 그대로 보여주지 않고 이해하기 쉬운 한국어 안내로
// 바꾼다 — 실제 원인(차단된 리소스, 네트워크 단절 등)은 바뀌지 않고
// 그대로 재시도하면 되므로 문구만 다듬는다.
function toFriendlyCheckoutError(err: unknown): string {
  if (err instanceof Error) {
    if (/failed to fetch|networkerror|load failed/i.test(err.message) || err.message === 'TOSS_SDK_LOAD_FAILED') {
      return '결제 서버에 연결하지 못했어요. 네트워크 상태를 확인한 뒤 다시 시도해주세요.'
    }
    return err.message
  }
  return '결제를 시작하지 못했어요.'
}

export function useTossCheckout() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 지시서(결제시스템 추가 오류 수정 2번 "결제 요청 중 버튼 중복 클릭
  // 방지"): loading state만으로는 리액트가 다시 그리기 전에 들어온
  // 두 번째 클릭을 못 막는다(버튼이 아직 disabled로 안 바뀐 순간) —
  // 동기적으로 바로 값이 바뀌는 ref로 "이미 진행 중"을 즉시 막는다.
  const inFlightRef = useRef(false)

  // 지시서(5번 "결제 승인 결과를 서버에서 검증하고 주문번호·결제금액·
  // 회원 ID를 대조"): 여기서 하는 일은 "서버가 발급한 주문을 토스
  // 결제창에 넘기는 것"뿐이다 — 실제 승인/검증은 전부
  // /api/billing/confirm(서버)에서 일어난다(BillingPage의 콜백 처리
  // 참고). successUrl/failUrl은 항상 지금 페이지(마이페이지 결제관리)
  // 로 돌아오게 해, 토스가 쿼리 파라미터로 붙여주는 paymentKey/
  // orderId/amount를 그 화면이 받아 confirm을 호출한다.
  const startCheckout = useCallback(async (product: CheckoutProduct, customerEmail?: string) => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setError(null)
    const clientKey = getTossClientKey()
    if (!clientKey) {
      setError('결제 기능을 사용할 수 없어요.')
      inFlightRef.current = false
      return
    }
    setLoading(true)
    // 지시서(1번 "결제창이 열리지 않아도 billing_orders에 주문이
    // 누적되는 원인" / 3번 "PG 결제창 실행 실패 시 주문 상태를
    // 적절하게 변경"): 서버가 주문을 만들어 둔 뒤(orderNo를 받은
    // 뒤)부터, 결제창을 끝내 띄우지 못하면(SDK 로드 실패 등) 그
    // orderNo로 서버에 "결제창을 못 띄웠다"고 알려 주문을 즉시 닫는다
    // — 그래야 '처리 중' 상태로 영원히 남지 않는다.
    let createdOrderNo: string | null = null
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
      createdOrderNo = checkoutData.orderNo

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
      setError(toFriendlyCheckoutError(err))
      setLoading(false)
      if (createdOrderNo) {
        // best-effort — 이 요청이 실패해도 30분 뒤 서버의 만료 처리가
        // 결국 같은 주문을 canceled로 닫는다(api/_lib/billing.ts의
        // expireStalePendingOrders).
        fetch('/api/billing/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderNo: createdOrderNo }),
        }).catch(() => {})
      }
    } finally {
      inFlightRef.current = false
    }
  }, [])

  return { startCheckout, loading, error }
}
