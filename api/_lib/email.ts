// Resend's HTTP API is a single plain POST, so this calls it with fetch
// directly instead of adding the `resend` npm package as a dependency —
// same approach api/_lib/gemini.ts takes for the Gemini API.
const RESEND_URL = 'https://api.resend.com/emails'
const DEFAULT_FROM = '누리AI <onboarding@resend.dev>'
const REQUEST_TIMEOUT_MS = 10_000

// Thrown when RESEND_API_KEY isn't configured, mirroring GeminiConfigError
// in gemini.ts so callers can tell "server misconfigured" apart from
// "Resend rejected/failed the request".
export class EmailConfigError extends Error {
  constructor() {
    super('RESEND_API_KEY_MISSING')
    this.name = 'EmailConfigError'
  }
}

// Thrown on anything else that means the email did not go out — a non-2xx
// from Resend, a timeout, or a network failure. Callers must not report
// success to the user when this is thrown.
export class EmailSendError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmailSendError'
  }
}

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장):
// 비밀번호 재설정·이메일 인증 둘 다 "Resend로 HTML 메일 한 통 보내기"
// 라는 같은 동작이라, 실제 fetch 호출은 이 한 함수로 공유한다(동작
// 변경 없음 — sendPasswordResetEmail의 기존 로직을 그대로 옮긴 것뿐).
async function sendResendEmail(to: string, subject: string, html: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    throw new EmailConfigError()
  }
  const from = process.env.RESEND_FROM_EMAIL || DEFAULT_FROM

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ from, to, subject, html }),
      signal: controller.signal,
    })

    if (!res.ok) {
      // Log only the HTTP status and Resend's own error body — never the
      // API key (not even indirectly via request headers) and never the
      // raw reset/verification token (the URL argument is the one place it
      // appears, and it's already been sent to the one place it needs to go).
      const body = await res.text().catch(() => '')
      console.error(`[email] Resend request failed — HTTP ${res.status}: ${body.slice(0, 500)}`)
      throw new EmailSendError(`RESEND_HTTP_${res.status}`)
    }
  } catch (err) {
    if (err instanceof EmailSendError) throw err
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    console.error(`[email] Resend request threw: ${detail}`)
    throw new EmailSendError('RESEND_REQUEST_FAILED')
  } finally {
    clearTimeout(timeout)
  }
}

export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  await sendResendEmail(
    to,
    '[누리AI] 비밀번호 재설정',
    `
      <p>안녕하세요, 누리AI입니다.</p>
      <p>아래 링크를 눌러 비밀번호를 재설정해주세요. 이 링크는 30분 동안만 유효하고, 한 번 사용하면 다시 쓸 수 없어요.</p>
      <p><a href="${resetUrl}">비밀번호 재설정하기</a></p>
      <p>본인이 요청하지 않았다면 이 메일을 무시하셔도 괜찮아요.</p>
    `,
  )
}

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
// "이메일 소유권 인증 필수"): 회원가입 직후·재발송 요청 시 보내는
// 인증 메일 — password-reset과 같은 원칙(해시만 DB에 저장, 1회성,
// 유효시간 제한)의 완전히 별도 토큰(api/_lib/db.ts의
// email_verification_tokens)을 쓴다.
export async function sendVerificationEmail(to: string, verifyUrl: string): Promise<void> {
  await sendResendEmail(
    to,
    '[누리AI] 이메일 주소 확인',
    `
      <p>안녕하세요, 누리AI입니다.</p>
      <p>아래 링크를 눌러 이메일 주소를 확인해주세요. 이 링크는 24시간 동안만 유효하고, 한 번 사용하면 다시 쓸 수 없어요.</p>
      <p><a href="${verifyUrl}">이메일 인증하기</a></p>
      <p>본인이 가입하지 않았다면 이 메일을 무시하셔도 괜찮아요.</p>
    `,
  )
}
