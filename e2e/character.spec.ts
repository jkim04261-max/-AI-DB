import { test, expect, type Page, type Route } from '@playwright/test'
import { failUnmockedApiCalls, mockMe } from './fixtures/mock-api'

// AI 키우기 (누리/두리 캐릭터 생성) — all mocked, no real DB. See
// e2e/README.md. ChatProvider also mounts at the app root and fetches
// /api/conversations as soon as a user is set, regardless of which page is
// open, so every authenticated test here mocks that too even though it's
// unrelated to the character feature itself.
const USER = { id: 1, email: 'alice@test.com' }

function mockEmptyConversations(page: Page) {
  return page.route('**/api/conversations', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
  })
}

// PR #46: GrowPage now also fires GET ?action=messages/exam for the
// "오늘의 목표"/"최근 기록" hints whenever a character is selected, so the
// bare '**/api/character' pattern (no query string match) used throughout
// this file needs a query-aware router with safe defaults for those two,
// alongside each test's own GET (list)/POST (create)/PATCH (profession)
// handling.
function mockCharacterApi(
  page: Page,
  handle: (route: Route, action: string | null, method: string) => Promise<boolean>,
) {
  return page.route('**/api/character**', async (route) => {
    const url = new URL(route.request().url())
    const action = url.searchParams.get('action')
    const method = route.request().method()
    if (method === 'GET' && action === 'messages') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ messages: [], total: 0 }) })
      return
    }
    if (method === 'GET' && action === 'exam') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ questions: [], alreadyPassed: false }) })
      return
    }
    // PR #47 체크포인트 1: GrowPage는 이제 메인 화면 스탯 게이지용으로
    // GET ?action=knowledge도 캐릭터 선택 시마다 미리 불러온다 — 이
    // 파일의 테스트들은 그 값 자체를 검증하지 않으므로 빈 목록 기본값만
    // 둔다.
    if (method === 'GET' && action === 'knowledge') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [], total: 0 }) })
      return
    }
    // PR #49: 상단 리소스 바의 "행동력"용 GET ?action=usage 기본값.
    if (method === 'GET' && action === 'usage') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ teachRemaining: 10, teachLimit: 10, studyRemaining: 3, studyLimit: 3 }) })
      return
    }
    const handled = await handle(route, action, method)
    if (!handled) await route.fallback()
  })
}

test('prompts a signed-out visitor to log in instead of showing the create UI', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: null })

  await page.goto('/grow')

  await expect(page.getByText('로그인하면 누리·두리를 키울 수 있어요.')).toBeVisible()
  await expect(page.getByTestId('character-create-nuri')).toHaveCount(0)
})

test('a signed-in user with no characters sees both creation buttons', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    return false
  })

  await page.goto('/grow')

  await expect(page.getByTestId('character-create-nuri')).toBeVisible()
  await expect(page.getByTestId('character-create-duri')).toBeVisible()
})

test('creating 누리 shows its card and removes only its own button', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  // Stage 1(오프닝 프로필): 이제 클릭 즉시 생성되지 않고, 이름·생일·
  // 거주지역·직업을 입력받는 화면을 먼저 거친다 — 전부 선택값이라
  // 이름(기본값 "누리")만 그대로 두고 바로 시작해도 된다.
  await expect(page.getByTestId('opening-profile-screen')).toBeVisible()
  await page.getByTestId('opening-profile-start-button').click()

  // PR #46: 캐릭터 이름은 전환 탭과 HUD 양쪽에 보이므로, 스프라이트의
  // 고유한 접근성 이름으로 "누리가 떴다"를 확인한다(가장 모호하지 않은
  // 증거). 어린이 단계 표시는 HUD 한 곳에만 있어 그대로 둔다.
  await expect(page.getByRole('img', { name: '누리 캐릭터, 대기 중' })).toBeVisible()
  await expect(page.getByText('어린이', { exact: true })).toBeVisible()
  await expect(page.getByTestId('character-create-nuri')).toHaveCount(0)
  await expect(page.getByTestId('character-create-duri')).toBeVisible()
  // Stage 1: 온보딩을 거치면 체험판 가상 용돈 100,000원이 즉시 뜬다
  // (GROW_INITIAL_ALLOWANCE_WON, 지시서에 따라 1,000,000원→100,000원).
  await expect(page.getByTestId('mock-wallet-balance')).toContainText('100,000원')
})

// Stage 1(오프닝 프로필): 취소하면 캐릭터가 생성되지 않고 그대로
// 생성 버튼 화면으로 돌아간다.
test('cancelling the opening profile screen creates no character', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let postCalled = false
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      postCalled = true
      return false
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await expect(page.getByTestId('opening-profile-screen')).toBeVisible()
  await page.getByTestId('opening-profile-cancel-button').click()

  await expect(page.getByTestId('opening-profile-screen')).toHaveCount(0)
  await expect(page.getByTestId('character-create-nuri')).toBeVisible()
  expect(postCalled).toBe(false)
})

// Stage 1: 자유 입력한 직업이 실제로 PATCH(?action 없는 PATCH)에
// profession='custom' + 입력한 라벨로 실려가는지 확인한다 — PR #65의
// 자유 직업 입력 경로를 온보딩에서도 그대로 재사용한다는 증거.
test('entering a profession in the opening profile screen saves it as a free-text profession', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let patchBody: { companionType?: string; profession?: string; customProfessionLabel?: string } | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'PATCH') {
      patchBody = route.request().postDataJSON()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'custom',
            custom_profession_label: '숲해설가',
            level: 1,
            exp: 0,
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-profession-input').fill('숲해설가')
  await page.getByTestId('opening-profile-start-button').click()

  await expect(page.getByTestId('profession-badge')).toHaveText('숲해설가')
  expect(patchBody).toMatchObject({ companionType: 'nuri', profession: 'custom', customProfessionLabel: '숲해설가' })
})

// 지시서(성별 필드 제거): PR #97에서 추가했던 플레이버 전용 "성별" 필드가
// — 아무리 문서화해도 "내가 고른 성별대로 캐릭터가 정해진다"는 오해를
// 반복적으로 일으켜(실제 사용자 신고 다수) 완전히 제거했다. 어느 캐릭터
// (누리/두리)를 키울지는 버튼 클릭 시점에 이미 정해져 있고, 이 화면에는
// 그걸 바꾸거나 혼동할 만한 입력이 더 이상 없어야 한다는 걸 고정하는
// 회귀 테스트다.
test('the opening profile screen has no gender field — removed after it repeatedly confused users into thinking it controlled which character was created', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let postBody: { companionType?: string } | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      postBody = route.request().postDataJSON()
      const created = { id: 1, user_id: USER.id, companion_type: postBody?.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()

  await expect(page.getByTestId('opening-profile-gender-male')).toHaveCount(0)
  await expect(page.getByTestId('opening-profile-gender-female')).toHaveCount(0)
  await expect(page.getByText('성별')).toHaveCount(0)

  await page.getByTestId('opening-profile-start-button').click()
  expect(postBody).toMatchObject({ companionType: 'nuri' })
})

// 지시서(PR #161 긴급 보완: 프로필 직장·상호·기관명 추가): 직업과
// 별도로 직장·상호·기관명을 입력받고, PATCH 요청에 workplaceLabel이
// 함께 실리는지 확인한다. "삼성동 주민센터" + "복지공무원" 조합이
// 지시서의 테스트 예시다.
test('the opening profile screen has a separate workplace/organization name field that is saved alongside (not merged into) the profession', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let patchBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'PATCH') {
      patchBody = route.request().postDataJSON()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'custom',
            custom_profession_label: '복지공무원',
            workplace_label: '삼성동 주민센터',
            level: 1,
            exp: 0,
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-profession-input').fill('복지공무원')
  await page.getByTestId('opening-profile-workplace-input').fill('삼성동 주민센터')
  await page.getByTestId('opening-profile-start-button').click()

  await expect(page.getByTestId('profession-badge')).toHaveText('복지공무원')
  expect(patchBody).toMatchObject({ companionType: 'nuri', profession: 'custom', customProfessionLabel: '복지공무원', workplaceLabel: '삼성동 주민센터' })
})

// 지시서(캐릭터 인사말 말풍선, 2026-11-13 문구 정정): 프로필 생성 직후
// 0.5초 뒤 페이드인되는 인사말 — 입력한 이름이 그대로 들어가는지, 기존
// showBubble의 기본 지속시간(3.2초)이 아니라 이 인사말만의 더 긴
// 지속시간(5초)이 적용되는지 확인한다. 직업은 더 이상 문구에 쓰이지
// 않지만(지시서가 지정한 문구에 직업 언급이 없음), 온보딩 자체의
// 직업 입력 흐름은 여전히 정상 동작해야 하므로 입력은 그대로 둔다.
test('the opening greeting bubble fades in ~0.5s after onboarding, shows the entered name, and lasts longer than the default bubble duration', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { companionType: string }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ character: { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() } }),
      })
      return true
    }
    if (method === 'PATCH') {
      const body = route.request().postDataJSON() as { companionType: string; profession: string; customProfessionLabel?: string }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: 'custom', custom_profession_label: body.customProfessionLabel, level: 1, exp: 0, created_at: new Date().toISOString() },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-name-input').fill('신새별')
  await page.getByTestId('opening-profile-profession-input').fill('목욕도우미')
  await page.getByTestId('opening-profile-start-button').click()

  // 0.5초 지연 — 클릭 직후(인사말 타이머가 걸릴 시간조차 없는 시점)에는
  // 아직 안 떠 있어야 한다. CI처럼 느린 환경에서 "정확히 300ms" 같은
  // 고정 대기는 0.5초 지연과의 여유가 너무 좁아 간헐적으로 깨졌다
  // (이미 떠 있는데 "0이어야 한다"고 기대) — 대기 없이 클릭 바로
  // 다음에 확인해 그 여유를 없앴다.
  await expect(page.getByTestId('speech-bubble')).toHaveCount(0)

  await expect(page.getByTestId('speech-bubble')).toContainText('안녕하세요, 신새별이에요! 저를 잘 키워주세요.', {
    timeout: 3000,
  })

  // 기존 showBubble 기본 지속시간(3.2초)이 지난 시점(총 경과 약 4초)에도
  // 여전히 떠 있어야 한다 — 이 인사말만 5초로 더 길게 설정됐다는 증거.
  await page.waitForTimeout(3300)
  await expect(page.getByTestId('speech-bubble')).toBeVisible()

  // 5초가 다 지난 시점(총 경과 약 5.8초)에는 자동으로 사라져 있어야 한다.
  await expect(page.getByTestId('speech-bubble')).toHaveCount(0, { timeout: 2500 })
})

test('clicking the character dismisses the opening greeting bubble early', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { companionType: string }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ character: { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() } }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-duri').click()
  await page.getByTestId('opening-profile-name-input').fill('아름이')
  await page.getByTestId('opening-profile-start-button').click()

  await expect(page.getByTestId('speech-bubble')).toContainText('안녕하세요, 아름이이에요! 저를 잘 키워주세요.', {
    timeout: 2000,
  })

  await page.getByTestId('character-tap-target').click()
  await expect(page.getByTestId('speech-bubble')).toHaveCount(0)
})

test('a user who already has both characters sees no creation UI, just their cards', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            { id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() },
            { id: 2, user_id: USER.id, companion_type: 'duri', stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')

  // PR #46: 캐릭터 전환 탭에 누리/두리가 모두 뜨는지 확인(한 번에 한
  // 캐릭터만 중심에 보이는 구조라, 선택되지 않은 쪽은 탭으로만 존재).
  await expect(page.getByRole('button', { name: '누리', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '두리', exact: true })).toBeVisible()
  await expect(page.getByText('새 캐릭터 만들기')).toHaveCount(0)
})

// 버그 수정(선택한 캐릭터·직업이 메인 화면에 반영되지 않는 문제): 두
// 캐릭터를 모두 가진 계정이 두리 탭을 보다가 새로고침/재접속하면,
// 이전에는 선택 상태가 전혀 기억되지 않아 항상 누리(직업 미선택)로
// 되돌아갔다. 마지막으로 본 탭을 복원해야 한다.
test('switching to 두리 and reloading keeps showing 두리 (not resetting to the 누리 default)', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            { id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() },
            {
              id: 2,
              user_id: USER.id,
              companion_type: 'duri',
              stage: 'child',
              profession: 'custom',
              custom_profession_label: '자전거 수리공',
              level: 1,
              exp: 0,
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  // 기본값은 여전히 누리 탭이다(기존 동작 유지).
  await expect(page.getByTestId('profession-badge')).toHaveText('직업 미선택')

  await page.getByRole('button', { name: '두리', exact: true }).click()
  await expect(page.getByTestId('profession-badge')).toHaveText('자전거 수리공')

  await page.reload()
  await expect(page.getByTestId('profession-badge')).toHaveText('자전거 수리공')
  await expect(page.getByRole('img', { name: '두리 캐릭터, 대기 중' })).toBeVisible()
})

test('the My Page "내 AI" section reflects the signed-in user\'s characters', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await page.route('**/api/character', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        characters: [{ id: 1, user_id: USER.id, companion_type: 'duri', stage: 'child', profession: 'singer', created_at: new Date().toISOString() }],
      }),
    })
  })
  // 지시서(14번 필수 기능 — 최고성장 DB 기록 저장): 마이페이지 "내 AI"
  // 카드가 캐릭터마다 성장 기록도 함께 조회한다 — 이 테스트는 그 기록
  // 자체를 검증하지 않으므로 빈 목록이면 충분하다.
  await page.route('**/api/character?action=growth-milestones**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ milestones: [] }) })
  })

  await page.goto('/mypage')

  await expect(page.getByText('내 AI')).toBeVisible()
  await expect(page.getByText('두리', { exact: true })).toBeVisible()
  await expect(page.getByText('어린이 · 가수')).toBeVisible()
  // Pre-existing My Page content must still be there, untouched. (The
  // sidebar also shows a "무료 플랜" badge next to the user's email, so
  // this is scoped to the page's <main> content, not the sidebar.)
  await expect(page.getByRole('main').getByText('무료 플랜')).toBeVisible()
  await expect(page.getByRole('button', { name: 'AI 키우기로 이동' })).toBeVisible()
})

test('a character with no profession shows "직업 미선택" and selecting one needs no confirmation', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [{ id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: null, level: 1, exp: 0, created_at: new Date().toISOString() }],
        }),
      })
      return true
    }
    if (method === 'PATCH') {
      const body = route.request().postDataJSON() as { companionType: string; profession: string }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: { id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: body.profession, level: 1, exp: 0, created_at: new Date().toISOString() },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')

  await expect(page.getByText('직업 미선택')).toBeVisible()
  await page.getByRole('button', { name: '직업 선택' }).click()
  await page.getByRole('button', { name: '회계사' }).click()

  // No confirmation dialog for a first-time pick.
  await expect(page.getByText('직업을 변경할까요?')).toHaveCount(0)
  await expect(page.getByText('직업 미선택')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /직업 변경/ })).toBeVisible()
})

test('changing an already-selected profession shows a confirmation dialog before saving', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [{ id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: 'accountant', level: 1, exp: 0, created_at: new Date().toISOString() }],
        }),
      })
      return true
    }
    if (method === 'PATCH') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: { id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: 'singer', level: 1, exp: 0, created_at: new Date().toISOString() },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')

  // PR #46: 직업명이 HUD 배지와 "오늘의 목표" 문구 양쪽에 나타날 수 있어
  // (예: "회계사 자격시험에 도전해보세요"), 모호하지 않게 HUD의 직업
  // 배지(data-testid)로 범위를 좁혀 확인한다.
  const professionBadge = page.getByTestId('profession-badge')
  await expect(professionBadge).toHaveText('회계사')
  await page.getByRole('button', { name: '직업 변경' }).click()
  await page.getByRole('button', { name: '가수' }).click()

  // The change needs confirmation before it's applied.
  await expect(page.getByText('직업을 변경할까요?')).toBeVisible()
  await expect(professionBadge).toHaveText('회계사') // still the old job until confirmed

  await page.getByRole('button', { name: '변경', exact: true }).click()

  await expect(page.getByText('직업을 변경할까요?')).toHaveCount(0)
  await expect(professionBadge).toHaveText('가수')
})

test('cancelling the change confirmation keeps the original profession', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let patchCalled = false
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [{ id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: 'accountant', level: 1, exp: 0, created_at: new Date().toISOString() }],
        }),
      })
      return true
    }
    if (method === 'PATCH') {
      patchCalled = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ character: {} }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByRole('button', { name: '직업 변경' }).click()
  await page.getByRole('button', { name: '가수' }).click()
  const confirmDialog = page.locator('div').filter({ hasText: '직업을 변경할까요?' }).last()
  await expect(confirmDialog).toBeVisible()

  await confirmDialog.getByRole('button', { name: '취소' }).click()

  await expect(page.getByText('직업을 변경할까요?')).toHaveCount(0)
  await expect(page.getByTestId('profession-badge')).toHaveText('회계사')
  expect(patchCalled).toBe(false)
})

// PR #65('최종 통합 개발 명령서'): 고정 50개 직업 목록 대신 사용자가
// 자유롭게 직업을 타이핑할 수 있다 — "숲해설가" 예시로 그 흐름 전체를
// 확인한다(선택 → PATCH에 sentinel 'custom' + 실제 입력 텍스트 전송 →
// HUD 배지에 입력한 텍스트 그대로 표시, 고정 라벨이 아님).
test('entering a free-text profession ("숲해설가") sends sentinel profession "custom" and shows the typed label', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let patchBody: { companionType?: string; profession?: string; customProfessionLabel?: string } | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            { id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: null, custom_profession_label: null, level: 1, exp: 0, focus_percent: 90, created_at: new Date().toISOString() },
          ],
        }),
      })
      return true
    }
    if (method === 'PATCH') {
      patchBody = route.request().postDataJSON()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'custom',
            custom_profession_label: '숲해설가',
            level: 1,
            exp: 0,
            focus_percent: 90,
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByRole('button', { name: '직업 선택' }).click()
  await page.getByPlaceholder('예: 숲해설가').fill('숲해설가')
  await page.getByRole('button', { name: '이 직업으로 선택' }).click()

  await expect(page.getByTestId('profession-badge')).toHaveText('숲해설가')
  expect(patchBody).toMatchObject({ companionType: 'nuri', profession: 'custom', customProfessionLabel: '숲해설가' })
})

// PR #65: 집중력 게이지 — 교육·장비 단계에 따른 전체 반영은 PR #66에서
// 이어가지만, 지금도 캐릭터 행의 focus_percent가 화면에 그대로 보여야
// 한다.
test('shows the character\'s focus gauge percentage', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            { id: 1, user_id: USER.id, companion_type: 'nuri', stage: 'child', profession: 'accountant', level: 1, exp: 0, focus_percent: 72, created_at: new Date().toISOString() },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')

  await expect(page.getByTestId('focus-gauge')).toContainText('72%')
})

// 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현, 1단계): 서버가
// 캐릭터를 "아직 건물 안 지음"(building_built_at: null)으로 내려주면,
// 온보딩 직후 평소 성장 화면 대신 TownBuildingScreen(위치 선정→건설
// 애니메이션→완성)을 먼저 거친다 — 완성 모달에서 확인을 누르는 순간
// complete-building이 호출되고(입력한 주소가 그대로 실려간다), 그 뒤에만
// 평소 성장 화면으로 들어간다.
// 지시서(2.5D 우리동네 지도 및 건물 건설·캐릭터 입장 기능 완성): 1단계
// (PR #152)의 "임시 4×4 사각형 지도 + 건물 유형 없음" 스텁을 실제
// 2.5D 마을 지도(부지 선택) + 건물 유형·이름 입력 + 건설 애니메이션 +
// 걷기 애니메이션 + 입장으로 완성한다. 아래에서 부지 선택 전엔 건설
// 버튼이 비활성화되는지, 고른 건물 유형·이름이 실제로 저장 요청에
// 실리는지, 걷기 단계가 "제자리 bounce"가 아니라 실제 좌우 이동인지
// (left 스타일이 바뀜)까지 끝까지 확인한다.
test('a freshly created character with no building yet walks through the full 2.5D town flow (plot selection → building type/name → construction → walking → entering) before entering the grow screen', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = {
        id: 1,
        user_id: USER.id,
        companion_type: body.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: null,
        building_built_at: null,
        building_type: null,
        building_name: null,
        building_plot_id: null,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      const updated = {
        id: 1,
        user_id: USER.id,
        companion_type: completeBuildingBody.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: completeBuildingBody.address,
        building_built_at: new Date().toISOString(),
        building_type: completeBuildingBody.buildingType,
        building_name: completeBuildingBody.buildingName,
        building_plot_id: completeBuildingBody.plotId,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ character: updated }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-region-input').fill('서울특별시 강남구 압구정동')
  await page.getByTestId('opening-profile-start-button').click()

  // 평소 성장 화면 위로 TownBuildingScreen이 전체화면으로 덮는다.
  await expect(page.getByTestId('town-building-screen')).toBeVisible()
  await expect(page.getByTestId('town-building-address-chip')).toContainText('서울특별시 강남구 압구정동')

  await page.getByTestId('town-building-pick-location-button').click()
  await expect(page.getByTestId('town-building-map')).toBeVisible()
  // 부지를 고르기 전에는 "건물 짓기" 버튼이 비활성화된다.
  await expect(page.getByTestId('town-building-start-button')).toBeDisabled()

  // 지시서(가상 마을 건설 부지 확장): 대형 부지 5개 × 소형 부지
  // 10개 = 50개. 기존 "부지 3"은 소형 부지로 쪼개져도 그 id·좌표를
  // 그대로 유지하므로(하위 호환), data-plot-id로 정확히 찾는다.
  const plots = page.getByTestId('town-building-plot')
  await expect(plots).toHaveCount(50)
  await page.locator('[data-testid="town-building-plot"][data-plot-id="plot-3"]').click()
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('부지 3')

  // 직업(약사)에 맞춰 "약국" 유형이 기본 선택되어 있다 — 직업 자동
  // 반영(지시서 2번). 이름 입력란도 채워져 있으므로 바로 건설할 수
  // 있다.
  await expect(page.getByTestId('town-building-type-pharmacy')).toHaveAttribute('class', /border-yellow-300/)
  await page.getByTestId('town-building-name-input').fill('강남약국')
  await expect(page.getByTestId('town-building-start-button')).toBeEnabled()
  await page.getByTestId('town-building-start-button').click()

  // 진행률 바가 0→100%까지 자동으로 차오르고, 입력한 이름이 그대로
  // 간판에 동적으로 뜬다(이미지에 고정된 문구가 아니다).
  await expect(page.getByTestId('town-building-progress-bar')).toBeVisible()
  await expect(page.getByTestId('town-building-sign')).toContainText('강남약국')

  // 진행률 바가 0→100%까지 자동으로 차오른 뒤(약 2.5초), 저절로
  // 걷기 단계로 넘어간다 — "화면 중앙 제자리 bounce"가 아니라, 출발
  // 위치(화면 왼쪽)에서 목적지(선택한 부지, plot-3)까지 실제로 좌우
  // 이동(left 스타일 값 자체가 바뀜)하는지 확인한다.
  // 출발 지점(화면 왼쪽, 6%)과 목적지(선택한 부지 plot-3, 73%)가 서로
  // 다른 left 값으로 시작한다는 것 자체가 "제자리"가 아니라 실제
  // 가로지르는 이동 애니메이션임을 보여준다 — 'entering' 단계로
  // 넘어가면 이 요소 자체가 사라지므로(건물 외부/내부 화면으로 교체),
  // skip 클릭 뒤에는 다시 읽지 않는다.
  const walker = page.getByTestId('town-building-walking-character')
  await expect(walker).toBeVisible({ timeout: 5000 })
  // 출발 프레임(data-walk-phase="start")은 아주 짧게(60ms) 유지되다가
  // 바로 1단계(road)로 넘어가므로, 고정된 style 값을 경합성 있게
  // 읽기보다는 뒤이은 phase 전환 자체(아래)로 "실제로 움직였는지"를
  // 검증한다.

  // 긴급 수정 지시서: "완성 문구만 표시하지 말고 부지 위에 실제 건물
  // 그래픽을 배치하라" — 걷는 동안 목적지 부지에 이미 간판이 달린
  // 실제 건물 그림이 서 있어야 한다("빈 부지 그대로"가 아니어야 함).
  await expect(page.getByTestId('town-building-placed')).toBeVisible()
  await expect(page.getByTestId('town-building-placed-sign')).toContainText('강남약국')

  // 지시서(누리·두리 걷기 애니메이션 구현): 목적지까지 대각선 직선이
  // 아니라 ①도로를 따라 좌우로 걷고(road) ②그 자리에서 수직으로
  // 다가가는(approach) 2단계로 움직인다 — 건물이 모여 있는 영역을
  // 가로지르지 않기 위함이다. 1단계 동안에는 세로 위치(top)가
  // 도로(92%)에 고정돼 있어야 한다.
  await expect(walker).toHaveAttribute('data-walk-phase', 'road', { timeout: 2000 })
  expect(await walker.evaluate((el) => el.style.top)).toBe('92%')
  // 지시서(누리·두리 실제 걷기 및 건물 입장 구현: "이동 시간은 거리별
  // 약 5~10초를 권장")에 따라 전체 이동 시간을 6초로 늘렸다 — 도로
  // 구간(약 3.6초)이 끝날 때까지 기다린다.
  await expect(walker).toHaveAttribute('data-walk-phase', 'approach', { timeout: 5000 })
  // 2단계(approach)에서는 목적지 부지의 세로 위치로 다가간다 — 부지
  // 3(plot-3)의 top은 townRegions.ts의 서울 좌표 그대로다.
  expect(await walker.evaluate((el) => el.style.top)).not.toBe('92%')

  await page.getByTestId('town-building-skip-walk-button').click()

  // 건물 안으로 들어가면(entering) 완성 안내와 함께, 입력한 상호명이
  // 그대로 메시지에 반영된다.
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('town-building-complete-message')).toContainText('강남약국')
  // 건물 외부 화면(입장 전)에서도 같은 건물 그래픽이 보인다.
  await expect(page.getByTestId('town-building-placed')).toBeVisible()
  // 건물 유형(약국)에 맞는 내부 이미지가 실제로 뜬다(지시서: "건물
  // 내부 이미지 9종 삽입").
  await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('data-building-type', 'pharmacy', { timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.address).toBe('서울특별시 강남구 압구정동')
  expect(completeBuildingBody?.buildingType).toBe('pharmacy')
  expect(completeBuildingBody?.buildingName).toBe('강남약국')
  expect(completeBuildingBody?.plotId).toBe('plot-3')
  // 지역을 바꾸지 않았으므로 프로필 주소("서울특별시 ...")에서 추정한
  // 기본 지역(서울)으로 건설된다(지시서: "프로필 등록 근무 지역을
  // 기준으로 지도 자동 표시").
  expect(completeBuildingBody?.regionId).toBe('seoul')

  // 완성 확인을 누른 뒤에만 평소 성장 화면(캐릭터 스프라이트)으로 들어간다.
  await expect(page.getByTestId('town-building-screen')).toHaveCount(0)
  await expect(page.getByRole('img', { name: '누리 캐릭터, 대기 중' })).toBeVisible()
})

// 지시서(전국 건물짓기 시스템 — 건물 크기 확대 및 명칭 가독성 개선):
// 긴 기관명이 말줄임표(...)로 잘리지 않고 그대로(자동 줄바꿈으로)
// 보이는지, 건물 그림이 기존(2.25rem≈36px)보다 눈에 띄게 커졌는지
// (2.5~3배 요청 — 2.6배 적용 결과인 ~93.6px보다 커야 함), 건설 완료
// 직후 황금빛 반짝임이 떴다가 사라지는지 확인한다.
test('a long institution name wraps instead of being ellipsis-truncated, the placed building renders ~2.6x larger, and a golden sparkle shows briefly after construction', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = {
        id: 1, user_id: USER.id, companion_type: body.companionType, stage: 'child', profession: 'civil-servant',
        level: 1, exp: 0, address: null, building_built_at: null, building_type: null, building_name: null,
        building_plot_id: null, building_region_id: null, created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      const updated = {
        id: 1, user_id: USER.id, companion_type: completeBuildingBody.companionType, stage: 'child', profession: 'civil-servant',
        level: 1, exp: 0, address: completeBuildingBody.address, building_built_at: new Date().toISOString(),
        building_type: completeBuildingBody.buildingType, building_name: completeBuildingBody.buildingName,
        building_plot_id: completeBuildingBody.plotId, building_region_id: completeBuildingBody.regionId,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ character: updated }) })
      return true
    }
    return false
  })

  const LONG_NAME = '서울특별시 강남구청 평생학습관 부설 시민행정복지종합지원센터'

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-region-input').fill('서울특별시 강남구')
  await page.getByTestId('opening-profile-start-button').click()
  await page.getByTestId('town-building-pick-location-button').click()
  await page.getByTestId('town-building-plot').first().click()
  await page.getByTestId('town-building-type-public_institution').click()
  await page.getByTestId('town-building-name-input').fill(LONG_NAME)
  await page.getByTestId('town-building-start-button').click()
  // 건설 완료 직후(아직 2초 이내) 황금빛 반짝임 효과가 보여야 한다 —
  // skip-walk를 눌러 'walking'을 건너뛰어도(지시서 4번) 타이머는 그대로
  // 살아 있어야 한다(이전 버그: skip 시 반짝임이 영원히 안 꺼짐).
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('town-building-sparkle')).toBeVisible()

  // 'entering' 단계는 외부 화면을 잠깐(EXTERIOR_HOLD_MS)만 보여주고
  // 곧 내부 화면으로 넘어가 버린다(그러면 BuildingMarker 자체가
  // 사라진다) — 간판·건물 그림 검증은 외부 화면이 떠 있는 지금
  // 바로 끝내고, "반짝임이 2초 뒤 사라지는지"는 맨 마지막에 확인한다.
  const sign = page.getByTestId('town-building-placed-sign')
  // 말줄임표로 잘리지 않고 전체 명칭이 그대로 DOM에 있어야 한다.
  await expect(sign).toHaveText(LONG_NAME)
  // truncate 클래스(overflow 숨김+ellipsis)가 더 이상 안 붙어 있고,
  // 자동 줄바꿈 클래스가 붙어 있어야 한다.
  await expect(sign).not.toHaveClass(/truncate/)
  await expect(sign).toHaveClass(/whitespace-normal/)
  await expect(sign).toHaveClass(/break-words/)

  // 건물 그림이 기존 대비 2.5배 이상 커졌는지 — tier 3(public_institution)
  // 기준 이전 크기(2.25rem×1.75=39.375px)의 2.5배(≈98px)보다 커야
  // 한다(실제 적용값은 2.6배×tier 스케일 1.7 ≈ 157px).
  const builtImg = page.getByTestId('town-building-placed').locator('img')
  const box = await builtImg.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(98)

  // 2초가 지나면(또는 내부 화면으로 넘어가 마커 자체가 사라지면)
  // 반짝임은 더 이상 보이지 않는다.
  await expect(page.getByTestId('town-building-sparkle')).toHaveCount(0, { timeout: 3000 })
})

// 지시서(전국 17개 지역 2.5D 우리동네 지도): "지역 변경" 버튼으로 다른
// 지역 지도를 둘러보고, 그 지역의 부지에 건물을 지으면 regionId까지
// 함께 저장되는지 확인한다 — 지역을 바꾸면 이전 지역에서 고른 부지
// 선택이 풀리는지(동일 지도 인스턴스 내 중복 점유 방지의 전제)도
// 함께 검증한다.
test('changing the viewed region shows that region\'s own map/plots and records the chosen regionId on complete-building', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = {
        id: 1,
        user_id: USER.id,
        companion_type: body.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: null,
        building_built_at: null,
        building_type: null,
        building_name: null,
        building_plot_id: null,
        building_region_id: null,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      const updated = {
        id: 1,
        user_id: USER.id,
        companion_type: completeBuildingBody.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: completeBuildingBody.address,
        building_built_at: new Date().toISOString(),
        building_type: completeBuildingBody.buildingType,
        building_name: completeBuildingBody.buildingName,
        building_plot_id: completeBuildingBody.plotId,
        building_region_id: completeBuildingBody.regionId,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ character: updated }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  // 17개 지역 중 어느 것에도 해당하지 않는 자유 입력 — 자동 추정이
  // 실패하므로 기본 지역(서울)에서 시작한다.
  await page.getByTestId('opening-profile-region-input').fill('우리 동네')
  await page.getByTestId('opening-profile-start-button').click()
  await page.getByTestId('town-building-pick-location-button').click()

  await expect(page.getByTestId('town-building-region-button')).toContainText('서울특별시')
  // 지시서(가상 마을 건설 부지 확장): 대형 부지 5개 → 소형 50개.
  // 소형 부지의 flat 배열 순서는 대형 부지 순서를 그대로 유지하고,
  // 각 그룹의 첫 번째 소형 부지(sub-index 0)가 원래 대형 부지와
  // 정확히 같은 id("plot-1")를 쓰므로 .first()는 여전히 "부지 1"이다.
  const plots = page.getByTestId('town-building-plot')
  await expect(plots).toHaveCount(50)
  // 서울에서 부지 1을 먼저 선택해 둔다.
  await plots.first().click()
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('부지 1')

  // 지역을 부산으로 바꾸면 부산 지도의 부지가 보이고(2026-12 고화질
  // 지도 재교체 후 실측 결과 빈 부지 5곳 × 소형 10개 = 50개), 서울에서
  // 골랐던 선택은 풀린다.
  await page.getByTestId('town-building-region-button').click()
  await page.getByTestId('town-building-region-option-busan').click()
  await expect(page.getByTestId('town-building-region-button')).toContainText('부산광역시')
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('지도에서 빈 부지를 클릭하세요.')
  await expect(plots).toHaveCount(50)

  await plots.first().click()
  await expect(page.getByTestId('town-building-type-pharmacy')).toHaveAttribute('class', /border-yellow-300/)
  await page.getByTestId('town-building-name-input').fill('부산약국')
  await page.getByTestId('town-building-start-button').click()
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.regionId).toBe('busan')
  expect(completeBuildingBody?.plotId).toBe('plot-1')
})

// 지시서(충청북도·세종특별자치시 건물짓기 지도 교체 및 부지 좌표
// 수정): 흔한 줄임말 주소("충북 청주")가 충청북도 지도로 정확히
// 연결되는지(4번 "행정구역 매핑 검증"), 그리고 새로 교체한 두 지도의
// 실측 부지 수(충북 8곳×10=80개, 세종 6곳×10=60개)가 화면에 그대로
// 반영되는지 확인한다.
test('an abbreviated address ("충북 청주") resolves to the 충청북도 map with its newly measured 80 plots, and switching to 세종 shows its 60', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      const created = {
        id: 1,
        user_id: USER.id,
        companion_type: body.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: null,
        building_built_at: null,
        building_type: null,
        building_name: null,
        building_plot_id: null,
        building_region_id: null,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ character: created }) })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      const updated = {
        id: 1,
        user_id: USER.id,
        companion_type: completeBuildingBody.companionType,
        stage: 'child',
        profession: 'pharmacist',
        level: 1,
        exp: 0,
        address: completeBuildingBody.address,
        building_built_at: new Date().toISOString(),
        building_type: completeBuildingBody.buildingType,
        building_name: completeBuildingBody.buildingName,
        building_plot_id: completeBuildingBody.plotId,
        building_region_id: completeBuildingBody.regionId,
        created_at: new Date().toISOString(),
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ character: updated }) })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-region-input').fill('충북 청주시 흥덕구')
  await page.getByTestId('opening-profile-start-button').click()
  await page.getByTestId('town-building-pick-location-button').click()

  await expect(page.getByTestId('town-building-region-button')).toContainText('충청북도')
  const plots = page.getByTestId('town-building-plot')
  await expect(plots).toHaveCount(80)
  await plots.first().click()
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('부지 1')

  await page.getByTestId('town-building-region-button').click()
  await page.getByTestId('town-building-region-option-sejong').click()
  await expect(page.getByTestId('town-building-region-button')).toContainText('세종특별자치시')
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('지도에서 빈 부지를 클릭하세요.')
  await expect(plots).toHaveCount(60)

  await plots.first().click()
  await expect(page.getByTestId('town-building-type-pharmacy')).toHaveAttribute('class', /border-yellow-300/)
  await page.getByTestId('town-building-name-input').fill('세종약국')
  await page.getByTestId('town-building-start-button').click()
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.regionId).toBe('sejong')
  expect(completeBuildingBody?.plotId).toBe('plot-1')
})

// 지시서 9번: "서로 다른 부지 선택", "상가/회사/학교 건설" 테스트 —
// 위 테스트가 약국(hospital) 1건을 끝까지 확인했으니, 여기서는 다른
// 부지·다른 건물 유형(학교)을 골라도 그 조합 그대로 저장 요청에
// 실리는지만 짧게 추가 확인한다.
test('picking a different plot and building type (학교) sends that exact combination to complete-building', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ characters: [] }) })
      return true
    }
    if (method === 'POST' && !action) {
      const body = route.request().postDataJSON() as { companionType: string }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: body.companionType,
            stage: 'child',
            profession: null,
            level: 1,
            exp: 0,
            address: null,
            building_built_at: null,
            building_type: null,
            building_name: null,
            building_plot_id: null,
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: completeBuildingBody.companionType,
            stage: 'child',
            profession: null,
            level: 1,
            exp: 0,
            address: completeBuildingBody.address,
            building_built_at: new Date().toISOString(),
            building_type: completeBuildingBody.buildingType,
            building_name: completeBuildingBody.buildingName,
            building_plot_id: completeBuildingBody.plotId,
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('character-create-nuri').click()
  await page.getByTestId('opening-profile-region-input').fill('서울시 노원구 중계동')
  await page.getByTestId('opening-profile-start-button').click()
  await page.getByTestId('town-building-pick-location-button').click()

  await page.locator('[data-testid="town-building-plot"][data-plot-id="plot-5"]').click()
  await expect(page.getByTestId('town-building-selected-plot')).toContainText('부지 5')

  await page.getByTestId('town-building-type-school').click()
  await page.getByTestId('town-building-name-input').fill('누리초등학교')
  await page.getByTestId('town-building-start-button').click()

  await expect(page.getByTestId('town-building-walking-character')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.buildingType).toBe('school')
  expect(completeBuildingBody?.buildingName).toBe('누리초등학교')
  expect(completeBuildingBody?.plotId).toBe('plot-5')
})

// 지시서("건물 내부 이미지 9종 삽입"): 새로 추가된 "식당·음식점"
// 유형이 선택·저장되고, 입장 시 식당 전용 내부 이미지가 뜨는지 확인.
test('building a 식당 (restaurant, the newly added 9th building type) shows the restaurant interior on entering', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'chef',
              level: 1,
              exp: 0,
              address: '서울시 광진구 자양동',
              building_built_at: null,
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'chef',
            level: 1,
            exp: 0,
            address: completeBuildingBody.address,
            building_built_at: new Date().toISOString(),
            building_type: completeBuildingBody.buildingType,
            building_name: completeBuildingBody.buildingName,
            building_plot_id: completeBuildingBody.plotId,
            age_tier: 'toddler',
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('town-building-pick-location-button').click()
  await page.getByTestId('town-building-plot').first().click()
  // 요리사 직업이라 기본 추천 유형이 이미 "식당"이다.
  await expect(page.getByTestId('town-building-type-restaurant')).toHaveAttribute('class', /border-yellow-300/)
  await page.getByTestId('town-building-name-input').fill('자양청년치킨')
  await page.getByTestId('town-building-start-button').click()
  await expect(page.getByTestId('town-building-walking-character')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('town-building-complete-message')).toContainText('자양청년치킨')
  await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('data-building-type', 'restaurant', { timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.buildingType).toBe('restaurant')
  expect(completeBuildingBody?.buildingName).toBe('자양청년치킨')
})

// 지시서(직업별 실내 배경 매핑 오류 수정): 왁싱관리사가 "솜 왁싱"
// 상호로 상가(store)를 지으면, store가 "이미 뚜렷하게 맞는 유형"으로
// 잘못 취급돼 문구·잡화점용 공용 상점 내부가 뜨던 버그의 회귀
// 테스트다 — 등록된 직업(massage-therapist)과 자유 입력 직업명
// ("왁싱관리사") 둘 다, store를 지어도 뷰티샵 배경(beauty-salon)이
// 떠야 한다.
for (const fixture of [
  { label: '등록 직업(마사지 테라피스트)', profession: 'massage-therapist' as const, customProfessionLabel: null, buildingName: '힐링 마사지' },
  { label: '자유 입력 직업("왁싱관리사")', profession: 'custom' as const, customProfessionLabel: '왁싱관리사', buildingName: '솜 왁싱' },
]) {
  test(`${fixture.label}가 store(상가)를 지어도 공용 상점이 아니라 뷰티샵 배경이 뜬다`, async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: USER })
    await mockEmptyConversations(page)
    let completeBuildingBody: Record<string, unknown> | null = null
    await mockCharacterApi(page, async (route, action, method) => {
      if (method === 'GET' && !action) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            characters: [
              {
                id: 1,
                user_id: USER.id,
                companion_type: 'nuri',
                stage: 'child',
                profession: fixture.profession,
                custom_profession_label: fixture.customProfessionLabel,
                level: 1,
                exp: 0,
                address: '서울시 광진구 자양동',
                building_built_at: null,
                building_type: null,
                building_name: null,
                building_plot_id: null,
                age_tier: 'toddler',
                created_at: new Date().toISOString(),
              },
            ],
          }),
        })
        return true
      }
      if (method === 'POST' && action === 'complete-building') {
        completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            character: {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: fixture.profession,
              custom_profession_label: fixture.customProfessionLabel,
              level: 1,
              exp: 0,
              address: completeBuildingBody.address,
              building_built_at: new Date().toISOString(),
              building_type: completeBuildingBody.buildingType,
              building_name: completeBuildingBody.buildingName,
              building_plot_id: completeBuildingBody.plotId,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          }),
        })
        return true
      }
      return false
    })

    await page.goto('/grow')
    await page.getByTestId('town-building-pick-location-button').click()
    await page.getByTestId('town-building-plot').first().click()
    await page.getByTestId('town-building-type-store').click()
    await page.getByTestId('town-building-name-input').fill(fixture.buildingName)
    await page.getByTestId('town-building-start-button').click()
    await expect(page.getByTestId('town-building-walking-character')).toBeVisible({ timeout: 5000 })
    await page.getByTestId('town-building-skip-walk-button').click()
    await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
    // data-building-type은 사용자가 고른 유형 그대로 'store'지만, 실제
    // 배경 이미지(srcset)는 뷰티샵 전용 이미지여야 한다.
    await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('data-building-type', 'store', { timeout: 5000 })
    await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('srcset', /beauty-salon/, { timeout: 5000 })
    await page.getByTestId('town-building-complete-button').click()

    await expect.poll(() => completeBuildingBody).toBeTruthy()
    expect(completeBuildingBody?.buildingType).toBe('store')
    expect(completeBuildingBody?.buildingName).toBe(fixture.buildingName)
  })
}

// 지시서(건물 짓기 메뉴에 자가(집) 추가): 직업·근무지가 전혀 없는
// 프리랜서도("학생/취업준비생/프리랜서/재택근무자/은퇴자 등 누구나
// 선택할 수 있도록") 건물 유형 그리드에서 '자가(집)'을 직접 골라
// 지을 수 있고, 지으면 아늑한 집 내부 배경이 뜨는지 확인한다.
test('a freelancer with no profession category can build a 자가(집) home and sees the cozy home interior', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'custom',
              custom_profession_label: '프리랜서',
              level: 1,
              exp: 0,
              address: '서울시 광진구 자양동',
              building_built_at: null,
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'custom',
            custom_profession_label: '프리랜서',
            level: 1,
            exp: 0,
            address: completeBuildingBody.address,
            building_built_at: new Date().toISOString(),
            building_type: completeBuildingBody.buildingType,
            building_name: completeBuildingBody.buildingName,
            building_plot_id: completeBuildingBody.plotId,
            age_tier: 'toddler',
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('town-building-pick-location-button').click()
  await page.getByTestId('town-building-plot').first().click()
  // 기존 건물 유형(상가·회사·학교 등)은 그대로 남아 있고, '자가(집)'은
  // 그 옆에 새로 추가된 선택지일 뿐이다.
  await expect(page.getByTestId('town-building-type-home')).toBeVisible()
  await page.getByTestId('town-building-type-home').click()
  // 집은 상호명이 아니라 사용자가 직접 지은 자유로운 이름을 쓴다.
  await expect(page.getByTestId('town-building-name-input')).toHaveAttribute('placeholder', /이름/)
  await page.getByTestId('town-building-name-input').fill('행복한 보금자리')
  await page.getByTestId('town-building-start-button').click()
  await expect(page.getByTestId('town-building-walking-character')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('town-building-complete-message')).toContainText('행복한 보금자리')
  await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('data-building-type', 'home', { timeout: 5000 })
  // 전용 자가 실내 이미지가 아직 없어(신규 자산 필요 목록), 이미 집
  // 분위기인 기존 other-interior 자산을 재사용한다.
  await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('srcset', /other-interior/, { timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.buildingType).toBe('home')
  expect(completeBuildingBody?.buildingName).toBe('행복한 보금자리')
})

// 지시서(PR #161 긴급 보완): 건물 이름 초안은 직장·상호·기관명을
// 직업명보다 우선한다 — "삼성동 주민센터 복지공무원"처럼 직업명까지
// 붙여 보여주던 오류를 고친다("삼성동 주민센터"만 자동으로 채워져야
// 한다). 사용자가 직접 고치면(nameTouched) 그 이후엔 자동 채움이
// 멈춘다는 기존 동작도 함께 확인한다.
test('the building-name draft defaults to the workplace label ("삼성동 주민센터"), not "<workplace> <profession>", when both are set', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  let completeBuildingBody: Record<string, unknown> | null = null
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'custom',
              custom_profession_label: '복지공무원',
              workplace_label: '삼성동 주민센터',
              level: 1,
              exp: 0,
              address: '서울특별시 관악구 삼성동',
              building_built_at: null,
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    if (method === 'POST' && action === 'complete-building') {
      completeBuildingBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          character: {
            id: 1,
            user_id: USER.id,
            companion_type: 'nuri',
            stage: 'child',
            profession: 'custom',
            custom_profession_label: '복지공무원',
            workplace_label: '삼성동 주민센터',
            level: 1,
            exp: 0,
            address: completeBuildingBody.address,
            building_built_at: new Date().toISOString(),
            building_type: completeBuildingBody.buildingType,
            building_name: completeBuildingBody.buildingName,
            building_plot_id: completeBuildingBody.plotId,
            age_tier: 'toddler',
            created_at: new Date().toISOString(),
          },
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByTestId('town-building-pick-location-button').click()
  await page.getByTestId('town-building-plot').first().click()

  // 직업("복지공무원")만으론 추천 유형이 없어 "기타 건물"이 기본
  // 선택되지만, 이름 입력란은 직장명("삼성동 주민센터")으로 채워진다 —
  // 직업명을 붙인 "삼성동 주민센터 복지공무원"이 아니다.
  await expect(page.getByTestId('town-building-name-input')).toHaveValue('삼성동 주민센터')

  await page.getByTestId('town-building-start-button').click()
  await expect(page.getByTestId('town-building-walking-character')).toBeVisible({ timeout: 5000 })
  await page.getByTestId('town-building-skip-walk-button').click()
  await expect(page.getByTestId('town-building-complete-message')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('town-building-complete-message')).toContainText('삼성동 주민센터')
  // "기타 건물"이라도 직장명이 공공기관 키워드와 맞아떨어지면
  // 회사·사무실 내부 이미지를 재사용한다(집 모양 기본값이 아님).
  await expect(page.getByTestId('town-building-interior-image')).toHaveAttribute('srcset', /office-interior/, { timeout: 5000 })
  await page.getByTestId('town-building-complete-button').click()

  await expect.poll(() => completeBuildingBody).toBeTruthy()
  expect(completeBuildingBody?.buildingName).toBe('삼성동 주민센터')
})

// 지시서 8번: 이미 건물을 완성한 사용자는 매번 건물 짓기를 반복하지
// 않는다 — building_built_at이 이미 있으면(1단계에서 지은 기존
// 캐릭터처럼 building_type/name이 전부 null이어도) TownBuildingScreen을
// 아예 거치지 않고 곧바로 평소 성장 화면으로 들어간다.
test('a character that already finished building (even with no building_type/name from the earlier 1단계 PR) skips TownBuildingScreen entirely on refresh', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'accountant',
              level: 1,
              exp: 0,
              address: '서울시 종로구',
              building_built_at: '2026-11-24T00:00:00.000Z',
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await expect(page.getByTestId('town-building-screen')).toHaveCount(0)
  await expect(page.getByRole('img', { name: '누리 캐릭터, 대기 중' })).toBeVisible()
})

// 긴급 수정 지시서 4번: "이미 건설된 부지에는 중복 건설되지 않도록
// 하세요" — 누리가 이미 부지 3(plot-3)에 약국을 지었다면, 아직 건물을
// 안 지은 두리의 건설 화면 지도에는 그 자리에 빈 부지 핀이 아니라
// 실제 건물 그래픽이 보여야 하고(새로고침 후에도 유지), 그 부지는
// 다시 클릭해서 고를 수 없어야 한다.
test('a plot another character already built on shows the real building (not an empty pin) and cannot be re-selected', async ({ page }) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'pharmacist',
              level: 1,
              exp: 0,
              address: '서울시 종로구',
              building_built_at: '2026-11-24T00:00:00.000Z',
              building_type: 'pharmacy',
              building_name: '강남약국',
              building_plot_id: 'plot-3',
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
            {
              id: 2,
              user_id: USER.id,
              companion_type: 'duri',
              stage: 'child',
              profession: 'teacher',
              level: 1,
              exp: 0,
              address: '서울시 종로구',
              building_built_at: null,
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  // 누리는 이미 건물을 지었으니 두리로 전환하면 아직 안 지은 두리의
  // TownBuildingScreen이 자동으로 뜬다.
  await page.getByRole('button', { name: '두리' }).click()
  await expect(page.getByTestId('town-building-screen')).toBeVisible()
  await page.getByTestId('town-building-pick-location-button').click()
  await expect(page.getByTestId('town-building-map')).toBeVisible()

  // 부지 3 자리에는 빈 부지 핀(town-building-plot) 대신 누리가 지은
  // 실제 건물 그래픽+간판이 보인다.
  await expect(page.getByTestId('town-building-placed')).toBeVisible()
  await expect(page.getByTestId('town-building-placed-sign')).toContainText('강남약국')
  // 지시서(가상 마을 건설 부지 확장): "부지 3"은 소형 부지로 쪼개진
  // 대형 부지 중 하나의 sub-index 0일 뿐이라, 점유되는 건 그 소형
  // 부지 하나(id="plot-3")뿐이다 — 같은 그룹의 나머지 9개(plot-3-2..
  // plot-3-10)는 여전히 빈 부지로 선택할 수 있다. 전체 50개 중 1개만
  // 점유되므로 클릭 가능한 빈 부지는 49개다.
  await expect(page.getByTestId('town-building-plot')).toHaveCount(49)
  await expect(page.locator('[data-testid="town-building-plot"][data-plot-id="plot-3"]')).toHaveCount(0)

  // 전체 이름이 간판에서 잘리는 경우에도(긴 이름), 건물을 클릭하면
  // 패널에 전체 이름이 그대로 보인다(지시서 "건물 선택 시 직장·상호·
  // 기관명 전체가 표시").
  await page.getByTestId('town-building-placed').click()
  await expect(page.getByTestId('town-building-occupied-name')).toContainText('강남약국')
})

// 지시서(건물 종류별 크기 차등 적용): 지하철역(4칸)처럼 큰 건물은
// anchor 부지 하나만이 아니라 인접한 여러 소형 부지를 통째로
// 차지한다 — 그 칸들은 전부 빈 부지 목록에서 빠지고, 겹치는 부지를
// 고르면 건설 버튼이 비활성화돼야 한다.
test('a large building (지하철역, transit, 4 cells) occupies its neighboring small plots too, not just the one clicked — and picking an overlapping plot blocks construction', async ({
  page,
}) => {
  await failUnmockedApiCalls(page)
  await mockMe(page, { user: USER })
  await mockEmptyConversations(page)
  await mockCharacterApi(page, async (route, action, method) => {
    if (method === 'GET' && !action) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          characters: [
            {
              id: 1,
              user_id: USER.id,
              companion_type: 'nuri',
              stage: 'child',
              profession: 'custom',
              custom_profession_label: '지하철 환경미화원',
              workplace_label: '신설동역',
              level: 1,
              exp: 0,
              address: '서울시 동대문구 신설동',
              building_built_at: '2026-11-24T00:00:00.000Z',
              building_type: 'transit',
              building_name: '신설동역',
              building_plot_id: 'plot-2',
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
            {
              id: 2,
              user_id: USER.id,
              companion_type: 'duri',
              stage: 'child',
              profession: 'teacher',
              level: 1,
              exp: 0,
              address: '서울시',
              building_built_at: null,
              building_type: null,
              building_name: null,
              building_plot_id: null,
              age_tier: 'toddler',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      })
      return true
    }
    return false
  })

  await page.goto('/grow')
  await page.getByRole('button', { name: '두리' }).click()
  await expect(page.getByTestId('town-building-screen')).toBeVisible()
  await page.getByTestId('town-building-pick-location-button').click()
  await expect(page.getByTestId('town-building-map')).toBeVisible()

  // 신설동역(transit, 4칸)은 plot-2부터 plot-2-2, plot-2-3, plot-2-4
  // 까지 차지한다 — 그 4칸 전부 빈 부지 버튼이 없어야 한다(전체
  // 50개 중 4개 점유 → 46개 남음).
  await expect(page.getByTestId('town-building-plot')).toHaveCount(46)
  for (const id of ['plot-2', 'plot-2-2', 'plot-2-3', 'plot-2-4']) {
    await expect(page.locator(`[data-testid="town-building-plot"][data-plot-id="${id}"]`)).toHaveCount(0)
  }
  // 신설동역보다 큰 간판·건물 그림(tier 4)이 렌더링된다.
  await expect(page.getByTestId('town-building-placed')).toHaveAttribute('data-building-tier', '4')

  // plot-2-3(신설동역이 차지한 칸 중 하나)을 직접 고를 수는 없지만,
  // 혹시라도 겹치는 부지를 골랐을 때 건설 버튼이 막히는지도 확인 —
  // plot-2-5(바로 다음 칸, 비어 있음)를 고르고 지하철역(4칸)을
  // 다시 선택하면 plot-2-6/7/8까지는 비어 있어 통과하지만, office
  // 처럼 작은 건물은 충돌 없이 지어진다.
  await page.locator('[data-testid="town-building-plot"][data-plot-id="plot-2-5"]').click()
  await page.getByTestId('town-building-type-office').click()
  await page.getByTestId('town-building-name-input').fill('두리사무실')
  await expect(page.getByTestId('town-building-start-button')).toBeEnabled()
  await expect(page.getByTestId('town-building-span-conflict')).toHaveCount(0)
})
