import { sql as defaultSql, createPool } from '@vercel/postgres'

// Temporary isolation for the memory/Solar pilot's schema-only Preview DB.
// Fail closed: never fall back to an integration-provisioned or production DB.
//
// 지시서(Solar Mini 4.5 연동 및 Preview 안전성 검증): 이전 버전은 특정
// 브랜치 이름(feat/nuri-memory-rag-20261224) 문자열과 정확히 일치할
// 때만 격리를 켰다 — 브랜치 이름이 다르면(지금의
// feat/nuri-solar-preview-20261228 포함) isolatedMemoryPreview가 false가
// 되어, 이 Preview가 memory/Solar 기능을 켜고 있어도 조용히 기본
// sql(= POSTGRES_URL, 운영 DB와 공유될 수 있음)로 빠져나가는 실제
// 우회 경로였다. 브랜치 이름이 아니라 "이 Preview가 실제로 memory 또는
// Solar 기능을 켰는가"로 판단하도록 바꿔, 어떤 브랜치에서 실행되든
// 해당 기능이 켜져 있으면 격리가 반드시 적용되고, 설정이 잘못됐으면
// (아래 memoryPreviewConnectionString이) 조용히 넘어가지 않고 예외를
// 던진다.
const isolatedMemoryPreview = process.env.VERCEL_ENV === 'preview' &&
  (process.env.NURI_MEMORY_ENABLED === 'true' || process.env.NURI_SOLAR_PREVIEW_ENABLED === 'true')

export function memoryPreviewConnectionString() {
  const value = process.env.NURI_TEST_POSTGRES_URL
  if (!value) throw new Error('Memory Preview DB not configured')
  const url = new URL(value)
  if (url.protocol !== 'postgresql:' ||
      !url.hostname.endsWith('.neon.tech') ||
      url.hostname.split('.')[0] !== 'ep-royal-mouse-avtv9xzm-pooler' ||
      url.pathname !== '/neondb') {
    throw new Error('Incorrect isolated Memory Preview DB destination')
  }
  return value
}

let isolatedPool: ReturnType<typeof createPool> | undefined
function getIsolatedPool() {
  return isolatedPool ??= createPool({ connectionString: memoryPreviewConnectionString() })
}
const sql = new Proxy(defaultSql, {
  apply(_target, thisArg, args) {
    if (!isolatedMemoryPreview) return Reflect.apply(defaultSql, thisArg, args)
    const pool = getIsolatedPool()
    return Reflect.apply(pool.sql, pool, args)
  },
  get(_target, prop) {
    const pool = isolatedMemoryPreview ? getIsolatedPool() : defaultSql
    const value = Reflect.get(pool, prop)
    return typeof value === 'function' ? value.bind(pool) : value
  },
})


let usersTableReady: Promise<unknown> | null = null

export function ensureUsersTable() {
  if (!usersTableReady) {
    usersTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      // Bumped on password reset so every session cookie signed before that
      // point (they carry the version they were signed with) fails the
      // check in getSessionUser — the only way to invalidate an already-
      // issued stateless session without a server-side session store.
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0`
      // 지시서(만능마켓 구매 즉시 이용권 실시간 연동): "AI 추천 충전권"/
      // "지식 검증 충전권"을 구매했을 때 실제로 쌓이는 계정 단위 이용권
      // 수량 — daily_teach_usage/daily_study_usage와 마찬가지로 user_id
      // 기준이다(캐릭터별이 아니다). 그 두 하루 한도가 companionType과
      // 무관하게 계정 전체에 공유되는 것과 똑같이, 이 이용권도 누리/두리
      // 어느 쪽에서 구매하든 같은 풀을 쓰고, 어느 쪽에서든 바로 쓸 수
      // 있어야 자연스럽다(캐릭터 테이블에 뒀다면 한쪽에서 산 이용권을
      // 다른 캐릭터에서 못 쓰는 불일치가 생긴다).
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_recommend_tickets INTEGER NOT NULL DEFAULT 0`
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS knowledge_validation_tickets INTEGER NOT NULL DEFAULT 0`
      // 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장):
      // 신규 이메일 인증 시스템을 위한 플래그. DEFAULT TRUE로 추가하므로
      // 이미 가입해 있던 기존 사용자(Gmail 포함)는 전부 즉시 verified
      // 상태가 되어 재가입·재인증 없이 그대로 로그인할 수 있다("기존
      // 사용자 데이터 보호" 요구사항) — signup.ts만 INSERT 시 이 값을
      // 명시적으로 false로 넣어, 새로 가입하는 계정만 인증을 거치게 한다.
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE`
    })().catch((err) => {
      usersTableReady = null
      throw err
    })
  }
  return usersTableReady
}

let passwordResetTableReady: Promise<unknown> | null = null

// One row per issued reset request; only the token's hash is stored (never
// the raw token the user receives by email), mirroring how password_hash
// never stores the plaintext password. A row becomes unusable once
// used_at is set or expires_at has passed — checked in api/auth/reset-password.ts.
export function ensurePasswordResetTable() {
  if (!passwordResetTableReady) {
    passwordResetTableReady = (async () => {
      await ensureUsersTable()

      await sql`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_created_at_idx
          ON password_reset_tokens (user_id, created_at DESC)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS password_reset_tokens_token_hash_idx
          ON password_reset_tokens (token_hash)
      `
    })().catch((err) => {
      passwordResetTableReady = null
      throw err
    })
  }
  return passwordResetTableReady
}

let emailVerificationTableReady: Promise<unknown> | null = null

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장): 이메일
// 소유권 인증 토큰 — password_reset_tokens와 완전히 같은 구조·원칙
// (해시만 저장, used_at/expires_at로 1회성 보장)이지만 완전히 별도
// 테이블이다(서로 다른 목적의 토큰을 섞어 쓰지 않는다).
export function ensureEmailVerificationTable() {
  if (!emailVerificationTableReady) {
    emailVerificationTableReady = (async () => {
      await ensureUsersTable()

      await sql`
        CREATE TABLE IF NOT EXISTS email_verification_tokens (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS email_verification_tokens_user_id_created_at_idx
          ON email_verification_tokens (user_id, created_at DESC)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS email_verification_tokens_token_hash_idx
          ON email_verification_tokens (token_hash)
      `
    })().catch((err) => {
      emailVerificationTableReady = null
      throw err
    })
  }
  return emailVerificationTableReady
}

let authRateLimitTableReady: Promise<unknown> | null = null

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장 3번
// "무차별 로그인 시도 방지" / "회원가입 및 로그인 API Rate Limit"):
// 범용 레이트리밋 — 호출부가 임의의 key(예: "login:1.2.3.4")로 최근
// 시도 횟수를 세고 기록한다(api/_lib/rateLimit.ts). 기능별로 테이블을
// 따로 만들지 않고 이 한 테이블을 공유한다 — Neon/Vercel Hobby 플랜에서
// 테이블 수를 늘리지 않으면서도 로그인/회원가입/인증 재발송에 전부
// 적용할 수 있다.
export function ensureAuthRateLimitTable() {
  if (!authRateLimitTableReady) {
    authRateLimitTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS auth_rate_limit_hits (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS auth_rate_limit_hits_key_created_at_idx
          ON auth_rate_limit_hits (key, created_at DESC)
      `
    })().catch((err) => {
      authRateLimitTableReady = null
      throw err
    })
  }
  return authRateLimitTableReady
}

let adminAuditLogTableReady: Promise<unknown> | null = null

// 지시서(15번 필수 기능 — 관리자·백업·보안 2번 "관리자 활동에 대한
// 감사 로그를 추가"): 작업 종류(action)·수행자(actor_email)·시각
// (created_at)·대상(target, 조회 범위를 식별할 최소 정보만)·결과
// (result)만 담는다. 비밀번호·토큰·세션 쿠키·요청 바디 전체 등 민감
// 정보는 애초에 이 테이블 어디에도 컬럼이 없어 담을 수 없다 —
// api/admin/stats.ts·api/admin/ai-usage.ts가 호출하는 logAdminAction
// (아래 admin.ts)이 넘기는 몇 개 문자열 필드로 스키마 자체가 제한된다.
// actor_email은 users(id)를 참조하지 않는다 — 관리자 여부가
// ADMIN_EMAILS 환경변수 기준이라 DB의 특정 계정 존재와 무관하고,
// 그 계정이 나중에 탈퇴해도 "누가 언제 무엇을 봤는지"라는 감사
// 기록 자체는 독립적으로 남아야 한다(법적 요구사항은 아니지만 보안
// 사고 조사 목적상 회원 탈퇴 CASCADE에 엮지 않는 편이 안전하다).
export function ensureAdminAuditLogTable() {
  if (!adminAuditLogTableReady) {
    adminAuditLogTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS admin_audit_logs (
          id SERIAL PRIMARY KEY,
          actor_email TEXT NOT NULL,
          action TEXT NOT NULL,
          target TEXT,
          result TEXT NOT NULL CHECK (result IN ('success', 'denied', 'error')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS admin_audit_logs_created_at_idx
          ON admin_audit_logs (created_at DESC)
      `
    })().catch((err) => {
      adminAuditLogTableReady = null
      throw err
    })
  }
  return adminAuditLogTableReady
}

let userIdentitiesTableReady: Promise<unknown> | null = null

// 지시서(누리AI 신규 개발 PR — 네이버 간편 로그인 및 회원가입 연동 6번
// "Neon 데이터베이스 및 회원 연동"): 소셜 로그인 식별자를 users 테이블에
// 컬럼으로 섞지 않고 별도 테이블로 분리한다 — docs/SOCIAL_LOGIN_EXPANSION_PLAN.md
// 에서 미리 설계해 둔 구조 그대로다. 한 users 행에 provider별로 여러 행이
// 붙을 수 있고(예: 이메일 가입 계정에 나중에 naver를 "연결"), users 테이블
// 자체의 기존 쿼리/스키마는 전혀 건드리지 않아 기존 이메일 로그인·
// 회원가입·비밀번호 재설정에 영향이 없다. (provider, provider_user_id)
// 조합에 UNIQUE를 걸어 같은 네이버 계정으로 중복 회원이 생기는 것을
// DB 레벨에서 막는다.
export function ensureUserIdentitiesTable() {
  if (!userIdentitiesTableReady) {
    userIdentitiesTableReady = (async () => {
      await ensureUsersTable()

      await sql`
        CREATE TABLE IF NOT EXISTS user_identities (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL CHECK (provider IN ('naver')), -- widened below, see DROP/ADD CONSTRAINT right after
          provider_user_id TEXT NOT NULL,
          email TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_login_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (provider, provider_user_id)
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS user_identities_user_id_idx ON user_identities (user_id)
      `

      // 지시서(누리AI 카카오 소셜 로그인 연동 1~2번): 이미 배포된 DB는
      // 바로 위 CREATE TABLE IF NOT EXISTS가 아무 일도 하지 않아서
      // (테이블이 이미 있으므로) 네이버 전용 CHECK가 그대로 남아있다 —
      // characters_profession_check 등과 같은 기존 관례(이름 없는
      // CHECK의 Postgres 기본 이름에 의존해 DROP 후 다시 추가)로 그
      // 제약을 지우고 'kakao'를 포함한 값으로 다시 건다. 몇 번을 실행해도
      // 같은 결과인 멱등 연산이라 콜드스타트마다 실행돼도 안전하다.
      await sql`ALTER TABLE user_identities DROP CONSTRAINT IF EXISTS user_identities_provider_check`
      await sql`
        ALTER TABLE user_identities ADD CONSTRAINT user_identities_provider_check
          CHECK (provider IN ('naver', 'kakao', 'google'))
      `
    })().catch((err) => {
      userIdentitiesTableReady = null
      throw err
    })
  }
  return userIdentitiesTableReady
}

let naverLinkTokensTableReady: Promise<unknown> | null = null

// 지시서(PR #180 후속 "네이버 간편 로그인 보안 강화" 1번 "naverLinkToken
// 일회성 사용 보장"): 이메일이 같은 기존 계정을 발견했을 때 발급하는
// "연결 확인" 토큰 — password_reset_tokens/email_verification_tokens와
// 완전히 같은 원칙(해시만 저장, used_at으로 1회성 보장, expires_at으로
// 유효기간 보장)이지만 완전히 별도 테이블이다. provider_user_id/email은
// 토큰을 실제로 쓸 때(handleNaverLink) 비밀번호 확인 대상 계정과 연결할
// 네이버 식별자를 다시 조회하지 않고 바로 쓰기 위한 스냅샷이다.
export function ensureNaverLinkTokensTable() {
  if (!naverLinkTokensTableReady) {
    naverLinkTokensTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS naver_link_tokens (
          id SERIAL PRIMARY KEY,
          token_hash TEXT NOT NULL,
          provider_user_id TEXT NOT NULL,
          email TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS naver_link_tokens_token_hash_idx
          ON naver_link_tokens (token_hash)
      `
      // 만료된 토큰 정리(지시서 "만료된 토큰 정리 기능 적용")에 쓰는
      // 인덱스 — issueNaverLinkToken이 발급할 때마다 오래된 만료 행을
      // 지우는 쿼리가 이 인덱스를 탄다.
      await sql`
        CREATE INDEX IF NOT EXISTS naver_link_tokens_expires_at_idx
          ON naver_link_tokens (expires_at)
      `
    })().catch((err) => {
      naverLinkTokensTableReady = null
      throw err
    })
  }
  return naverLinkTokensTableReady
}

let kakaoLinkTokensTableReady: Promise<unknown> | null = null

// 지시서(누리AI 카카오 소셜 로그인 연동 6~7번): naver_link_tokens와
// 완전히 같은 원칙 — 별도 테이블로 분리하는 이유는 PR #180/#181에서
// 이미 충분히 검증된 네이버 쪽 로직·테이블을 전혀 건드리지 않기
// 위해서다("기존 정상 작동 코드를 보호").
export function ensureKakaoLinkTokensTable() {
  if (!kakaoLinkTokensTableReady) {
    kakaoLinkTokensTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS kakao_link_tokens (
          id SERIAL PRIMARY KEY,
          token_hash TEXT NOT NULL,
          provider_user_id TEXT NOT NULL,
          email TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS kakao_link_tokens_token_hash_idx
          ON kakao_link_tokens (token_hash)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS kakao_link_tokens_expires_at_idx
          ON kakao_link_tokens (expires_at)
      `
    })().catch((err) => {
      kakaoLinkTokensTableReady = null
      throw err
    })
  }
  return kakaoLinkTokensTableReady
}

let googleLinkTokensTableReady: Promise<unknown> | null = null

// 지시서(누리AI 구글 소셜 로그인 연동 4~6번): naver_link_tokens/
// kakao_link_tokens와 완전히 같은 원칙 — 별도 테이블로 분리하는 이유는
// 이미 검증된 네이버·카카오 쪽 로직·테이블을 전혀 건드리지 않기
// 위해서다("기존 정상 작동 코드를 보호").
export function ensureGoogleLinkTokensTable() {
  if (!googleLinkTokensTableReady) {
    googleLinkTokensTableReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS google_link_tokens (
          id SERIAL PRIMARY KEY,
          token_hash TEXT NOT NULL,
          provider_user_id TEXT NOT NULL,
          email TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS google_link_tokens_token_hash_idx
          ON google_link_tokens (token_hash)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS google_link_tokens_expires_at_idx
          ON google_link_tokens (expires_at)
      `
    })().catch((err) => {
      googleLinkTokensTableReady = null
      throw err
    })
  }
  return googleLinkTokensTableReady
}

let conversationsTablesReady: Promise<unknown> | null = null

export function ensureConversationsTables() {
  if (!conversationsTablesReady) {
    conversationsTablesReady = (async () => {
      await ensureUsersTable()

      await sql`
        CREATE TABLE IF NOT EXISTS conversations (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS conversations_user_id_updated_at_idx
          ON conversations (user_id, updated_at DESC)
      `

      await sql`
        CREATE TABLE IF NOT EXISTS messages (
          id SERIAL PRIMARY KEY,
          conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('user', 'ai')),
          ai_provider TEXT,
          content TEXT NOT NULL,
          is_error BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS messages_conversation_id_created_at_idx
          ON messages (conversation_id, created_at)
      `

      // Legacy single-attachment columns. Superseded by message_attachments
      // below (a message can now carry multiple images), but left in place
      // — unused by new writes — instead of dropping them, since the
      // backfill below still reads out of them.
      await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_url TEXT`
      await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_mime_type TEXT`
      await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_name TEXT`

      // 지시서(실시간 웹 검색 및 AI 답변 정확성 개선): Gemini의 Google
      // Search Grounding이 실제로 검색해 인용한 출처만 담는다 — 검색
      // 도구를 함께 보냈지만 모델이 실제로는 검색하지 않은 경우 이
      // 컬럼은 NULL로 남아, 프런트가 "검색했다고 표시"하지 않는다.
      await sql`ALTER TABLE messages ADD COLUMN IF NOT EXISTS grounding_sources JSONB`

      // One row per image (Vercel Blob URL + metadata; the file itself
      // never touches Postgres), so a single message can carry more than
      // one attachment.
      await sql`
        CREATE TABLE IF NOT EXISTS message_attachments (
          id SERIAL PRIMARY KEY,
          message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          position INTEGER NOT NULL DEFAULT 0,
          url TEXT NOT NULL,
          mime_type TEXT,
          name TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS message_attachments_message_id_position_idx
          ON message_attachments (message_id, position)
      `

      // One-time (idempotent) backfill: copy any pre-existing single
      // attachment into the new table as its message's first (and only)
      // attachment, so older conversations keep showing their image after
      // this migration. Safe to re-run — the NOT EXISTS guard skips
      // messages that already have a row here.
      await sql`
        INSERT INTO message_attachments (message_id, position, url, mime_type, name)
        SELECT id, 0, attachment_url, attachment_mime_type, attachment_name
        FROM messages
        WHERE attachment_url IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM message_attachments ma WHERE ma.message_id = messages.id
          )
      `
    })().catch((err) => {
      conversationsTablesReady = null
      throw err
    })
  }
  return conversationsTablesReady
}

let characterTablesReady: Promise<unknown> | null = null

// One row per character a user has started growing. `companion_type` fixes
// which of the two fixed companions (누리/두리) the row is — a user may
// have at most one of each (see the UNIQUE constraint), never two of the
// same. `stage` starts at 'child' for every account today: there is no
// payment/plan system yet, so nothing can create a character as 'adult' —
// see api/character.ts, which never reads a client-sent stage at all.
export function ensureCharacterTables() {
  if (!characterTablesReady) {
    characterTablesReady = (async () => {
      await ensureUsersTable()

      await sql`
        CREATE TABLE IF NOT EXISTS characters (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          companion_type TEXT NOT NULL CHECK (companion_type IN ('nuri', 'duri')),
          stage TEXT NOT NULL DEFAULT 'child' CHECK (stage IN ('child', 'adult')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (user_id, companion_type)
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS characters_user_id_idx ON characters (user_id)
      `

      // Nullable, additive column (PR #43) — every existing character row
      // already satisfies "no value yet" (NULL), so this never touches or
      // resets a single existing row. NULL means '직업 미선택'. Kept as a
      // plain column on `characters` itself (not a separate table) since a
      // character has at most one current profession; a future
      // knowledge/exp system should key its own rows by character_id and
      // snapshot whichever profession applied at the time, rather than
      // always deferring to this (mutable) column — see api/character.ts's
      // handlePatch for why changing it never deletes the character.
      //
      // PR #51(직업 선택 제한 해제, 2026-11-01): 처음엔 회계사·가수 2개만
      // 저장 가능했지만, 이제 50개 직업 전체를 캐릭터의 목표 직업으로
      // 저장할 수 있다 — "문제 풀기"(퀴즈/시험)만은 여전히 회계사·가수
      // 전용 문제은행(api/_lib/examQuestions.ts)에 묶여 있어 별도로
      // 막혀 있다(api/character.ts의 EXAM_SUPPORTED_PROFESSIONS 참고).
      //
      // 주의: CHECK 제약식은 바인드 파라미터(sql 태그드 템플릿의 보통
      // `${}` 방식)를 쓸 수 없는 상수 표현식이어야 한다 — 그래서 아래
      // 50개 직업 ID는 변수 보간이 아니라 소스에 직접 적힌 리터럴
      // 텍스트다(src/data/characterProfessions.ts의 ProfessionId와
      // 정확히 같은 50개 값이어야 한다).
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS profession TEXT
          CHECK (profession IN (
            'accountant', 'singer', 'developer', 'designer', 'data-scientist', 'pm',
            'security-engineer', 'devops', 'game-developer', 'qa-engineer', 'lawyer',
            'tax-accountant', 'financial-analyst', 'patent-attorney', 'actuary',
            'consultant', 'realtor', 'doctor', 'nurse', 'pharmacist',
            'physical-therapist', 'dietitian', 'dentist', 'veterinarian', 'psychologist',
            'teacher', 'professor', 'researcher', 'librarian', 'translator', 'tutor',
            'curriculum-developer', 'linguist', 'actor', 'musician', 'writer',
            'illustrator', 'photographer', 'film-director', 'architect',
            'fashion-designer', 'chef', 'barista', 'flight-attendant', 'firefighter',
            'police-officer', 'civil-servant', 'social-worker', 'event-planner',
            'massage-therapist', 'custom'
          ))
      `
      // 이미 배포된 DB는 바로 위 ADD COLUMN IF NOT EXISTS가 아무 일도 하지
      // 않아서(컬럼이 이미 있으므로) 예전의 좁은(accountant/singer뿐인)
      // CHECK가 그대로 남아있다 — 그 제약을 지우고 50개짜리로 다시 건다.
      // 이름 없는 컬럼 CHECK에 PostgreSQL이 붙이는 기본 이름(<테이블>_
      // <컬럼>_check)에 의존한다 — 콜드스타트마다 실행돼도 몇 번이든
      // 같은 결과인 멱등 연산이라 안전하다.
      //
      // PR #65: 사용자가 직접 입력하는 자유 직업("숲해설가" 등)을 담을
      // sentinel 값 'custom'을 추가했다 — 기존 50개는 그대로 유지, 이
      // 51번째 값일 때만 아래 custom_profession_label 컬럼을 함께 쓴다.
      await sql`ALTER TABLE characters DROP CONSTRAINT IF EXISTS characters_profession_check`
      await sql`
        ALTER TABLE characters ADD CONSTRAINT characters_profession_check
          CHECK (profession IN (
            'accountant', 'singer', 'developer', 'designer', 'data-scientist', 'pm',
            'security-engineer', 'devops', 'game-developer', 'qa-engineer', 'lawyer',
            'tax-accountant', 'financial-analyst', 'patent-attorney', 'actuary',
            'consultant', 'realtor', 'doctor', 'nurse', 'pharmacist',
            'physical-therapist', 'dietitian', 'dentist', 'veterinarian', 'psychologist',
            'teacher', 'professor', 'researcher', 'librarian', 'translator', 'tutor',
            'curriculum-developer', 'linguist', 'actor', 'musician', 'writer',
            'illustrator', 'photographer', 'film-director', 'architect',
            'fashion-designer', 'chef', 'barista', 'flight-attendant', 'firefighter',
            'police-officer', 'civil-servant', 'social-worker', 'event-planner',
            'massage-therapist', 'custom'
          ))
      `

      // PR #65: profession='custom'일 때만 쓰는 사용자 입력 직업명(예:
      // "숲해설가"). nullable이라 기존 50개 직업 캐릭터는 항상 NULL —
      // 화면/동작에 아무 영향 없음. 다른 48개 CHECK 리터럴과 달리 자유
      // 텍스트라 애플리케이션 레벨(api/character.ts)에서 길이만 검증한다.
      await sql`ALTER TABLE characters ADD COLUMN IF NOT EXISTS custom_profession_label TEXT`

      // PR #65: 교육·장비 단계에 따라 0~100 사이에서 오르내리는 "집중력"
      // 게이지의 저장소. DEFAULT 90은 명령서가 정의한 "교육○·장비○"
      // 기본값 — 기존 캐릭터도 전부 이 값으로 백필되지만, 이 PR이 하는
      // 일은 조회 + 퀴즈/스스로 공부하기 결과에 따른 소폭 가감뿐이라
      // 기존 성장(exp/level) 로직과는 독립적이다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS focus_percent INTEGER
          NOT NULL DEFAULT 90 CHECK (focus_percent BETWEEN 0 AND 100)
      `

      // PR #45 checkpoint 4: level is a cached/denormalized value derived
      // from exp (api/_lib/characterGrowth.ts's levelForExp) — exp is the
      // real source of truth, level is recomputed and rewritten alongside
      // it every time exp changes (applyExpGain in api/character.ts), the
      // same "denormalize for read convenience, keep in sync on write"
      // choice the growth-system design doc made for `stage`. DEFAULT 1/0
      // backfills every existing character row with no data loss.
      await sql`ALTER TABLE characters ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1`
      await sql`ALTER TABLE characters ADD COLUMN IF NOT EXISTS exp INTEGER NOT NULL DEFAULT 0`

      // PR #63: 연령대 "진화" 게이트의 실제 저장소. NULL이면(모든 기존
      // 캐릭터 + 이 기능을 아직 한 번도 평가받지 않은 새 캐릭터) 예전처럼
      // character.level에서 그때그때 계산한 값을 그대로 쓴다(api/_lib/
      // characterMissions.ts의 effectiveAgeTier) — 이 컬럼이 존재한다는
      // 사실 자체는 기존 캐릭터의 화면/동작을 1바이트도 바꾸지 않는다.
      // maybeEvolveAgeTier가 처음으로 이 값을 써넣는 순간부터만(= 레벨은
      // 다음 단계에 닿았는데 이번 단계 6미션이 아직 안 끝났을 때) 그
      // 캐릭터는 레벨이 더 올라도 여기 고정된 값 밑으로 묶인다 — 이게
      // "레벨만으로는 못 넘어가는" 진짜 게이트다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS mission_unlocked_tier TEXT
          CHECK (mission_unlocked_tier IN ('toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s'))
      `
      // 지시서(50대/60대 독립 티어 분리): 이미 배포된 DB는 바로 위
      // ADD COLUMN IF NOT EXISTS가 아무 일도 하지 않아서(컬럼이 이미
      // 있으므로) 예전의 6단계짜리 CHECK가 그대로 남아있다 — 그 제약을
      // 지우고 master_60s를 더한 7단계짜리로 다시 건다. 콜드스타트마다
      // 실행돼도 몇 번이든 같은 결과인 멱등 연산이라 안전하다.
      await sql`ALTER TABLE characters DROP CONSTRAINT IF EXISTS characters_mission_unlocked_tier_check`
      await sql`
        ALTER TABLE characters ADD CONSTRAINT characters_mission_unlocked_tier_check
          CHECK (mission_unlocked_tier IN ('toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s', 'master_60s'))
      `

      // 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템):
      // toddler(8~9살)는 이제 6미션(직접입력3+객관식2+카드맞추기1)을
      // 채워도 바로 진화하지 않고, 그 6개를 바탕으로 생성한 "종합 최종
      // 시험"을 통과해야 한다(api/_lib/characterMissions.ts의
      // maybeEvolveAgeTier가 toddler→teen 전환에서만 이 값도 함께 본다).
      // final_exam_attempts는 1차 불합격에서 1, 2차 불합격(재시험도
      // 불합격)에서 2가 되고, 2가 되면 "처음부터 다시 키우기" 또는
      // "마켓에서 패스권 구매" 중 하나를 골라야만 더 진행할 수 있다.
      // final_exam_passed가 true가 되는 순간(시험 합격 또는 패스권 구매)
      // 그 즉시 teen으로 진화한다 — 둘 다 같은 플래그를 세팅하고 같은
      // maybeEvolveAgeTier 호출에 맡기므로 진화 로직 자체는 하나뿐이다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS final_exam_attempts SMALLINT NOT NULL DEFAULT 0
      `
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS final_exam_passed BOOLEAN NOT NULL DEFAULT false
      `
      // 지시서(종합 최종 시험 제한 시간 단축 및 긴장감 강화): "새로고침·
      // 화면 이탈·모달 재진입으로 시험 시간이 초기화되지 않도록"
      // 하려면, 발급한 시험 토큰(문제·마감 시각이 서명돼 담긴 opaque
      // 문자열)을 서버가 기억해 뒀다가 같은 시험을 다시 요청해도 새
      // 문제·새 타이머를 내주지 않고 그대로 재사용해야 한다 — 이
      // 컬럼이 그 저장소다. NULL이면(진행 중인 시험 없음) 평소처럼
      // 새로 발급한다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS active_final_exam_token TEXT
      `
      // "처음부터 다시 키우기"의 저장소 — 기존 지식 기록(character_
      // knowledge_entries)을 실제로 DELETE하면 되돌릴 수 없어 위험하므로
      // (사용자 확인: "레벨/경험치/진행도만 리셋"), 대신 이 시각 이후에
      // 저장된 항목만 미션 진행도로 세는 소프트 리셋을 쓴다 —
      // getMissionProgress의 쿼리가 이 값을 함께 본다. NULL이면(모든
      // 기존 캐릭터) 지금까지와 동일하게 전부 센다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS reset_at TIMESTAMPTZ
      `

      // 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현): 온보딩
      // 화면(OpeningProfileScreen)이 모으기만 하고 어디에도 저장하지
      // 않던 "일하는/공부하는 지역"을, 이 건물 짓기 단계에서 처음으로
      // 실제 저장한다. building_built_at이 NULL이면(모든 기존 캐릭터
      // 포함) 아직 건물을 안 지은 것 — api/character.ts의 'complete-
      // building' 액션에서만 값을 채운다. 둘 다 nullable 추가 컬럼이라
      // 기존 캐릭터 행에는 아무 영향이 없다.
      await sql`ALTER TABLE characters ADD COLUMN IF NOT EXISTS address TEXT`
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS building_built_at TIMESTAMPTZ
      `

      // 지시서(2.5D 우리동네 지도 및 건물 건설·캐릭터 입장 기능 완성):
      // 1단계(PR #152)가 미루었던 "직업별 건물 유형 분기·상호명 저장"을
      // 이번에 추가한다. building_plot_id는 지도 위 어느 부지를
      // 골랐는지(클라이언트가 정의한 고정 부지 id 문자열, 예:
      // "plot-3") — 서버는 그 값을 그대로 신뢰해 저장만 하고 의미를
      // 해석하지 않는다(부지 배치 자체는 지도 쪽 상수라 DB가 몰라도
      // 된다). building_type은 8종 중 하나로 CHECK 제약을 건다(지시서
      // "누리AI 우리동네 2.5D 지도 적용 및 건물 입장 화면 개선"에서
      // 병원·약국을 분리하고 공공기관 대신 종교시설을 추가 — 이 컬럼이
      // 아직 PR #156으로만 존재하고 main에 병합되지 않아 운영에 저장된
      // 값이 없으므로 마이그레이션 없이 값 집합만 바꿔도 안전하다).
      // building_name은 상호명/회사명/학교명 등 사용자 입력 간판
      // 문구 — 자유 텍스트라 제약 없음. 셋 다 nullable이라 기존
      // (이미 건물을 지은) 캐릭터 행에는 영향이 없다 — 1단계에서 이미
      // 건물을 지은 캐릭터는 이 세 값이 전부 NULL인 채로 계속
      // "건물을 지었다"(building_built_at not null)로 남고, 화면은
      // 건물 유형/이름이 없을 때 범용 라벨로 대체한다.
      await sql`ALTER TABLE characters ADD COLUMN IF NOT EXISTS building_type TEXT`
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS building_name TEXT
      `
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS building_plot_id TEXT
      `
      // 지시서(전국 17개 지역 2.5D 우리동네 지도): 부지 id(예: "plot-3")는
      // 지역마다 독립적으로 1~5번이 반복되므로, building_plot_id 하나만
      // 으로는 "어느 지역의 plot-3인지" 구분할 수 없다 — 이전에 겪은
      // "선택한 부지와 실제 건설 위치 불일치" 버그가 지역이 여러 개로
      // 늘면서 다시 생길 수 있는 지점이다. building_region_id를 더해
      // (region_id, building_plot_id) 조합으로 부지를 식별한다.
      // nullable이라 기존 캐릭터 행(지역 개념이 없던 시절)에는 영향이
      // 없다 — region_id가 NULL이면 화면이 "지역 미등록"으로 처리한다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS building_region_id TEXT
      `
      // 지시서(프로필 직장·상호·기관명 추가): 기존엔 "직업" 자유 입력
      // 한 칸에 "삼성동 주민센터 복지공무원"처럼 직장명까지 같이
      // 적을 수밖에 없어서, 건물 이름·배경 분류가 전부 그 뒤섞인
      // 문자열을 썼다(예: 건물 이름에 직업명까지 그대로 붙어 나옴).
      // workplace_label을 profession/custom_profession_label과 별도
      // 컬럼으로 둬서 "직장·상호·기관명"만 따로 저장·관리한다 —
      // nullable이라 기존 캐릭터 행에는 영향이 없다.
      await sql`
        ALTER TABLE characters ADD COLUMN IF NOT EXISTS workplace_label TEXT
      `
      // 지시서(건물 종류별 크기 차등 적용): 지하철역·철도역을 위한
      // 'transit' 유형 추가 — CHECK 제약을 매번 DROP 후 다시 추가하는
      // 기존 방식 그대로, 허용값만 넓힌다(기존 행에는 영향 없음).
      // 지시서(건물 짓기 메뉴에 자가(집) 추가): 학생·취업준비생·
      // 프리랜서·재택근무자·은퇴자 등 직업과 무관하게 고를 수 있는
      // 'home' 유형을 더한다(기존 행에는 영향 없음, 같은 멱등 패턴).
      await sql`ALTER TABLE characters DROP CONSTRAINT IF EXISTS characters_building_type_check`
      await sql`
        ALTER TABLE characters ADD CONSTRAINT characters_building_type_check
        CHECK (building_type IS NULL OR building_type IN ('store', 'office', 'school', 'hospital', 'pharmacy', 'factory', 'religious', 'restaurant', 'transit', 'public_institution', 'home', 'other'))
      `
    })().catch((err) => {
      characterTablesReady = null
      throw err
    })
  }
  return characterTablesReady
}

let characterGrowthMilestonesTableReady: Promise<unknown> | null = null

// 지시서(14번 필수 기능 — 최고성장 DB 기록 저장): 캐릭터가 10대·20대·
// 30대·40대·50대·60대(명장) 연령대에 "처음" 도달한 순간을 영구히
// 남기는 전용 테이블. 8~9살(toddler)은 모든 캐릭터의 출발점일 뿐
// "성장 단계 달성"이 아니라서 CHECK 제약에서 아예 뺐다(지시서 1번
// "기존 8~9세 기초 성장 단계와 충돌하지 않도록").
//
// character_id에도 ON DELETE CASCADE를 걸지만, 이 저장소에는 캐릭터를
// 지우는 기능 자체가 없다(재시험/성장 초기화/"처음부터 다시 키우기"는
// 모두 characters 행의 일부 컬럼만 바꿀 뿐 행을 지우지 않는다 —
// api/character.ts의 handleResetCharacterProgress 참고) — 따라서
// 이 CASCADE는 "미래에 캐릭터 삭제 기능이 생기면 그때도 고아 행이
// 남지 않는다"는 안전장치일 뿐, 지금 당장 이 기록을 지우는 경로는
// 회원 탈퇴(users 삭제, 개인정보처리방침에 따른 전체 데이터 삭제)
// 하나뿐이다(지시서 5번).
//
// UNIQUE(user_id, character_id, age_tier)가 지시서 4번 "동일한 달성
// 이벤트의 중복 저장 방지"의 실제 장치다 — 같은 캐릭터가 같은 티어를
// 두 번 달성할 일은 구조적으로 없지만(mission_unlocked_tier는 앞으로만
// 움직인다), 재시도·동시 요청 등 어떤 경로로 INSERT가 두 번 와도 이
// 제약이 두 번째를 막는다(실제 사용은 INSERT ... ON CONFLICT DO
// NOTHING, api/_lib/characterMissions.ts의 maybeEvolveAgeTier 참고).
export function ensureCharacterGrowthMilestonesTable() {
  if (!characterGrowthMilestonesTableReady) {
    characterGrowthMilestonesTableReady = (async () => {
      await ensureCharacterTables()
      await sql`
        CREATE TABLE IF NOT EXISTS character_growth_milestones (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          companion_type TEXT NOT NULL CHECK (companion_type IN ('nuri', 'duri')),
          age_tier TEXT NOT NULL CHECK (age_tier IN ('teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s', 'master_60s')),
          profession TEXT,
          custom_profession_label TEXT,
          level_at_achievement INTEGER NOT NULL,
          achieved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (user_id, character_id, age_tier)
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS character_growth_milestones_user_character_idx
          ON character_growth_milestones (user_id, character_id)
      `
    })().catch((err) => {
      characterGrowthMilestonesTableReady = null
      throw err
    })
  }
  return characterGrowthMilestonesTableReady
}

let knowledgeTableReady: Promise<unknown> | null = null

// One row per *confirmed* (user-approved, Gemini-verified as 'appropriate')
// piece of knowledge taught to a character — see api/character.ts's
// handleSaveKnowledge, the only place that ever inserts here. A rejected
// ('needs_revision'/'unverifiable') or never-confirmed verification result
// never gets a row at all, matching "검증이 끝났다는 이유만으로 자동
// 저장하지 않는다" and "검증 불가 상태에서는 검증된 지식으로 저장하지
// 않는다". `user_id` is denormalized alongside `character_id` (same
// deliberate choice as the growth-system design doc's 7절) so every query
// can filter on both without a join, and `profession` is captured as it
// was *at teaching time* — if the character's profession changes later
// (api/character.ts's PATCH), existing knowledge rows keep the job they
// were actually taught under instead of silently drifting.
export function ensureKnowledgeTable() {
  if (!knowledgeTableReady) {
    knowledgeTableReady = (async () => {
      await ensureCharacterTables()

      await sql`
        CREATE TABLE IF NOT EXISTS character_knowledge_entries (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          profession TEXT NOT NULL CHECK (profession IN (
            'accountant', 'singer', 'developer', 'designer', 'data-scientist', 'pm',
            'security-engineer', 'devops', 'game-developer', 'qa-engineer', 'lawyer',
            'tax-accountant', 'financial-analyst', 'patent-attorney', 'actuary',
            'consultant', 'realtor', 'doctor', 'nurse', 'pharmacist',
            'physical-therapist', 'dietitian', 'dentist', 'veterinarian', 'psychologist',
            'teacher', 'professor', 'researcher', 'librarian', 'translator', 'tutor',
            'curriculum-developer', 'linguist', 'actor', 'musician', 'writer',
            'illustrator', 'photographer', 'film-director', 'architect',
            'fashion-designer', 'chef', 'barista', 'flight-attendant', 'firefighter',
            'police-officer', 'civil-servant', 'social-worker', 'event-planner',
            'massage-therapist', 'custom'
          )),
          title TEXT NOT NULL,
          original_content TEXT NOT NULL,
          final_content TEXT NOT NULL,
          verification_status TEXT NOT NULL CHECK (verification_status IN ('appropriate', 'needs_revision', 'unverifiable')),
          verification_explanation TEXT NOT NULL,
          client_request_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS character_knowledge_entries_character_created_idx
          ON character_knowledge_entries (character_id, created_at DESC)
      `
      // PR #51(직업 선택 제한 해제): characters 테이블과 동일한 이유로,
      // 이미 배포된 DB에 남아있는 예전(accountant/singer뿐인) CHECK를
      // 지우고 50개짜리로 다시 건다 — 자세한 설명은 ensureCharacterTables
      // 위쪽 주석 참고.
      await sql`ALTER TABLE character_knowledge_entries DROP CONSTRAINT IF EXISTS character_knowledge_entries_profession_check`
      await sql`
        ALTER TABLE character_knowledge_entries ADD CONSTRAINT character_knowledge_entries_profession_check
          CHECK (profession IN (
            'accountant', 'singer', 'developer', 'designer', 'data-scientist', 'pm',
            'security-engineer', 'devops', 'game-developer', 'qa-engineer', 'lawyer',
            'tax-accountant', 'financial-analyst', 'patent-attorney', 'actuary',
            'consultant', 'realtor', 'doctor', 'nurse', 'pharmacist',
            'physical-therapist', 'dietitian', 'dentist', 'veterinarian', 'psychologist',
            'teacher', 'professor', 'researcher', 'librarian', 'translator', 'tutor',
            'curriculum-developer', 'linguist', 'actor', 'musician', 'writer',
            'illustrator', 'photographer', 'film-director', 'architect',
            'fashion-designer', 'chef', 'barista', 'flight-attendant', 'firefighter',
            'police-officer', 'civil-servant', 'social-worker', 'event-planner',
            'massage-therapist', 'custom'
          ))
      `

      // PR #65: characters.custom_profession_label과 동일한 이유 —
      // profession='custom'으로 저장된 지식 카드가 "저장 당시 직업명"을
      // 그대로 보존한다(캐릭터의 직업이 나중에 바뀌어도 이 행은 그대로).
      await sql`ALTER TABLE character_knowledge_entries ADD COLUMN IF NOT EXISTS custom_profession_label TEXT`

      // PR #65: 지식 카드 10종 분류(직업기초지식/전문정보/실무경험/개인
      // 노하우/숙련기술/실전문제해결사례/직업관련팁/실패경험과교훈/
      // 교육훈련경험/인생경험과가치관) — PR #63의 mission_type(입력
      // 방식: 선택지/AI추천/직접입력)과는 독립된 축이다. nullable이라
      // 기존 행은 전부 NULL로 중립.
      await sql`
        ALTER TABLE character_knowledge_entries ADD COLUMN IF NOT EXISTS knowledge_category TEXT
          CHECK (knowledge_category IN (
            'basic_knowledge', 'expert_info', 'hands_on_experience', 'personal_knowhow',
            'skilled_technique', 'problem_solving_case', 'job_tip', 'failure_lesson',
            'training_experience', 'life_experience'
          ))
      `
      // Lets the client tag a save request with its own idempotency key —
      // handleSaveKnowledge uses this to detect "this exact save was
      // already processed" (double-click, retried request) and return the
      // existing row instead of inserting a duplicate — same mechanism as
      // messages.client_request_id in dailyLimit.ts.
      await sql`
        CREATE UNIQUE INDEX IF NOT EXISTS character_knowledge_entries_character_request_idx
          ON character_knowledge_entries (character_id, client_request_id)
          WHERE client_request_id IS NOT NULL
      `

      // PR #45 checkpoint 3: distinguishes a user-taught entry from one the
      // character generated and verified itself ("스스로 공부하기").
      // Nullable-safe additive column — DEFAULT 'user_taught' means every
      // existing row (all of which were in fact user-taught, from PR #44)
      // is correctly backfilled with no data loss, and no write path needs
      // updating just because this column now exists.
      await sql`
        ALTER TABLE character_knowledge_entries ADD COLUMN IF NOT EXISTS source TEXT
          NOT NULL DEFAULT 'user_taught' CHECK (source IN ('user_taught', 'ai_generated'))
      `

      // PR #63: 6단계 카드형 미션(객관식/주관식/노하우) 시스템 — 이 저장이
      // 어느 미션 슬롯을 채웠는지, 그리고 저장 당시 캐릭터가 어느
      // 연령대였는지를 스냅샷한다. 둘 다 nullable이라 기존 행(이 PR 이전에
      // 저장된 모든 지식)은 NULL로 남고, 아래 미션 집계 쿼리는 항상
      // `age_tier_at_save = 특정 티어`로 비교하므로 NULL 행은 어느 집계에도
      // 걸리지 않는다 — 기존 사용자가 이미 쌓아둔 기록이 새 게이트를
      // 공짜로 통과시켜주지도, 거꾸로 막아버리지도 않는다(완전히 중립).
      // profession 컬럼과 동일한 "저장 당시 값을 그대로 박아둔다"는 원칙.
      await sql`
        ALTER TABLE character_knowledge_entries ADD COLUMN IF NOT EXISTS mission_type TEXT
          CHECK (mission_type IN ('objective', 'subjective', 'knowhow'))
      `
      // 지시서(10대 커리큘럼: 직업 카드 맞추기 통합): 이미 배포된 DB는 바로
      // 위 ADD COLUMN IF NOT EXISTS가 아무 일도 하지 않아서 예전의 3종
      // CHECK가 그대로 남는다 — characters_profession_check와 같은 방식
      // (이름 없는 CHECK의 기본 이름에 의존)으로 그 제약을 지우고
      // 'card_game'을 포함한 4종으로 다시 건다.
      await sql`ALTER TABLE character_knowledge_entries DROP CONSTRAINT IF EXISTS character_knowledge_entries_mission_type_check`
      // 지시서(8세 학습 시스템: 8문제 커리큘럼): toddler(8~9살)용 신유형
      // 미니게임 2종(순서 맞추기/분류하기)을 card_game과 같은 "완료
      // 확인형" 미션으로 추가한다 — 같은 이유(이미 배포된 DB의 기존
      // CHECK를 덮어써야 함)로 또 한 번 drop 후 6종으로 다시 건다.
      await sql`
        ALTER TABLE character_knowledge_entries ADD CONSTRAINT character_knowledge_entries_mission_type_check
          CHECK (mission_type IN ('objective', 'subjective', 'knowhow', 'card_game', 'sequence_order', 'categorize'))
      `
      await sql`
        ALTER TABLE character_knowledge_entries ADD COLUMN IF NOT EXISTS age_tier_at_save TEXT
          CHECK (age_tier_at_save IN ('toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s'))
      `
      // 지시서(50대/60대 독립 티어 분리): mission_unlocked_tier와 같은
      // 이유로 age_tier_at_save의 CHECK도 drop 후 master_60s를 더해
      // 다시 건다.
      await sql`ALTER TABLE character_knowledge_entries DROP CONSTRAINT IF EXISTS character_knowledge_entries_age_tier_at_save_check`
      await sql`
        ALTER TABLE character_knowledge_entries ADD CONSTRAINT character_knowledge_entries_age_tier_at_save_check
          CHECK (age_tier_at_save IN ('toddler', 'teen', 'junior_20s', 'career_30s', 'veteran_40s', 'master_50s', 'master_60s'))
      `
    })().catch((err) => {
      knowledgeTableReady = null
      throw err
    })
  }
  return knowledgeTableReady
}

let characterMessagesTableReady: Promise<unknown> | null = null

// PR #45 checkpoint 3.6: one row per line shown in a character's
// InteractionPanel dialogue feed (가르치기/스스로 공부하기) — unlike
// character_knowledge_entries, this logs *every* exchange, including a
// 'needs_revision'/'unverifiable' attempt that never becomes a saved
// knowledge entry, so nothing the user sees in the conversation
// disappears on refresh. It is a *conversation log*, not a knowledge
// base: `character_knowledge_entries` alone remains the only source of
// "검증된 지식" a future exam/chat feature may treat as fact (see
// resolveTeachReply/handleSaveKnowledge in api/character.ts — a
// needs_revision/unverifiable row here never gets a knowledge_entry_id).
// user_id is denormalized alongside character_id for the same reason as
// character_knowledge_entries (db.ts:208-213) — every query filters on
// both directly.
export function ensureCharacterMessagesTable() {
  if (!characterMessagesTableReady) {
    characterMessagesTableReady = (async () => {
      // character_messages.knowledge_entry_id references
      // character_knowledge_entries(id), so that table must exist first.
      await ensureKnowledgeTable()

      await sql`
        CREATE TABLE IF NOT EXISTS character_messages (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          speaker TEXT NOT NULL CHECK (speaker IN ('user', 'character')),
          source TEXT NOT NULL CHECK (source IN ('user_taught', 'ai_generated')),
          content TEXT NOT NULL,
          verification_status TEXT CHECK (verification_status IN ('appropriate', 'needs_revision', 'unverifiable')),
          knowledge_entry_id INTEGER REFERENCES character_knowledge_entries(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS character_messages_character_created_idx
          ON character_messages (character_id, created_at ASC)
      `
    })().catch((err) => {
      characterMessagesTableReady = null
      throw err
    })
  }
  return characterMessagesTableReady
}

let growthTablesReady: Promise<unknown> | null = null

// PR #45 checkpoint 4: 퀴즈·시험 응시 기록(전체 이력, 감사/조회용) +
// "최초 1회" 보상 여부를 원자적으로 판정하는 두 개의 작은 테이블.
//
// character_exam_attempts는 모든 시도를 남기는 append-only 로그다(정답
// 여부·점수·실제로 지급된 XP 포함) — 재시도해도 몇 번이든 쌓이지만,
// exp_awarded는 아래 두 "최초" 테이블에 실제로 새 행이 들어갔을 때만
// 0보다 크다.
//
// character_quiz_firsts/character_exam_firsts는 PRIMARY KEY 자체가
// "이미 보상을 받았는지"의 유일한 판단 기준이다 — `INSERT ... ON
// CONFLICT DO NOTHING RETURNING ...`으로 한 문장에서 원자적으로
// "이번이 처음이다/아니다"를 판정하므로(reserveTeach 등과 같은 원자적
// 패턴), 동시에 두 요청이 들어와도 XP가 두 번 지급될 수 없다.
export function ensureGrowthTables() {
  if (!growthTablesReady) {
    growthTablesReady = (async () => {
      await ensureCharacterTables()

      await sql`
        CREATE TABLE IF NOT EXISTS character_exam_attempts (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('quiz', 'exam')),
          profession TEXT NOT NULL CHECK (profession IN ('accountant', 'singer')),
          question_id TEXT,
          score INTEGER,
          passed BOOLEAN NOT NULL,
          exp_awarded INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS character_exam_attempts_character_created_idx
          ON character_exam_attempts (character_id, created_at DESC)
      `

      await sql`
        CREATE TABLE IF NOT EXISTS character_quiz_firsts (
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (character_id, question_id)
        )
      `
      await sql`
        CREATE TABLE IF NOT EXISTS character_exam_firsts (
          character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
          profession TEXT NOT NULL CHECK (profession IN ('accountant', 'singer')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (character_id, profession)
        )
      `
    })().catch((err) => {
      growthTablesReady = null
      throw err
    })
  }
  return growthTablesReady
}

let billingTablesReady: Promise<unknown> | null = null

// 지시서(누리AI PR #187 — 결제정보 DB 및 회원별 구독관리 1단계): 회원별
// 요금제·구독 상태·가입/갱신/만료일을 저장할 최소 구조. 지시서 4번
// "실제 결제 성공 전에는 모든 회원을 FREE로 취급하고, 임의로 유료회원
// 상태를 생성하지 마세요"에 따라 — 이 테이블은 "결제가 실제로 성공한
// 회원"에게만 행을 만든다. 아직 실결제가 없는 이번 PR에서는 어떤
// 코드도 이 테이블에 INSERT하지 않으므로 항상 비어 있고, getUserPlan
// (api/_lib/billing.ts)이 "행이 없으면 FREE"로 해석한다 — 모든
// 회원에게 미리 FREE 행을 깔아두지 않는다(불필요한 쓰기도, "가짜로
// 만들어진 유료 회원"이 생길 여지도 없다).
//
// plan_id는 프런트(src/data/billingPlans.ts)의 PlanId와 같은 4종으로
// 맞춘다 — api/_lib는 src를 import할 수 없어(별도 번들) 문자열
// CHECK로만 동기화하며, 플랜을 추가/제거할 때는 두 곳을 함께 고친다.
export function ensureBillingTables() {
  if (!billingTablesReady) {
    billingTablesReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS user_subscriptions (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          plan_id TEXT NOT NULL CHECK (plan_id IN ('standard', 'pro', 'ultra')),
          status TEXT NOT NULL CHECK (status IN ('active', 'canceled', 'expired')) DEFAULT 'active',
          started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          current_period_end TIMESTAMPTZ,
          canceled_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `

      // 지시서 6번 "향후 PG 웹훅과 정기결제 처리를 위한 주문번호·
      // 결제번호·중복처리 방지 구조를 설계": 실제 PG 연동은 이번 PR의
      // 범위가 아니라(지시서 "실제 PG 결제와 자동결제를 활성화하지
      // 마세요") 이 테이블에 쓰는 코드는 아직 없다 — 나중에 웹훅
      // 핸들러가 생기면 order_no(우리가 발급하는 주문번호, 재시도해도
      // 같은 값)와 pg_payment_id(PG사가 돌려주는 결제번호)를 각각
      // UNIQUE로 걸어 "같은 웹훅이 두 번 와도 한 번만 처리"를
      // 보장하는 자리다. 지시서 7번 "실제 카드번호·CVC 등 민감한
      // 결제정보는 저장하지 마세요"에 따라 금액·상태·식별자만 담고
      // 카드 정보를 담는 컬럼은 아예 만들지 않았다.
      await sql`
        CREATE TABLE IF NOT EXISTS billing_orders (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          order_no TEXT NOT NULL UNIQUE,
          pg_payment_id TEXT UNIQUE,
          pg_provider TEXT,
          plan_id TEXT CHECK (plan_id IN ('standard', 'pro', 'ultra')),
          amount_krw INTEGER NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('subscribe', 'renew', 'refund')) DEFAULT 'subscribe',
          status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'canceled')) DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `
      await sql`
        CREATE INDEX IF NOT EXISTS billing_orders_user_id_created_at_idx
          ON billing_orders (user_id, created_at DESC)
      `

      // 지시서(누리AI PR #188 — PG 테스트 결제 연동 4번 "STANDARD·PRO·
      // ULTRA 요금제와 AI 추가 이용권의 테스트 결제 흐름을 구현"):
      // billing_orders 하나로 "요금제 구독"과 "AI 추가 이용권" 두 상품
      // 유형을 모두 기록해야 해서, plan_id(요금제 전용, 위에서 NOT NULL
      // 제약을 없앴다)만으로는 AI 이용권 주문을 표현할 수 없다 —
      // product_type/product_id를 추가해 구분한다. 기존 행이 전혀 없는
      // 테이블(PR #187에서 실제로 쓰는 코드가 없었다)이라 ALTER로
      // 추가해도 데이터 손실·마이그레이션 위험이 없다(지시서 9번 "기존
      // 데이터를 삭제하거나 초기화하지 않는 방식").
      await sql`ALTER TABLE billing_orders ADD COLUMN IF NOT EXISTS product_type TEXT NOT NULL DEFAULT 'subscription'`
      await sql`ALTER TABLE billing_orders DROP CONSTRAINT IF EXISTS billing_orders_product_type_check`
      await sql`
        ALTER TABLE billing_orders ADD CONSTRAINT billing_orders_product_type_check
          CHECK (product_type IN ('subscription', 'ai_pass'))
      `
      // AI 이용권 상품 id(예: 'ai-pass-10')를 담는다 — 구독 주문에서는
      // null이다. 자유 문자열 CHECK는 걸지 않는다(상품 목록이
      // src/data/billingPlans.ts에서만 바뀌므로, DB CHECK로 이중
      // 관리하면 상품 추가 때마다 마이그레이션이 또 필요해진다).
      await sql`ALTER TABLE billing_orders ADD COLUMN IF NOT EXISTS product_id TEXT`

      // 지시서(결제시스템 추가 오류 수정 6번 "테스트 주문과 실제 승인된
      // 결제를 명확하게 구분"): 주문을 만든 시점의 토스 키가 테스트
      // 키였는지를 그 주문에 그대로 남긴다 — 나중에 실제 키로
      // 바뀌어도 과거 테스트 주문의 표시가 바뀌지 않는다. 기존 행이
      // 없는 테이블이라 DEFAULT true로 추가해도 데이터 영향이 없다.
      await sql`ALTER TABLE billing_orders ADD COLUMN IF NOT EXISTS is_test_mode BOOLEAN NOT NULL DEFAULT true`
    })().catch((err) => {
      billingTablesReady = null
      throw err
    })
  }
  return billingTablesReady
}

let billingRetentionTablesReady: Promise<unknown> | null = null

// 지시서(회원 탈퇴 시 법정 거래기록 분리 보존 기능 개발): 전자상거래법
// 시행령 제6조에 따른 거래기록(계약·청약철회 5년, 대금결제·재화공급
// 5년)을 회원 탈퇴 이후에도 그 보존기간 동안 남겨두기 위한 전용 테이블.
// billing_orders와 달리 user_id를 users(id)를 가리키는 FK로 걸지
// 않는다 — 탈퇴 처리가 끝나면 그 users 행 자체가 사라지므로, FK를
// 걸면 CASCADE에 의해 이 보존 기록까지 함께 지워지는 모순이 생긴다.
// original_user_id/original_order_id는 "예전에 이 번호였다"는 기록용
// 평범한 정수일 뿐, 더 이상 존재하지 않는 행을 가리킬 수 있다.
//
// 채팅·AI 키우기 학습정보·비밀번호·로그인 토큰 등은 전혀 복사하지
// 않는다 — 전자상거래법이 요구하는 "주문번호·결제일·상품명(을 구성하는
// product_type/product_id/plan_id)·결제금액·상태"와, 거래 당사자를
// 식별할 최소한의 정보(탈퇴 시점의 계정 이메일)만 담는다.
export function ensureBillingRetentionTables() {
  if (!billingRetentionTablesReady) {
    billingRetentionTablesReady = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS retained_billing_records (
          id SERIAL PRIMARY KEY,
          original_user_id INTEGER NOT NULL,
          original_order_id INTEGER NOT NULL,
          order_no TEXT NOT NULL,
          pg_payment_id TEXT,
          pg_provider TEXT,
          plan_id TEXT,
          product_type TEXT NOT NULL,
          product_id TEXT,
          amount_krw INTEGER NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          is_test_mode BOOLEAN NOT NULL,
          order_created_at TIMESTAMPTZ NOT NULL,
          order_updated_at TIMESTAMPTZ NOT NULL,
          account_email_snapshot TEXT NOT NULL,
          withdrawal_requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          retention_until TIMESTAMPTZ NOT NULL
        )
      `
      // 파기 배치(purgeExpiredRetainedBillingRecords)가 "기간이 지난
      // 행만" 훑을 때 전체 테이블 스캔을 피하기 위한 인덱스.
      await sql`
        CREATE INDEX IF NOT EXISTS retained_billing_records_retention_until_idx
          ON retained_billing_records (retention_until)
      `
      await sql`
        CREATE INDEX IF NOT EXISTS retained_billing_records_original_user_id_idx
          ON retained_billing_records (original_user_id)
      `

      // 회원 탈퇴 처리 자체의 성공/실패를 남기는 감사 로그. 성공이든
      // 실패든 이 행은 users 테이블과 무관하게 영구히 남아야 하므로
      // 여기도 FK를 걸지 않는다.
      await sql`
        CREATE TABLE IF NOT EXISTS account_deletion_events (
          id SERIAL PRIMARY KEY,
          original_user_id INTEGER NOT NULL,
          account_email_snapshot TEXT NOT NULL,
          requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          completed_at TIMESTAMPTZ,
          status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
          billing_records_archived INTEGER NOT NULL DEFAULT 0,
          error_message TEXT
        )
      `
    })().catch((err) => {
      billingRetentionTablesReady = null
      throw err
    })
  }
  return billingRetentionTablesReady
}

export { sql }

export interface UserRow {
  id: number
  email: string
  password_hash: string
  created_at: string
  token_version: number
  email_verified: boolean
}

export interface UserIdentityRow {
  id: number
  user_id: number
  provider: 'naver' | 'kakao' | 'google'
  provider_user_id: string
  email: string | null
  created_at: string
  last_login_at: string
}

export interface NaverLinkTokenRow {
  id: number
  token_hash: string
  provider_user_id: string
  email: string
  expires_at: string
  used_at: string | null
  created_at: string
}

export interface KakaoLinkTokenRow {
  id: number
  token_hash: string
  provider_user_id: string
  email: string
  expires_at: string
  used_at: string | null
  created_at: string
}

export interface GoogleLinkTokenRow {
  id: number
  token_hash: string
  provider_user_id: string
  email: string
  expires_at: string
  used_at: string | null
  created_at: string
}

export interface PasswordResetTokenRow {
  id: number
  user_id: number
  token_hash: string
  expires_at: string
  used_at: string | null
  created_at: string
}

export interface ConversationRow {
  id: number
  user_id: number
  title: string
  created_at: string
  updated_at: string
}

export interface MessageRow {
  id: number
  conversation_id: number
  role: 'user' | 'ai'
  ai_provider: string | null
  content: string
  is_error: boolean
  created_at: string
  // Legacy single-attachment columns — see the migration note in
  // ensureConversationsTables. New code reads attachments from
  // MessageAttachmentRow / message_attachments instead.
  attachment_url: string | null
  attachment_mime_type: string | null
  attachment_name: string | null
  // Gemini Google Search Grounding이 실제로 인용한 출처만 담는다 —
  // 검색을 시도하지 않았거나 모델이 실제로 검색하지 않았으면 NULL.
  grounding_sources: GroundingSource[] | null
}

export interface GroundingSource {
  uri: string
  title: string | null
}

export interface MessageAttachmentRow {
  message_id: number
  position: number
  url: string
  mime_type: string | null
  name: string | null
}

// PR #51(직업 선택 제한 해제): characters.profession/character_knowledge_entries
// .profession이 저장할 수 있는 50개 직업 — src/data/characterProfessions.ts
// 의 ProfessionId와 정확히 같은 값이어야 한다(별도 파일이라 타입을 직접
// 공유하지는 않지만, 이 저장소의 기존 api//src 중복 패턴과 동일). 퀴즈/
// 시험 관련 행(character_exam_attempts/character_exam_firsts)은 여전히
// 'accountant' | 'singer'로 좁게 남겨둔다 — 그 기능은 지금도 이 2개
// 직업뿐이라서(EXAM_SUPPORTED_PROFESSIONS 참고).
// PR #65: 'custom'은 사용자가 직접 입력한 자유 직업(예: "숲해설가")의
// sentinel 값 — 이때만 CharacterRow.custom_profession_label /
// KnowledgeEntryRow.custom_profession_label에 실제 입력 텍스트가 들어간다.
export type ProfessionId =
  | 'accountant' | 'singer' | 'developer' | 'designer' | 'data-scientist' | 'pm'
  | 'security-engineer' | 'devops' | 'game-developer' | 'qa-engineer' | 'lawyer'
  | 'tax-accountant' | 'financial-analyst' | 'patent-attorney' | 'actuary'
  | 'consultant' | 'realtor' | 'doctor' | 'nurse' | 'pharmacist'
  | 'physical-therapist' | 'dietitian' | 'dentist' | 'veterinarian' | 'psychologist'
  | 'teacher' | 'professor' | 'researcher' | 'librarian' | 'translator' | 'tutor'
  | 'curriculum-developer' | 'linguist' | 'actor' | 'musician' | 'writer'
  | 'illustrator' | 'photographer' | 'film-director' | 'architect'
  | 'fashion-designer' | 'chef' | 'barista' | 'flight-attendant' | 'firefighter'
  | 'police-officer' | 'civil-servant' | 'social-worker' | 'event-planner'
  | 'massage-therapist' | 'custom'

// PR #65: 지식 카드 10종 분류 — src/data/knowledgeCategories.ts의
// KnowledgeCategory와 반드시 같은 값이어야 한다(이 파일의 기존 관례).
export type KnowledgeCategory =
  | 'basic_knowledge' | 'expert_info' | 'hands_on_experience' | 'personal_knowhow'
  | 'skilled_technique' | 'problem_solving_case' | 'job_tip' | 'failure_lesson'
  | 'training_experience' | 'life_experience'

// PR #63, 지시서(50대/60대 독립 티어 분리): characters.mission_unlocked_tier
// / character_knowledge_entries.age_tier_at_save가 쓰는 7단계 연령대 —
// api/_lib/characterAge.ts의 AgeTier와 반드시 같은 값이어야 한다(그
// 파일을 import하지 않는 이유는 ProfessionId와 같은 이 파일의 기존
// "행 타입은 여기서 직접 리터럴로 적는다" 관례를 따른 것).
type AgeTierValue = 'toddler' | 'teen' | 'junior_20s' | 'career_30s' | 'veteran_40s' | 'master_50s' | 'master_60s'

export interface CharacterRow {
  id: number
  user_id: number
  companion_type: 'nuri' | 'duri'
  stage: 'child' | 'adult'
  profession: ProfessionId | null
  custom_profession_label: string | null
  level: number
  exp: number
  mission_unlocked_tier: AgeTierValue | null
  focus_percent: number
  final_exam_attempts: number
  final_exam_passed: boolean
  active_final_exam_token: string | null
  reset_at: string | null
  address: string | null
  building_built_at: string | null
  building_type: 'store' | 'office' | 'school' | 'hospital' | 'pharmacy' | 'factory' | 'religious' | 'restaurant' | 'transit' | 'public_institution' | 'home' | 'other' | null
  building_name: string | null
  building_plot_id: string | null
  building_region_id: string | null
  workplace_label: string | null
  created_at: string
}

export type GrowthMilestoneAgeTier = Exclude<AgeTierValue, 'toddler'>

export interface CharacterGrowthMilestoneRow {
  id: number
  user_id: number
  character_id: number
  companion_type: 'nuri' | 'duri'
  age_tier: GrowthMilestoneAgeTier
  profession: ProfessionId | null
  custom_profession_label: string | null
  level_at_achievement: number
  achieved_at: string
}

export interface KnowledgeEntryRow {
  id: number
  user_id: number
  character_id: number
  profession: ProfessionId
  custom_profession_label: string | null
  title: string
  original_content: string
  final_content: string
  verification_status: 'appropriate' | 'needs_revision' | 'unverifiable'
  verification_explanation: string
  source: 'user_taught' | 'ai_generated'
  mission_type: 'objective' | 'subjective' | 'knowhow' | null
  age_tier_at_save: AgeTierValue | null
  knowledge_category: KnowledgeCategory | null
  created_at: string
}

export interface CharacterMessageRow {
  id: number
  user_id: number
  character_id: number
  speaker: 'user' | 'character'
  source: 'user_taught' | 'ai_generated'
  content: string
  verification_status: 'appropriate' | 'needs_revision' | 'unverifiable' | null
  knowledge_entry_id: number | null
  created_at: string
}

export interface CharacterExamAttemptRow {
  id: number
  user_id: number
  character_id: number
  kind: 'quiz' | 'exam'
  profession: 'accountant' | 'singer'
  question_id: string | null
  score: number | null
  passed: boolean
  exp_awarded: number
  created_at: string
}

export type PaidPlanId = 'standard' | 'pro' | 'ultra'

export interface UserSubscriptionRow {
  user_id: number
  plan_id: PaidPlanId
  status: 'active' | 'canceled' | 'expired'
  started_at: string
  current_period_end: string | null
  canceled_at: string | null
  created_at: string
  updated_at: string
}

export interface BillingOrderRow {
  id: number
  user_id: number
  order_no: string
  pg_payment_id: string | null
  pg_provider: string | null
  plan_id: PaidPlanId | null
  amount_krw: number
  kind: 'subscribe' | 'renew' | 'refund'
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'canceled'
  product_type: 'subscription' | 'ai_pass'
  product_id: string | null
  is_test_mode: boolean
  created_at: string
  updated_at: string
}

export interface RetainedBillingRecordRow {
  id: number
  original_user_id: number
  original_order_id: number
  order_no: string
  pg_payment_id: string | null
  pg_provider: string | null
  plan_id: PaidPlanId | null
  product_type: 'subscription' | 'ai_pass'
  product_id: string | null
  amount_krw: number
  kind: 'subscribe' | 'renew' | 'refund'
  status: 'pending' | 'paid' | 'failed' | 'refunded' | 'canceled'
  is_test_mode: boolean
  order_created_at: string
  order_updated_at: string
  account_email_snapshot: string
  withdrawal_requested_at: string
  retention_until: string
}

export interface AccountDeletionEventRow {
  id: number
  original_user_id: number
  account_email_snapshot: string
  requested_at: string
  completed_at: string | null
  status: 'completed' | 'failed'
  billing_records_archived: number
  error_message: string | null
}
