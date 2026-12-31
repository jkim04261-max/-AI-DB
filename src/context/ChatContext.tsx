import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useNavigate } from 'react-router-dom'
import type { ChatAttachment, ChatMessage, ChatSource } from '../data/chats'
import { formatRelativeTime } from '../lib/time'
import { useAuth } from './AuthContext'

export interface ChatItem {
  id: string
  title: string
  time: string
  messages: ChatMessage[]
  messagesLoaded: boolean
}

interface ConversationSummary {
  id: number
  title: string
  updated_at: string
}

interface ChatContextValue {
  chats: ChatItem[]
  pendingIds: Set<string>
  getChat: (id: string | undefined) => ChatItem | undefined
  loadConversation: (id: string) => void
  startNewChat: (initialText?: string, title?: string) => Promise<string | null>
  sendMessage: (id: string, text: string, attachments?: ChatAttachment[]) => void
  retryLastMessage: (id: string) => void
  deleteChat: (id: string) => Promise<boolean>
}

const ChatContext = createContext<ChatContextValue | null>(null)

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, setRemainingQuestions } = useAuth()
  const navigate = useNavigate()
  const [chats, setChats] = useState<ChatItem[]>([])
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set())
  const loadingIdsRef = useRef<Set<string>>(new Set())

  // Conversations are stored per-user in Postgres, so the list is cleared
  // and re-fetched whenever the signed-in user changes (including logout).
  useEffect(() => {
    if (!user) {
      setChats([])
      return
    }

    let cancelled = false
    fetch('/api/conversations')
      .then((res) => res.json())
      .then((data: { conversations?: ConversationSummary[] }) => {
        if (cancelled) return
        setChats(
          (data.conversations ?? []).map((c) => ({
            id: String(c.id),
            title: c.title,
            time: formatRelativeTime(c.updated_at),
            messages: [],
            messagesLoaded: false,
          })),
        )
      })
      .catch(() => {
        if (!cancelled) setChats([])
      })

    return () => {
      cancelled = true
    }
  }, [user])

  const getChat = useCallback(
    (id: string | undefined) => chats.find((c) => c.id === id),
    [chats],
  )

  const setPending = useCallback((id: string, isPending: boolean) => {
    setPendingIds((prev) => {
      const next = new Set(prev)
      if (isPending) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const loadConversation = useCallback((id: string) => {
    if (loadingIdsRef.current.has(id)) return
    loadingIdsRef.current.add(id)

    fetch(`/api/conversations/${id}`)
      .then((res) => res.json())
      .then((data: { conversation?: { messages: ChatMessage[] } }) => {
        if (!data.conversation) return
        setChats((prev) =>
          prev.map((c) =>
            c.id === id
              ? { ...c, messages: data.conversation!.messages, messagesLoaded: true }
              : c,
          ),
        )
      })
      .finally(() => {
        loadingIdsRef.current.delete(id)
      })
  }, [])

  const appendAiReply = useCallback(
    (id: string, text: string, error = false, sources?: ChatSource[], provider: ChatMessage['ai'] = 'Gemini') => {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === id
            ? {
                ...chat,
                time: '방금 전',
                messages: [...chat.messages, { role: 'ai', ai: provider, text, error, sources }],
              }
            : chat,
        ),
      )
    },
    [],
  )

  const sendMessage = useCallback(
    (id: string, text: string, attachments?: ChatAttachment[]) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                time: '방금 전',
                messages: [...c.messages, { role: 'user', text, attachments }],
              }
            : c,
        ),
      )
      setPending(id, true)

      // A fresh key per send attempt — if this exact request somehow
      // reaches the server twice (e.g. a retried fetch after a dropped
      // response), the server recognizes the repeat and returns the
      // original result instead of answering (and charging) twice.
      const requestId = crypto.randomUUID()

      fetch(`/api/conversations/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, attachments, requestId }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as {
            aiMessage?: ChatMessage
            error?: string
            remaining?: number
          }
          if (res.status === 429) {
            // Daily free-question limit reached — a policy notice, not a
            // failed Gemini call, so it's appended without `error` (no
            // "다시 시도" button, since retrying can't succeed today).
            setRemainingQuestions(0)
            appendAiReply(id, data.error || '오늘의 무료 질문을 모두 사용했어요.', false)
            return
          }
          if (!res.ok || !data.aiMessage) {
            throw new Error(data.error || 'Gemini 응답을 받지 못했어요.')
          }
          if (typeof data.remaining === 'number') {
            setRemainingQuestions(data.remaining)
          }
          appendAiReply(id, data.aiMessage.text, data.aiMessage.error, data.aiMessage.sources, data.aiMessage.ai)
        })
        .catch((err: Error) => appendAiReply(id, err.message, true))
        .finally(() => setPending(id, false))
    },
    [appendAiReply, setPending, setRemainingQuestions],
  )

  // Replaces the last message (the failed AI reply) rather than appending,
  // so a retry updates that bubble in place instead of stacking a new one
  // below it — matching the server, which updates the same message row.
  const replaceLastAiReply = useCallback(
    (id: string, text: string, error = false, sources?: ChatSource[], provider: ChatMessage['ai'] = 'Gemini') => {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === id
            ? {
                ...chat,
                time: '방금 전',
                messages: [
                  ...chat.messages.slice(0, -1),
                  { role: 'ai', ai: provider, text, error, sources },
                ],
              }
            : chat,
        ),
      )
    },
    [],
  )

  const retryLastMessage = useCallback(
    (id: string) => {
      const chat = chats.find((c) => c.id === id)
      if (!chat) return
      const lastMessage = chat.messages[chat.messages.length - 1]
      if (!lastMessage || lastMessage.role !== 'ai' || !lastMessage.error) return

      setPending(id, true)

      fetch(`/api/conversations/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retry: true }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as {
            aiMessage?: ChatMessage
            error?: string
            remaining?: number
          }
          if (res.status === 429) {
            setRemainingQuestions(0)
            replaceLastAiReply(id, data.error || '오늘의 무료 질문을 모두 사용했어요.', false)
            return
          }
          if (!res.ok || !data.aiMessage) {
            throw new Error(data.error || 'Gemini 응답을 받지 못했어요.')
          }
          if (typeof data.remaining === 'number') {
            setRemainingQuestions(data.remaining)
          }
          replaceLastAiReply(id, data.aiMessage.text, data.aiMessage.error, data.aiMessage.sources, data.aiMessage.ai)
        })
        .catch((err: Error) => replaceLastAiReply(id, err.message, true))
        .finally(() => setPending(id, false))
    },
    [chats, replaceLastAiReply, setPending, setRemainingQuestions],
  )

  // Returns whether the delete succeeded so the caller (the confirm dialog)
  // can decide whether to navigate away or show an error and let the user
  // retry, instead of navigating on a failed delete.
  const deleteChat = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/conversations/${id}`, { method: 'DELETE' })
      if (!res.ok) return false
      setChats((prev) => prev.filter((c) => c.id !== id))
      return true
    } catch {
      return false
    }
  }, [])

  const startNewChat = useCallback(
    async (initialText?: string, title?: string) => {
      if (!user) {
        navigate('/login')
        return null
      }

      const chatTitle = title ?? initialText ?? '새 대화'

      try {
        const res = await fetch('/api/conversations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: chatTitle }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          conversation?: { id: number; title: string }
        }
        if (!res.ok || !data.conversation) return null

        const id = String(data.conversation.id)
        const newChat: ChatItem = {
          id,
          title: data.conversation.title,
          time: '방금 전',
          messages: [],
          messagesLoaded: true,
        }
        setChats((prev) => [newChat, ...prev])

        if (initialText) {
          sendMessage(id, initialText)
        }

        return id
      } catch {
        return null
      }
    },
    [user, navigate, sendMessage],
  )

  return (
    <ChatContext.Provider
      value={{
        chats,
        pendingIds,
        getChat,
        loadConversation,
        startNewChat,
        sendMessage,
        retryLastMessage,
        deleteChat,
      }}
    >
      {children}
    </ChatContext.Provider>
  )
}

export function useChats() {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('useChats must be used within ChatProvider')
  return ctx
}
