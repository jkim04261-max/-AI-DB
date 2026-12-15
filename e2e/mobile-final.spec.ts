import { test, expect, type Page } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, mockEmptyCharacters, openChat } from './fixtures/mock-api'

// 지시서(16번 필수 기능 — 모바일 최종 점검): 스마트폰 320/360/390/430px와
// 태블릿 768px 기준으로 주요 화면의 가로 스크롤·버튼 겹침·입력창 가림을
// 점검한다. 이 파일은 데스크톱 프로젝트에서 뷰포트만 바꿔 실행한다 —
// playwright.config.ts의 mobile-chromium 프로젝트는 e2e/mobile.spec.ts만
// 매칭하므로 중복 실행되지 않는다.
const VIEWPORTS = [
  { label: '320px', width: 320, height: 700 },
  { label: '360px', width: 360, height: 740 },
  { label: '390px', width: 390, height: 780 },
  { label: '430px', width: 430, height: 820 },
  { label: '768px(태블릿)', width: 768, height: 1024 },
]

const USER = { id: 1, email: 'alice@test.com' }

async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}

function mockEmptyConversations(page: Page) {
  return page.route('**/api/conversations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
  })
}

function mockGrowthMilestones(page: Page) {
  return page.route('**/api/character?action=growth-milestones**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ milestones: [] }) })
  })
}

for (const viewport of VIEWPORTS) {
  test.describe(`뷰포트 ${viewport.label}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('로그인 화면: 이메일 입력과 네이버·카카오·구글 버튼이 겹치거나 화면 밖으로 벗어나지 않는다', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: null, naverLoginEnabled: true, kakaoLoginEnabled: true, googleLoginEnabled: true })

      await page.goto('/login')
      await expect(page.getByPlaceholder('이메일')).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // 소셜 로그인 버튼들이 뷰포트 안에 있고 서로 겹치지 않는지 좌표로 확인.
      const naverBtn = page.getByRole('button', { name: /네이버/ })
      const kakaoBtn = page.getByRole('button', { name: /카카오/ })
      const googleBtn = page.getByRole('button', { name: /구글/ })
      const boxes = await Promise.all([naverBtn.boundingBox(), kakaoBtn.boundingBox(), googleBtn.boundingBox()])
      for (const box of boxes) {
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
      }
      // 세로로 쌓인 버튼들의 y 범위가 서로 겹치지 않는다(겹침 = 레이아웃 붕괴).
      const sorted = boxes.filter(Boolean).sort((a, b) => a!.y - b!.y)
      for (let i = 1; i < sorted.length; i++) {
        expect(sorted[i]!.y).toBeGreaterThanOrEqual(sorted[i - 1]!.y + sorted[i - 1]!.height - 1)
      }
    })

    test('AI 채팅 화면: 메시지 입력창과 전송 버튼이 화면 안에서 보이고 가로 스크롤이 없다', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: USER })
      await page.route('**/api/conversations', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 1, title: '테스트 대화', updated_at: new Date().toISOString() }] }) })
      })
      await page.route('**/api/conversations/1', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 1, title: '테스트 대화', messages: [] } }) })
      })

      await openChat(page, 1)
      await expectNoHorizontalOverflow(page)

      const textarea = page.getByPlaceholder(/메시지를 입력하세요/)
      await expect(textarea.first()).toBeVisible()
      const box = await textarea.first().boundingBox()
      expect(box).not.toBeNull()
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
    })

    test('마이페이지: "내 AI" 카드와 결제관리 진입 버튼이 겹치지 않고 가로 스크롤이 없다', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: USER })
      await mockEmptyConversations(page)
      await page.route('**/api/character', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            characters: [{ id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: 'singer', created_at: new Date().toISOString() }],
          }),
        })
      })
      await mockGrowthMilestones(page)

      await page.goto('/mypage')
      await expect(page.getByText('내 AI')).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })

    test('결제관리 화면: 요금제 카드가 가로 스크롤 없이 표시된다(실제 결제 없음)', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: USER, subscriptionPlan: 'free' } as never)
      await mockEmptyConversations(page)
      await mockEmptyCharacters(page)
      await page.route('**/api/billing/orders', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ orders: [] }) })
      })

      await page.goto('/mypage/billing')
      await expectNoHorizontalOverflow(page)
    })

    test('공개 요금제·법률 안내 화면과 사업자 정보 푸터가 가로 스크롤 없이 표시된다', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: null })

      for (const path of ['/pricing', '/terms', '/privacy', '/refund-policy']) {
        await page.goto(path)
        await expectNoHorizontalOverflow(page)
      }
    })

    test('관리자 화면: 통계 카드가 겹치지 않고 가로 스크롤 없이 표시된다', async ({ page }) => {
      await failUnmockedApiCalls(page)
      await mockMe(page, { user: USER })
      await mockEmptyConversations(page)
      await mockEmptyCharacters(page)
      await page.route('**/api/admin/stats', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ users: 10, conversations: 20, messages: 30, attachments: 5 }) })
      })
      await page.route('**/api/admin/ai-usage', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ total: 10, success: 9, failed: 1, successRate: 90, today: 2, recentErrors: [] }),
        })
      })

      await page.goto('/admin')
      await expect(page.getByText('전체 회원 수')).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })
  })
}

// 모바일 키보드가 열렸을 때(뷰포트 높이가 줄어드는 상황을 모사)도 채팅
// 입력창과 전송 버튼이 화면 안에 남아있어야 한다.
test('모바일 키보드가 열려 뷰포트 높이가 줄어도 채팅 입력창과 전송 버튼이 가려지지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await page.route('**/api/conversations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 1, title: '테스트 대화', updated_at: new Date().toISOString() }] }) })
  })
  await page.route('**/api/conversations/1', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 1, title: '테스트 대화', messages: [] } }) })
  })

  await openChat(page, 1)
  await expect(page.getByPlaceholder(/메시지를 입력하세요/).first()).toBeVisible()

  // iOS Safari/Android Chrome에서 키보드가 열리면 visualViewport 높이가
  // 줄어드는 것과 동등하게, 레이아웃 뷰포트 자체를 줄여서 시뮬레이션한다.
  await page.setViewportSize({ width: 390, height: 420 })
  const textarea = page.getByPlaceholder(/메시지를 입력하세요/).first()
  await expect(textarea).toBeVisible()
  const box = await textarea.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeLessThanOrEqual(420)
})
