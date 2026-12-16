import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export interface AuthUser {
  id: number
  email: string
  // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장):
  // 신규 가입 계정만 false로 시작한다 — 기존 사용자는 전부 true(서버
  // 쪽 DEFAULT TRUE 마이그레이션)라 이 필드가 아예 없던 과거 응답과도
  // 호환된다(옵셔널로 둬서, 혹시 빠져 있으면 "인증됨"으로 간주).
  emailVerified?: boolean
  // 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 8번
  // "네이버 계정 연결 해제"): 옵셔널 — 로그인 전 응답(emailVerified와
  // 동일한 이유)과도 호환된다.
  naverLinked?: boolean
  // 지시서(누리AI 카카오 소셜 로그인 연동): naverLinked와 동일한 이유로
  // 옵셔널.
  kakaoLinked?: boolean
  // 지시서(누리AI 구글 소셜 로그인 연동): naverLinked/kakaoLinked와 동일한
  // 이유로 옵셔널.
  googleLinked?: boolean
}

interface AuthContextValue {
  user: AuthUser | null
  loading: boolean
  // Both null when the server-side daily limit feature is off (or its
  // state hasn't loaded yet) — see api/auth/me.ts, which omits these
  // fields entirely in that case.
  dailyQuestionLimit: number | null
  remainingQuestions: number | null
  setRemainingQuestions: (value: number) => void
  signup: (email: string, password: string) => Promise<{ emailSent: boolean }>
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  deleteAccount: () => Promise<void>
  // 지시서(3번 "인증 재발송 횟수 제한"): 로그인 상태에서만 호출 가능 —
  // 서버가 session.sub 기준으로만 발송 대상을 정하므로 이메일을 따로
  // 넘기지 않는다.
  resendVerificationEmail: () => Promise<{ message: string }>
  refreshUser: () => Promise<void>
  // 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 4번
  // "환경변수가 누락된 경우 ... 네이버 로그인 기능만 안전하게
  // 비활성화한다"): /api/auth/me가 내려주는 값 그대로 — 로딩 중엔
  // false로 시작해 버튼이 깜빡 보였다가 사라지는 일이 없다.
  naverLoginEnabled: boolean
  // 지시서(6번 "기존 이메일 계정과 이메일이 동일한 경우 ... 비밀번호로
  // 로그인하거나 안전한 추가 본인확인 절차를 완료한 후 네이버 계정을
  // 연결"): 네이버 콜백이 돌려준 linkToken과 그 계정의 실제 비밀번호를
  // 함께 보낸다.
  linkNaverAccount: (password: string) => Promise<void>
  cancelNaverLink: () => Promise<void>
  unlinkNaverAccount: () => Promise<void>
  // 지시서(누리AI 카카오 소셜 로그인 연동 4번/6번): 네이버 쪽과 완전히
  // 같은 역할 — 별도 쿠키(kakao_link_token)로 서버가 들고 있는 카카오
  // 연결 토큰을 대상으로 동작한다.
  kakaoLoginEnabled: boolean
  linkKakaoAccount: (password: string) => Promise<void>
  cancelKakaoLink: () => Promise<void>
  unlinkKakaoAccount: () => Promise<void>
  // 지시서(누리AI 구글 소셜 로그인 연동 7번): 네이버·카카오 쪽과 완전히
  // 같은 역할 — 별도 쿠키(google_link_token)로 서버가 들고 있는 구글
  // 연결 토큰을 대상으로 동작한다.
  googleLoginEnabled: boolean
  linkGoogleAccount: (password: string) => Promise<void>
  cancelGoogleLink: () => Promise<void>
  unlinkGoogleAccount: () => Promise<void>
  // 지시서(누리AI PR #187 — 결제정보 DB 및 회원별 구독관리 1단계):
  // /api/auth/me가 내려주는 값 그대로 — 실제 결제가 없는 회원은
  // 서버가 항상 'free'를 내려준다(api/_lib/billing.ts의 getUserPlan).
  subscriptionPlan: 'free' | 'standard' | 'pro' | 'ultra'
  currentPeriodEnd: string | null
  tossPaymentsEnabled: boolean
  // 지시서(결제시스템 추가 오류 수정 6번 "테스트 주문과 실제 승인된
  // 결제를 명확하게 구분"): 서버가 TOSS_SECRET_KEY의 접두사로 판단해
  // 내려주는 값 그대로 — 키가 아예 없으면 더 안전한 쪽인 true.
  tossTestMode: boolean
}

async function parseJsonResponse(res: Response) {
  const data = (await res.json().catch(() => ({}))) as { user?: AuthUser; error?: string; emailSent?: boolean }
  if (!res.ok) {
    throw new Error(data.error || '요청 처리 중 오류가 발생했어요.')
  }
  return data
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [dailyQuestionLimit, setDailyQuestionLimit] = useState<number | null>(null)
  const [remainingQuestions, setRemainingQuestions] = useState<number | null>(null)
  const [naverLoginEnabled, setNaverLoginEnabled] = useState(false)
  const [kakaoLoginEnabled, setKakaoLoginEnabled] = useState(false)
  const [googleLoginEnabled, setGoogleLoginEnabled] = useState(false)
  const [subscriptionPlan, setSubscriptionPlan] = useState<'free' | 'standard' | 'pro' | 'ultra'>('free')
  const [currentPeriodEnd, setCurrentPeriodEnd] = useState<string | null>(null)
  // 지시서(누리AI PR #188 — PG 테스트 결제 연동): TOSS_SECRET_KEY(서버)가
  // 없으면 서버가 항상 false를 내려준다 — 네이버/카카오/구글 로그인과
  // 같은 "설정 안 됨 → 기능 비활성화" 패턴.
  const [tossPaymentsEnabled, setTossPaymentsEnabled] = useState(false)
  const [tossTestMode, setTossTestMode] = useState(true)

  type MeResponse = {
    user?: AuthUser | null
    dailyQuestionLimit?: number
    remainingQuestions?: number | null
    naverLoginEnabled?: boolean
    kakaoLoginEnabled?: boolean
    googleLoginEnabled?: boolean
    tossPaymentsEnabled?: boolean
    tossTestMode?: boolean
    subscriptionPlan?: 'free' | 'standard' | 'pro' | 'ultra'
    currentPeriodEnd?: string | null
  }
  const applyMeResponse = useCallback((data: MeResponse) => {
    setUser(data.user ?? null)
    setDailyQuestionLimit(data.dailyQuestionLimit ?? null)
    setRemainingQuestions(data.remainingQuestions ?? null)
    setNaverLoginEnabled(data.naverLoginEnabled ?? false)
    setKakaoLoginEnabled(data.kakaoLoginEnabled ?? false)
    setGoogleLoginEnabled(data.googleLoginEnabled ?? false)
    setTossPaymentsEnabled(data.tossPaymentsEnabled ?? false)
    setTossTestMode(data.tossTestMode ?? true)
    setSubscriptionPlan(data.subscriptionPlan ?? 'free')
    setCurrentPeriodEnd(data.currentPeriodEnd ?? null)
  }, [])

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data: MeResponse) => applyMeResponse(data))
      .catch(() => setUser(null))
      .finally(() => setLoading(false))
  }, [applyMeResponse])

  const signup = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const data = await parseJsonResponse(res)
    setUser(data.user ?? null)
    // The signup response doesn't carry the daily-limit fields (that file
    // is untouched by this feature) — refetch /me right after so a brand
    // new account's "오늘 남은 무료 질문" shows up without waiting for a
    // page reload. Best-effort: a failure here just leaves the limit
    // fields at their current (null) value.
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
    return { emailSent: data.emailSent ?? false }
  }, [applyMeResponse])

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const data = await parseJsonResponse(res)
    setUser(data.user ?? null)
    // Same reasoning as signup above — login.ts's response also doesn't
    // carry the daily-limit fields.
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' })
    setUser(null)
    setDailyQuestionLimit(null)
    setRemainingQuestions(null)
  }, [])

  // 지시서(회원가입 이메일 인증 오류 수정 — "인증 완료 후 재로그인
  // 없이도 인증 상태와 채팅 접근 권한이 정상 갱신되는지 확인"): 지금까지
  // 이메일 인증(/verify-email)은 서버의 users.email_verified를 바꿀
  // 뿐, 이미 로드된 AuthContext의 user.emailVerified는 그대로 두어
  // 인증 직후에도 "이메일 미인증" 배지와 채팅 차단이 남아 있었다(탭을
  // 새로고침하거나 재로그인해야만 반영됐다). /api/auth/me를 다시 불러
  // 같은 상태를 즉시 갱신한다.
  const refreshUser = useCallback(async () => {
    const res = await fetch('/api/auth/me')
    const data = (await res.json().catch(() => ({}))) as MeResponse
    applyMeResponse(data)
  }, [applyMeResponse])

  const resendVerificationEmail = useCallback(async () => {
    const res = await fetch('/api/auth/resend-verification', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    if (!res.ok) {
      throw new Error(data.error || '요청 처리 중 오류가 발생했어요.')
    }
    return { message: data.message || '인증 메일을 다시 보냈어요.' }
  }, [])

  // 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화" 2번 "URL 주소창
  // 토큰 노출 방지"): 연결 토큰은 더 이상 프런트가 들고 있지 않는다 —
  // 서버가 HttpOnly 쿠키로만 들고 있다가 이 요청의 Cookie 헤더로 자동
  // 전달한다. 프런트가 넘기는 건 비밀번호뿐이다.
  const linkNaverAccount = useCallback(async (password: string) => {
    const res = await fetch('/api/auth/naver/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const data = await parseJsonResponse(res)
    setUser(data.user ?? null)
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  // 지시서(2번 "계정 연결 완료 또는 취소 시 임시 인증 정보 삭제"): 연결
  // 확인 화면의 "취소하고 돌아가기"가 호출 — 실패해도(네트워크 오류 등)
  // 어차피 화면은 로그인 폼으로 돌아가므로 에러를 던지지 않는다.
  const cancelNaverLink = useCallback(async () => {
    await fetch('/api/auth/login?action=naver-link-cancel', { method: 'POST' }).catch(() => {})
  }, [])

  const unlinkNaverAccount = useCallback(async () => {
    const res = await fetch('/api/auth/naver/unlink', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      throw new Error(data.error || '연결 해제 중 오류가 발생했어요.')
    }
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  // 지시서(누리AI 카카오 소셜 로그인 연동): linkNaverAccount/cancelNaverLink/
  // unlinkNaverAccount와 완전히 같은 구조 — 카카오 전용 엔드포인트를 부른다.
  const linkKakaoAccount = useCallback(async (password: string) => {
    const res = await fetch('/api/auth/kakao/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const data = await parseJsonResponse(res)
    setUser(data.user ?? null)
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  const cancelKakaoLink = useCallback(async () => {
    await fetch('/api/auth/login?action=kakao-link-cancel', { method: 'POST' }).catch(() => {})
  }, [])

  const unlinkKakaoAccount = useCallback(async () => {
    const res = await fetch('/api/auth/kakao/unlink', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      throw new Error(data.error || '연결 해제 중 오류가 발생했어요.')
    }
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  // 지시서(누리AI 구글 소셜 로그인 연동 4번): linkKakaoAccount/
  // cancelKakaoLink/unlinkKakaoAccount와 완전히 같은 구조 — 구글 전용
  // 엔드포인트를 부른다.
  const linkGoogleAccount = useCallback(async (password: string) => {
    const res = await fetch('/api/auth/google/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    const data = await parseJsonResponse(res)
    setUser(data.user ?? null)
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  const cancelGoogleLink = useCallback(async () => {
    await fetch('/api/auth/login?action=google-link-cancel', { method: 'POST' }).catch(() => {})
  }, [])

  const unlinkGoogleAccount = useCallback(async () => {
    const res = await fetch('/api/auth/google/unlink', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      throw new Error(data.error || '연결 해제 중 오류가 발생했어요.')
    }
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((meData: MeResponse) => applyMeResponse(meData))
      .catch(() => {})
  }, [applyMeResponse])

  const deleteAccount = useCallback(async () => {
    const res = await fetch('/api/account/delete', { method: 'DELETE' })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    if (!res.ok) {
      throw new Error(data.error || '계정을 삭제하는 중 오류가 발생했어요.')
    }
    setUser(null)
    setDailyQuestionLimit(null)
    setRemainingQuestions(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        dailyQuestionLimit,
        remainingQuestions,
        setRemainingQuestions,
        signup,
        login,
        logout,
        deleteAccount,
        resendVerificationEmail,
        refreshUser,
        naverLoginEnabled,
        linkNaverAccount,
        cancelNaverLink,
        unlinkNaverAccount,
        kakaoLoginEnabled,
        linkKakaoAccount,
        cancelKakaoLink,
        unlinkKakaoAccount,
        googleLoginEnabled,
        linkGoogleAccount,
        cancelGoogleLink,
        unlinkGoogleAccount,
        subscriptionPlan,
        currentPeriodEnd,
        tossPaymentsEnabled,
        tossTestMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
