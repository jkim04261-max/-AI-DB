import { useState } from 'react'

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 4번
// "N 네이버로 시작하기 ... 네이버 공식 녹색 계열 디자인 적용 / PC 및
// 모바일 반응형 지원 / 기존 로그인 버튼과 자연스럽게 배치 / 중복 클릭
// 방지 / 로그인 처리 중 로딩 표시"): 실제 네이버 로고 이미지 파일은
// 쓰지 않는다(상표·라이선스 확인이 끝난 공식 에셋이 저장소에 없어
// CLAUDE.md의 지식재산권 침해 예방 지침과 같은 이유로, 출처가 불분명한
// 로고 파일을 추가하지 않는다) — 대신 네이버의 브랜드 녹색(#03C75A)과
// 흰 바탕의 "N" 글자만으로 구성한 버튼을 쓴다.
const NAVER_GREEN = '#03C75A'

export default function NaverLoginButton({ className = '' }: { className?: string }) {
  const [redirecting, setRedirecting] = useState(false)

  // <a>가 아니라 버튼으로 두고 직접 location을 바꾸는 이유: 중복 클릭을
  // React state로 즉시 막을 수 있어야 한다(연속 클릭 시 서버로 두 번째
  // 요청이 나가는 것 자체를 프런트에서 막는다 — 서버 쪽 레이트리밋은
  // 별개의 방어선).
  const handleClick = () => {
    if (redirecting) return
    setRedirecting(true)
    window.location.href = '/api/auth/naver'
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={redirecting}
      aria-label="네이버로 시작하기"
      className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold text-white disabled:opacity-70 ${className}`}
      style={{ backgroundColor: NAVER_GREEN }}
    >
      <span className="flex h-5 w-5 items-center justify-center rounded-[4px] bg-white text-xs font-bold" style={{ color: NAVER_GREEN }}>
        N
      </span>
      {redirecting ? '이동 중...' : '네이버로 시작하기'}
    </button>
  )
}
