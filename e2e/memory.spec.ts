import { test, expect } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, mockEmptyCharacters } from './fixtures/mock-api'

test('장기기억은 기본 꺼짐이며 동의 후 켜고 다시 끌 수 있다', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: { id: 10, email: 'memory-test@example.test' } })
  await mockEmptyCharacters(page)
  await page.route('**/api/conversations', async (route) => {
    await route.fulfill({ json: { conversations: [] } })
  })
  let enabled = false
  const changes: boolean[] = []
  await page.route(/\/api\/auth\/me\?action=memory$/, async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      expect(Object.keys(body)).toEqual(['enabled'])
      enabled = body.enabled
      changes.push(enabled)
    }
    await route.fulfill({ json: { available: true, enabled } })
  })
  await page.goto('/settings')
  await expect(page.getByText('현재: 꺼짐')).toBeVisible()
  await expect(page.getByText(/Google Gemini API/)).toBeVisible()
  expect(changes).toEqual([])
  await page.getByRole('button', { name: '동의하고 장기기억 켜기' }).click()
  await expect(page.getByText('현재: 켜짐')).toBeVisible()
  await page.reload()
  await expect(page.getByText('현재: 켜짐')).toBeVisible()
  await page.getByRole('button', { name: '끄고 장기기억 삭제' }).click()
  await expect(page.getByText('현재: 꺼짐')).toBeVisible()
  expect(changes).toEqual([true, false])
})
