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
})
