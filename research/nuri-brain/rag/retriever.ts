// NURI BRAIN 1차 산출물 — RAG의 "검색(Retrieval)" 부분 프로토타입.
//
// 이 파일은 연구용 독립 코드로, 누리AI 서비스(api/, src/)와 전혀 연결돼
// 있지 않으며 빌드·배포 파이프라인에도 포함되지 않는다. Ollama가 설치된
// 환경에서는 이 검색 결과를 소형 LLM에 넘겨 실제 RAG를 완성할 수 있지만,
// 이 파일 자체는 외부 LLM 호출 없이 "검색이 정확한가"만 검증한다.
//
// 지시서 5항: "검색된 정보를 모델에 전달"하는 단계 — 이 단계에서 모델
// 가중치는 전혀 학습되지 않는다(검색 결과를 프롬프트에 끼워 넣을 뿐).

export interface NuriKnowledgeItem {
  id: string
  domain: 'career' | 'general_education' | 'quiz' | 'mission' | 'scenario'
  profession: string | null
  ageTier: '8-9' | 'teen' | '20s' | '30s' | '40s' | '50s' | '60s' | 'all'
  difficulty: 1 | 2 | 3 | 4 | 5
  question: string | null
  answer: string
  explanation: string | null
  tone: 'nuri' | 'duri' | 'neutral'
  source: {
    origin: 'curated' | 'synthetic_sample' | 'verified_by_admin'
    license: string
    verifiedAt: string | null
  }
  version: number
  createdAt: string
  updatedAt: string
}

export function parseKnowledgeJsonl(jsonlText: string): NuriKnowledgeItem[] {
  return jsonlText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as NuriKnowledgeItem)
}

export interface SearchResult {
  item: NuriKnowledgeItem
  score: number
}

// 임베딩·벡터DB 없이도 1차 검증이 가능한 가장 단순한 검색 방식 — 질문과
// question/answer/explanation의 공통 단어 수를 세는 키워드 매칭. 지시서
// 1차 목표("가장 가벼운 것부터 검토")에 맞춰, 외부 임베딩 모델이나 벡터
// DB 의존성 없이 동작한다. 실제 운용에서는 임베딩 기반 검색으로 교체할
// 수 있지만, 그 교체는 이 함수의 시그니처(질문 → 점수 매긴 결과 목록)를
// 바꾸지 않고도 가능하다.
function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 0),
  )
}

export function search(
  query: string,
  items: NuriKnowledgeItem[],
  options: { topK?: number; ageTier?: NuriKnowledgeItem['ageTier'] } = {},
): SearchResult[] {
  const queryTokens = tokenize(query)
  if (queryTokens.size === 0) return []

  const scored: SearchResult[] = []
  for (const item of items) {
    if (options.ageTier && item.ageTier !== options.ageTier && item.ageTier !== 'all') continue

    const haystack = [item.question ?? '', item.answer, item.explanation ?? ''].join(' ')
    const itemTokens = tokenize(haystack)
    let overlap = 0
    for (const t of queryTokens) {
      if (itemTokens.has(t)) overlap += 1
    }
    if (overlap > 0) {
      scored.push({ item, score: overlap / queryTokens.size })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, options.topK ?? 3)
}

// 검색된 근거를 실제로 LLM에 넘길 프롬프트 문자열로 만든다 — 지시서 5항의
// "답변 근거와 자료 출처를 표시"와 "지식이 없을 때는 지어내지 않도록
// 안내"를 프롬프트 수준에서 강제한다.
export function buildRagPrompt(query: string, results: SearchResult[]): string {
  if (results.length === 0) {
    return [
      '다음은 누리AI 지식 DB에서 찾은 참고 자료가 없는 질문이다.',
      '아는 척 지어내지 말고, 모르는 내용이라고 솔직히 답해라.',
      `질문: ${query}`,
    ].join('\n')
  }

  const context = results
    .map(
      (r, i) =>
        `[근거 ${i + 1}, 출처ID: ${r.item.id}] 질문: ${r.item.question ?? '(없음)'} / 답: ${r.item.answer} / 해설: ${r.item.explanation ?? '(없음)'}`,
    )
    .join('\n')

  return [
    '아래 근거 자료만을 참고해서 답하고, 답변 끝에 사용한 출처ID를 표시해라.',
    '근거에 없는 내용은 지어내지 말고 모른다고 말해라.',
    context,
    `질문: ${query}`,
  ].join('\n')
}
