import { Link } from 'react-router-dom'
import { PUBLIC_SELLER } from '../data/publicSellerInfo'

const sellerFields = [
  ['상호', PUBLIC_SELLER.legalName],
  ['대표자', PUBLIC_SELLER.representative],
  ['사업자등록번호', PUBLIC_SELLER.registrationNumber],
  ['통신판매업 신고번호', PUBLIC_SELLER.mailOrderRegistration],
  ['사업장 주소', PUBLIC_SELLER.address],
] as const

export default function SellerInfoFooter() {
  return (
    <footer className="mt-auto border-t border-slate-200 bg-white px-5 py-6 text-xs leading-relaxed text-slate-500" aria-label="사업자 및 이용 안내">
      <div className="mx-auto max-w-5xl space-y-3">
        <nav aria-label="서비스 정책" className="flex flex-wrap gap-x-4 gap-y-2 font-semibold text-slate-700">
          <Link to="/pricing" className="hover:text-indigo-600">상품·요금 안내</Link>
          <Link to="/terms" className="hover:text-indigo-600">이용약관</Link>
          <Link to="/privacy" className="hover:text-indigo-600">개인정보처리방침</Link>
          <Link to="/refund-policy" className="hover:text-indigo-600">취소·환불 안내</Link>
          <Link to="/ai-notice" className="hover:text-indigo-600">AI 이용 고지</Link>
        </nav>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {sellerFields.map(([label, item]) => (
            <span key={label}>{label}: {item || '정식 운영 전 등록 예정'}</span>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <span>고객 문의: {PUBLIC_SELLER.supportEmail
            ? <a className="underline hover:text-indigo-600" href={`mailto:${PUBLIC_SELLER.supportEmail}`}>{PUBLIC_SELLER.supportEmail}</a>
            : '고객센터 연락처 등록 예정'}</span>
          {PUBLIC_SELLER.supportPhone && <span>전화: {PUBLIC_SELLER.supportPhone}</span>}
          {PUBLIC_SELLER.supportHours && <span>상담시간: {PUBLIC_SELLER.supportHours}</span>}
        </div>
        {(!PUBLIC_SELLER.registrationNumber || !PUBLIC_SELLER.supportEmail || !PUBLIC_SELLER.legalName) && (
          <p className="text-amber-700">정식 PG 심사 및 유료 판매 전 사업자 정보와 고객 문의처의 확인·게시가 필요합니다.</p>
        )}
        <p>© {new Date().getFullYear()} {PUBLIC_SELLER.brandName}. AI 생성 콘텐츠는 부정확할 수 있습니다.</p>
      </div>
    </footer>
  )
}
