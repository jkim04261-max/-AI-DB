import { Settings, FileText, ShieldCheck, Sparkles, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'

const legalLinks = [
  { to: '/terms', label: '이용약관', icon: FileText },
  { to: '/privacy', label: '개인정보처리방침', icon: ShieldCheck },
  { to: '/ai-notice', label: 'AI 서비스 이용 고지', icon: Sparkles },
]

type MemoryPreference = { available: boolean; enabled: boolean }

function MemorySettings({ userId }: { userId: number }) {
  const [preference, setPreference] = useState<MemoryPreference | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    fetch('/api/auth/me?action=memory', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('memory settings unavailable')
        return await res.json() as MemoryPreference
      })
      .then((value) => { if (active) setPreference(value) })
      .catch(() => { if (active) setError('장기기억 설정을 불러오지 못했어요.') })
    return () => { active = false }
  }, [userId])

  async function update(enabled: boolean) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/me?action=memory', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      if (!res.ok) throw new Error('memory preference failed')
      setPreference(await res.json() as MemoryPreference)
    } catch {
      setError('설정을 저장하지 못했어요. 다시 시도해주세요.')
    } finally {
      setBusy(false)
    }
  }

  if (!preference) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null
  if (!preference.available && !preference.enabled) return null
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-700">장기기억</h2>
      <p className="text-sm leading-relaxed text-slate-600">
        선택 기능입니다. 동의하면 이후 직접 입력한 대화 텍스트 일부를 Google Gemini API로 전송하여 의미 벡터를 만들고,
        본인 계정의 이전 대화에서 관련 내용을 검색해 답변에 참고합니다. 민감정보는 입력하지 마세요.
        다른 회원과 공유하지 않으며, 끄면 저장된 장기기억 및 벡터를 삭제합니다. 원래 대화 기록은 그대로 유지됩니다.
      </p>
      <p className="text-sm font-medium text-slate-700">현재: {preference.enabled ? '켜짐' : '꺼짐'}</p>
      <button type="button" disabled={busy || (!preference.available && !preference.enabled)}
        onClick={() => { void update(!preference.enabled) }}
        className="self-start rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">
        {busy ? '처리 중…' : preference.enabled ? '끄고 장기기억 삭제' : '동의하고 장기기억 켜기'}
      </button>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </section>
  )
}

export default function SettingsPage() {
  const { user } = useAuth()
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 lg:max-w-none xl:px-10">
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500">
          <Settings size={26} />
        </span>
        <h1 className="text-xl font-bold text-slate-900">설정</h1>
        <p className="text-sm text-slate-400">알림, 계정, 테마 등 누리AI 사용 환경을 관리하세요.</p>
      </div>

      {user && <MemorySettings key={user.id} userId={user.id} />}

      <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-2">
        <h2 className="px-3 pt-2 text-sm font-semibold text-slate-700">법률 및 정책</h2>
        {legalLinks.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="flex items-center justify-between rounded-xl px-3 py-3 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            <span className="flex items-center gap-3">
              <item.icon size={18} className="text-slate-400" />
              {item.label}
            </span>
            <ChevronRight size={16} className="text-slate-300" />
          </Link>
        ))}
      </div>
    </div>
  )
}
