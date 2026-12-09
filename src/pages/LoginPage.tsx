import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import AuthScreenShell from '../components/AuthScreenShell'
import PasswordInput from '../components/PasswordInput'
import NaverLoginButton from '../components/NaverLoginButton'
import KakaoLoginButton from '../components/KakaoLoginButton'
import GoogleLoginButton from '../components/GoogleLoginButton'

// 지시서(5번 "인증 취소 및 실패 시 한국어 안내"): api/auth/login.ts의
// ?action=naver-callback이 실패마다 돌려주는 naverError 코드를 그대로
// 한국어 문구로 옮긴다 — 서버 내부 오류 문자열은 절대 그대로 보여주지
// 않는다(코드는 고정된 몇 개뿐이라 매핑에 없는 값은 안전하게 일반
// 문구로 대체한다).
const NAVER_ERROR_MESSAGES: Record<string, string> = {
  cancelled: '네이버 로그인을 취소했어요.',
  invalid_state: '로그인 요청이 만료됐어요. 다시 시도해주세요.',
  invalid_request: '잘못된 요청이에요. 다시 시도해주세요.',
  no_email: '네이버 계정에서 이메일 정보를 가져올 수 없어요. 네이버 설정에서 이메일 제공에 동의한 뒤 다시 시도해주세요.',
  not_configured: '네이버 로그인을 사용할 수 없어요.',
  rate_limited: '잠시 후 다시 시도해주세요.',
  failed: '네이버 로그인 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.',
}

// 지시서(누리AI 카카오 소셜 로그인 연동): 네이버와 완전히 같은 이유로
// kakaoError 코드를 한국어 문구로 옮긴다.
const KAKAO_ERROR_MESSAGES: Record<string, string> = {
  cancelled: '카카오 로그인을 취소했어요.',
  invalid_state: '로그인 요청이 만료됐어요. 다시 시도해주세요.',
  invalid_request: '잘못된 요청이에요. 다시 시도해주세요.',
  no_email: '카카오 계정에서 이메일 정보를 가져올 수 없어요. 카카오 설정에서 이메일 제공에 동의한 뒤 다시 시도해주세요.',
  not_configured: '카카오 로그인을 사용할 수 없어요.',
  rate_limited: '잠시 후 다시 시도해주세요.',
  failed: '카카오 로그인 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.',
}

// 지시서(누리AI 구글 소셜 로그인 연동): 네이버·카카오와 완전히 같은
// 이유로 googleError 코드를 한국어 문구로 옮긴다.
const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  cancelled: '구글 로그인을 취소했어요.',
  invalid_state: '로그인 요청이 만료됐어요. 다시 시도해주세요.',
  invalid_request: '잘못된 요청이에요. 다시 시도해주세요.',
  no_email: '구글 계정에서 이메일 정보를 가져올 수 없어요. 다시 시도해주세요.',
  not_configured: '구글 로그인을 사용할 수 없어요.',
  rate_limited: '잠시 후 다시 시도해주세요.',
  failed: '구글 로그인 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.',
}

export default function LoginPage() {
  const {
    login,
    naverLoginEnabled,
    linkNaverAccount,
    cancelNaverLink,
    kakaoLoginEnabled,
    linkKakaoAccount,
    cancelKakaoLink,
    googleLoginEnabled,
    linkGoogleAccount,
    cancelGoogleLink,
  } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(
    (() => {
      const naverCode = searchParams.get('naverError')
      if (naverCode) return NAVER_ERROR_MESSAGES[naverCode] ?? NAVER_ERROR_MESSAGES.failed
      const kakaoCode = searchParams.get('kakaoError')
      if (kakaoCode) return KAKAO_ERROR_MESSAGES[kakaoCode] ?? KAKAO_ERROR_MESSAGES.failed
      const googleCode = searchParams.get('googleError')
      if (googleCode) return GOOGLE_ERROR_MESSAGES[googleCode] ?? GOOGLE_ERROR_MESSAGES.failed
      return null
    })(),
  )
  const [submitting, setSubmitting] = useState(false)

  // 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화" 2번 "URL 주소창
  // 토큰 노출 방지" / 누리AI 카카오·구글 소셜 로그인 연동 "인증정보 노출
  // 방지"): 콜백은 이제 토큰 원문이 아니라 플래그만 쿼리로 돌려준다
  // (`naverLink=1`/`kakaoLink=1`/`googleLink=1`) — 실제 토큰은 서버가
  // HttpOnly 쿠키로 들고 있으므로 프런트는 그 값을 아예 모른다. 세
  // 플래그가 동시에 true일 수는 없으므로(한 번에 하나의 소셜 로그인만
  // 진행) naver → kakao → google 순으로 먼저 매치되는 쪽을 우선한다.
  const linkProvider: 'naver' | 'kakao' | 'google' | null =
    searchParams.get('naverLink') === '1'
      ? 'naver'
      : searchParams.get('kakaoLink') === '1'
        ? 'kakao'
        : searchParams.get('googleLink') === '1'
          ? 'google'
          : null
  const [linkPassword, setLinkPassword] = useState('')
  const [linkSubmitting, setLinkSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await login(email, password)
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : '로그인 중 오류가 발생했어요.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleLinkSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLinkSubmitting(true)
    try {
      if (linkProvider === 'kakao') {
        await linkKakaoAccount(linkPassword)
      } else if (linkProvider === 'google') {
        await linkGoogleAccount(linkPassword)
      } else {
        await linkNaverAccount(linkPassword)
      }
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : '계정 연결 중 오류가 발생했어요.')
    } finally {
      setLinkSubmitting(false)
    }
  }

  const handleCancelLink = async () => {
    setCancelling(true)
    try {
      if (linkProvider === 'kakao') {
        await cancelKakaoLink()
      } else if (linkProvider === 'google') {
        await cancelGoogleLink()
      } else {
        await cancelNaverLink()
      }
    } finally {
      navigate('/login', { replace: true })
    }
  }

  if (linkProvider) {
    const providerLabel = linkProvider === 'kakao' ? '카카오' : linkProvider === 'google' ? '구글' : '네이버'
    return (
      <AuthScreenShell>
        <div className="text-center">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">{providerLabel} 계정 연결</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            이 이메일로 이미 가입된 계정이 있어요. 비밀번호를 입력하면 {providerLabel} 계정을 연결해드려요.
          </p>
        </div>
        <form onSubmit={handleLinkSubmit} className="flex w-full flex-col gap-3">
          <PasswordInput
            required
            autoComplete="current-password"
            value={linkPassword}
            onChange={(e) => setLinkPassword(e.target.value)}
            placeholder="기존 계정 비밀번호"
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
          />
          {error && <p className="text-sm text-red-500">{error}</p>}
          <button
            type="submit"
            disabled={linkSubmitting}
            className="mt-1 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:opacity-90 disabled:opacity-60"
          >
            {linkSubmitting ? '연결 중...' : '비밀번호 확인하고 연결하기'}
          </button>
        </form>
        <button
          type="button"
          onClick={handleCancelLink}
          disabled={cancelling}
          className="text-sm font-medium text-indigo-500 hover:underline disabled:opacity-60 dark:text-indigo-300"
        >
          취소하고 돌아가기
        </button>
      </AuthScreenShell>
    )
  }

  return (
    <AuthScreenShell>
      <div className="text-center">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">로그인</h1>
        <p className="mt-1 text-sm text-slate-400 dark:text-slate-500">누리AI에 다시 오신 걸 환영해요</p>
      </div>

      <form onSubmit={handleSubmit} className="flex w-full flex-col gap-3">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="이메일"
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
        />
        <PasswordInput
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호"
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
        />
        <Link to="/forgot-password" className="self-end text-xs font-medium text-indigo-500 hover:underline dark:text-indigo-300">
          비밀번호를 잊으셨나요?
        </Link>

        {error && <p className="text-sm text-red-500">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:opacity-90 disabled:opacity-60"
        >
          {submitting ? '로그인 중...' : '로그인'}
        </button>
      </form>

      {(naverLoginEnabled || kakaoLoginEnabled || googleLoginEnabled) && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-300 dark:text-slate-600">
            <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
            또는
            <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
          </div>
          {naverLoginEnabled && <NaverLoginButton />}
          {/* 지시서(누리AI 카카오 소셜 로그인 연동 2번 "기존 네이버 로그인
              버튼 아래에 노란색 '카카오로 시작하기' 버튼을 추가"): */}
          {kakaoLoginEnabled && <KakaoLoginButton />}
          {/* 지시서(누리AI 구글 소셜 로그인 연동 2번 "구글로 시작하기
              버튼을 추가"): */}
          {googleLoginEnabled && <GoogleLoginButton />}
        </div>
      )}

      <p className="text-sm text-slate-500 dark:text-slate-400">
        아직 계정이 없으신가요?{' '}
        <Link to="/signup" className="font-semibold text-indigo-500 hover:underline dark:text-indigo-300">
          회원가입
        </Link>
      </p>
    </AuthScreenShell>
  )
}
