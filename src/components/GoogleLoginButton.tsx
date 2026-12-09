import { useState } from 'react'

// 지시서(누리AI 구글 소셜 로그인 연동 2번 "로그인 및 회원가입 화면에
// 구글로 시작하기 버튼을 추가"): NaverLoginButton/KakaoLoginButton과
// 완전히 같은 이유로 실제 구글 로고 이미지 파일은 쓰지 않는다(상표·
// 라이선스 확인이 끝난 공식 에셋이 저장소에 없음 — CLAUDE.md
// 지식재산권 침해 예방 지침) — 대신 흰 배경·옅은 테두리·구글 브랜드
// 블루(#4285F4) 글자 배지만으로 구성한 버튼을 쓴다.
const GOOGLE_BLUE = '#4285F4'
const GOOGLE_TEXT = '#1F1F1F'

export default function GoogleLoginButton({ className = '' }: { className?: string }) {
  const [redirecting, setRedirecting] = useState(false)

  // NaverLoginButton/KakaoLoginButton과 동일한 이유로 <a>가 아니라
  // 버튼으로 둔다 — 중복 클릭을 React state로 즉시 막는다(서버 쪽
  // 레이트리밋은 별개의 방어선).
  const handleClick = () => {
    if (redirecting) return
    setRedirecting(true)
    window.location.href = '/api/auth/google'
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={redirecting}
      aria-label="구글로 시작하기"
      className={`flex w-full items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white py-2.5 text-sm font-semibold disabled:opacity-70 ${className}`}
      style={{ color: GOOGLE_TEXT }}
    >
      <span
        className="flex h-5 w-5 items-center justify-center rounded-full border text-xs font-bold"
        style={{ borderColor: GOOGLE_BLUE, color: GOOGLE_BLUE }}
      >
        G
      </span>
      {redirecting ? '이동 중...' : '구글로 시작하기'}
    </button>
  )
}
