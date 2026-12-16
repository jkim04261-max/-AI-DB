import type { GroundingSource } from './db'

// 지시서(실시간 웹 검색 및 AI 답변 정확성 개선): 뉴스·행사·날씨·정책·
// 가격·법률·일정처럼 "최신성"이 필요해 보이는 질문에만 Google Search
// Grounding 도구를 Gemini에 함께 보낸다 — 일반 대화·창작·기초 지식
// 질문에는 도구 자체를 보내지 않아 그만큼 검색이 실행될 가능성과
// 비용을 원천적으로 줄인다. 이 목록에 걸리지 않아도 모델이 스스로
// 필요하다고 판단하면 검색하지 않는다(도구 자체가 없으니 불가능) —
// 의도된 트레이드오프: 애매한 경우는 "검색 안 함"쪽으로 기운다.
const RECENCY_KEYWORDS = [
  '오늘',
  '어제',
  '내일',
  '이번 주',
  '이번주',
  '이번 달',
  '이번달',
  '올해',
  '최근',
  '최신',
  '지금',
  '현재',
  '요즘',
  '뉴스',
  '속보',
  '날씨',
  '기온',
  '행사',
  '축제',
  '공고',
  '모집',
  '신청',
  '마감일',
  '일정',
  '시세',
  '가격',
  '환율',
  '주가',
  '정책',
  '법률',
  '법령',
  '개정',
  '선거',
  '발표',
]

// "2027년", "2026년도" 처럼 연도가 박힌 질문도 최신성 신호로 본다 —
// 연도 숫자 자체는 고정하지 않고 정규식 패턴으로만 감지한다.
const YEAR_PATTERN = /\b20\d{2}년?\b/

export function shouldAttemptSearch(message: string): boolean {
  if (!message) return false
  if (YEAR_PATTERN.test(message)) return true
  return RECENCY_KEYWORDS.some((kw) => message.includes(kw))
}

// Google Search 도구를 함께 보낼 때 추가로 덧붙이는 안내 — 기존
// buildCurrentDateSystemInstruction(현재 날짜 안내)과 별개로, "검색
// 도구가 있다"는 사실 자체를 모델에게 알려주고 사용 원칙을 못 박는다.
export function buildSearchGuidanceInstruction(): string {
  return [
    '지금 이 요청에는 Google 검색 도구가 함께 제공돼 있어.',
    '최신 뉴스·행사·날씨·가격·정책·법률·일정처럼 실시간으로 바뀌는 정보가 필요한 질문이면 이 도구로 실제로 검색해서 답해.',
    '검색해서 답했다면 그 사실이 분명히 드러나게 답하고, 검색 결과에 없는 출처나 사실을 지어내지 마.',
    '검색 결과의 발행일과 실제 사건이 일어난 날짜가 다를 수 있다는 점을 염두에 두고 구분해서 설명해.',
    '검색을 시도했는데 적절한 결과를 찾지 못했거나 검색이 실패하면, 최신 정보를 확인하지 못했다고 솔직히 말해 — 모르는 것을 아는 것처럼 지어내지 마.',
  ].join(' ')
}

// candidate(Gemini 응답의 candidates[0])에서 "실제로 검색을 실행한
// 경우"에만 출처 배열을 만든다 — webSearchQueries가 비어있으면(도구는
// 보냈지만 모델이 검색하지 않기로 판단한 경우) null을 돌려줘서, 호출부가
// "검색 안 함"과 "검색했지만 출처가 없음"을 구분하지 않고 그냥 아무
// 표시도 하지 않게 한다(실제로 검색하지 않았는데 검색 배지를 보여주는
// 사고를 막는 지점).
export function extractGroundingSources(candidate: {
  groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: { web?: { uri?: string; title?: string } }[] }
}): GroundingSource[] | null {
  const metadata = candidate.groundingMetadata
  const searched = Array.isArray(metadata?.webSearchQueries) && (metadata?.webSearchQueries?.length ?? 0) > 0
  if (!searched) return null

  const chunks = metadata?.groundingChunks ?? []
  const seen = new Set<string>()
  const sources: GroundingSource[] = []
  for (const chunk of chunks) {
    const uri = chunk.web?.uri
    if (!uri || seen.has(uri)) continue
    seen.add(uri)
    sources.push({ uri, title: chunk.web?.title ?? null })
  }
  // 검색은 실행됐지만 인용할 만한 출처 청크가 없는 경우도 있을 수
  // 있다 — 그래도 "검색은 했다"는 사실 자체는 보존해야 하므로 빈
  // 배열(출처 UI는 안 뜨지만 검색 시도 기록은 남음)을 돌려준다.
  return sources
}
