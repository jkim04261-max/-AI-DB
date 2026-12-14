import { test, expect } from '@playwright/test'
import { failUnmockedApiCalls, mockMe } from './fixtures/mock-api'

// PG 심사용 공개 화면(PR #192): /pricing, /refund-policy는 로그인 없이도
// 상품·정책 내용을 볼 수 있어야 한다 — src/pages/PricingPage.tsx·
// RefundPolicyPage.tsx 어디에도 인증 가드가 없다는 걸 실제 화면으로도
// 확인한다. 사업자 정보 푸터(SellerInfoFooter)가 모든 레이아웃에
// 연결됐는지도 함께 검증한다.
test.describe('공개 상품·정책 화면 (PG 심사용)', () => {
  test('로그인 없이 /pricing에 접근해 요금제·AI 추가 이용권 가격을 볼 수 있다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/pricing')

    await expect(page.getByRole('heading', { name: 'FREE' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'STANDARD' })).toBeVisible()
    await expect(page.getByText('월 4,900원')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'PRO' })).toBeVisible()
    await expect(page.getByText('월 9,900원')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'ULTRA' })).toBeVisible()
    await expect(page.getByText('월 39,900원')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'AI 질문 10회 추가권' })).toBeVisible()
    await expect(page.getByText('1,000원')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'AI 질문 30회 추가권' })).toBeVisible()
    await expect(page.getByText('2,500원')).toBeVisible()
    await expect(page.getByText('현재 결제창은 테스트 모드입니다.')).toBeVisible()
  })

  test('로그인 없이 /refund-policy에 접근해 청약철회·환불 안내를 볼 수 있다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/refund-policy')

    await expect(page.getByText('청약철회·결제 취소·환불 안내')).toBeVisible()
    await expect(page.getByText('청약철회', { exact: false }).first()).toBeVisible()
  })

  test('/pricing 하단에서 이용약관·개인정보처리방침·취소환불 규정으로 이동할 수 있다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/pricing')
    await page.getByRole('link', { name: '취소·환불 규정' }).click()
    await expect(page).toHaveURL(/\/refund-policy$/)
  })

  test('사업자 정보 푸터가 로그인 화면에도 표시되고, 정식 등록 전에는 거짓 정보 대신 "등록 예정"으로 보인다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/login')

    const footer = page.getByLabel('사업자 및 이용 안내')
    await expect(footer.getByRole('link', { name: '상품·요금 안내' })).toBeVisible()
    await expect(footer.getByRole('link', { name: '이용약관' })).toBeVisible()
    await expect(footer.getByRole('link', { name: '개인정보처리방침' })).toBeVisible()
    await expect(footer.getByRole('link', { name: '취소·환불 안내' })).toBeVisible()
    await expect(footer.getByText('정식 운영 전 등록 예정').first()).toBeVisible()
  })

  test('푸터의 상품·요금 안내 링크를 누르면 /pricing으로 이동한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/login')
    await page.getByLabel('사업자 및 이용 안내').getByRole('link', { name: '상품·요금 안내' }).click()
    await expect(page).toHaveURL(/\/pricing$/)
  })

  // 지시서(PR #193 병합 전 최종 점검 1·4번): 내부 개발·법률 검토용
  // 메모("TODO", "법률 검토 필요", "개발자 확인 필요" 등)가 실수로
  // 고객 화면에 그대로 노출되지는 않는지, 실제로 렌더링된 화면 텍스트
  // 기준으로 자동 검증한다(소스 코드 주석은 어차피 화면에 나오지
  // 않으므로 대상이 아니다 — document.body.innerText로 확인).
  for (const path of ['/pricing', '/terms', '/privacy', '/refund-policy']) {
    test(`${path} 화면에 내부 개발·법률 검토용 문구가 노출되지 않는다`, async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: null })

      await page.goto(path)
      const bodyText = await page.evaluate(() => document.body.innerText)

      for (const forbidden of ['TODO', '법률 검토 필요', '개발자 확인 필요']) {
        expect(bodyText, `${path}에 "${forbidden}" 문구가 남아있으면 안 된다`).not.toContain(forbidden)
      }
    })
  }

  // 지시서(PR #193 병합 전 최종 점검 3번): "회원 탈퇴 시 결제기록
  // 삭제 문제와 법정 보존기간 불일치"는 아직 해결되지 않은 상태(분리
  // 보존 기능은 PR #194, 아직 미병합)이므로, /privacy가 이미 해결된
  // 것처럼 허위로 안내하지 않고 현재 실제 동작(탈퇴 시 결제기록도
  // 함께 삭제됨)을 있는 그대로 알리는지 화면 텍스트로 확인한다.
  test('/privacy가 탈퇴 시 결제기록이 함께 삭제되는 현재 동작을 사실대로 안내한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/privacy')
    const bodyText = await page.evaluate(() => document.body.innerText)

    expect(bodyText).toContain('결제·주문 기록을 포함한 모든 데이터')
    expect(bodyText).toContain('분리 보관·파기하는 기능은 아직 구현되어 있지 않으며')
    expect(bodyText).not.toContain('수집하지 않습니다')
  })
})
