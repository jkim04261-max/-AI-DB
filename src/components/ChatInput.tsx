import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
} from 'react'
import { AlertCircle, ArrowRight, FileText, Mic, Paperclip, X } from 'lucide-react'
import {
  ALLOWED_ATTACHMENT_ACCEPT,
  MAX_ATTACHMENT_BYTES,
  MAX_FILE_COUNT,
  MAX_TOTAL_ATTACHMENT_BYTES,
  resolveAttachmentMimeType,
} from '../lib/attachments'
import { useSpeechRecognition } from '../hooks/useSpeechRecognition'

interface ChatInputProps {
  // 지시서(Solar Preview 이미지 첨부 오류 긴급 점검): 업로드가 실패하거나
  // 멈추면 사용자가 입력한 질문·첨부 이미지를 그대로 잃어버리던 문제를
  // 고치기 위해, 전송 성공 여부를 돌려받는다 — false(또는 로직상
  // 실패로 간주되는 값)면 ChatInput이 text/selected를 지우지 않고 그대로
  // 남겨 재시도할 수 있게 한다.
  onSendMessage: (text: string, files: File[]) => void | boolean | Promise<void | boolean>
  isLoading: boolean
}

interface SelectedFile {
  file: File
  previewUrl: string
}

const sumBytes = (files: File[]) => files.reduce((sum, f) => sum + f.size, 0)

export default function ChatInput({ onSendMessage, isLoading }: ChatInputProps) {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<SelectedFile[]>([])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<SelectedFile[]>([])
  const textBeforeListeningRef = useRef('')

  // `onResult` gives the full transcript for the current listening session
  // each time it's refined, so it replaces (not appends to) the text —
  // whatever was already typed before the mic was pressed is preserved via
  // textBeforeListeningRef and prefixed back in.
  const {
    isListening,
    error: speechError,
    start: startListening,
    stop: stopListening,
  } = useSpeechRecognition((transcript) => {
    const base = textBeforeListeningRef.current.trimEnd()
    setText(base ? `${base} ${transcript}` : transcript)
  })

  const handleMicClick = () => {
    if (isListening) {
      stopListening()
      return
    }
    textBeforeListeningRef.current = text
    startListening()
  }

  useEffect(() => {
    selectedRef.current = selected
  }, [selected])

  // Revoke every preview object URL still outstanding when the component
  // unmounts (e.g. navigating away mid-compose), so we don't leak memory.
  useEffect(() => {
    return () => {
      selectedRef.current.forEach((s) => URL.revokeObjectURL(s.previewUrl))
    }
  }, [])

  const processFiles = (newFiles: File[]) => {
    setErrorMsg(null)
    if (newFiles.length === 0) return

    const validFiles = newFiles.filter((file) => {
      if (!resolveAttachmentMimeType(file)) {
        setErrorMsg('PNG, JPEG, WEBP, GIF 이미지, PDF, TXT 또는 Word(.docx) 파일만 첨부할 수 있어요.')
        return false
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setErrorMsg(`파일은 ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MB 이하만 첨부할 수 있어요.`)
        return false
      }
      return true
    })
    if (validFiles.length === 0) return

    const availableSlots = MAX_FILE_COUNT - selected.length
    if (availableSlots <= 0) {
      setErrorMsg(`파일은 최대 ${MAX_FILE_COUNT}장까지만 첨부할 수 있어요.`)
      return
    }

    let filesToAdd = validFiles
    if (filesToAdd.length > availableSlots) {
      setErrorMsg(`최대 ${MAX_FILE_COUNT}장까지만 첨부 가능해서 ${availableSlots}장만 추가했어요.`)
      filesToAdd = filesToAdd.slice(0, availableSlots)
    }

    // Trim from the end until the running total (existing + new) fits under
    // the combined cap — matches the backend's MAX_TOTAL_ATTACHMENT_BYTES,
    // so a rejection here doesn't just surface later as a failed send.
    const existingBytes = sumBytes(selected.map((s) => s.file))
    while (filesToAdd.length > 0 && existingBytes + sumBytes(filesToAdd) > MAX_TOTAL_ATTACHMENT_BYTES) {
      setErrorMsg(
        `첨부 파일 전체 용량은 ${MAX_TOTAL_ATTACHMENT_BYTES / (1024 * 1024)}MB를 넘을 수 없어요.`,
      )
      filesToAdd = filesToAdd.slice(0, -1)
    }
    if (filesToAdd.length === 0) return

    setSelected((prev) => [
      ...prev,
      ...filesToAdd.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })),
    ])
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      processFiles(Array.from(e.target.files))
      e.target.value = '' // allow re-selecting the same file later
    }
  }

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items
    if (!items) return

    const pastedFiles: File[] = []
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile()
        if (file) pastedFiles.push(file)
      }
    }
    if (pastedFiles.length > 0) {
      processFiles(pastedFiles)
    }
  }

  const removeFile = (index: number) => {
    setSelected((prev) => {
      URL.revokeObjectURL(prev[index].previewUrl)
      return prev.filter((_, i) => i !== index)
    })
    setErrorMsg(null)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = text.trim()
    if ((!trimmed && selected.length === 0) || isLoading) return

    if (isListening) stopListening()
    const result = await onSendMessage(trimmed, selected.map((s) => s.file))
    // false는 "업로드/전송 실패 — 사용자가 다시 시도할 수 있도록 입력을
    // 그대로 남겨둬라"라는 명시적 신호다. undefined/true(기존 호출부가
    // 그래왔듯 반환값이 없는 경우 포함)는 성공으로 간주해 그대로 비운다.
    if (result === false) return
    selected.forEach((s) => URL.revokeObjectURL(s.previewUrl))
    setText('')
    setSelected([])
    setErrorMsg(null)
  }

  return (
    <div>
      {errorMsg && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-600">
          <AlertCircle size={14} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {speechError && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-red-50 p-2 text-xs text-red-600">
          <AlertCircle size={14} className="shrink-0" />
          <span>{speechError}</span>
        </div>
      )}

      {isListening && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-indigo-50 p-2 text-xs text-indigo-600">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-indigo-500" />
          <span>듣고 있어요... 말씀해주세요</span>
        </div>
      )}

      {selected.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {selected.map((s, idx) => (
            <div key={s.previewUrl} className="relative">
              {s.file.type.startsWith('image/') ? (
                <img
                  src={s.previewUrl}
                  alt={s.file.name}
                  width={64}
                  height={64}
                  className="h-16 w-16 rounded-lg object-cover"
                />
              ) : (
                // PDF 등 이미지가 아닌 파일은 썸네일 대신 아이콘 + 파일명
                // 칩으로 보여준다(이미지처럼 object-cover로 잘라 보여줄
                // 수 없으므로).
                <div
                  role="img"
                  aria-label={s.file.name}
                  className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg bg-slate-100 p-1 text-slate-500"
                >
                  <FileText size={20} />
                  <span className="w-full truncate text-center text-[9px] leading-tight">{s.file.name}</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => removeFile(idx)}
                aria-label={`${s.file.name} 제거`}
                className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-700 text-white"
              >
                <X size={12} />
              </button>
            </div>
          ))}
          <span className="self-center text-xs text-slate-400">
            ({selected.length}/{MAX_FILE_COUNT})
          </span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-full border border-slate-200 bg-white py-2 pl-3 pr-2 shadow-sm"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ALLOWED_ATTACHMENT_ACCEPT}
          onChange={handleFileChange}
          className="hidden"
          disabled={isLoading || selected.length >= MAX_FILE_COUNT}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading || selected.length >= MAX_FILE_COUNT}
          aria-label="파일 첨부"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
        >
          <Paperclip size={18} />
        </button>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={handlePaste}
          placeholder="메시지를 입력하세요... (이미지 붙여넣기 가능)"
          disabled={isLoading}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400 disabled:opacity-60"
        />
        <button
          type="button"
          onClick={handleMicClick}
          disabled={isLoading}
          aria-label={isListening ? '음성 입력 중지' : '음성 입력 시작'}
          aria-pressed={isListening}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
            isListening
              ? 'animate-pulse bg-red-500 text-white'
              : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
          }`}
        >
          <Mic size={18} />
        </button>
        <button
          type="submit"
          disabled={isLoading || (!text.trim() && selected.length === 0)}
          aria-label="전송"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-500 text-white disabled:opacity-40"
        >
          <ArrowRight size={18} />
        </button>
      </form>
    </div>
  )
}
