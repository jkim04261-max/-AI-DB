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
}
