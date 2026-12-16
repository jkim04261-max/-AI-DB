import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Sparkles } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
// "이메일 소유권 인증 필수"): 인증 메일의 링크가 여는 화면 —
// ResetPasswordPage.tsx와 같은 모양(토큰을 URL에서 읽어 바로 서버에
// 제출)이지만, 사용자 입력(새 비밀번호)이 없어 마운트 즉시 1회만
// 제출한다는 점만 다르다.
export default function VerifyEmailPage() {
  const navigate = useNavigate()
  const { refreshUser } = useAuth()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''
  const [status, setStatus] = useState<'checking' | 'done' | 'error'>(token ? 'checking' : 'error')
  const [error, setError] = useState<string | null>(token ? null : '인증 링크가 올바르지 않아요.')
  const submittedRef = useRef(false)

  useEffect(() => {
    if (!token || submittedRef.current) return
    submittedRef.current = true

    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) {
          throw new Error(data.error || '이메일을 인증하는 중 오류가 발생했어요.')
        }
        setStatus('done')
        // 재로그인 없이도 마이페이지의 "이메일 미인증" 배지와 채팅
        // 접근 제한이 바로 풀리도록 세션 상태를 다시 불러온다.
        refreshUser().catch(() => {})
      })
      .catch((err) => {
        setStatus('error')
        setError(err instanceof Error ? err.message : '이메일을 인증하는 중 오류가 발생했어요.')
      })
  }, [token, refreshUser])

  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-6 px-4 py-14">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-500 text-white">
        <Sparkles size={22} fill="currentColor" />
      </span>
      <div className="text-center">
        <h1 className="text-xl font-bold text-slate-900">이메일 인증</h1>
      </div>

      {status === 'checking' && <p className="text-sm text-slate-500">인증하는 중이에요...</p>}

      {status === 'done' && (
        <div className="flex w-full flex-col items-center gap-3 rounded-xl border border-slate-200 p-5 text-center">
          <p className="text-sm text-slate-600">이메일 인증이 완료됐어요!</p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-1 w-full rounded-xl bg-gradient-to-r from-indigo-500 to-blue-500 py-2.5 text-sm font-semibold text-white"
          >
            시작하기
          </button>
        </div>
      )}

      {status === 'error' && (
        <div className="flex w-full flex-col items-center gap-3 rounded-xl border border-slate-200 p-5 text-center">
          <p className="text-sm text-red-500">{error}</p>
          <Link to="/" className="text-sm font-semibold text-indigo-600 hover:underline">
            마이페이지에서 다시 받기
          </Link>
        </div>
      )}
    </div>
  )
}
