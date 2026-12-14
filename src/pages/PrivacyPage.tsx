import LegalPageLayout, { LegalSection } from '../components/LegalPageLayout'
import { PUBLIC_SELLER } from '../data/publicSellerInfo'

const EFFECTIVE_DATE = '2026-10-22'

export default function PrivacyPage() {
  return (
    <LegalPageLayout
      title="개인정보처리방침"
      effectiveDate={EFFECTIVE_DATE}
      intro="이 방침은 누리AI가 실제로 수집·처리하는 정보만을 기준으로 작성되었습니다. 누리AI는 현재 베타(개발) 단계이며, 서비스 확장에 따라 이 방침도 함께 변경될 수 있습니다."
    >
      <LegalSection title="1. 처리하는 개인정보 항목">
        <p>누리AI는 회원가입 및 서비스 이용 과정에서 아래 정보를 수집·생성합니다.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <span className="font-medium text-slate-700">계정 정보</span> — 가입 시 입력한 이메일, 비밀번호
            (암호화하여 저장되며 평문으로는 저장되지 않습니다)
          </li>
          <li><span className="font-medium text-slate-700">간편 로그인 연동 정보</span> — 네이버·카카오·구글 등 제공자와 연결된 계정 식별 정보(연동 시)</li>
          <li><span className="font-medium text-slate-700">결제 관련 정보</span> — 주문번호, 상품·요금제, 금액, 결제 상태, 테스트 여부, 결제대행사 거래 식별정보 및 구매내역. 결제용 카드번호나 비밀번호는 누리AI가 직접 입력받거나 저장하지 않습니다.</li>
          <li>
            <span className="font-medium text-slate-700">대화 내용</span> — 이용자가 입력한 메시지와 AI가
            생성한 응답, 대화 제목, 대화/메시지 생성·수정 시각
          </li>
          <li>
            <span className="font-medium text-slate-700">첨부 파일 정보</span> — 대화에 첨부한 이미지·PDF
            파일(최대 10장, 장당 8MB 이하) 자체와, 해당 파일의 저장 위치(URL)·형식·파일명 등 메타데이터
          </li>
          <li>
            <span className="font-medium text-slate-700">AI 키우기(누리·두리) 정보</span> — 생성한 캐릭터(누리/두리)와
            선택한 직업, 이용자가 직접 가르친 지식과 캐릭터가 스스로 학습한 지식(둘은 "출처"로 구분되어
            저장됩니다), 각 지식에 대한 Gemini 검증 결과(적합/수정 필요/검증 불가 및 그 설명), 캐릭터와 나눈
            대화 기록 전체(가르치기·스스로 공부하기 과정에서 오간 내용 — 적합 판정을 받지 못한 시도도 대화
            기록에는 남습니다), 그리고 캐릭터의 경험치·레벨과 퀴즈·직업별 시험 응시 기록(문항, 정답 여부,
            점수, 합격 여부, 지급된 경험치)
          </li>
        </ul>
        <p className="text-xs text-slate-500">
          현재 결제창은 테스트 모드로 운영 중입니다. 결제 관련 주문 기록은 테스트 환경에서도 생성될 수 있습니다.
          법정 보관 대상이 되는 거래 기록은 관계 법령에 따른 보유기간을 적용해야 합니다.
        </p>
      </LegalSection>

      <LegalSection title="2. 개인정보 처리 목적">
        <ul className="list-disc space-y-1 pl-5">
          <li>회원 식별 및 로그인 인증</li>
          <li>AI 대화 서비스 제공, 대화 기록 저장 및 재접속 시 복원</li>
          <li>AI 키우기(누리·두리) 캐릭터의 생성·성장 및 학습 기록 저장, 재접속 시 복원</li>
          <li>결제 주문 처리, 테스트 결제 기록 관리, 이용권·구독 상태 확인 및 고객 문의 대응</li>
          <li>서비스 운영, 오류 대응 및 품질 개선</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. 보유 및 이용기간">
        <p>
          개인정보는 원칙적으로 회원 탈퇴 시까지 보유하되, 전자상거래 등 관련 법령에 따라 거래 기록 등 별도 보존이 필요한 항목은 해당 기간 동안 분리하여 보관할 수 있습니다. 이용자는 마이페이지에서 계정 전체를
          삭제(회원탈퇴)할 수 있으며, 개별 대화도 언제든지 직접 삭제할 수 있습니다. 결제·환불 관련 정확한 법정 보존기간과 삭제 처리 방식은 정식 판매 전 확정해야 합니다.
        </p>
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
          TODO (운영 전 확인 필요): 가르친/학습한 지식, 캐릭터와의 대화 기록, 퀴즈·시험 응시 기록을 건(개별
          항목) 단위로 삭제하는 기능, 캐릭터 자체를 개별 삭제하는 기능은 아직 제공되지 않습니다 — 현재는
          개별 대화 삭제(일반 채팅) 또는 계정 전체 삭제로만 AI 키우기 데이터를 지울 수 있습니다. 해당 기능
          제공 시점까지의 안내와, 실제 운영 전 최종 보유기간을 별도로 정해야 합니다.
        </p>
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
          ⚠ 법률 검토 필요: 전자상거래법 등에 따른 거래기록의 법정 보존기간(대금결제·재화 공급 기록 등
          항목별로 기간이 다름)을 확인해 결제·주문 데이터에 실제로 적용해야 합니다.
        </p>
      </LegalSection>

      <LegalSection title="4. 개인정보 삭제">
        <p>
          이용자가 대화를 삭제하면 해당 대화와 메시지, 첨부파일 메타데이터는 데이터베이스에서 즉시
          삭제됩니다. 이용자가 마이페이지에서 계정(회원) 삭제를 요청하면, 그 계정에 연결된 모든
          대화·메시지·첨부파일 메타데이터·캐릭터·학습 기록·캐릭터와 나눈 대화 기록·경험치·레벨·퀴즈·시험
          응시 기록이 데이터베이스에서 함께 삭제됩니다. 단, 법정 보존 의무가 있는 거래 기록 등은 보존기간 만료 시 삭제할 수 있습니다.
        </p>
      </LegalSection>

      <LegalSection title="5. 제3자 제공 여부">
        <p>
          누리AI는 법령에 근거가 있거나 이용자가 별도로 동의한 경우를 제외하고 개인정보를 제3자에게
          제공하지 않습니다. 서비스 제공을 위해 아래 6항의 외부 서비스에 처리를 위탁할 수 있습니다.
        </p>
      </LegalSection>

      <LegalSection title="6. 국내 처리위탁 안내">
        <p className="text-xs text-slate-500">개인정보보호법상 "처리위탁"은 국내 사업자에게 개인정보 처리 업무를 맡기는 경우입니다. 해외 사업자에게 개인정보가 전달되는 경우는 아래 6-1 "국외 이전"에서 별도로 다룹니다.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><span className="font-medium text-slate-700">토스페이먼츠</span> — 테스트 결제 및 향후 정식 결제 승인·조회·취소에 필요한 주문·거래 정보를 처리하는 국내 결제대행 서비스입니다.</li>
        </ul>
      </LegalSection>

      <LegalSection title="6-1. 국외 이전 안내">
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
          ⚠ 법률 검토 필요: 아래 항목은 개인정보보호법(국외 이전) 요건에 따라 이전받는 자, 이전되는 국가,
          이전 일시·방법, 이전받는 자의 보유·이용 기간, 거부 방법 등을 구체적으로 명시해야 합니다. 현재는
          실제로 발생하는 이전 사실과 그 상대방만 기재했으며, 상세 조건은 각 업체의 데이터 처리 계약과 실제
          인프라 리전을 확인한 뒤 확정해야 합니다.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <span className="font-medium text-slate-700">Google Gemini API(미국, Google LLC)</span> — AI 응답을
            생성하기 위해 이용자가 입력한 메시지 내용과 첨부 파일(이미지·PDF)이 미국에 소재한 Google의 Gemini
            API 서버로 전달됩니다.
          </li>
          <li>
            <span className="font-medium text-slate-700">Vercel(호스팅·데이터베이스·스토리지 인프라)</span> —
            서비스 호스팅, 서버 실행(서버리스 함수), 회원·대화 데이터가 저장되는 데이터베이스(Vercel
            Postgres), 첨부 파일이 저장되는 스토리지(Vercel Blob)를 제공합니다. 이 인프라가 실제로 국내·국외
            중 어느 리전에서 운영되는지, Vercel Postgres의 하부 데이터베이스 제공자가 누구인지는 아직
            확인되지 않았습니다 — 국외 리전이라면 이 역시 국외 이전 고지 대상입니다.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="7. 이용자의 권리">
        <ul className="list-disc space-y-1 pl-5">
          <li>자신의 대화 기록과 AI 키우기 학습 기록을 언제든지 조회하고, 개별 대화를 삭제할 수 있습니다.</li>
          <li>마이페이지에서 계정 전체를 삭제(회원탈퇴)할 수 있습니다.</li>
          <li>개인정보 처리에 관해 문의하거나 처리 정지를 요청할 수 있습니다.</li>
        </ul>
      </LegalSection>

      <LegalSection title="8. 개인정보 보호책임자">
        {PUBLIC_SELLER.privacyOfficerName ? (
          <p>
            개인정보 보호책임자: {PUBLIC_SELLER.privacyOfficerName}
            {PUBLIC_SELLER.privacyOfficerContact ? ` (${PUBLIC_SELLER.privacyOfficerContact})` : ''}
          </p>
        ) : (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
            정식 운영 전 개인정보 보호책임자(이름·직책·연락처)를 지정해 게시해야 합니다. 이메일 주소만으로는
            개인정보보호법상 보호책임자 지정 요건을 충족하지 않습니다.
          </p>
        )}
        {PUBLIC_SELLER.supportEmail ? (
          <p>개인정보 관련 문의 접수: <a href={`mailto:${PUBLIC_SELLER.supportEmail}`} className="text-indigo-600 underline">{PUBLIC_SELLER.supportEmail}</a></p>
        ) : (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
            정식 운영 전 실제 문의 접수 이메일 또는 전화번호 게시가 필요합니다.
          </p>
        )}
      </LegalSection>

      <LegalSection title="9. AI 키우기(누리·두리) 데이터 처리 안내">
        <p>
          "AI 키우기(누리·두리)"는 이용자가 캐릭터에게 직접 가르친 지식과, 캐릭터가 스스로 생성·학습한
          지식을 각각 "출처"를 구분하여 저장합니다. 두 경우 모두 Gemini가 내용을 검토해 적합/수정
          필요/검증 불가로 평가하며, 적합 판정을 받고 이용자가 저장을 확정한 지식만 학습 기록으로
          남습니다.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            이용자의 캐릭터·학습 데이터는 그 이용자의 계정에만 귀속되며, 다른 이용자에게 공유되거나 다른
            이용자의 캐릭터·대화에 노출되지 않습니다.
          </li>
          <li>
            이 데이터를 다른 이용자와 공유하거나, 누리AI 운영을 위한 공용 학습 데이터(여러 이용자의 데이터를
            모아 만드는 학습 자료 등)로 활용하는 기능은 없으며, 향후 그런 기능을 추가할 경우 별도의 명시적
            동의(opt-in) 없이는 적용하지 않습니다.
          </li>
          <li>
            여기서 "학습"은 저장된 지식·대화 맥락을 DB에서 불러와 다음 대화나 평가에 참고 자료로 활용하는
            것을 의미하며, Google Gemini 모델 자체의 가중치를 재학습시키는 것이 아닙니다. 입력 내용이
            Gemini API로 전달되는 방식은 위 6항과 동일합니다.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="10. 정책 변경 및 시행일">
        <p>
          이 방침이 변경되는 경우 변경 사항을 서비스 내 공지를 통해 안내합니다. 이 방침은{' '}
          {EFFECTIVE_DATE}부터 시행됩니다.
        </p>
      </LegalSection>
    </LegalPageLayout>
  )
}
