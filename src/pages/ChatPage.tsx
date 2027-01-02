import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Download, FileText, MoreHorizontal, RotateCcw, Search, Trash2, User } from 'lucide-react'
import { upload } from '@vercel/blob/client'
import { useChats } from '../context/ChatContext'
import { useAuth } from '../context/AuthContext'
import type { ChatAttachment } from '../data/chats'
import { resolveAttachmentMimeType } from '../lib/attachments'
import MarkdownMessage from '../components/MarkdownMessage'
import ChatInput from '../components/ChatInput'

export default function ChatPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { getChat, sendMessage, loadConversation, pendingIds, retryLastMessage, deleteChat } =
    useChats()
  const { dailyQuestionLimit, remainingQuestions } = useAuth()
  const [attachError, setAttachError] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [downloadingIndex, setDownloadingIndex] = useState<number | null>(null)
  const chat = getChat(id)

  useEffect(() => {
    if (chat && !chat.messagesLoaded) {
      loadConversation(chat.id)
    }
  }, [chat, loadConversation])

  if (!chat) return <Navigate to="/chat" replace />

  const isPending = pendingIds.has(chat.id)
  const isBusy = isPending || isUploading

  // 지시서(Solar Preview 이미지 첨부 오류 긴급 점검): Vercel Blob 업로드가
  // 멈추거나 느려지면(토큰 설정 문제·네트워크 지연 등) upload()가 영영
  // 끝나지 않아 isUploading이 계속 true로 남고, 입력창 전체가 영구히
  // 비활성화되던 문제의 원인이었다 — 업로드마다 상한 시간을 두고, 그
  // 시간을 넘기거나 실패하면 반드시 입력창을 다시 활성화한다.
  const UPLOAD_TIMEOUT_MS = 20_000

  const handleSend = async (text: string, files: File[]): Promise<boolean> => {
    if (isBusy) return false

    let attachments: ChatAttachment[] | undefined
    if (files.length > 0) {
      setIsUploading(true)
      try {
        const uploaded = await Promise.all(
          files.map((file) => {
            const controller = new AbortController()
            const timeout = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS)
            return upload(`chat/${chat.id}/${Date.now()}-${file.name}`, file, {
              access: 'public',
              handleUploadUrl: '/api/blob/upload',
              abortSignal: controller.signal,
              // 지시서(PR #206 DOCX 첨부 실패 긴급 수정): Windows Chrome이
              // 일부 파일(특히 .docx, 경우에 따라 PDF도)에 빈 문자열이나
              // 예상과 다른 file.type을 보고하는 경우가 있어, 브라우저가
              // 알려준 값을 그대로 믿지 않고 확장자까지 함께 고려해
              // 보강한 MIME 타입을 명시적으로 넘긴다 — 넘기지 않으면
              // @vercel/blob이 file.type을 그대로 저장해 같은 문제가
              // 반복된다.
              contentType: resolveAttachmentMimeType(file) ?? file.type,
            }).finally(() => clearTimeout(timeout))
          }),
        )
        attachments = uploaded.map((blob, i) => ({
          url: blob.url,
          mimeType: blob.contentType,
          name: files[i].name,
        }))
      } catch (err) {
        const isTimeout = err instanceof Error && err.name === 'AbortError'
        setAttachError(
          isTimeout
            ? '파일 업로드가 너무 오래 걸려요. 잠시 후 다시 시도해주세요.'
            : '파일 업로드에 실패했어요. 다시 시도해주세요.',
        )
        setIsUploading(false)
        // 업로드가 끝까지 실패했으므로 전송 자체를 하지 않는다 — 입력한
        // 질문과 선택한 파일은 ChatInput이 지우지 않고 그대로 남겨
        // 사용자가 다시 시도할 수 있게 한다(false를 돌려줌).
        return false
      }
      setAttachError(null)
      setIsUploading(false)
    }

    sendMessage(chat.id, text, attachments)
    return true
  }

  // 지시서(문서 분석·PDF 처리·다운로드): AI 답변을 TXT로 내려받는다 —
  // 서버 요청 없이 메시지 텍스트를 Blob으로 바로 만들어 내려받으므로
  // 버튼을 연타해도 요청이 중복으로 쌓이지 않는다(네트워크 호출 자체가
  // 없음). downloadingIndex로 같은 메시지의 중복 클릭만 아이콘으로
  // 짧게 표시해 사용자에게 처리 중임을 알린다.
  const handleDownloadText = (index: number, text: string) => {
    if (downloadingIndex === index) return
    setDownloadingIndex(index)
    try {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `누리AI-답변-${Date.now()}.txt`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
    } finally {
      setTimeout(() => setDownloadingIndex(null), 800)
    }
  }

  const handleDeleteConfirm = async () => {
    setIsDeleting(true)
    setDeleteError(null)
    const ok = await deleteChat(chat.id)
    if (ok) {
      navigate('/chat')
      return
    }
    setIsDeleting(false)
    setDeleteError('대화를 삭제하지 못했어요. 다시 시도해주세요.')
  }

  return (
    <div className="mx-auto flex h-[calc(100svh-57px)] max-w-3xl flex-col px-4 lg:h-[calc(100svh-65px)]">
      <div className="relative mb-2 flex shrink-0 items-center justify-between gap-2 pt-6">
        <h1 className="truncate text-lg font-bold text-slate-900">{chat.title}</h1>
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="대화 메뉴"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"
        >
          <MoreHorizontal size={18} />
        </button>

        {menuOpen && (
          <div className="absolute inset-0 z-30" onClick={() => setMenuOpen(false)}>
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-9 w-40 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  setDeleteError(null)
                  setConfirmOpen(true)
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-red-500 hover:bg-red-50"
              >
                <Trash2 size={14} />
                대화 삭제
              </button>
            </div>
          </div>
        )}
      </div>

      {chat.messages.length === 0 && !isPending ? (
        // 지시서(새 대화 화면 레이아웃 개선): 메시지가 0개인 초기
        // 화면은 상단 정렬 대신 입력창과의 사이 공간에 중앙 정렬된
        // 빈 상태 안내를 보여준다 — 대화가 시작되면(메시지가 1개라도
        // 생기면) 아래 분기로 전환되어 기존 상단 정렬 목록으로 돌아간다.
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <img
            src="/assets/logo.png"
            alt="누리AI"
            width={56}
            height={56}
            className="h-14 w-14 rounded-full object-cover"
          />
          <div>
            <p className="text-base font-semibold text-slate-700">누리AI와 대화를 시작해보세요</p>
            <p className="mt-1 text-sm text-slate-400">궁금한 것을 무엇이든 물어보세요</p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto py-2">
          <div className="flex flex-col gap-4">
          {chat.messages.map((msg, i) => (
            <div
              key={i}
              className={`flex items-start gap-2.5 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}
            >
              {msg.role === 'user' ? (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-300 text-white">
                  <User size={16} />
                </span>
              ) : (
                <img
                  src="/assets/logo.png"
                  alt="누리AI"
                  width={32}
                  height={32}
                  loading="lazy"
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
              )}
              <div
                className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm ${
                  msg.role === 'user'
                    ? 'bg-indigo-500 text-white'
                    : msg.error
                      ? 'bg-red-50 text-red-600'
                      : 'bg-slate-100 text-slate-700'
                }`}
              >
                {msg.role === 'ai' && msg.ai && (
                  <p
                    className={`mb-1 text-xs font-semibold ${msg.error ? 'text-red-400' : 'text-indigo-400'}`}
                  >
                    {msg.error ? '오류' : msg.ai}
                  </p>
                )}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className={`mb-2 flex flex-wrap gap-1 ${msg.text ? '' : 'mb-0'}`}>
                    {msg.attachments.map((attachment, ai) =>
                      attachment.mimeType?.startsWith('image/') ? (
                        <img
                          key={ai}
                          src={attachment.url}
                          alt={attachment.name ?? '첨부 이미지'}
                          loading="lazy"
                          className="max-h-48 max-w-full rounded-lg object-contain"
                        />
                      ) : (
                        // PDF 등 이미지가 아닌 첨부는 썸네일을 만들 수
                        // 없으니 원본 Blob URL을 새 탭으로 여는 파일
                        // 칩으로 보여준다.
                        <a
                          key={ai}
                          href={attachment.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1.5 rounded-lg bg-black/10 px-2 py-1.5 text-xs underline"
                        >
                          <FileText size={14} className="shrink-0" />
                          <span className="max-w-[160px] truncate">{attachment.name ?? '첨부 파일'}</span>
                        </a>
                      ),
                    )}
                  </div>
                )}
                {msg.text &&
                  (msg.role === 'ai' && !msg.error ? (
                    <MarkdownMessage text={msg.text} />
                  ) : (
                    msg.text
                  ))}
                {msg.role === 'ai' && !msg.error && msg.sources && msg.sources.length > 0 && (
                  <div className="mt-2 border-t border-slate-200 pt-2">
                    <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                      <Search size={11} />
                      출처
                    </p>
                    <ul className="space-y-1">
                      {msg.sources.map((source, si) => (
                        <li key={si}>
                          <a
                            href={source.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="truncate text-xs text-indigo-500 underline hover:text-indigo-600"
                          >
                            {source.title || source.uri}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {msg.role === 'ai' && !msg.error && msg.text && (
                  <button
                    type="button"
                    onClick={() => handleDownloadText(i, msg.text)}
                    className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600"
                  >
                    <Download size={11} />
                    {downloadingIndex === i ? '다운로드 중...' : 'TXT로 다운로드'}
                  </button>
                )}
                {msg.role === 'ai' && msg.error && i === chat.messages.length - 1 && !isPending && (
                  <button
                    type="button"
                    onClick={() => retryLastMessage(chat.id)}
                    className="mt-2 flex items-center gap-1 text-xs font-semibold text-red-500 hover:text-red-700"
                  >
                    <RotateCcw size={12} />
                    다시 시도
                  </button>
                )}
              </div>
            </div>
          ))}

          {isPending && (
            <div className="flex items-start gap-2.5">
              <img
                src="/assets/logo.png"
                alt="누리AI"
                width={32}
                height={32}
                className="h-8 w-8 shrink-0 animate-pulse rounded-full object-cover"
              />
              <div className="flex max-w-[75%] items-center gap-2 rounded-2xl bg-slate-100 px-4 py-2.5 text-sm text-slate-400">
                <span>답변을 생성하고 있어요</span>
                <span className="inline-flex items-end gap-0.5">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.3s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:-0.15s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
                </span>
              </div>
            </div>
          )}
          </div>
        </div>
      )}

      {attachError && <p className="mb-2 text-xs text-red-500">{attachError}</p>}

      {dailyQuestionLimit != null && remainingQuestions != null && (
        <p className="mb-2 text-center text-xs text-slate-400">
          {remainingQuestions > 0
            ? `오늘 남은 무료 질문: ${remainingQuestions}/${dailyQuestionLimit}`
            : '오늘의 무료 질문 10회를 모두 사용했습니다. 내일 다시 이용할 수 있습니다.'}
        </p>
      )}

      <div className="mb-4">
        <ChatInput onSendMessage={handleSend} isLoading={isBusy} />
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">대화를 삭제할까요?</h2>
            <p className="mt-1.5 text-sm text-slate-500">
              이 대화의 모든 메시지가 삭제되며, 되돌릴 수 없어요.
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
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
                className="rounded-full bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-50"
              >
                {isDeleting ? '삭제 중...' : '삭제'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
