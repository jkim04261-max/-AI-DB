import { useState, type FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { Sparkles } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import AuthScreenShell from '../components/AuthScreenShell'
import PasswordInput from '../components/PasswordInput'
import NaverLoginButton from '../components/NaverLoginButton'
import KakaoLoginButton from '../components/KakaoLoginButton'
import GoogleLoginButton from '../components/GoogleLoginButton'

export default function SignupPage() {
  const { signup, naverLoginEnabled, kakaoLoginEnabled, googleLoginEnabled } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [agreedTerms, setAgreedTerms] = useState(false)
  const [agreedPrivacy, setAgreedPrivacy] = useState(false)
  // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
  // "이메일 소유권 인증 필수"): 가입 직후 바로 홈으로 이동시키는 대신,
  // 인증 메일을 보냈다는 안내를 한 번 보여준다(계속하기를 눌러야 홈으로
  // 이동 — 로그인·이용 자체를 막지는 않는다, 안내만 추가).
  const [signedUp, setSignedUp] = useState<{ emailSent: boolean } | null>(null)

  const canSubmit = agreedTerms && agreedPrivacy

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    if (password.length < 8) {
      setError('비밀번호는 8자 이상이어야 해요.')
      return
    }
    if (password !== confirmPassword) {
      setError('비밀번호가 일치하지 않아요.')
      return
    }
    if (!canSubmit) {
      setError('이용약관과 개인정보처리방침에 동의해야 가입할 수 있어요.')
      return
    }

    setSubmitting(true)
    try {
      const result = await signup(email, password)
      setSignedUp(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : '회원가입 중 오류가 발생했어요.')
    } finally {
      setSubmitting(false)
    }
  }

  if (signedUp) {
    return (
      <AuthScreenShell>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 text-white">
          <Sparkles size={22} fill="currentColor" />
        </span>
        <div className="text-center">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">가입 완료!</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            {signedUp.emailSent
              ? '입력하신 이메일로 인증 메일을 보냈어요. 메일함에서 링크를 눌러 인증을 완료해주세요.'
              : '계정은 만들어졌지만 인증 메일 발송에 문제가 있었어요. 마이페이지에서 다시 보낼 수 있어요.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="w-full rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:opacity-90"
        >
          계속하기
        </button>
      </AuthScreenShell>
    )
  }

  return (
    <AuthScreenShell>
      <div className="text-center">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">회원가입</h1>
        <p className="mt-1 text-sm text-slate-400 dark:text-slate-500">누리AI 계정을 만들어보세요</p>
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
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호 (8자 이상)"
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
        />
        <PasswordInput
          required
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="비밀번호 확인"
          className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-indigo-500 dark:focus:ring-indigo-500/20"
        />

        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={agreedTerms}
              onChange={(e) => setAgreedTerms(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-200"
            />
            <span>
              <Link to="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-500 hover:underline dark:text-indigo-300">
                이용약관
              </Link>
              에 동의합니다 (필수)
            </span>
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={agreedPrivacy}
              onChange={(e) => setAgreedPrivacy(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-200"
            />
            <span>
              <Link
                to="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-500 hover:underline dark:text-indigo-300"
              >
                개인정보처리방침
              </Link>
              에 동의합니다 (필수)
            </span>
          </label>
        </div>

        {error && <p className="text-sm text-red-500">{error}</p>}

        <button
          type="submit"
          disabled={submitting || !canSubmit}
          className="mt-1 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:opacity-90 disabled:opacity-60"
        >
          {submitting ? '가입 중...' : '회원가입'}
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
          {kakaoLoginEnabled && <KakaoLoginButton />}
          {googleLoginEnabled && <GoogleLoginButton />}
        </div>
      )}

      <p className="text-sm text-slate-500 dark:text-slate-400">
        이미 계정이 있으신가요?{' '}
        <Link to="/login" className="font-semibold text-indigo-500 hover:underline dark:text-indigo-300">
          로그인
        </Link>
      </p>
    </AuthScreenShell>
  )
}
