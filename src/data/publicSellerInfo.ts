// PG/통신판매업 심사 전 사업자가 실제 등록정보로 설정해야 하는 공개 정보입니다.
// 비어 있는 값을 임의의 사업자등록번호·주소·연락처로 채우지 마세요.
// VITE_ 접두사 값은 브라우저에 공개되므로 비밀키/개인정보를 넣지 마세요.
const value = (input: unknown) => typeof input === 'string' ? input.trim() : ''

export const PUBLIC_SELLER = {
  brandName: '누리AI',
  legalName: value(import.meta.env.VITE_PUBLIC_BUSINESS_NAME),
  representative: value(import.meta.env.VITE_PUBLIC_REPRESENTATIVE),
  registrationNumber: value(import.meta.env.VITE_PUBLIC_BUSINESS_NUMBER),
  mailOrderRegistration: value(import.meta.env.VITE_PUBLIC_MAIL_ORDER_NUMBER),
  address: value(import.meta.env.VITE_PUBLIC_BUSINESS_ADDRESS),
  supportEmail: value(import.meta.env.VITE_PUBLIC_SUPPORT_EMAIL),
  supportPhone: value(import.meta.env.VITE_PUBLIC_SUPPORT_PHONE),
  supportHours: value(import.meta.env.VITE_PUBLIC_SUPPORT_HOURS),
  // 지시서(PR #192 — 사업자 정보 등록 준비 및 PG 심사 최종 점검 4번
  // "처리위탁 내용을 실제 서비스 구조와 비교해 수정이 필요한 항목을
  // 정리"): 개인정보보호법상 개인정보 보호책임자는 이메일 주소 하나가
  // 아니라 이름·직책·연락처를 지정해 공개해야 하는 별도 항목이라
  // supportEmail과 분리한다. 비어 있으면 PrivacyPage가 TODO로 표시한다.
  privacyOfficerName: value(import.meta.env.VITE_PUBLIC_PRIVACY_OFFICER_NAME),
  privacyOfficerContact: value(import.meta.env.VITE_PUBLIC_PRIVACY_OFFICER_CONTACT),
}
