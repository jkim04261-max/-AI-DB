import { test, expect } from '@playwright/test'
import { failUnmockedApiCalls, mockMe, mockLogin, mockEmptyCharacters } from './fixtures/mock-api'

// Every scenario here is mocked — no real /api/auth/* call reaches a
// network, Postgres, or AUTH_SECRET. See e2e/README.md.
test.describe('login', () => {
  test('renders the login form', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/login')

    await expect(page.getByPlaceholder('이메일')).toBeVisible()
    await expect(page.getByPlaceholder('비밀번호')).toBeVisible()
    await expect(page.getByRole('button', { name: '로그인' })).toBeVisible()
    await expect(page.getByText('비밀번호를 잊으셨나요?')).toBeVisible()
  })

  test('shows a server-provided error on invalid credentials, without navigating away', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })
    await mockLogin(page, { status: 401, body: { error: '이메일 또는 비밀번호가 올바르지 않아요.' } })

    await page.goto('/login')
    await page.getByPlaceholder('이메일').fill('nobody@test.com')
    await page.getByPlaceholder('비밀번호').fill('wrong-password')
    await page.getByRole('button', { name: '로그인' }).click()

    await expect(page.getByText('이메일 또는 비밀번호가 올바르지 않아요.')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('navigates to home after a successful login', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })
    await mockLogin(page, { status: 200, body: { user: { id: 1, email: 'alice@test.com' } } })
    // AuthContext re-fetches /me right after a successful login to pick
    // up daily-limit fields — the second call must also succeed.
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'alice@test.com' } }),
      })
    })
    // ChatProvider fetches the conversation list as soon as `user` is set,
    // immediately after a successful login — must be mocked too.
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    // GrowthProvider does the same for /api/character.
    await mockEmptyCharacters(page)

    await page.goto('/login')
    await page.getByPlaceholder('이메일').fill('alice@test.com')
    await page.getByPlaceholder('비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '로그인' }).click()

    await expect(page).toHaveURL('/')
  })

  test('the browser blocks submit when the email field is empty (native required validation)', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/login')
    await page.getByPlaceholder('비밀번호').fill('something12')
    await page.getByRole('button', { name: '로그인' }).click()

    // No login request should have been attempted — still on /login.
    await expect(page).toHaveURL(/\/login$/)
    const isValid = await page.getByPlaceholder('이메일').evaluate((el: HTMLInputElement) => el.checkValidity())
    expect(isValid).toBe(false)
  })
})

test.describe('signup', () => {
  test('requires both agreement checkboxes before the submit button is enabled', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/signup')
    const submit = page.getByRole('button', { name: '회원가입' })
    await expect(submit).toBeDisabled()

    await page.locator('label').filter({ hasText: '이용약관' }).getByRole('checkbox').check()
    await expect(submit).toBeDisabled()

    await page.locator('label').filter({ hasText: '개인정보처리방침' }).getByRole('checkbox').check()
    await expect(submit).toBeEnabled()
  })

  test('rejects a mismatched password confirmation client-side, without calling the API', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/signup')
    await page.getByPlaceholder('이메일').fill('new@test.com')
    await page.getByPlaceholder('비밀번호 (8자 이상)').fill('longenough1')
    await page.getByPlaceholder('비밀번호 확인').fill('different1')
    await page.locator('label').filter({ hasText: '이용약관' }).getByRole('checkbox').check()
    await page.locator('label').filter({ hasText: '개인정보처리방침' }).getByRole('checkbox').check()
    await page.getByRole('button', { name: '회원가입' }).click()

    await expect(page.getByText('비밀번호가 일치하지 않아요.')).toBeVisible()
  })

  // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장): 일반
  // 이메일(네이버 등) 가입이 성공하면 바로 홈으로 이동하지 않고, 인증
  // 메일을 보냈다는 안내 화면을 먼저 보여준다.
  test('a successful signup with a non-Gmail address shows an email-sent confirmation before continuing', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })
    await page.route('**/api/auth/signup', async (route) => {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'person@naver.com', emailVerified: false }, emailSent: true }),
      })
    })
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'person@naver.com', emailVerified: false } }),
      })
    })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)

    await page.goto('/signup')
    await page.getByPlaceholder('이메일').fill('person@naver.com')
    await page.getByPlaceholder('비밀번호 (8자 이상)').fill('longenough1')
    await page.getByPlaceholder('비밀번호 확인').fill('longenough1')
    await page.locator('label').filter({ hasText: '이용약관' }).getByRole('checkbox').check()
    await page.locator('label').filter({ hasText: '개인정보처리방침' }).getByRole('checkbox').check()
    await page.getByRole('button', { name: '회원가입' }).click()

    await expect(page.getByText('가입 완료!')).toBeVisible()
    await expect(page.getByText('인증 메일을 보냈어요')).toBeVisible()
    // 아직 홈으로 이동하지 않은 상태 — "계속하기"를 눌러야 이동한다.
    await expect(page).toHaveURL(/\/signup$/)
    await page.getByRole('button', { name: '계속하기' }).click()
    await expect(page).toHaveURL('/')
  })
})

// 지시서(3번 "이메일 소유권 인증 필수"): 인증 메일 링크(/verify-email?token=...)
// 가 여는 화면.
test.describe('verify-email', () => {
  test('a valid token shows success and a 시작하기 button', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })
    await page.route('**/api/auth/verify-email', async (route) => {
      const body = route.request().postDataJSON() as { token?: string }
      expect(body.token).toBe('good-token')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: '이메일 인증이 완료됐어요!' }) })
    })

    await page.goto('/verify-email?token=good-token')

    await expect(page.getByText('이메일 인증이 완료됐어요!')).toBeVisible()
    await expect(page.getByRole('button', { name: '시작하기' })).toBeVisible()
  })

  test('an invalid/expired token shows the server error message', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })
    await page.route('**/api/auth/verify-email', async (route) => {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: '링크가 올바르지 않거나 만료됐어요. 인증 메일을 다시 받아주세요.' }) })
    })

    await page.goto('/verify-email?token=bad-token')

    await expect(page.getByText('링크가 올바르지 않거나 만료됐어요. 인증 메일을 다시 받아주세요.')).toBeVisible()
  })

  test('visiting with no token at all shows an inline error without calling the API', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null })

    await page.goto('/verify-email')

    await expect(page.getByText('인증 링크가 올바르지 않아요.')).toBeVisible()
  })
})

// 지시서(3번 "인증 재발송 횟수 제한"): 마이페이지의 미인증 배너 + 재발송
// 버튼이 실제로 /api/auth/resend-verification을 부르고 결과 메시지를
// 보여주는지 확인한다.
test.describe('email verification banner on MyPage', () => {
  test('an unverified account sees a banner with a resend button that posts to resend-verification', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: { id: 1, email: 'pending@naver.com', emailVerified: false } })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)
    let resendCalled = false
    await page.route('**/api/auth/resend-verification', async (route) => {
      resendCalled = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: '인증 메일을 다시 보냈어요.' }) })
    })

    await page.goto('/mypage')

    await expect(page.getByText('이메일 미인증')).toBeVisible()
    await page.getByRole('button', { name: '인증 메일 다시 받기' }).click()
    await expect(page.getByText('인증 메일을 다시 보냈어요.')).toBeVisible()
    expect(resendCalled).toBe(true)
  })

  test('a verified account sees no unverified banner', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: { id: 1, email: 'ok@naver.com', emailVerified: true } })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)

    await page.goto('/mypage')

    await expect(page.getByRole('main').getByText('ok@naver.com')).toBeVisible()
    await expect(page.getByText('이메일 미인증')).toHaveCount(0)
  })
})
