import { test, expect } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, openChat } from './fixtures/mock-api'

// 지시서(Solar Preview 이미지 첨부 오류 긴급 점검): Vercel Blob 업로드용
// 클라이언트 토큰 교환(/api/blob/upload로의 POST)이 멈추면(토큰 설정
// 문제·네트워크 지연 등) 이전에는 upload()가 영영 끝나지 않아 입력창이
// 영구히 비활성화되고, 입력한 질문과 첨부 이미지가 사라졌다. 이 테스트는
// 그 정확한 증상을 재현하고, 수정(타임아웃으로 반드시 재활성화 + 실패
// 시 입력 보존)을 검증한다. e2e/attachments.spec.ts와 달리 실제로
// "전송"까지 누른다 — attachments.spec.ts 상단 주석이 설명하는 그
// 경계를 이번에는 의도적으로 넘는다.
const USER = { id: 1, email: 'alice@test.com' }

function fakeImage(name: string, sizeBytes = 1024) {
  return { name, mimeType: 'image/png', buffer: Buffer.alloc(sizeBytes, 1) }
}

test('an image attachment whose upload fails re-enables the input and keeps the typed question + attachment for retry (instead of disappearing forever)', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await page.route('**/api/conversations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [{ id: 50, title: 'upload failure test', updated_at: new Date().toISOString() }] }) })
  })
  await page.route('**/api/conversations/50', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversation: { id: 50, title: 'upload failure test', messages: [] } }) })
      return
    }
    await route.fallback()
  })
  // 실제 증상의 원인 재현: 클라이언트 토큰 교환 요청(/api/blob/upload로의
  // POST)이 끝까지 성공하지 못한다(네트워크 오류로 끊김 — Preview에서
  // 보고된 "토큰 설정 문제·지연"과 같은 계열의 실패).
  let uploadRequested = false
  await page.route('**/api/blob/upload', (route) => {
    uploadRequested = true
    return route.abort('failed')
  })

  await openChat(page, 50)

  await page.locator('input[type="file"]').setInputFiles([fakeImage('photo.png')])
  await expect(page.getByAltText('photo.png')).toBeVisible()

  const input = page.getByPlaceholder('메시지를 입력하세요... (이미지 붙여넣기 가능)')
  await input.fill('이 사진 설명해줘')
  await page.getByRole('button', { name: '전송' }).click()

  await expect.poll(() => uploadRequested).toBe(true)
  await expect(page.getByText('파일 업로드에 실패했어요. 다시 시도해주세요.')).toBeVisible()
  // 핵심 회귀 확인: 업로드가 실패해도 입력창이 영구히 비활성화되지
  // 않고 다시 활성화된다(이전 버그: isUploading이 계속 true로 남아
  // 입력창 전체가 영구히 잠김).
  await expect(input).toBeEnabled()
  await expect(page.getByRole('button', { name: '전송' })).toBeEnabled()
  // 핵심 회귀 확인: 입력했던 질문과 첨부 이미지가 사라지지 않고 남아있어
  // 다시 "전송"만 누르면 재시도할 수 있다(이전 버그: ChatInput이
  // onSendMessage 호출 직후 무조건 비워버려 실패해도 복구 불가능했음).
  await expect(input).toHaveValue('이 사진 설명해줘')
  await expect(page.getByAltText('photo.png')).toBeVisible()
})
