# 누리AI 장기기억 MVP — Preview 검증 안내

- 기존 API 서버리스 함수 수 유지: /api/auth/me?action=memory (GET/POST), 채팅 POST 및 retry 경로에 연동.
- 기본 OFF: NURI_MEMORY_ENABLED=true가 아닌 경우 채팅에 임베딩 호출이나 기억 SQL이 추가되지 않는다.
- 개인별 기본 OFF: 설정에서 회원이 명시적으로 동의해야 한다. 이전에 저장된 대화의 일괄 임베딩은 하지 않는다. 첨부가 있는 대화와 AI 답변은 벡터화하지 않는다.
- Gemini Embedding 2, 768차원, 검색/문서 형식 구분, 코사인 거리. 최대 4건, 거리 0.45 이하(초기 가설, 실데이터 아닌 합성 데이터로 조정), 각 1,000자 이내를 참조. 현재 대화는 기존 20개 메시지 이력으로 처리하며 장기기억 검색은 다른 대화만 대상으로 한다. Google Search grounding에는 검색된 장기기억을 포함하지 않는다.
- 임베딩 호출은 4초 제한, 장애 시 원래 채팅 처리. 비용은 UTF-8 바이트 기준 보수적 추정, 기존 월간 예산 예약/사용량 집계 연동. 사용량 실제 청구는 Google에서 확인. Google 공식 문서: https://ai.google.dev/gemini-api/docs/embeddings 및 https://ai.google.dev/gemini-api/docs/pricing.
- DB owner는 RLS 우회 가능: 서버에서 세션 ID로 조회/저장/삭제를 제한하고, 검색/저장 SQL은 원본 대화 소유권과 동의 revision을 모두 검증. RLS 활성화만으로 안전하다고 간주하면 안 된다. 원본 메시지/회원 삭제 CASCADE. 장기기억 끄기는 벡터와 복제 원문 삭제; 원래 대화는 유지. 실행 중인 외부 요청은 취소되지 않을 수 있다.
- 공동 지식, 키우기, 명장AI, 자체 모델 전환, 오래된 대화 백필은 이 PR 범위 아님. 향후 별도 동의와 검증 필요.

## 연결 및 실DB 테스트 (운영 반영 전)

1. Neon SQL Editor에서 **nuri-memory-dev** 선택 확인. db/migrations/20261224_nuri_memory.sql 실행. 어제 생성한 테이블에 message_id FK, consent 설정 테이블이 추가된다. branch 만료 12/30 이전 확인.
2. Vercel Preview가 기본 생성하는 preview DB는 수동 nuri-memory-dev와 다를 수 있다. 해당 Preview의 DB 연결 대상 확인 후 그 테스트 DB에도 동일 migration 실행. 운영 main 연결 금지.
3. Preview에만 기존 GEMINI_API_KEY 연결 및 NURI_MEMORY_ENABLED=true 설정. 운영 flag는 false 유지. 유료 API의 개인정보 처리 조건 및 회원 안내 검토 후 실제 회원 데이터 활용.
4. 합성 테스트 계정 A, B 생성. A 설정 > 장기기억 동의, 대화 1에서 가상의 취향 입력 후 새 대화 2에서 관련 질문. B 계정에는 A 기억이 전달되지 않아야 함. A 비동의, 끄기, 원본 대화 삭제 및 계정 탈퇴 후 저장/검색 차단 및 행 삭제 검증.
5. API 429/타임아웃, DB 실패, 사용량 예산 초과, 웹 검색, 첨부, 로그인/결제/키우기 기존 기능 검증. 실제 토큰 청구와 응답 시간 확인.
6. CI와 Preview 검증, 운영 데이터 보호/동의/약관 및 개인정보처리방침 검토 완료 후 운영 마이그레이션 별도 승인. 아직 배포/병합 금지.

## Rollback

NURI_MEMORY_ENABLED=false로 즉시 새 저장·검색 중단. 설정 화면에서 기억 끄기/삭제는 기존 동의 회원에게 계속 제공. 운영 삭제나 DROP은 자동 수행하지 않는다.
