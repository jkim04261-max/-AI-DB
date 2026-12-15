import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { User, Crown, LogOut, LogIn, UserPlus, MessageSquare, Trash2, Sprout } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useChats } from '../context/ChatContext'
import { useGrowth, type CompanionType } from '../context/GrowthContext'
import { useComingSoonNotice } from '../lib/comingSoon'
import ComingSoonToast from '../components/ComingSoonToast'
import { PROFESSION_LABEL } from '../data/characterProfessions'
import { AGE_TIER_LABEL, AGE_TIER_STAGE_LABEL } from '../data/characterAge'

// 지시서(14번 필수 기능 7번 "마이페이지 '내 AI' 카드에 ... 최고 달성
// 기록을 읽기 전용으로 표시"): 달성 기록이 여러 개면 가장 높은 단계만
// 한 줄로 보여준다(캐릭터 카드 하나당 공간이 좁아서) — 목록 전체는
// 캐릭터 상세 화면(RecordsPanel)에서 본다. 기록이 아직 없으면(=아직
// 10대도 못 됐으면) 아무것도 표시하지 않는다(거짓 정보 없음).
function CharacterMilestoneSummary({ companionType }: { companionType: CompanionType }) {
  const { listGrowthMilestones } = useGrowth()
  const [highest, setHighest] = useState<{ ageTier: string; achievedAt: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    listGrowthMilestones(companionType)
      .then((milestones) => {
        if (cancelled || milestones.length === 0) return
        const latest = milestones[milestones.length - 1]
        setHighest({ ageTier: latest.ageTier, achievedAt: latest.achievedAt })
      })
      .catch(() => {
        // 부가 정보라 실패해도 카드 자체는 그대로 보여준다.
      })
    return () => {
      cancelled = true
    }
  }, [companionType, listGrowthMilestones])

  if (!highest) return null
  const ageTierLabel = AGE_TIER_LABEL[highest.ageTier as keyof typeof AGE_TIER_LABEL]
  const stageLabel = AGE_TIER_STAGE_LABEL[highest.ageTier as keyof typeof AGE_TIER_STAGE_LABEL]
  return (
    <p className="text-[11px] text-amber-600">
      최고성장: {ageTierLabel}({stageLabel}) 달성 · {new Date(highest.achievedAt).toLocaleDateString('ko-KR')}
    </p>
  )
}

const COMPANION_LABEL = { nuri: '누리', duri: '두리' } as const
const STAGE_LABEL = { child: '어린이', adult: '성인' } as const

export default function MyPage() {
  const {
    user,
    loading,
    logout,
    deleteAccount,
    resendVerificationEmail,
    unlinkNaverAccount,
    unlinkKakaoAccount,
    unlinkGoogleAccount,
  } = useAuth()
  const { chats } = useChats()
  const { characters } = useGrowth()
  const navigate = useNavigate()
  const { notice } = useComingSoonNotice()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번):
  // 미인증 계정에 보여줄 재발송 상태.
  const [resending, setResending] = useState(false)
  const [resendMessage, setResendMessage] = useState<string | null>(null)
  // 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 8번).
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkMessage, setUnlinkMessage] = useState<string | null>(null)
  // 지시서(누리AI 카카오 소셜 로그인 연동).
  const [unlinkingKakao, setUnlinkingKakao] = useState(false)
  const [unlinkKakaoMessage, setUnlinkKakaoMessage] = useState<string | null>(null)
  // 지시서(누리AI 구글 소셜 로그인 연동).
  const [unlinkingGoogle, setUnlinkingGoogle] = useState(false)
  const [unlinkGoogleMessage, setUnlinkGoogleMessage] = useState<string | null>(null)

  const handleResendVerification = async () => {
    setResending(true)
    setResendMessage(null)
    try {
      const result = await resendVerificationEmail()
      setResendMessage(result.message)
    } catch (err) {
      setResendMessage(err instanceof Error ? err.message : '요청 처리 중 오류가 발생했어요.')
    } finally {
      setResending(false)
    }
  }

  const handleUnlinkNaver = async () => {
    setUnlinking(true)
    setUnlinkMessage(null)
    try {
      await unlinkNaverAccount()
      setUnlinkMessage('네이버 계정 연결을 해제했어요.')
    } catch (err) {
      setUnlinkMessage(err instanceof Error ? err.message : '요청 처리 중 오류가 발생했어요.')
    } finally {
      setUnlinking(false)
    }
  }

  const handleUnlinkKakao = async () => {
    setUnlinkingKakao(true)
    setUnlinkKakaoMessage(null)
    try {
      await unlinkKakaoAccount()
      setUnlinkKakaoMessage('카카오 계정 연결을 해제했어요.')
    } catch (err) {
      setUnlinkKakaoMessage(err instanceof Error ? err.message : '요청 처리 중 오류가 발생했어요.')
    } finally {
      setUnlinkingKakao(false)
    }
  }

  const handleUnlinkGoogle = async () => {
    setUnlinkingGoogle(true)
    setUnlinkGoogleMessage(null)
    try {
      await unlinkGoogleAccount()
      setUnlinkGoogleMessage('구글 계정 연결을 해제했어요.')
    } catch (err) {
      setUnlinkGoogleMessage(err instanceof Error ? err.message : '요청 처리 중 오류가 발생했어요.')
    } finally {
      setUnlinkingGoogle(false)
    }
  }

  const handleLogout = async () => {
    await logout()
    navigate('/')
  }

  const handleDeleteAccountConfirm = async () => {
    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteAccount()
      navigate('/')
    } catch (err) {
      setIsDeleting(false)
      setDeleteError(err instanceof Error ? err.message : '회원탈퇴 중 오류가 발생했어요.')
    }
  }

  if (loading) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 lg:max-w-none xl:px-10">
        <h1 className="text-xl font-bold text-slate-900">마이페이지</h1>
        <div className="h-24 animate-pulse rounded-2xl bg-slate-100" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 lg:max-w-none xl:px-10">
        <h1 className="text-xl font-bold text-slate-900">마이페이지</h1>

        <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <User size={26} />
          </span>
          <p className="text-sm text-slate-500">로그인하면 대화 기록과 설정을 이용할 수 있어요.</p>

          <div className="mt-2 flex w-full max-w-xs flex-col gap-2">
            <button
              onClick={() => navigate('/login')}
              className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-blue-500 py-2.5 text-sm font-semibold text-white"
            >
              <LogIn size={16} />
              로그인
            </button>
            <button
              onClick={() => navigate('/signup')}
              className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            >
              <UserPlus size={16} />
              회원가입
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 lg:max-w-none xl:px-10">
      <h1 className="text-xl font-bold text-slate-900">마이페이지</h1>

      {/* 계정 정보 + 이용 플랜 */}
      <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-500">
          <User size={30} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-slate-900">{user.email}</p>
          <span className="mt-1 inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
            무료 플랜
          </span>
          {user.emailVerified === false && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                이메일 미인증
              </span>
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="text-xs font-semibold text-indigo-600 hover:underline disabled:opacity-60"
              >
                {resending ? '발송 중...' : '인증 메일 다시 받기'}
              </button>
            </div>
          )}
          {resendMessage && <p className="mt-1 text-xs text-slate-500">{resendMessage}</p>}
          {user.naverLinked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                네이버 계정 연결됨
              </span>
              <button
                type="button"
                onClick={handleUnlinkNaver}
                disabled={unlinking}
                className="text-xs font-semibold text-slate-500 hover:underline disabled:opacity-60"
              >
                {unlinking ? '해제 중...' : '연결 해제'}
              </button>
            </div>
          )}
          {unlinkMessage && <p className="mt-1 text-xs text-slate-500">{unlinkMessage}</p>}
          {user.kakaoLinked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                카카오 계정 연결됨
              </span>
              <button
                type="button"
                onClick={handleUnlinkKakao}
                disabled={unlinkingKakao}
                className="text-xs font-semibold text-slate-500 hover:underline disabled:opacity-60"
              >
                {unlinkingKakao ? '해제 중...' : '연결 해제'}
              </button>
            </div>
          )}
          {unlinkKakaoMessage && <p className="mt-1 text-xs text-slate-500">{unlinkKakaoMessage}</p>}
          {user.googleLinked && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                구글 계정 연결됨
              </span>
              <button
                type="button"
                onClick={handleUnlinkGoogle}
                disabled={unlinkingGoogle}
                className="text-xs font-semibold text-slate-500 hover:underline disabled:opacity-60"
              >
                {unlinkingGoogle ? '해제 중...' : '연결 해제'}
              </button>
            </div>
          )}
          {unlinkGoogleMessage && <p className="mt-1 text-xs text-slate-500">{unlinkGoogleMessage}</p>}
        </div>
      </div>

      {/* 이용 현황 + 데이터 관리 */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-700">이용 현황</h2>
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500">
            <MessageSquare size={18} />
          </span>
          <div>
            <p className="text-lg font-bold text-slate-900">{chats.length}개</p>
            <p className="text-xs text-slate-400">저장된 대화</p>
          </div>
        </div>

        <button
          onClick={() => navigate('/chat')}
          className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
        >
          내 대화 보기
        </button>
      </div>

      {/* 내 AI (누리·두리) */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-700">내 AI</h2>
        {characters.length === 0 ? (
          <p className="text-sm text-slate-400">아직 키우고 있는 AI가 없어요.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {characters.map((character) => (
              <div key={character.id} className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-500">
                  <Sprout size={18} />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {COMPANION_LABEL[character.companionType]}
                  </p>
                  <p className="text-xs text-slate-400">
                    {STAGE_LABEL[character.stage]} ·{' '}
                    {character.profession
                      ? character.profession === 'custom'
                        ? character.customProfessionLabel ?? PROFESSION_LABEL.custom
                        : PROFESSION_LABEL[character.profession]
                      : '직업 미선택'}
                  </p>
                  <CharacterMilestoneSummary companionType={character.companionType} />
                </div>
              </div>
            ))}
          </div>
        )}
        <button
          onClick={() => navigate('/grow')}
          className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
        >
          AI 키우기로 이동
        </button>
      </div>

      {/* 지시서(누리AI 결제시스템 1단계 — 마이페이지 결제관리 UI
          구축): 기존 "준비 중" 토스트 버튼을 새 결제관리 화면
          (/mypage/billing) 링크로 바꾼다 — 실제 결제·구독 상태는 그
          화면도 전혀 모르며(항상 FREE), 여기서도 가짜 요금제 이름을
          지어내지 않고 "FREE"만 보여준다. */}
      <Link
        to="/mypage/billing"
        className="flex items-center justify-between rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-600 via-indigo-500 to-purple-600 p-4 text-left text-white shadow-md shadow-indigo-500/20 hover:opacity-95 dark:border-indigo-500/30"
      >
        <span className="flex items-center gap-3 text-sm font-semibold">
          <Crown size={18} />
          결제관리 · FREE 요금제 이용 중
        </span>
        <span className="rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-medium">요금제 보기</span>
      </Link>

      {/* 계정 관리 */}
      <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-2">
        <button
          onClick={handleLogout}
          className="flex items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-slate-500 hover:bg-slate-50"
        >
          <LogOut size={18} />
          로그아웃
        </button>

        <button
          onClick={() => {
            setDeleteError(null)
            setConfirmOpen(true)
          }}
          className="flex items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-red-500 hover:bg-red-50"
        >
          <Trash2 size={18} />
          회원탈퇴
        </button>
      </div>

      <ComingSoonToast message={notice} />

      {confirmOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">정말 회원탈퇴 하시겠어요?</h2>
            <p className="mt-1.5 text-sm text-slate-500">
              계정과 저장된 모든 대화, 첨부 파일이 영구적으로 삭제되며 되돌릴 수 없어요.
            </p>
            {deleteError && <p className="mt-2 text-xs text-red-500">{deleteError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                disabled={isDeleting}
                className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleDeleteAccountConfirm}
                disabled={isDeleting}
                className="rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-50"
              >
                {isDeleting ? '삭제 중...' : '회원탈퇴'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
