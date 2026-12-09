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

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 10번
// 필수 테스트 5~6번 "네이버 로그인 버튼 정상 표시" / "네이버 OAuth 인증
// 페이지 이동"): 실제 네이버 인증 서버로는 나가지 않지만(이 e2e 스위트
// 전체의 원칙 — e2e/README.md 참고), 버튼이 올바른 조건에서만 보이고
// 클릭 시 서버가 내려주는 시작 경로(/api/auth/naver)로 실제 이동을
// 시도하는지는 확인할 수 있다.
test.describe('네이버 간편 로그인 버튼', () => {
  test('환경변수가 설정돼 있으면(naverLoginEnabled:true) 로그인·회원가입 화면에 네이버 버튼이 보인다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true })

    await page.goto('/login')
    await expect(page.getByRole('button', { name: '네이버로 시작하기' })).toBeVisible()

    await page.goto('/signup')
    await expect(page.getByRole('button', { name: '네이버로 시작하기' })).toBeVisible()
  })

  test('환경변수가 없으면(naverLoginEnabled:false) 네이버 버튼이 보이지 않고 기존 이메일 로그인만 보인다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: false })

    await page.goto('/login')
    await expect(page.getByPlaceholder('이메일')).toBeVisible()
    await expect(page.getByRole('button', { name: '네이버로 시작하기' })).toHaveCount(0)
  })

  test('네이버 버튼을 누르면 /api/auth/naver로 이동을 시도한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true })
    // 실제 네이버 서버로 나가는 302 리다이렉트까지는 흉내 내지 않는다 —
    // window.location.href로 이 경로에 실제 이동을 시도하는지만
    // 확인한다(클릭 즉시 최상위 탐색이 시작되므로, 응답은 즉시 내려준다
    // — 버튼 자체의 "중복 클릭 방지"는 컴포넌트 단위에서 로딩 상태를
    // true로 바꾸는 즉시 disabled가 되는 동기 로직이라 별도 e2e 없이도
    // src/components/NaverLoginButton.tsx 코드로 보장된다).
    let requested = false
    await page.route('**/api/auth/naver', async (route) => {
      requested = true
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
    })

    await page.goto('/login')
    await page.getByRole('button', { name: '네이버로 시작하기' }).click()
    await page.waitForURL('**/api/auth/naver')
    expect(requested).toBe(true)
  })
})

// 지시서(6번 "기존 이메일 계정과 이메일이 동일한 경우 ... 자동으로
// 연결·병합하지 않는다 / 안전한 추가 본인확인 절차를 완료한 후 네이버
// 계정을 연결" / PR #180 후속 "네이버 간편 로그인 보안 강화" 2번 "URL
// 주소창 토큰 노출 방지"): 네이버 콜백은 더 이상 토큰 원문을 쿼리로
// 돌려주지 않는다 — `naverLink=1` 플래그만 보고 화면을 전환하고, 실제
// 토큰은 서버가 HttpOnly 쿠키로 들고 있다고 가정한다(e2e 환경에서는
// page.route로 /api/auth/naver/link 요청 바디를 직접 들여다볼 수
// 있으므로, "바디에 비밀번호만 있고 토큰 값은 없다"는 것으로 검증한다).
test.describe('네이버 계정 연결 확인 화면', () => {
  test('naverLink=1로 돌아오면 일반 로그인 폼 대신 비밀번호 확인 화면을 보여주고, 성공 시 홈으로 이동한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true })
    let linkRequestBody: Record<string, unknown> | undefined
    await page.route('**/api/auth/naver/link', async (route) => {
      linkRequestBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@naver.com', emailVerified: true } }),
      })
    })
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@naver.com', emailVerified: true }, naverLoginEnabled: true }),
      })
    })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)

    await page.goto('/login?naverLink=1')

    await expect(page.getByText('네이버 계정 연결')).toBeVisible()
    await expect(page.getByPlaceholder('이메일')).toHaveCount(0)
    await page.getByPlaceholder('기존 계정 비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '비밀번호 확인하고 연결하기' }).click()

    await expect(page).toHaveURL('/')
    expect(linkRequestBody).toEqual({ password: 'correct-password' })
  })

  test('"취소하고 돌아가기"를 누르면 취소 API를 호출하고 로그인 화면으로 돌아간다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true })
    let cancelCalled = false
    await page.route('**/api/auth/login*', async (route) => {
      cancelCalled = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cancelled: true }) })
    })

    await page.goto('/login?naverLink=1')
    await expect(page.getByText('네이버 계정 연결')).toBeVisible()
    await page.getByRole('button', { name: '취소하고 돌아가기' }).click()

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByPlaceholder('이메일')).toBeVisible()
    expect(cancelCalled).toBe(true)
  })

  test('naverError 코드가 붙어 돌아오면 한국어 안내 문구를 보여준다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true })

    await page.goto('/login?naverError=cancelled')

    await expect(page.getByText('네이버 로그인을 취소했어요.')).toBeVisible()
  })
})

// 지시서(누리AI 카카오 소셜 로그인 연동 2~3번 "기존 네이버 로그인 버튼
// 아래에 노란색 '카카오로 시작하기' 버튼을 추가" / "카카오 OAuth 인증 및
// 콜백 처리"): 네이버 버튼 e2e와 완전히 같은 검증 — 실제 카카오 인증
// 서버로는 나가지 않는다.
test.describe('카카오 간편 로그인 버튼', () => {
  test('환경변수가 설정돼 있으면(kakaoLoginEnabled:true) 네이버 버튼 아래에 카카오 버튼이 보인다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true, kakaoLoginEnabled: true })

    await page.goto('/login')
    const naverButton = page.getByRole('button', { name: '네이버로 시작하기' })
    const kakaoButton = page.getByRole('button', { name: '카카오로 시작하기' })
    await expect(naverButton).toBeVisible()
    await expect(kakaoButton).toBeVisible()
    // "기존 네이버 로그인 버튼 아래에" — DOM 순서로 확인한다.
    const naverBox = await naverButton.boundingBox()
    const kakaoBox = await kakaoButton.boundingBox()
    expect(naverBox && kakaoBox && kakaoBox.y > naverBox.y).toBe(true)

    await page.goto('/signup')
    await expect(page.getByRole('button', { name: '카카오로 시작하기' })).toBeVisible()
  })

  test('환경변수가 없으면(kakaoLoginEnabled:false) 카카오 버튼이 보이지 않는다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true, kakaoLoginEnabled: false })

    await page.goto('/login')
    await expect(page.getByRole('button', { name: '네이버로 시작하기' })).toBeVisible()
    await expect(page.getByRole('button', { name: '카카오로 시작하기' })).toHaveCount(0)
  })

  test('카카오 버튼을 누르면 /api/auth/kakao로 이동을 시도한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, kakaoLoginEnabled: true })
    let requested = false
    await page.route('**/api/auth/kakao', async (route) => {
      requested = true
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
    })

    await page.goto('/login')
    await page.getByRole('button', { name: '카카오로 시작하기' }).click()
    await page.waitForURL('**/api/auth/kakao')
    expect(requested).toBe(true)
  })
})

// 지시서(6번 "안전한 계정 연동" / 7번 "인증정보 노출 방지"): 네이버 계정
// 연결 확인 화면 e2e와 완전히 같은 검증 — kakaoLink=1 플래그만 쿼리로
// 오고, 토큰 원문은 URL 어디에도 없다.
test.describe('카카오 계정 연결 확인 화면', () => {
  test('kakaoLink=1로 돌아오면 일반 로그인 폼 대신 비밀번호 확인 화면을 보여주고, 성공 시 홈으로 이동한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, kakaoLoginEnabled: true })
    let linkRequestBody: Record<string, unknown> | undefined
    await page.route('**/api/auth/kakao/link', async (route) => {
      linkRequestBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@kakao.com', emailVerified: true } }),
      })
    })
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@kakao.com', emailVerified: true }, kakaoLoginEnabled: true }),
      })
    })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)

    await page.goto('/login?kakaoLink=1')

    await expect(page.getByText('카카오 계정 연결')).toBeVisible()
    await expect(page.getByPlaceholder('이메일')).toHaveCount(0)
    await page.getByPlaceholder('기존 계정 비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '비밀번호 확인하고 연결하기' }).click()

    await expect(page).toHaveURL('/')
    expect(linkRequestBody).toEqual({ password: 'correct-password' })
  })

  test('"취소하고 돌아가기"를 누르면 취소 API를 호출하고 로그인 화면으로 돌아간다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, kakaoLoginEnabled: true })
    let cancelCalled = false
    await page.route('**/api/auth/login*', async (route) => {
      cancelCalled = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cancelled: true }) })
    })

    await page.goto('/login?kakaoLink=1')
    await expect(page.getByText('카카오 계정 연결')).toBeVisible()
    await page.getByRole('button', { name: '취소하고 돌아가기' }).click()

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByPlaceholder('이메일')).toBeVisible()
    expect(cancelCalled).toBe(true)
  })

  test('kakaoError 코드가 붙어 돌아오면 한국어 안내 문구를 보여준다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, kakaoLoginEnabled: true })

    await page.goto('/login?kakaoError=cancelled')

    await expect(page.getByText('카카오 로그인을 취소했어요.')).toBeVisible()
  })
})

// 지시서(누리AI 구글 소셜 로그인 연동 2~3번 "로그인 및 회원가입 화면에
// 구글로 시작하기 버튼을 추가" / "Google OAuth 2.0 인증 및 콜백 기능"):
// 네이버·카카오 버튼 e2e와 완전히 같은 검증 — 실제 구글 인증 서버로는
// 나가지 않는다.
test.describe('구글 간편 로그인 버튼', () => {
  test('환경변수가 설정돼 있으면(googleLoginEnabled:true) 카카오 버튼 아래에 구글 버튼이 보인다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true, kakaoLoginEnabled: true, googleLoginEnabled: true })

    await page.goto('/login')
    const kakaoButton = page.getByRole('button', { name: '카카오로 시작하기' })
    const googleButton = page.getByRole('button', { name: '구글로 시작하기' })
    await expect(kakaoButton).toBeVisible()
    await expect(googleButton).toBeVisible()
    // "구글로 시작하기 버튼을 추가" — DOM 순서로 확인한다.
    const kakaoBox = await kakaoButton.boundingBox()
    const googleBox = await googleButton.boundingBox()
    expect(kakaoBox && googleBox && googleBox.y > kakaoBox.y).toBe(true)

    await page.goto('/signup')
    await expect(page.getByRole('button', { name: '구글로 시작하기' })).toBeVisible()
  })

  test('환경변수가 없으면(googleLoginEnabled:false) 구글 버튼이 보이지 않는다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, naverLoginEnabled: true, googleLoginEnabled: false })

    await page.goto('/login')
    await expect(page.getByRole('button', { name: '네이버로 시작하기' })).toBeVisible()
    await expect(page.getByRole('button', { name: '구글로 시작하기' })).toHaveCount(0)
  })

  test('구글 버튼을 누르면 /api/auth/google로 이동을 시도한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, googleLoginEnabled: true })
    let requested = false
    await page.route('**/api/auth/google', async (route) => {
      requested = true
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
    })

    await page.goto('/login')
    await page.getByRole('button', { name: '구글로 시작하기' }).click()
    await page.waitForURL('**/api/auth/google')
    expect(requested).toBe(true)
  })
})

// 지시서(4번 "안전한 본인 확인 절차를 거쳐 계정을 연결" / 7번 "인증정보
// 노출 방지"): 네이버·카카오 계정 연결 확인 화면 e2e와 완전히 같은
// 검증 — googleLink=1 플래그만 쿼리로 오고, 토큰 원문은 URL 어디에도
// 없다.
test.describe('구글 계정 연결 확인 화면', () => {
  test('googleLink=1로 돌아오면 일반 로그인 폼 대신 비밀번호 확인 화면을 보여주고, 성공 시 홈으로 이동한다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, googleLoginEnabled: true })
    let linkRequestBody: Record<string, unknown> | undefined
    await page.route('**/api/auth/google/link', async (route) => {
      linkRequestBody = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@google.com', emailVerified: true } }),
      })
    })
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user: { id: 1, email: 'existing@google.com', emailVerified: true }, googleLoginEnabled: true }),
      })
    })
    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [] }) })
    })
    await mockEmptyCharacters(page)

    await page.goto('/login?googleLink=1')

    await expect(page.getByText('구글 계정 연결')).toBeVisible()
    await expect(page.getByPlaceholder('이메일')).toHaveCount(0)
    await page.getByPlaceholder('기존 계정 비밀번호').fill('correct-password')
    await page.getByRole('button', { name: '비밀번호 확인하고 연결하기' }).click()

    await expect(page).toHaveURL('/')
    expect(linkRequestBody).toEqual({ password: 'correct-password' })
  })

  test('"취소하고 돌아가기"를 누르면 취소 API를 호출하고 로그인 화면으로 돌아간다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, googleLoginEnabled: true })
    let cancelCalled = false
    await page.route('**/api/auth/login*', async (route) => {
      cancelCalled = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cancelled: true }) })
    })

    await page.goto('/login?googleLink=1')
    await expect(page.getByText('구글 계정 연결')).toBeVisible()
    await page.getByRole('button', { name: '취소하고 돌아가기' }).click()

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByPlaceholder('이메일')).toBeVisible()
    expect(cancelCalled).toBe(true)
  })

  test('googleError 코드가 붙어 돌아오면 한국어 안내 문구를 보여준다', async ({ page }) => {
    await failUnmockedApiCalls(page)
    await mockMe(page, { user: null, googleLoginEnabled: true })

    await page.goto('/login?googleError=cancelled')

    await expect(page.getByText('구글 로그인을 취소했어요.')).toBeVisible()
  })
})
