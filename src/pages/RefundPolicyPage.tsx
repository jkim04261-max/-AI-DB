import { Link } from 'react-router-dom'
import LegalPageLayout, { LegalSection } from '../components/LegalPageLayout'
import { PUBLIC_SELLER } from '../data/publicSellerInfo'

export default function RefundPolicyPage() {
  return (
    <LegalPageLayout
      title="청약철회·결제 취소·환불 안내"
      effectiveDate="정식 유료 서비스 오픈 전 확정 예정"
      intro="PG 심사 준비를 위한 안내 초안입니다. 실제 유료 판매 시작 전 상품별 제공 방식과 관련 법령을 확인해 최종 정책을 고지합니다."
    >
      <LegalSection title="1. 적용 상품">
        <p>누리AI 월정액 요금제와 AI 질문 추가 이용권 등 원화로 구매하는 디지털 서비스에 적용됩니다. AI 키우기 만능마켓의 가상 재화·아이템은 별도 상품조건을 확인해야 합니다.</p>
      </LegalSection>
      <LegalSection title="2. 결제 전 고지">
        <p>실제 결제 전 상품명, 총 결제금액, 이용기간·사용 한도, 디지털 서비스 제공 시점, 자동결제 여부, 취소·환불 조건을 별도로 표시합니다. 현재 요금제 가격은 기획 가격이며 테스트 결제만 제공됩니다.</p>
      </LegalSection>
      <LegalSection title="3. 청약철회">
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">⚠ 법률 검토 필요: 구체적인 청약철회 제한 사유·요건과, 상품별(요금제/이용권) 적용 범위는 정식 판매 전 법률 검토를 거쳐 확정합니다.</p>
        <p>전자상거래 등에서의 소비자보호에 관한 법률 등 관련 법령이 정한 청약철회 권리를 보장합니다. 디지털 콘텐츠 제공이 개시되어 법정 예외가 적용되는 경우에는 사전에 그 제한 사항과 요건을 안내해야 하며, 법령상 요건 없이 일률적으로 환불을 거부하지 않습니다.</p>
      </LegalSection>
      <LegalSection title="4. 결제 실패·중복 결제·오류">
        <p>결제 미승인 또는 실패 시 상품 이용권을 지급하지 않으며, 중복 청구나 결제 오류가 확인되면 결제·주문 내역을 확인해 적절한 취소·환불 절차를 진행합니다. 환급 시점은 결제수단·결제대행사 및 법령에 따른 처리 기간이 적용됩니다.</p>
      </LegalSection>
      <LegalSection title="5. 구독 해지와 자동 갱신">
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">⚠ 법률 검토 필요: 자동결제(정기결제) 도입 시 전자상거래법·전자금융거래법상 사전 고지·동의 요건, 해지 방법의 실효성(결제와 동일한 난이도로 해지 가능해야 함), 해지 후 환급 기준을 법률 검토를 거쳐 확정해야 합니다.</p>
        <p>월정액 자동결제 기능은 현재 제공하지 않습니다. 정식 도입 시 다음 결제 예정일, 갱신주기, 해지 방법, 해지 후 이용기간 및 환급 기준을 결제 전에 공개하고 회원이 관리할 수 있도록 할 예정입니다.</p>
      </LegalSection>
      <LegalSection title="6. 문의 및 접수">
        {PUBLIC_SELLER.supportEmail ? (
          <p>고객 문의: <a className="text-indigo-600 underline" href={`mailto:${PUBLIC_SELLER.supportEmail}`}>{PUBLIC_SELLER.supportEmail}</a></p>
        ) : (
          <p className="text-amber-700">고객센터 연락처가 아직 등록되지 않았습니다. 정식 유료 판매 및 PG 심사 전에 실제 접수 가능한 이메일 또는 전화번호를 게시해야 합니다.</p>
        )}
        <p>상품 정보는 <Link to="/pricing" className="text-indigo-600 underline">요금 안내 페이지</Link>에서 확인할 수 있습니다.</p>
      </LegalSection>
    </LegalPageLayout>
  )
}
