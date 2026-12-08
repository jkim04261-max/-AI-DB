// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
// "일회용 이메일 주소 차단 기능 검토"): 외부 API 호출 없이(비용·지연
// 없음) 자주 쓰이는 일회용 이메일 서비스 도메인만 직접 걸러낸다 —
// 완벽한 차단은 아니지만(새 일회용 서비스는 못 걸러낸다), 가장 흔한
// 서비스들만 막아도 실질적인 스팸 가입의 대부분을 줄인다는 게 이
// 기능의 통상적인 수준이다. 목록은 수동으로 관리하며, 필요하면 이
// 배열에만 추가하면 된다(정상 이메일 도메인을 여기 넣지 않도록 주의).
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.info',
  '10minutemail.com',
  '10minutemail.net',
  'tempmail.com',
  'temp-mail.org',
  'yopmail.com',
  'throwawaymail.com',
  'trashmail.com',
  'getnada.com',
  'fakeinbox.com',
  'sharklasers.com',
  'maildrop.cc',
  'dispostable.com',
  'mintemail.com',
  'mailnesia.com',
  'moakt.cc',
])

export function isDisposableEmailDomain(email: string): boolean {
  const atIndex = email.lastIndexOf('@')
  if (atIndex < 0) return false
  const domain = email.slice(atIndex + 1).trim().toLowerCase()
  return DISPOSABLE_EMAIL_DOMAINS.has(domain)
}
