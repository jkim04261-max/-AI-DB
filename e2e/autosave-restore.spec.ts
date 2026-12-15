import { test, expect, type Page } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, mockLogin } from './fixtures/mock-api'

// 지시서(2027년 1월 14일 오픈 준비 1순위 "대화·캐릭터 자동저장" 검증):
// GrowthContext/ChatContext는 이미 `user`가 바뀔 때마다(로그아웃 포함)
// 캐릭터·대화 상태를 비우고 새로 로그인한 계정 기준으로 다시 불러오도록
// 구현돼 있다(GrowthContext.tsx의 user 의존 useEffect 주석 참고) — 이
// 파일은 그 동작을 실제 로그아웃→재로그인 흐름으로 검증해 회귀를 막는다.
// 새 저장 API나 DB 구조는 추가하지 않는다(기존 /api/character,
// /api/conversations를 그대로 모의한다).
const USER = { id: 1, email: 'alice@test.com' }

function mockConversations(page: Page, conversations: unknown[]) {
  return page.route('**/api/conversations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations }) })
  })
}

// growth.spec.ts의 mockCharacterApi와 같은 원칙 — GrowPage가 캐릭터와
// 함께 즉시 불러오는 보조 액션(messages/knowledge/usage)에 빈 기본값을
// 준다. 이 파일의 테스트 캐릭터는 profession이 없어 exam 액션은 아예
// 호출되지 않는다.
function mockCharacterApi(page: Page, characters: unknown[]) {
  return page.route('**/api/character**', async (route) => {
    const url = new URL(route.request().url())
    const action = url.searchParams.get('action')
    const method = route.request().method()

    if (method === 'GET' && action === 'messages') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ messages: [], total: 0 }) })
      return
    }
    if (method === 'GET' && action === 'knowledge') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [], total: 0 }) })
      return
    }
    if (method === 'GET' && action === 'usage') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ teachRemaining: 10, teachLimit: 10, studyRemaining: 3, studyLimit: 3 }) })
      return
    }
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters }) })
      return
    }
    // 이 파일의 테스트가 관심 두지 않는 그 외 액션(예: 레벨업/퀴즈
    // 관련 보조 호출)은 안전한 빈 응답으로 받아넘긴다 — route.fallback()
    // 으로 넘기면 더 앞서 등록된 failUnmockedApiCalls의 throw에 걸려
    // 요청이 응답 없이 멈춰버린다(페이지 쪽에서는 영원히 pending).
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

test.describe('로그아웃·재로그인 시 자동저장 데이터 복원', () => {
  test('재로그인하면 같은 계정의 캐릭터 성장치와 대화 목록이 그대로 복원된다', async ({ page }) => {
    await failUnmockedApiCalls(page)

    const character = {
      id: 1,
      user_id: USER.id,
      companion_type: 'nuri',
      stage: 'junior_20s',
      profession: null,
      custom_profession_label: null,
      level: 5,
      exp: 1234,
      mission_unlocked_tier: null,
      focus_percent: 90,
      final_exam_attempts: 0,
      final_exam_passed: false,
      created_at: new Date().toISOString(),
    }
    const conversation = { id: 10, title: '예전 대화', created_at: new Date().toISOString() }

    // --- 1단계: 로그인 상태에서 캐릭터 성장치·대화가 보인다 ---
    await mockMe(page, { user: USER })
    await mockConversations(page, [conversation])
    await mockCharacterApi(page, [character])

    await page.goto('/grow')
    await expect(page.getByTestId('resource-points')).toHaveText('1234')

    // --- 2단계: 로그아웃하면 화면에서 캐릭터 데이터가 즉시 비워진다
    // (다음에 다른 계정으로 로그인해도 이전 계정의 성장치가 잠깐이라도
    // 남아있지 않아야 한다). AuthContext.logout()은 /api/auth/logout만
    // 호출하고 /me를 다시 불러오지 않으므로, 로그아웃 버튼을 누르기
    // 전까지는 여전히 1단계의 "로그인 상태" 모의 응답이 유효해야
    // 버튼이 보인다 — 로그아웃 이후 화면(아래)부터 user:null로 바꾼다. ---
    await page.route('**/api/auth/logout', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    })

    await page.goto('/mypage')
    await page.getByRole('button', { name: '로그아웃' }).click()
    await page.waitForURL('/')

    await mockMe(page, { user: null })
    await mockConversations(page, [])
    await mockCharacterApi(page, [])

    await page.goto('/grow')
    await expect(page.getByText('로그인하면 누리·두리를 키울 수 있어요.')).toBeVisible()
    await expect(page.getByTestId('resource-points')).toHaveCount(0)

    // --- 3단계: 같은 계정으로 다시 로그인하면 서버에 남아있던 성장치·
    // 대화가 그대로 복원된다(초기화되지 않음) ---
    await mockLogin(page, { status: 200, body: { user: USER } })
    await mockMe(page, { user: USER })
    await mockConversations(page, [conversation])
    await mockCharacterApi(page, [character])

    await page.goto('/login')
    await page.getByPlaceholder('이메일').fill(USER.email)
    await page.getByPlaceholder('비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '로그인' }).click()
    await expect(page).toHaveURL('/')

    await page.goto('/grow')
    await expect(page.getByTestId('resource-points')).toHaveText('1234')

    await page.goto('/chat')
    await expect(page.getByRole('main').locator(`a[href="/chat/${conversation.id}"]`)).toBeVisible()
  })

  test('다른 계정으로 로그인하면 이전 계정의 캐릭터·대화가 전혀 보이지 않는다', async ({ page }) => {
    await failUnmockedApiCalls(page)

    const userA = { id: 1, email: 'alice@test.com' }
    const userB = { id: 2, email: 'bob@test.com' }
    const characterA = {
      id: 1,
      user_id: userA.id,
      companion_type: 'nuri',
      stage: 'junior_20s',
      profession: null,
      custom_profession_label: null,
      level: 5,
      exp: 1234,
      mission_unlocked_tier: null,
      focus_percent: 90,
      final_exam_attempts: 0,
      final_exam_passed: false,
      created_at: new Date().toISOString(),
    }

    await mockMe(page, { user: userA })
    await mockConversations(page, [{ id: 10, title: 'A의 대화', created_at: new Date().toISOString() }])
    await mockCharacterApi(page, [characterA])
    await page.goto('/grow')
    await expect(page.getByTestId('resource-points')).toHaveText('1234')

    await page.route('**/api/auth/logout', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    })
    await page.goto('/mypage')
    await page.getByRole('button', { name: '로그아웃' }).click()
    await page.waitForURL('/')

    await mockMe(page, { user: null })
    await mockConversations(page, [])
    await mockCharacterApi(page, [])

    // B는 아직 캐릭터도, 대화도 만든 적 없는 신규 계정 — A의 데이터가
    // 전혀 섞여 보이지 않아야 한다.
    await mockLogin(page, { status: 200, body: { user: userB } })
    await mockMe(page, { user: userB })
    await mockConversations(page, [])
    await mockCharacterApi(page, [])

    await page.goto('/login')
    await page.getByPlaceholder('이메일').fill(userB.email)
    await page.getByPlaceholder('비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '로그인' }).click()
    await expect(page).toHaveURL('/')

    await page.goto('/grow')
    await expect(page.getByText('로그인하면 누리·두리를 키울 수 있어요.')).toHaveCount(0)
    await expect(page.getByTestId('character-create-nuri')).toBeVisible()
    await expect(page.getByTestId('resource-points')).toHaveCount(0)
  })
})
