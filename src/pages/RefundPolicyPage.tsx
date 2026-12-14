import { Link } from 'react-router-dom'
import LegalPageLayout, { LegalSection } from '../components/LegalPageLayout'
import { PUBLIC_SELLER } from '../data/publicSellerInfo'

export default function RefundPolicyPage() {
  return (
    <LegalPageLayout
      title="청약철회·결제 취소·환불 안내"
      effectiveDate="2026-12-14"
      intro="누리AI의 현재 결제 테스트 및 향후 유료 서비스의 청약철회·취소·환불 처리 기본 원칙을 안내합니다. 실제 유료 판매를 시작하기 전 상품별 조건을 결제 화면에 고지합니다."
    >
      <LegalSection title="1. 적용 상품">
        <p>누리AI 월정액 요금제와 AI 질문 추가 이용권 등 원화로 구매하는 디지털 서비스에 적용됩니다. AI 키우기 만능마켓의 가상 재화·아이템은 별도 상품조건을 확인해야 합니다.</p>
      </LegalSection>
      <LegalSection title="2. 결제 전 고지">
        <p>실제 결제 전 상품명, 총 결제금액, 이용기간·사용 한도, 디지털 서비스 제공 시점, 자동결제 여부, 취소·환불 조건을 별도로 표시합니다. 현재 요금제 가격은 기획 가격이며 테스트 결제만 제공됩니다.</p>
      </LegalSection>
      <LegalSection title="3. 청약철회">
        <p>소비자는 관계 법령에 따라 청약철회를 요청할 수 있습니다. 디지털 콘텐츠의 제공이 개시된 경우에도 법령상 청약철회 제한 요건이 충족되지 않았다면 제한을 일률적으로 적용하지 않습니다.</p>
        <p>제공이 개시되지 않은 분리 가능한 콘텐츠 또는 이용권 부분의 철회 가능성은 법령과 상품 제공 방식에 따라 판단합니다. 정식 판매 전에는 제공 개시 시점과 이용량을 기록하고, 제한 사유의 사전 고지 및 필요한 확인·동의 절차를 별도로 구현합니다.</p>
        <p>청약철회 요청은 고객센터 이메일로 접수할 수 있으며, 상품명·주문번호·신청 사유를 확인하여 법령에 따라 처리합니다.</p>
      </LegalSection>

      <LegalSection title="4. 결제 실패·중복 결제·오류">
        <p>결제 미승인 또는 실패 시 상품 이용권을 지급하지 않으며, 중복 청구나 결제 오류가 확인되면 결제·주문 내역을 확인해 적절한 취소·환불 절차를 진행합니다. 환급 시점은 결제수단·결제대행사 및 법령에 따른 처리 기간이 적용됩니다.</p>
      </LegalSection>
      <LegalSection title="5. 구독 해지와 자동 갱신">
        <p>현재 월정액 요금제는 결제 테스트 단계이며 실제 정기결제·자동갱신이 제공되지 않습니다. 테스트 결제 화면에서 월 요금제 이름이 표시되어도 자동갱신 계약이 체결되는 것은 아닙니다.</p>
        <p>향후 정기결제 도입 시 상품별 청구금액·주기·첫 결제와 다음 결제 예정일·이용기간·자동갱신 여부를 신청 전에 표시하고, 별도 동의를 받은 뒤에만 활성화합니다. 회원이 서비스 내에서 갱신을 중지하거나 고객센터로 해지를 요청할 수 있게 하며, 해지의 효력과 잔여기간 환급기준을 결제 전에 고지합니다.</p>
        <p>자동갱신 중지는 향후 결제를 막는 절차이며, 이미 지급·이용한 서비스의 환불과는 구분됩니다. 결제 오류·중복 지급은 실제 승인 내역을 확인하여 처리합니다.</p>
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
