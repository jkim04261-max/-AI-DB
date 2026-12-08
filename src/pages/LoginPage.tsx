import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import PasswordInput from '../components/PasswordInput'
import NaverLoginButton from '../components/NaverLoginButton'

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

export default function LoginPage() {
  const { login, naverLoginEnabled, linkNaverAccount } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(
    (() => {
      const code = searchParams.get('naverError')
      return code ? NAVER_ERROR_MESSAGES[code] ?? NAVER_ERROR_MESSAGES.failed : null
    })(),
  )
  const [submitting, setSubmitting] = useState(false)

  // 지시서(6번 "기존 이메일 계정과 이메일이 동일한 경우 ... 비밀번호로
  // 로그인하거나 안전한 추가 본인확인 절차를 완료한 후 네이버 계정을
  // 연결"): 네이버 콜백이 이 토큰을 들고 돌아오면, 평소 로그인 폼
  // 대신 "비밀번호 확인 후 연결" 전용 화면을 보여준다.
  const naverLinkToken = searchParams.get('naverLinkToken')
  const [linkPassword, setLinkPassword] = useState('')
  const [linkSubmitting, setLinkSubmitting] = useState(false)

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
    if (!naverLinkToken) return
    setError(null)
    setLinkSubmitting(true)
    try {
      await linkNaverAccount(naverLinkToken, linkPassword)
      navigate('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : '계정 연결 중 오류가 발생했어요.')
    } finally {
      setLinkSubmitting(false)
    }
  }

  if (naverLinkToken) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-6 px-4 py-14">
        <img src="/assets/logo.png" alt="누리AI 로고" width={48} height={48} className="h-12 w-12 rounded-2xl object-contain" />
        <div className="text-center">
          <h1 className="text-xl font-bold text-slate-900">네이버 계정 연결</h1>
          <p className="mt-2 text-sm text-slate-500">
            이 이메일로 이미 가입된 계정이 있어요. 비밀번호를 입력하면 네이버 계정을 연결해드려요.
          </p>
        </div>
        <form onSubmit={handleLinkSubmit} className="flex w-full flex-col gap-3">
          <PasswordInput
            required
            autoComplete="current-password"
            value={linkPassword}
            onChange={(e) => setLinkPassword(e.target.value)}
            placeholder="기존 계정 비밀번호"
            className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
          />
          {error && <p className="text-sm text-red-500">{error}</p>}
          <button
            type="submit"
            disabled={linkSubmitting}
            className="mt-1 rounded-xl bg-gradient-to-r from-indigo-500 to-blue-500 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {linkSubmitting ? '연결 중...' : '비밀번호 확인하고 연결하기'}
          </button>
        </form>
        <Link to="/login" className="text-sm font-medium text-indigo-600 hover:underline">
          취소하고 돌아가기
        </Link>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-6 px-4 py-14">
      <img src="/assets/logo.png" alt="누리AI 로고" width={48} height={48} className="h-12 w-12 rounded-2xl object-contain" />
      <div className="text-center">
        <h1 className="text-xl font-bold text-slate-900">로그인</h1>
        <p className="mt-1 text-sm text-slate-400">누리AI에 다시 오신 걸 환영해요</p>
      </div>

      <form onSubmit={handleSubmit} className="flex w-full flex-col gap-3">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="이메일"
          className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
        />
        <PasswordInput
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호"
          className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
        />
        <Link to="/forgot-password" className="self-end text-xs font-medium text-indigo-600 hover:underline">
          비밀번호를 잊으셨나요?
        </Link>

        {error && <p className="text-sm text-red-500">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 rounded-xl bg-gradient-to-r from-indigo-500 to-blue-500 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {submitting ? '로그인 중...' : '로그인'}
        </button>
      </form>

      {naverLoginEnabled && (
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className="h-px flex-1 bg-slate-200" />
            또는
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <NaverLoginButton />
        </div>
      )}

      <p className="text-sm text-slate-500">
        아직 계정이 없으신가요?{' '}
        <Link to="/signup" className="font-semibold text-indigo-600 hover:underline">
          회원가입
        </Link>
      </p>
    </div>
  )
}
