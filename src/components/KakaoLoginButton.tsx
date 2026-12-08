import { useState } from 'react'

// 지시서(누리AI 카카오 소셜 로그인 연동 2번 "기존 네이버 로그인 버튼
// 아래에 노란색 '카카오로 시작하기' 버튼을 추가"): NaverLoginButton과
// 완전히 같은 이유로 실제 카카오 로고 이미지 파일은 쓰지 않는다(상표·
// 라이선스 확인이 끝난 공식 에셋이 저장소에 없음 — CLAUDE.md 지식재산권
// 침해 예방 지침) — 대신 카카오의 브랜드 노랑(#FEE500)과 카카오 버튼
// 가이드가 쓰는 어두운 글자색(#191919)만으로 구성한 버튼을 쓴다.
const KAKAO_YELLOW = '#FEE500'
const KAKAO_TEXT = '#191919'

export default function KakaoLoginButton({ className = '' }: { className?: string }) {
  const [redirecting, setRedirecting] = useState(false)

  // NaverLoginButton과 동일한 이유로 <a>가 아니라 버튼으로 둔다 — 중복
  // 클릭을 React state로 즉시 막는다(서버 쪽 레이트리밋은 별개의 방어선).
  const handleClick = () => {
    if (redirecting) return
    setRedirecting(true)
    window.location.href = '/api/auth/kakao'
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={redirecting}
      aria-label="카카오로 시작하기"
      className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-70 ${className}`}
      style={{ backgroundColor: KAKAO_YELLOW, color: KAKAO_TEXT }}
    >
      <span
        className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold"
        style={{ backgroundColor: KAKAO_TEXT, color: KAKAO_YELLOW }}
      >
        K
      </span>
      {redirecting ? '이동 중...' : '카카오로 시작하기'}
    </button>
  )
}
