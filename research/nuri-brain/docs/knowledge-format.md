# NURI Knowledge DB — 교육 지식파일 표준 형식

[완료] 아래 JSONL 스키마는 설계·검증 완료 상태입니다. 실제 샘플 파일은
`research/nuri-brain/sample-data/sample-knowledge.jsonl`에 있으며, 전부
**비식별·합성 데이터**입니다(실제 회원 대화·학습기록이 아님 — 지시서 3항
"초기에는 비식별·검증된 샘플 자료를 별도 파일로 내보내어 사용한다").

## 왜 JSONL인가

- 한 줄에 지식 항목 하나 — 스트리밍 처리·부분 로딩이 쉬움(대용량 지식 DB로
  확장될 때도 전체를 메모리에 올릴 필요가 없음)
- Ollama·AnythingLLM·일반 RAG 파이프라인이 공통으로 다루기 쉬운 형식
- 지시서 9항의 "검증된 모범답변" 같은 구조화 데이터와 자연스럽게 호환됨

## 필드 스키마

```ts
interface NuriKnowledgeItem {
  id: string // 고유 ID, 예: "know-career-8-001"
  domain: 'career' | 'general_education' | 'quiz' | 'mission' | 'scenario'
  profession: string | null // 직업별 지식일 때만, 아니면 null
  ageTier: '8-9' | 'teen' | '20s' | '30s' | '40s' | '50s' | '60s' | 'all'
  difficulty: 1 | 2 | 3 | 4 | 5 // 1=가장 쉬움
  question: string | null // 객관식/문답형일 때
  answer: string // 정답 또는 핵심 설명
  explanation: string | null // 해설
  tone: 'nuri' | 'duri' | 'neutral' // 말투 — 누리/두리 캐릭터별 차이 반영
  source: {
    origin: 'curated' | 'synthetic_sample' | 'verified_by_admin'
    license: string // 예: "자체 제작", "CC0", "공공데이터"
    verifiedAt: string | null // ISO 날짜, 검증 안 됐으면 null
  }
  version: number // 1부터 시작, 수정 시 증가
  createdAt: string // ISO 날짜
  updatedAt: string // ISO 날짜
}
```

## 예시 한 줄

```json
{"id":"know-career-8-001","domain":"career","profession":"소방관","ageTier":"8-9","difficulty":1,"question":"소방관은 불이 나면 무엇을 가장 먼저 해야 할까요?","answer":"사람들을 안전한 곳으로 대피시켜요","explanation":"소방관의 첫 번째 임무는 생명을 구하는 거예요. 불을 끄는 것보다 사람의 안전이 먼저랍니다.","tone":"nuri","source":{"origin":"synthetic_sample","license":"자체 제작","verifiedAt":null},"version":1,"createdAt":"2026-12-16","updatedAt":"2026-12-16"}
```

## 회원 데이터와의 분리 원칙 (지시서 4항 반영)

| 데이터 종류 | 저장 위치 | 모델 학습·공용 지식 편입 |
|---|---|---|
| A. 공용 지식 | `research/nuri-brain/sample-data/*.jsonl` (연구용), 향후 검증된 별도 저장소 | 가능(검증 후) |
| B. 회원별 개인 기억(대화, 학습이력, 성장기록) | 기존 Neon 운영 DB — **이 연구 디렉터리에서 전혀 접근하지 않음** | **금지**(승인 없이는 절대 편입 안 함) |
| C. 모델 학습 후보 | 적법한 이용 권한 확보 + 품질검증 통과한 자료만, 별도 승인 후 B에서 추출 | 사용자 승인 필요 |

## 알려진 한계 — 검색 방식의 정직한 고지

`rag/retriever.ts`의 1차 검색은 임베딩·벡터DB가 아니라 **단순 키워드 겹침
비교**입니다. 실제 테스트(`rag/retriever.test.cjs`)에서도 확인됐듯, 질문
어미("~인가요?")까지 토큰으로 완전히 겹치면 전혀 무관한 주제라도 낮은
점수로 매칭될 수 있습니다 — 이는 실제 한계이며, 2단계 이후 임베딩 기반
검색으로 교체하는 것을 권장합니다(함수 시그니처는 바꾸지 않아도 됨).

[향후 개발] 실제 운영 DB(B)에서 비식별화·검증을 거쳐 공용 지식(A)으로 승격시키는
파이프라인은 이번 1차 산출물에 포함하지 않았습니다 — 읽기 전용 권한·최소 접근·
별도 환경·사용자 승인이 모두 확보된 뒤 별도 설계가 필요합니다(지시서 3항).
