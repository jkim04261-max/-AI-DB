# 소셜 로그인 확장 설계 (조사 및 향후 PR 계획 — 구현 없음)

지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 5번
"향후 소셜 로그인 확장 설계")에 따라, 실제 구현 없이 기존 인증 구조를
조사하고 확장 방안만 문서화한다.

## 1. 기존 인증 구조 요약

- 세션: `api/_lib/auth.ts`의 `signSession`/`verifySession` — HMAC 서명된
  자체 토큰(JWT 라이브러리 미사용). 쿠키 1개(`session`)에 `{ sub, email,
  tokenVersion, exp }`를 담는다. `getSessionUser`는 쿠키 검증 후 DB의
  `token_version`과 비교해 일치할 때만 유효한 세션으로 인정한다(비밀번호
  변경 시 `token_version`을 올려 기존 세션 전부를 무효화하는 방식 —
  서버 쪽 세션 저장소 없이 "로그아웃"을 구현하는 유일한 수단).
- 계정: `users` 테이블은 `(id, email UNIQUE, password_hash, token_version,
  email_verified, ...)` — 이번 PR 전까지는 이메일+비밀번호 조합 1개만
  계정을 식별하는 유일한 수단이었다(소셜 로그인 공급자 컬럼 없음).
- 가입/로그인: `api/auth/signup.ts`, `api/auth/login.ts` — 둘 다 이메일을
  기준으로 `users.email`을 조회한다.

## 2. 설계 방향 — "식별자 테이블 분리" 방식

소셜 로그인을 추가할 때 가장 안전한 구조는 `users` 테이블 자체에
`google_id`, `kakao_id` 같은 컬럼을 하나씩 추가하는 대신, **별도의
`user_identities` 테이블**을 두는 것이다:

```sql
CREATE TABLE user_identities (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, -- 'google' | 'kakao' | 'naver' | 'apple' | 'microsoft' | 'phone'
  provider_user_id TEXT NOT NULL, -- 공급자가 발급한 고유 ID(이메일이 아님)
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);
```

이 구조의 장점:

- 한 계정(`users` 행 1개)에 여러 로그인 수단(이메일+비밀번호, 구글,
  카카오 등)을 동시에 연결할 수 있다 — `user_identities`에 행을
  여러 개 두면 된다.
- `users` 테이블 자체(스키마, 기존 쿼리)를 건드리지 않아 기존 로그인·
  회원가입·비밀번호 재설정 코드에 영향이 없다.
- 공급자를 추가할 때마다 `users`에 컬럼을 늘리지 않아도 된다(휴대전화
  인증처럼 "ID"가 전화번호인 경우도 같은 테이블에 `provider='phone'`
  으로 넣을 수 있다).

## 3. "이메일이 같다고 자동 병합하지 않는다" — 계정 연결 흐름

지시서가 명시한 대로, 구글 계정의 이메일이 기존 `users.email`과
우연히 같다고 해서 자동으로 그 계정에 연결해서는 안 된다(이메일
스푸핑/탈취 위험 — 공급자가 이메일 소유권을 실제로 검증했다 해도,
"이 사람이 기존 계정의 진짜 주인"이라는 보장은 아니다). 권장 흐름:

1. 소셜 로그인으로 들어온 이메일이 `users.email`과 일치하는 기존
   계정을 발견하면, 즉시 로그인시키지 않고 "이 이메일로 가입된 계정이
   있어요. 비밀번호로 로그인한 뒤 연결해주세요" 안내 화면으로 보낸다.
2. 사용자가 기존 계정의 비밀번호(또는 이미 로그인된 세션)로 본인임을
   재인증한 뒤에만, `user_identities`에 새 공급자 행을 추가해
   연결한다 — 이 재인증 절차가 "소유권 확인"이다.
3. 일치하는 기존 계정이 없으면 새 계정(`users` 행 + `user_identities`
   행)을 만든다. 이 경우 이메일 인증은 공급자가 이미 했다고 보고
   (`email_verified=true`로 생성) 이번 PR의 인증 메일을 다시 보내지
   않는다.
4. 이미 로그인된 상태에서 "계정에 구글 연결하기" 같은 메뉴로 직접
   공급자를 연결하는 경우도 같은 `user_identities` insert만 하면 된다
   (이 경우는 재인증이 이미 끝난 상태이므로 1번 안내가 필요 없다).

## 4. 공급자별 메모

| 공급자 | 방식 | 비고 |
|---|---|---|
| Google OAuth | OAuth 2.0 + OpenID Connect | 이메일 검증된 상태로 내려옴. `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` 환경변수 필요(유료 아님, 콘솔 등록만). |
| 카카오 로그인 | OAuth 2.0(카카오 REST API) | 이메일 제공 동의가 선택 항목이라 이메일이 안 올 수도 있음 — `provider_user_id`(카카오 고유 회원번호)를 기본 식별자로 삼아야 한다. |
| 네이버 로그인 | OAuth 2.0(네이버 아이디로 로그인) | 카카오와 유사, 이메일 제공 동의 별도. |
| Apple 로그인 | Sign in with Apple(OIDC) | 사용자가 "이메일 가리기"를 선택하면 Apple이 중계 이메일(relay email)을 주므로, 실제 이메일이 아니라 Apple의 `sub` 값을 `provider_user_id`로 써야 한다. |
| Microsoft 로그인 | OAuth 2.0(Microsoft Entra ID / MSAL) | 조직 계정(회사·학교)과 개인 계정(outlook.com 등) 두 종류가 있어 테넌트 설정에 주의. |
| 휴대전화 인증 | SMS 인증번호(국내 서비스 필요 — 예: 알리고, NHN Toast, 가비아 등 — 또는 Resend와 별개로 SMS 전용 발송사 계약 필요) | **유료 서비스 신규 도입이 필요**하므로, 실제 적용 전 반드시 사용자 승인을 받아야 한다(지시서 "유료 결제 및 요금제 변경은 사용자 승인 없이 금지"와 동일한 원칙 적용). |

## 5. 이번 PR과의 연결점

- `users.email_verified` 컬럼과 `email_verification_tokens` 테이블은
  이메일+비밀번호 가입 전용으로 설계했지만, 소셜 로그인으로 생성된
  계정도 같은 `users` 테이블 행이므로 `email_verified=true`로 바로
  생성하면 된다 — 스키마 변경이 필요 없다.
- `auth_rate_limit_hits` 범용 레이트리밋 테이블은 소셜 로그인 콜백
  엔드포인트에도 그대로 재사용할 수 있다(`key`만 `oauth:google:<ip>`
  식으로 새로 정하면 됨).
- Vercel Hobby 플랜의 서버리스 함수 12개 한도를 이미 거의 다 쓰고
  있으므로(`vercel.json` 참고), 소셜 로그인 공급자별 콜백도 새 파일을
  만들지 않고 기존 `api/auth/login.ts` 또는 `api/auth/signup.ts`에
  `?action=oauth-callback&provider=google` 식으로 다중화하는 것을
  권장한다.

## 6. 이번 PR에서 구현하지 않은 것(확인)

실제 OAuth 클라이언트 등록, 콜백 처리, `user_identities` 테이블 생성,
프런트 "구글로 계속하기" 버튼 등은 전혀 구현하지 않았다 — 지시서
5번 마지막 줄("이번 PR에서는 실제 소셜 로그인 기능을 구현하지 않는다")
그대로다. 실제 구현은 공급자별로 독립된 PR로 진행하고, 휴대전화 인증은
유료 서비스 계약이 필요하므로 그 전에 반드시 사용자 승인을 받는다.
