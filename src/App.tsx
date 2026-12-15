import { Routes, Route, useLocation } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import Header from './components/Header'
import BottomNav from './components/BottomNav'
import HomePage from './pages/HomePage'
import ChatListPage from './pages/ChatListPage'
import ChatPage from './pages/ChatPage'
import GrowPage from './pages/GrowPage'
import JobQuizPage from './pages/JobQuizPage'
import CategoryPage from './pages/CategoryPage'
import TemplatesPage from './pages/TemplatesPage'
import FavoritesPage from './pages/FavoritesPage'
import SettingsPage from './pages/SettingsPage'
import MyPage from './pages/MyPage'
import BillingPage from './pages/BillingPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import VerifyEmailPage from './pages/VerifyEmailPage'
import TermsPage from './pages/TermsPage'
import PrivacyPage from './pages/PrivacyPage'
import AiNoticePage from './pages/AiNoticePage'
import AdminPage from './pages/AdminPage'
import PricingPage from './pages/PricingPage'
import RefundPolicyPage from './pages/RefundPolicyPage'
import SellerInfoFooter from './components/SellerInfoFooter'

// 지시서(누리AI 프리미엄 로그인 및 회원가입 UI 디자인 개선 1번 "로그인
// 및 회원가입 화면에서 기존 좌측 사이드바를 숨기고 독립적인 전체 화면
// 레이아웃을 적용"): /login·/signup에서만 Sidebar/Header/BottomNav를
// 아예 렌더링하지 않는다 — 두 라우트의 컴포넌트(LoginPage/SignupPage)
// 자체와 그 아래 기능(이메일·네이버·카카오·구글 로그인 로직)은 전혀
// 건드리지 않고, 이 파일의 레이아웃 분기만 추가한다.
const STANDALONE_AUTH_PATHS = new Set(['/login', '/signup'])

export default function App() {
  const location = useLocation()
  const isStandaloneAuthScreen = STANDALONE_AUTH_PATHS.has(location.pathname)

  const routes = (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/chat" element={<ChatListPage />} />
      <Route path="/chat/:id" element={<ChatPage />} />
      <Route path="/grow" element={<GrowPage />} />
      {/* 지시서(사이드바 '직업 카드 맞추기' 메뉴 삭제): /card-match
          라우트 등록을 제거해 더 이상 접근할 수 없게 막았다 — 같은
          미니게임은 이제 /grow의 '가르치기' 모달(teen 커리큘럼 ②단계)
          안에서만 뜬다. 페이지 파일(CardMatchPage.tsx) 자체는 "기존
          파일 삭제 금지" 규칙에 따라 지우지 않고 그대로 남겨둔다. */}
      {/* 지시서(직업 그림 퀴즈): 이 기능도 새 라우트로 접근 가능해야
          해서 등록한다. */}
      <Route path="/job-quiz" element={<JobQuizPage />} />
      <Route path="/category/:id" element={<CategoryPage />} />
      <Route path="/templates" element={<TemplatesPage />} />
      <Route path="/favorites" element={<FavoritesPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/mypage" element={<MyPage />} />
      <Route path="/mypage/billing" element={<BillingPage />} />
      <Route path="/pricing" element={<PricingPage />} />
      <Route path="/refund-policy" element={<RefundPolicyPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/ai-notice" element={<AiNoticePage />} />
      <Route path="/admin" element={<AdminPage />} />
    </Routes>
  )

  if (isStandaloneAuthScreen) {
    return <div className="flex min-h-screen flex-col">{routes}<SellerInfoFooter /></div>
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <Header />
        <main className="flex-1 pb-20 lg:pb-0">{routes}</main>
        <SellerInfoFooter />
      </div>
      <BottomNav />
    </div>
  )
}
