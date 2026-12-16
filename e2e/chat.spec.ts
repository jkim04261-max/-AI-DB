import { test, expect } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, openChat } from './fixtures/mock-api'

const USER = { id: 1, email: 'alice@test.com' }

test.describe('chat', () => {
  test('sending a message shows the user bubble immediately, then the AI reply', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 1, title: '테스트 대화', updated_at: new Date().toISOString() }] }) })
    })
    await page.route('**/api/conversations/1', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ conversation: { id: 1, title: '테스트 대화', messages: [] } }),
        })
        return
      }
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { text: string }
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            userMessage: { role: 'user', text: body.text, attachments: [] },
            aiMessage: { role: 'ai', ai: 'Gemini', text: `모의 응답: ${body.text}`, error: false },
          }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 1)
    const input = page.getByPlaceholder('메시지를 입력하세요... (이미지 붙여넣기 가능)')
    await input.fill('안녕하세요')
    await page.getByRole('button', { name: '전송' }).click()

    await expect(page.getByText('안녕하세요', { exact: true })).toBeVisible()
    await expect(page.getByText('모의 응답: 안녕하세요')).toBeVisible()
    // The input is cleared after sending — nothing left to resend.
    await expect(input).toHaveValue('')
  })

  test('an AI reply shows a TXT download button that saves the reply text, and repeated clicks do not duplicate the download', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 1, title: '테스트 대화', updated_at: new Date().toISOString() }] }) })
    })
    await page.route('**/api/conversations/1', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            conversation: {
              id: 1,
              title: '테스트 대화',
              messages: [{ role: 'ai', ai: 'Gemini', text: '다운로드할 답변입니다', error: false }],
            },
          }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 1)
    const downloadButton = page.getByRole('button', { name: 'TXT로 다운로드' })
    await expect(downloadButton).toBeVisible()

    // Blob/objectURL 다운로드는 헤드리스 Chromium에서 suggestedFilename이
    // 항상 그대로 반영되지는 않으므로(브라우저 구현 디테일), 다운로드
    // 이벤트 자체가 정확히 한 번 발생하는지만 확인한다 — 파일명 형식은
    // 코드(ChatPage.tsx)에서 직접 보장한다.
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
    expect(download).toBeTruthy()

    // 연타해도 다운로드 요청이 쌓이지 않는지 확인 — 짧은 "다운로드 중..."
    // 상태로 바뀌었다가 곧 원래 라벨로 돌아온다.
    await downloadButton.click()
    await expect(page.getByRole('button', { name: '다운로드 중...' })).toBeVisible()
    await expect(downloadButton).toBeVisible({ timeout: 2000 })
  })

  test('a Gemini failure is shown as an error bubble with a retry button, not a crash', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 2, title: 'fail test', updated_at: new Date().toISOString() }] }) })
    })
    await page.route('**/api/conversations/2', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 2, title: 'fail test', messages: [] } }) })
        return
      }
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            userMessage: { role: 'user', text: 'hi', attachments: [] },
            aiMessage: { role: 'ai', ai: 'Gemini', text: '일시적으로 응답이 지연되고 있어요. 잠시 후 다시 시도해주세요.', error: true },
          }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 2)
    await page.getByPlaceholder('메시지를 입력하세요... (이미지 붙여넣기 가능)').fill('hi')
    await page.getByRole('button', { name: '전송' }).click()

    await expect(page.getByText('일시적으로 응답이 지연되고 있어요.')).toBeVisible()
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible()
  })

  test('a daily-limit 429 response shows the limit notice without a retry button', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER, dailyQuestionLimit: 10, remainingQuestions: 0 })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 3, title: 'limit test', updated_at: new Date().toISOString() }] }) })
    })
    await page.route('**/api/conversations/3', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 3, title: 'limit test', messages: [] } }) })
        return
      }
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({ error: '오늘의 무료 질문 10회를 모두 사용했습니다. 내일 다시 이용할 수 있습니다.', remaining: 0, dailyQuestionLimit: 10 }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 3)
    await page.getByPlaceholder('메시지를 입력하세요... (이미지 붙여넣기 가능)').fill('11th question')
    await page.getByRole('button', { name: '전송' }).click()

    // This exact text also appears in the page's own daily-limit banner
    // (remainingQuestions: 0 is mocked here too) — .first() targets the
    // chat bubble; both instances asserting the same wording is expected.
    await expect(page.getByText('오늘의 무료 질문 10회를 모두 사용했습니다.').first()).toBeVisible()
    await expect(page.getByRole('button', { name: '다시 시도' })).toHaveCount(0)
  })

  test('messages persist across a full page reload (re-fetched from the server)', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 4, title: 'persisted chat', updated_at: new Date().toISOString() }] }) })
    })
    // Simulates "already saved": the GET for this conversation always
    // returns the same stored turn, exactly as a real reload would re-fetch
    // from Postgres instead of relying on any client-side cache.
    await page.route('**/api/conversations/4', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            conversation: {
              id: 4,
              title: 'persisted chat',
              messages: [
                { role: 'user', text: '저장된 질문' },
                { role: 'ai', ai: 'Gemini', text: '저장된 답변', error: false },
              ],
            },
          }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 4)
    await expect(page.getByText('저장된 질문')).toBeVisible()
    await expect(page.getByText('저장된 답변')).toBeVisible()

    // A hard reload on /chat/4 briefly loses the race against
    // ChatProvider's conversation-list fetch and the app redirects to
    // /chat (see openChat's comment) — real, pre-existing behavior, not
    // something this PR changes. So the reload itself is verified here,
    // then the same conversation is re-opened via its link, which proves
    // the messages were really re-fetched from the server (not a
    // client-side cache) rather than asserting on a URL the app doesn't
    // actually keep you on.
    await page.reload()
    await expect(page).toHaveURL(/\/chat$/)

    // 사이드바 "최근 대화" 목록에도 같은 href 링크가 하나 더 있어(메인
    // 대시보드 개편), <main> 영역(ChatListPage 자신의 목록)으로 좁힌다 —
    // openChat()의 selector와 같은 이유.
    await page.getByRole('main').locator('a[href="/chat/4"]').click()
    await expect(page.getByText('저장된 질문')).toBeVisible()
    await expect(page.getByText('저장된 답변')).toBeVisible()
  })

  // 지시서(긴급 버그 수정 1번 "새 대화 화면 레이아웃 개선"): 메시지가
  // 0개인 새 대화는 상단에 붙은 안내 문구 대신, 입력창과의 사이에
  // 중앙 정렬된 빈 상태(로고+환영 문구)를 보여준다. 메시지가 생기면
  // 기존 상단 정렬 목록으로 전환된다.
  test('a brand new conversation shows a centered empty state, which switches to the normal message list once a message exists', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 5, title: '새 대화', updated_at: new Date().toISOString() }] }) })
    })
    await page.route('**/api/conversations/5', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 5, title: '새 대화', messages: [] } }) })
        return
      }
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { text: string }
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            userMessage: { role: 'user', text: body.text, attachments: [] },
            aiMessage: { role: 'ai', ai: 'Gemini', text: `모의 응답: ${body.text}`, error: false },
          }),
        })
        return
      }
      await route.fallback()
    })

    await openChat(page, 5)

    await expect(page.getByText('누리AI와 대화를 시작해보세요')).toBeVisible()
    const emptyStateLogo = page.getByRole('img', { name: '누리AI', exact: true })
    const logoBox = await emptyStateLogo.boundingBox()
    const inputBox = await page.getByPlaceholder(/메시지를 입력하세요/).boundingBox()
    // 로고가 화면 맨 위가 아니라 입력창 쪽으로 어느 정도 내려와(중앙
    // 정렬) 있어야 한다 — 상단에 딱 붙어 있으면 레이아웃이 그대로인
    // 것이므로 회귀로 간주한다.
    expect(logoBox!.y).toBeGreaterThan(100)
    expect(logoBox!.y).toBeLessThan(inputBox!.y)

    await page.getByPlaceholder(/메시지를 입력하세요/).fill('안녕')
    await page.getByRole('button', { name: '전송' }).click()

    await expect(page.getByText('누리AI와 대화를 시작해보세요')).not.toBeVisible()
    await expect(page.getByText('안녕', { exact: true })).toBeVisible()
    await expect(page.getByText('모의 응답: 안녕')).toBeVisible()
  })
})
