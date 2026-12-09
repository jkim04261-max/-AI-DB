import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

// 지시서(누리AI 프리미엄 로그인 및 회원가입 UI 디자인 개선): 로그인·
// 회원가입 화면에서만 쓰는 전체 화면 레이아웃 껍데기. 이메일/비밀번호
// 입력, 소셜 로그인 버튼, 인증 로직은 전혀 건드리지 않고(LoginPage/
// SignupPage가 그대로 들고 있음) 그 바깥을 감싸는 배경·로고·슬로건·
// 하단 법적 고지만 담당한다 — 두 페이지가 이 컴포넌트 하나를 공유해
// 디자인이 어긋나지 않게 한다.
//
// 2번 "네이비·블랙·보라색 계열의 고급스러운 그라데이션 배경": 티빙·
// 웨이브 스타일의 몰입형 다크 배경은 라이트/다크 모드와 무관하게
// 유지하되(8번 "라이트·다크 모드 지원"), prefers-color-scheme(다크
// 모드)에서는 더 깊은 블랙 톤으로, 라이트 모드에서는 상대적으로 밝은
// 네이비·보라 톤으로 살짝 조정해 둘 다 "지원"한다. 이 세션에 OS 설정만
// 따르기로 확인했으므로 별도 토글 없이 Tailwind의 기본 dark: 변형자
// (prefers-color-scheme 기반)만 쓴다 — 이 저장소는 tailwind.config에
// darkMode를 class로 재정의하지 않았으므로 추가 설정 없이 바로
// 동작한다.
export default function AuthScreenShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-indigo-950 via-slate-950 to-purple-950 dark:from-black dark:via-slate-950 dark:to-purple-950">
      <div className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6 sm:py-14">
        <div className="w-full max-w-sm overflow-hidden rounded-3xl bg-white/95 shadow-2xl ring-1 ring-white/10 backdrop-blur-xl sm:max-w-md dark:bg-slate-900/80">
          <div className="flex flex-col items-center gap-2 px-6 pt-8 sm:px-10 sm:pt-10">
            <img
              src="/assets/logo.png"
              alt="누리AI 로고"
              width={56}
              height={56}
              className="h-14 w-14 rounded-2xl object-contain shadow-lg"
            />
            <span className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              누리
              <span className="bg-gradient-to-r from-indigo-500 to-purple-500 bg-clip-text text-transparent">AI</span>
            </span>
            {/* 지시서 4번 "슬로건은 '나와 함께 성장하는 세상 하나뿐인 AI'". */}
            <p className="mt-0.5 text-center text-xs font-medium text-slate-400 dark:text-slate-400">
              나와 함께 성장하는 세상 하나뿐인 AI
            </p>
          </div>

          <div className="flex flex-col gap-6 px-6 py-8 sm:px-10 sm:py-10">{children}</div>
        </div>
      </div>

      {/* 지시서 7번 "개인정보처리방침, 이용약관, 저작권 문구를 하단에
          배치". 기존 라우트(/privacy, /terms, /ai-notice)만 그대로
          링크하고 새로 만들지 않는다. */}
      <footer className="flex flex-col items-center gap-2 px-4 pb-6 text-center text-xs text-white/50">
        <nav className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <Link to="/privacy" className="hover:text-white/80 hover:underline">
            개인정보처리방침
          </Link>
          <Link to="/terms" className="hover:text-white/80 hover:underline">
            이용약관
          </Link>
          <Link to="/ai-notice" className="hover:text-white/80 hover:underline">
            AI 이용 안내
          </Link>
        </nav>
        <p>&copy; {new Date().getFullYear()} 누리AI. All rights reserved.</p>
      </footer>
    </div>
  )
}
