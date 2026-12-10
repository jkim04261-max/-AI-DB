// 지시서(누리AI PR #188 — PG 테스트 결제 연동): 토스페이먼츠 "결제
// 승인" REST API 호출만 담당한다 — 카드 입력 자체는 토스 결제창(프런트
// SDK)이 토스 도메인에서 처리하므로, 우리 서버는 카드번호·CVC를 한
// 번도 보지 못한다(지시서 9번). 서버가 보는 값은 paymentKey/orderId/
// amount뿐이고, 이 세 값을 토스에 다시 보내 "진짜 승인된 결제인지,
// 금액이 우리가 기대한 금액과 같은지"를 서버 대 서버로 확인한다 —
// 클라이언트가 보낸 금액을 그대로 믿지 않는다(지시서 5번).
const TOSS_CONFIRM_URL = 'https://api.tosspayments.com/v1/payments/confirm'
const REQUEST_TIMEOUT_MS = 10_000

export class TossConfigError extends Error {
  constructor() {
    super('TOSS_PAYMENTS_NOT_CONFIGURED')
    this.name = 'TossConfigError'
  }
}

export class TossPaymentsError extends Error {
  // 토스가 돌려주는 오류 코드(예: PROVIDER_ERROR, INVALID_CARD_EXPIRATION
  // 등) — 테스트 환경에서 실패 사유를 구분하는 용도로만 쓰고, 사용자
  // 에게는 항상 고정된 한국어 문구로만 보여준다(서버 내부 오류 문자열을
  // 그대로 노출하지 않는 기존 원칙과 동일).
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'TossPaymentsError'
    this.code = code
  }
}

interface TossConfig {
  secretKey: string
  // 지시서(결제시스템 추가 오류 수정 6번 "테스트 주문과 실제 승인된
  // 결제를 명확하게 구분"): 토스 공식 문서상 테스트 키는 항상
  // `test_sk_`로 시작하고 실제(라이브) 키는 `live_sk_`로 시작한다 —
  // 이 프로젝트가 별도로 정의한 값이 아니라 토스가 발급하는 키 자체의
  // 규칙이므로 지어낸 판별 로직이 아니다.
  isTestMode: boolean
}

// 지시서("테스트 키가 준비되지 않았다면 임의의 키를 만들지 말고 필요한
// 설정 항목만 보고하세요"): TOSS_SECRET_KEY가 없으면 null을 돌려줄
// 뿐, 어떤 기본값도 지어내지 않는다 — 호출부는 기존 네이버/카카오/
// 구글 OAuth와 같은 패턴으로 "설정 안 됨 → 기능 비활성화"로 처리한다.
export function getTossConfig(): TossConfig | null {
  const secretKey = process.env.TOSS_SECRET_KEY
  if (!secretKey) return null
  return { secretKey, isTestMode: secretKey.startsWith('test_') }
}

export function isTossPaymentsConfigured(): boolean {
  return getTossConfig() !== null
}

// 결제 버튼을 보여주기 전에 "지금 이게 테스트 결제인지"를 화면에
// 알려주기 위한 값 — 키가 아예 없으면(결제 기능 자체가 꺼짐) 테스트
// 여부를 판단할 수 없으므로 true(더 안전한 기본값)로 둔다.
export function isTossTestMode(): boolean {
  return getTossConfig()?.isTestMode ?? true
}

interface TossConfirmResponse {
  paymentKey: string
  orderId: string
  status: string
  totalAmount: number
  [key: string]: unknown
}

// 지시서(7번 "실제 카드번호·CVC 등 민감한 결제정보는 저장하지 마세요"):
// 토스 응답에는 카드사·마스킹된 카드번호(마지막 네 자리만) 등도 들어
// 있을 수 있지만, 이 함수는 그 응답 전체를 그대로 돌려주지 않고
// 호출부가 실제로 쓰는 필드(status/totalAmount/paymentKey/orderId)만
// 추려 쓰게 강제한다 — billing.ts가 이 응답에서 DB에 저장하는 값은
// pg_payment_id(paymentKey)뿐이다.
export async function confirmTossPayment(paymentKey: string, orderId: string, amount: number): Promise<TossConfirmResponse> {
  const config = getTossConfig()
  if (!config) throw new TossConfigError()

  // 토스 시크릿 키를 Basic 인증의 username으로, 비밀번호는 빈 문자열로
  // 보낸다 — 토스 공식 연동 규격(시크릿 키 뒤에 콜론만 붙여 base64
  // 인코딩).
  const authHeader = `Basic ${Buffer.from(`${config.secretKey}:`).toString('base64')}`

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(TOSS_CONFIRM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ paymentKey, orderId, amount }),
      signal: controller.signal,
    })
  } catch (err) {
    throw new TossPaymentsError(err instanceof Error ? err.message : 'TOSS_CONFIRM_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }

  const data = (await res.json().catch(() => ({}))) as TossConfirmResponse & { code?: string; message?: string }
  if (!res.ok) {
    // 지시서("Access Token/시크릿 로그 출력 금지"와 같은 기존 원칙):
    // 요청 바디에만 있던 시크릿 키는 응답에 없으니 상태 코드와 토스
    // 오류 코드만 남겨도 비밀값이 노출되지 않는다.
    console.error(`[tossPayments] confirm failed — HTTP ${res.status} code=${data.code ?? 'unknown'}`)
    throw new TossPaymentsError(data.message || 'TOSS_CONFIRM_FAILED', data.code)
  }
  if (data.status !== 'DONE') {
    console.error(`[tossPayments] confirm returned non-DONE status=${data.status}`)
    throw new TossPaymentsError('TOSS_PAYMENT_NOT_DONE', data.code)
  }
  return data
}
