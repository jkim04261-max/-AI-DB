// In-memory simulation of the specific SQL statements the API handlers
// under test issue via @vercel/postgres's `sql` tagged template. Matches on
// distinctive substrings of the joined template text (not exact whitespace)
// so it isn't fragile to how a query's literal segments happen to wrap.
//
// This verifies that our TypeScript call sites + SQL text produce the
// right *results* for each statement we recognize, under Postgres's
// documented behavior (e.g. atomic conditional "ON CONFLICT ... DO UPDATE
// ... WHERE ..."). It does not exercise real Postgres itself — see
// tests/README.md.

const state = {
  users: new Map(), // id -> { id, email, password_hash, token_version }
  usersByEmail: new Map(), // email -> id
  conversations: new Map(), // id -> { id, user_id, title }
  messages: [], // { id, conversation_id, role, content, ai_provider, is_error, client_request_id }
  attachments: [], // { message_id, position, url, mime_type, name }
  dailyUsage: new Map(), // `${userId}|${date}` -> { used_count }
  teachUsage: new Map(), // `${userId}|${date}` -> { used_count }
  studyUsage: new Map(), // `${userId}|${date}` -> { used_count }
  passwordResetTokens: [], // { id, user_id, token_hash, expires_at, used_at }
  emailVerificationTokens: [], // { id, user_id, token_hash, expires_at, used_at, created_at }
  rateLimitHits: [], // { key, created_at }
  userIdentities: [], // { id, user_id, provider, provider_user_id, email, last_login_at }
  nextUserIdentityId: 1,
  naverLinkTokens: [], // { id, token_hash, provider_user_id, email, expires_at, used_at, created_at }
  kakaoLinkTokens: [], // { id, token_hash, provider_user_id, email, expires_at, used_at, created_at }
  nextKakaoLinkTokenId: 1,
  googleLinkTokens: [], // { id, token_hash, provider_user_id, email, expires_at, used_at, created_at }
  nextGoogleLinkTokenId: 1,
  userSubscriptions: new Map(), // user_id -> { user_id, plan_id, status, started_at, current_period_end, canceled_at, created_at, updated_at }
  billingOrders: [], // { id, user_id, order_no, pg_payment_id, pg_provider, plan_id, amount_krw, kind, status, created_at, updated_at }
  nextBillingOrderId: 1,
  retainedBillingRecords: [], // { id, original_user_id, original_order_id, order_no, ..., account_email_snapshot, retention_until }
  nextRetainedBillingRecordId: 1,
  accountDeletionEvents: [], // { id, original_user_id, account_email_snapshot, requested_at, completed_at, status, billing_records_archived, error_message }
  nextAccountDeletionEventId: 1,
  nextNaverLinkTokenId: 1,
  characters: [], // { id, user_id, companion_type, stage, custom_profession_label, focus_percent }
  knowledgeEntries: [], // { id, user_id, character_id, profession, custom_profession_label, title, original_content, final_content, verification_status, verification_explanation, client_request_id, source, mission_type, age_tier_at_save, knowledge_category }
  characterMessages: [], // { id, user_id, character_id, speaker, source, content, verification_status, knowledge_entry_id }
  nextCharacterMessageId: 1,
  examAttempts: [], // { id, user_id, character_id, kind, profession, question_id, score, passed, exp_awarded }
  nextExamAttemptId: 1,
  characterGrowthMilestones: [], // { id, user_id, character_id, companion_type, age_tier, profession, custom_profession_label, level_at_achievement, achieved_at }
  nextCharacterGrowthMilestoneId: 1,
  adminAuditLogs: [], // { id, actor_email, action, target, result, created_at }
  nextAdminAuditLogId: 1,
  aiUsageEvents: [], // { id, user_id, feature, model, input_tokens, output_tokens, total_tokens, estimated_cost_usd, created_at }
  nextAiUsageEventId: 1,
  aiUsageBudgetLedger: new Map(), // period -> spent_usd
  aiUsageBudgetBlocks: [], // { id, user_id, feature, created_at }
  nextAiUsageBudgetBlockId: 1,
  blobDeletionEvents: [], // { id, trigger, attempted_count, deleted_count, skipped_untrusted_count, failed, created_at }
  nextBlobDeletionEventId: 1,
  quizFirsts: new Set(), // `${characterId}|${questionId}`
  examFirsts: new Set(), // `${characterId}|${profession}`
  nextKnowledgeEntryId: 1,
  nextCharacterId: 1,
  nextUserId: 1,
  nextMessageId: 1,
  nextConversationId: 1,
  nextTokenId: 1,
  fakeDateKST: '2026-01-01',
  calls: [],
}

function seedUser(id, { email = `u${id}@test.com`, tokenVersion = 0, passwordHash = null, aiRecommendTickets = 0, knowledgeValidationTickets = 0, emailVerified = true } = {}) {
  state.users.set(id, {
    id,
    email,
    password_hash: passwordHash,
    token_version: tokenVersion,
    ai_recommend_tickets: aiRecommendTickets,
    knowledge_validation_tickets: knowledgeValidationTickets,
    email_verified: emailVerified,
  })
  state.usersByEmail.set(email, id)
  if (id >= state.nextUserId) state.nextUserId = id + 1
}
function seedSubscription(userId, { planId, status = 'active', currentPeriodEnd = null } = {}) {
  const now = new Date().toISOString()
  state.userSubscriptions.set(userId, {
    user_id: userId,
    plan_id: planId,
    status,
    started_at: now,
    current_period_end: currentPeriodEnd,
    canceled_at: null,
    created_at: now,
    updated_at: now,
  })
}
function seedConversation(id, userId, title = 'test') {
  state.conversations.set(id, { id, user_id: userId, title })
  if (id >= state.nextConversationId) state.nextConversationId = id + 1
}
function setFakeDate(d) {
  state.fakeDateKST = d
}
function reset() {
  state.users.clear()
  state.usersByEmail.clear()
  state.conversations.clear()
  state.messages = []
  state.attachments = []
  state.dailyUsage.clear()
  state.teachUsage.clear()
  state.studyUsage.clear()
  state.passwordResetTokens = []
  state.emailVerificationTokens = []
  state.rateLimitHits = []
  state.userIdentities = []
  state.nextUserIdentityId = 1
  state.naverLinkTokens = []
  state.kakaoLinkTokens = []
  state.nextKakaoLinkTokenId = 1
  state.googleLinkTokens = []
  state.nextGoogleLinkTokenId = 1
  state.userSubscriptions.clear()
  state.billingOrders = []
  state.nextBillingOrderId = 1
  state.retainedBillingRecords = []
  state.nextRetainedBillingRecordId = 1
  state.accountDeletionEvents = []
  state.nextAccountDeletionEventId = 1
  state.nextNaverLinkTokenId = 1
  state.characters = []
  state.knowledgeEntries = []
  state.characterMessages = []
  state.nextCharacterMessageId = 1
  state.examAttempts = []
  state.nextExamAttemptId = 1
  state.characterGrowthMilestones = []
  state.nextCharacterGrowthMilestoneId = 1
  state.adminAuditLogs = []
  state.nextAdminAuditLogId = 1
  state.aiUsageEvents = []
  state.nextAiUsageEventId = 1
  state.aiUsageBudgetLedger = new Map()
  state.aiUsageBudgetBlocks = []
  state.nextAiUsageBudgetBlockId = 1
  state.blobDeletionEvents = []
  state.nextBlobDeletionEventId = 1
  state.quizFirsts.clear()
  state.examFirsts.clear()
  state.nextKnowledgeEntryId = 1
  state.nextCharacterId = 1
  state.nextUserId = 1
  state.nextMessageId = 1
  state.nextConversationId = 1
  state.nextTokenId = 1
  state.fakeDateKST = '2026-01-01'
  state.calls = []
}

function has(text, ...needles) {
  return needles.every((n) => text.includes(n))
}

function sql(strings, ...values) {
  const text = strings.join(' ').replace(/\s+/g, ' ').trim()
  state.calls.push(text.slice(0, 90))

  if (has(text, 'CREATE TABLE') || has(text, 'ALTER TABLE') || has(text, 'CREATE INDEX') || has(text, 'CREATE UNIQUE INDEX')) {
    return Promise.resolve({ rows: [] })
  }

  // --- naverLinkToken.ts: claimNaverLinkTokenAndLink's transaction
  // control statements — the mock has no real transaction isolation
  // (every mock call runs synchronously to completion before yielding),
  // so these are no-ops; the atomicity guarantee under test is that the
  // claiming UPDATE below only ever lets one caller through.
  if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') {
    return Promise.resolve({ rows: [] })
  }

  // --- auth.ts: getSessionUser's token_version + email_verified lookup ---
  if (has(text, 'SELECT token_version, email_verified FROM users')) {
    const u = state.users.get(values[0])
    return Promise.resolve({
      rows: u ? [{ token_version: u.token_version, email_verified: u.email_verified }] : [],
    })
  }

  // --- login.ts ---
  if (has(text, 'SELECT id, email, password_hash, token_version, email_verified FROM users')) {
    const id = state.usersByEmail.get(values[0])
    const u = id != null ? state.users.get(id) : undefined
    return Promise.resolve({ rows: u ? [{ ...u }] : [] })
  }

  // --- me.ts ---
  if (has(text, 'SELECT email_verified FROM users WHERE id')) {
    const u = state.users.get(values[0])
    return Promise.resolve({ rows: u ? [{ email_verified: u.email_verified }] : [] })
  }

  // --- login.ts: naver-callback's existing-identity lookup ---
  if (has(text, 'SELECT id, email, token_version, email_verified FROM users WHERE id')) {
    const u = state.users.get(values[0])
    return Promise.resolve({ rows: u ? [{ id: u.id, email: u.email, token_version: u.token_version, email_verified: u.email_verified }] : [] })
  }

  // --- signup.ts: resend-verification lookup ---
  if (has(text, 'SELECT id, email, email_verified FROM users WHERE id')) {
    const u = state.users.get(values[0])
    return Promise.resolve({ rows: u ? [{ id: u.id, email: u.email, email_verified: u.email_verified }] : [] })
  }

  // --- signup.ts: existence check ---
  if (has(text, 'SELECT id FROM users WHERE email')) {
    const id = state.usersByEmail.get(values[0])
    return Promise.resolve({ rows: id != null ? [{ id }] : [] })
  }

  // --- signup.ts: insert ---
  if (has(text, 'INSERT INTO users')) {
    const [email, passwordHash, emailVerified] = values
    const id = state.nextUserId++
    const user = {
      id,
      email,
      password_hash: passwordHash,
      token_version: 0,
      ai_recommend_tickets: 0,
      knowledge_validation_tickets: 0,
      email_verified: emailVerified ?? true,
    }
    state.users.set(id, user)
    state.usersByEmail.set(email, id)
    return Promise.resolve({ rows: [{ id, email, token_version: 0 }] })
  }

  // --- dailyLimit.ts: reserve (atomic conditional upsert) ---
  if (has(text, 'INSERT INTO daily_question_usage')) {
    const [userId, limit] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.dailyUsage.get(key)
    if (!row) {
      state.dailyUsage.set(key, { used_count: 1 })
      return Promise.resolve({ rows: [{ used_count: 1 }] })
    }
    if (row.used_count < limit) {
      row.used_count += 1
      return Promise.resolve({ rows: [{ used_count: row.used_count }] })
    }
    return Promise.resolve({ rows: [] })
  }

  // --- dailyLimit.ts: refund ---
  if (has(text, 'UPDATE daily_question_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.dailyUsage.get(key)
    if (row && row.used_count > 0) row.used_count -= 1
    return Promise.resolve({ rows: [] })
  }

  // --- dailyLimit.ts: read-only remaining ---
  if (has(text, 'SELECT used_count FROM daily_question_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.dailyUsage.get(key)
    return Promise.resolve({ rows: row ? [{ used_count: row.used_count }] : [] })
  }

  // --- conversations: create ---
  if (has(text, 'INSERT INTO conversations')) {
    const [userId, title] = values
    const id = state.nextConversationId++
    const now = new Date().toISOString()
    state.conversations.set(id, { id, user_id: userId, title })
    return Promise.resolve({ rows: [{ id, title, created_at: now, updated_at: now }] })
  }

  // --- conversations: list ---
  if (has(text, 'SELECT id, title, updated_at') && has(text, 'FROM conversations')) {
    const [userId] = values
    const now = new Date().toISOString()
    const rows = [...state.conversations.values()]
      .filter((c) => c.user_id === userId)
      .map((c) => ({ id: c.id, title: c.title, updated_at: now }))
    return Promise.resolve({ rows })
  }

  // --- conversations: handleGet's fuller row ---
  if (has(text, 'SELECT id, title, created_at, updated_at FROM conversations')) {
    const [id, userId] = values
    const c = state.conversations.get(id)
    const now = new Date().toISOString()
    return Promise.resolve({
      rows: c && c.user_id === userId ? [{ id: c.id, title: c.title, created_at: now, updated_at: now }] : [],
    })
  }

  // --- conversations: ownership check (handlePost/handleRetry/handleDelete) ---
  if (has(text, 'SELECT id FROM conversations')) {
    const [id, userId] = values
    const c = state.conversations.get(id)
    return Promise.resolve({ rows: c && c.user_id === userId ? [{ id }] : [] })
  }

  // --- conversations: delete (scoped to owner) ---
  if (has(text, 'DELETE FROM conversations')) {
    const [id, userId] = values
    const c = state.conversations.get(id)
    if (c && c.user_id === userId) {
      state.conversations.delete(id)
      return Promise.resolve({ rows: [{ id }] })
    }
    return Promise.resolve({ rows: [] })
  }

  // --- findReplay (password-reset-style idempotency; reused shape) ---
  if (has(text, 'SELECT id, content FROM messages') && has(text, 'client_request_id')) {
    const [convId, requestId] = values
    const m = state.messages.find(
      (m) => m.conversation_id === convId && m.client_request_id === requestId && m.role === 'user',
    )
    return Promise.resolve({ rows: m ? [{ id: m.id, content: m.content }] : [] })
  }

  if (has(text, 'SELECT content, ai_provider, is_error FROM messages')) {
    const [convId, afterId] = values
    const m = state.messages.find((m) => m.conversation_id === convId && m.role === 'ai' && m.id > afterId)
    return Promise.resolve({
      rows: m ? [{ content: m.content, ai_provider: m.ai_provider, is_error: m.is_error }] : [],
    })
  }

  if (has(text, 'SELECT message_id, position, url, mime_type, name FROM message_attachments')) {
    const [messageId] = values
    const rows = state.attachments
      .filter((a) => a.message_id === messageId)
      .sort((a, b) => a.position - b.position)
    return Promise.resolve({ rows })
  }

  if (has(text, 'SELECT role, content FROM', 'NOT IN')) {
    const [convId] = values
    const excludeIds = new Set(values.slice(1))
    const rows = state.messages
      .filter((m) => m.conversation_id === convId && !excludeIds.has(m.id))
      .map((m) => ({ role: m.role, content: m.content }))
    return Promise.resolve({ rows })
  }

  if (has(text, 'SELECT role, content FROM')) {
    const [convId] = values
    const rows = state.messages
      .filter((m) => m.conversation_id === convId)
      .map((m) => ({ role: m.role, content: m.content }))
    return Promise.resolve({ rows })
  }

  if (has(text, 'INSERT INTO messages', 'client_request_id') && has(text, 'VALUES') && !has(text, 'ai_provider')) {
    const [convId, content, requestId] = values
    const id = state.nextMessageId++
    state.messages.push({
      id,
      conversation_id: convId,
      role: 'user',
      content,
      ai_provider: null,
      is_error: false,
      client_request_id: requestId,
    })
    return Promise.resolve({ rows: [{ id }] })
  }

  if (has(text, 'INSERT INTO messages', 'role, content)')) {
    const [convId, content] = values
    const id = state.nextMessageId++
    state.messages.push({
      id,
      conversation_id: convId,
      role: 'user',
      content,
      ai_provider: null,
      is_error: false,
      client_request_id: null,
    })
    return Promise.resolve({ rows: [{ id }] })
  }

  if (has(text, 'INSERT INTO message_attachments')) {
    const [messageId, position, url, mimeType, name] = values
    state.attachments.push({ message_id: messageId, position, url, mime_type: mimeType, name })
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'INSERT INTO messages', 'ai_provider')) {
    const [convId, provider, content, isError, groundingSources] = values
    const id = state.nextMessageId++
    state.messages.push({
      id,
      conversation_id: convId,
      role: 'ai',
      content,
      ai_provider: provider,
      is_error: isError,
      client_request_id: null,
      grounding_sources: groundingSources ?? null,
    })
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'UPDATE conversations SET updated_at')) {
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'SELECT * FROM messages')) {
    const [convId] = values
    const rows = state.messages
      .filter((m) => m.conversation_id === convId)
      .slice()
      .reverse()
      .slice(0, 2)
      .map((m) => ({ ...m, created_at: new Date().toISOString() }))
    return Promise.resolve({ rows })
  }

  if (has(text, 'UPDATE messages SET content')) {
    const [content, isError, groundingSources, provider, id] = values
    const m = state.messages.find((m) => m.id === id)
    if (m) {
      m.content = content
      m.is_error = isError
      m.grounding_sources = groundingSources ?? null
      m.ai_provider = provider
    }
    return Promise.resolve({ rows: [] })
  }

  // --- conversations/[id].ts handleGet: messages LEFT JOIN attachments ---
  if (has(text, 'SELECT m.id AS message_id')) {
    const [convId] = values
    const rows = []
    for (const m of state.messages.filter((m) => m.conversation_id === convId)) {
      const atts = state.attachments.filter((a) => a.message_id === m.id).sort((a, b) => a.position - b.position)
      const groundingSources = m.grounding_sources ? JSON.parse(m.grounding_sources) : null
      if (atts.length === 0) {
        rows.push({
          message_id: m.id,
          role: m.role,
          content: m.content,
          ai_provider: m.ai_provider,
          is_error: m.is_error,
          attachment_url: null,
          attachment_mime_type: null,
          attachment_name: null,
          grounding_sources: groundingSources,
        })
      } else {
        for (const a of atts) {
          rows.push({
            message_id: m.id,
            role: m.role,
            content: m.content,
            ai_provider: m.ai_provider,
            is_error: m.is_error,
            attachment_url: a.url,
            attachment_mime_type: a.mime_type,
            attachment_name: a.name,
            grounding_sources: groundingSources,
          })
        }
      }
    }
    return Promise.resolve({ rows })
  }

  // --- password-reset.ts: request action ---
  if (has(text, 'SELECT id, email FROM users WHERE email')) {
    const id = state.usersByEmail.get(values[0])
    const u = id != null ? state.users.get(id) : undefined
    return Promise.resolve({ rows: u ? [{ id: u.id, email: u.email }] : [] })
  }

  if (has(text, 'SELECT created_at FROM password_reset_tokens')) {
    const [userId] = values
    const rows = state.passwordResetTokens
      .filter((t) => t.user_id === userId)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 1)
      .map((t) => ({ created_at: new Date(t.created_at).toISOString() }))
    return Promise.resolve({ rows })
  }

  if (has(text, 'UPDATE password_reset_tokens SET used_at', 'user_id', 'used_at IS NULL')) {
    const [userId] = values
    for (const t of state.passwordResetTokens) {
      if (t.user_id === userId && t.used_at === null) t.used_at = Date.now()
    }
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'INSERT INTO password_reset_tokens')) {
    const [userId, tokenHash, expiresAt] = values
    const id = state.nextTokenId++
    state.passwordResetTokens.push({
      id,
      user_id: userId,
      token_hash: tokenHash,
      expires_at: new Date(expiresAt).getTime(),
      used_at: null,
      created_at: Date.now(),
    })
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'SELECT id, user_id, expires_at, used_at FROM password_reset_tokens')) {
    const [tokenHash] = values
    const row = state.passwordResetTokens.find((t) => t.token_hash === tokenHash)
    return Promise.resolve({
      rows: row
        ? [
            {
              id: row.id,
              user_id: row.user_id,
              expires_at: new Date(row.expires_at).toISOString(),
              used_at: row.used_at === null ? null : new Date(row.used_at).toISOString(),
            },
          ]
        : [],
    })
  }

  if (has(text, 'UPDATE password_reset_tokens SET used_at', 'WHERE id')) {
    const [tokenId] = values
    const row = state.passwordResetTokens.find((t) => t.id === tokenId)
    if (row) row.used_at = Date.now()
    return Promise.resolve({ rows: [] })
  }

  // --- signup.ts: email_verification_tokens ---
  if (has(text, 'INSERT INTO email_verification_tokens')) {
    const [userId, tokenHash, expiresAt] = values
    const id = state.nextTokenId++
    state.emailVerificationTokens.push({
      id,
      user_id: userId,
      token_hash: tokenHash,
      expires_at: new Date(expiresAt).getTime(),
      used_at: null,
      created_at: Date.now(),
    })
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'SELECT id, user_id, expires_at, used_at FROM email_verification_tokens')) {
    const [tokenHash] = values
    const row = state.emailVerificationTokens.find((t) => t.token_hash === tokenHash)
    return Promise.resolve({
      rows: row
        ? [
            {
              id: row.id,
              user_id: row.user_id,
              expires_at: new Date(row.expires_at).toISOString(),
              used_at: row.used_at === null ? null : new Date(row.used_at).toISOString(),
            },
          ]
        : [],
    })
  }

  if (has(text, 'UPDATE email_verification_tokens SET used_at', 'WHERE id')) {
    const [tokenId] = values
    const row = state.emailVerificationTokens.find((t) => t.id === tokenId)
    if (row) row.used_at = Date.now()
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'UPDATE users SET email_verified')) {
    const [userId] = values
    const u = state.users.get(userId)
    if (u) u.email_verified = true
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'SELECT created_at FROM email_verification_tokens')) {
    const [userId] = values
    const rows = state.emailVerificationTokens
      .filter((t) => t.user_id === userId)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 1)
      .map((t) => ({ created_at: new Date(t.created_at).toISOString() }))
    return Promise.resolve({ rows })
  }

  if (has(text, 'COUNT(*)::int AS count FROM email_verification_tokens')) {
    const [userId, sinceIso] = values
    const since = new Date(sinceIso).getTime()
    const count = state.emailVerificationTokens.filter((t) => t.user_id === userId && t.created_at > since).length
    return Promise.resolve({ rows: [{ count }] })
  }

  if (has(text, 'UPDATE email_verification_tokens SET used_at', 'user_id', 'used_at IS NULL')) {
    const [userId] = values
    for (const t of state.emailVerificationTokens) {
      if (t.user_id === userId && t.used_at === null) t.used_at = Date.now()
    }
    return Promise.resolve({ rows: [] })
  }

  // --- rateLimit.ts ---
  if (has(text, 'COUNT(*)::int AS count FROM auth_rate_limit_hits')) {
    const [key, sinceIso] = values
    const since = new Date(sinceIso).getTime()
    const count = state.rateLimitHits.filter((h) => h.key === key && h.created_at > since).length
    return Promise.resolve({ rows: [{ count }] })
  }

  if (has(text, 'INSERT INTO auth_rate_limit_hits')) {
    const [key] = values
    state.rateLimitHits.push({ key, created_at: Date.now() })
    return Promise.resolve({ rows: [] })
  }

  // --- api/admin/stats.ts ---
  if (has(text, 'COUNT(*)::int AS count FROM users') && !has(text, 'WHERE')) {
    return Promise.resolve({ rows: [{ count: state.users.size }] })
  }
  if (has(text, 'COUNT(*)::int AS count FROM conversations')) {
    return Promise.resolve({ rows: [{ count: state.conversations.size }] })
  }
  if (has(text, 'COUNT(*)::int AS count FROM messages') && !has(text, 'is_error')) {
    return Promise.resolve({ rows: [{ count: state.messages.length }] })
  }
  if (has(text, 'COUNT(*)::int AS count FROM message_attachments')) {
    return Promise.resolve({ rows: [{ count: state.attachments.length }] })
  }

  // --- api/admin/ai-usage.ts ---
  if (has(text, 'COUNT(*)::int AS total', "WHERE role = 'ai'")) {
    const aiMessages = state.messages.filter((m) => m.role === 'ai')
    const total = aiMessages.length
    const failed = aiMessages.filter((m) => m.is_error).length
    return Promise.resolve({ rows: [{ total, success: total - failed, failed, today: total }] })
  }
  if (has(text, 'SELECT id, created_at, ai_provider, content', "role = 'ai' AND is_error = true")) {
    const rows = state.messages
      .filter((m) => m.role === 'ai' && m.is_error)
      .slice(0, 20)
      .map((m) => ({ id: m.id, created_at: new Date().toISOString(), ai_provider: m.ai_provider ?? null, content: m.content }))
    return Promise.resolve({ rows })
  }

  // --- adminAudit.ts ---
  if (has(text, 'INSERT INTO admin_audit_logs')) {
    const [actorEmail, action, target, result] = values
    state.adminAuditLogs.push({
      id: state.nextAdminAuditLogId++,
      actor_email: actorEmail,
      action,
      target: target ?? null,
      result,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }

  // --- aiUsage.ts ---
  if (has(text, 'INSERT INTO ai_usage_budget_ledger')) {
    const [period, reserve] = values
    const current = state.aiUsageBudgetLedger.get(period) ?? 0
    const budget = values[4]
    if (current + reserve <= budget) {
      state.aiUsageBudgetLedger.set(period, current + reserve)
      return Promise.resolve({ rows: [{ spent_usd: state.aiUsageBudgetLedger.get(period) }] })
    }
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'UPDATE ai_usage_budget_ledger', 'GREATEST')) {
    const [deltaUsd, period] = values
    const current = state.aiUsageBudgetLedger.get(period) ?? 0
    state.aiUsageBudgetLedger.set(period, Math.max(0, current + deltaUsd))
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT spent_usd FROM ai_usage_budget_ledger')) {
    const [period] = values
    const spent = state.aiUsageBudgetLedger.get(period)
    return Promise.resolve({ rows: spent === undefined ? [] : [{ spent_usd: spent }] })
  }
  if (has(text, 'INSERT INTO ai_usage_budget_blocks')) {
    const [userId, feature] = values
    state.aiUsageBudgetBlocks.push({ id: state.nextAiUsageBudgetBlockId++, user_id: userId, feature, created_at: new Date().toISOString() })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT id, user_id, feature, created_at FROM ai_usage_budget_blocks')) {
    return Promise.resolve({ rows: state.aiUsageBudgetBlocks.slice(0, 20) })
  }

  // --- blobAudit.ts ---
  if (has(text, 'INSERT INTO blob_deletion_events')) {
    const [trigger, attemptedCount, deletedCount, skippedUntrustedCount, failed] = values
    state.blobDeletionEvents.push({
      id: state.nextBlobDeletionEventId++,
      trigger,
      attempted_count: attemptedCount,
      deleted_count: deletedCount,
      skipped_untrusted_count: skippedUntrustedCount,
      failed,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT id, trigger, attempted_count, deleted_count, skipped_untrusted_count, failed, created_at')) {
    return Promise.resolve({ rows: state.blobDeletionEvents.slice(0, 20) })
  }
  if (has(text, 'INSERT INTO ai_usage_events')) {
    const [userId, feature, model, inputTokens, outputTokens, totalTokens, costUsd] = values
    state.aiUsageEvents.push({
      id: state.nextAiUsageEventId++,
      user_id: userId,
      feature,
      model,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      estimated_cost_usd: costUsd,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SUM(total_tokens)', 'FROM ai_usage_events', "date_trunc('day'")) {
    const totalTokens = state.aiUsageEvents.reduce((a, e) => a + e.total_tokens, 0)
    const cost = state.aiUsageEvents.reduce((a, e) => a + e.estimated_cost_usd, 0)
    return Promise.resolve({ rows: [{ total_tokens: totalTokens, estimated_cost_usd: cost, call_count: state.aiUsageEvents.length }] })
  }
  if (has(text, 'SUM(total_tokens)', 'FROM ai_usage_events', "date_trunc('month'") && !has(text, 'GROUP BY')) {
    const totalTokens = state.aiUsageEvents.reduce((a, e) => a + e.total_tokens, 0)
    const cost = state.aiUsageEvents.reduce((a, e) => a + e.estimated_cost_usd, 0)
    return Promise.resolve({ rows: [{ total_tokens: totalTokens, estimated_cost_usd: cost, call_count: state.aiUsageEvents.length }] })
  }
  if (has(text, 'SELECT model', 'SUM(total_tokens)', 'GROUP BY model')) {
    const byModel = new Map()
    for (const e of state.aiUsageEvents) {
      const row = byModel.get(e.model) ?? { model: e.model, total_tokens: 0, estimated_cost_usd: 0, call_count: 0 }
      row.total_tokens += e.total_tokens
      row.estimated_cost_usd += e.estimated_cost_usd
      row.call_count += 1
      byModel.set(e.model, row)
    }
    return Promise.resolve({ rows: Array.from(byModel.values()).sort((a, b) => b.estimated_cost_usd - a.estimated_cost_usd) })
  }

  if (has(text, 'UPDATE users SET password_hash')) {
    const [passwordHash, userId] = values
    const u = state.users.get(userId)
    if (u) {
      u.password_hash = passwordHash
      u.token_version += 1
    }
    return Promise.resolve({ rows: [] })
  }

  // --- 지시서(종합 최종 시험 확대 및 명장 AI 희소성 강화 — 3번):
  // handleResetCharacterProgress's tier-scoped soft-reset UPDATE...RETURNING
  // — checked FIRST among every 'UPDATE characters' matcher (before exp/
  // level/mission_unlocked_tier/focus_percent below), because its SET
  // clause contains "final_exam_attempts = 0" together with
  // "reset_at = NOW()" in a combination unique to this statement — this
  // statement binds only [characterId, userId]; every literal value is
  // inline, not bound. level/exp/mission_unlocked_tier/focus_percent are
  // deliberately NOT touched here(이전 연령의 합격·성장 기록 보호 — 해당
  // 연령만 다시 키운다, 완전 초기화 아님). ---
  if (has(text, 'UPDATE characters', 'final_exam_attempts = 0, final_exam_passed = false, active_final_exam_token = NULL, reset_at = NOW()')) {
    const [characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (!row) return Promise.resolve({ rows: [] })
    row.final_exam_attempts = 0
    row.final_exam_passed = false
    row.active_final_exam_token = null
    row.reset_at = new Date().toISOString()
    return Promise.resolve({
      rows: [
        {
          id: row.id,
          user_id: row.user_id,
          companion_type: row.companion_type,
          stage: row.stage,
          profession: row.profession,
          custom_profession_label: row.custom_profession_label ?? null,
          level: row.level,
          exp: row.exp,
          mission_unlocked_tier: row.mission_unlocked_tier,
          focus_percent: row.focus_percent,
          final_exam_attempts: row.final_exam_attempts,
          final_exam_passed: row.final_exam_passed,
          active_final_exam_token: row.active_final_exam_token,
          reset_at: row.reset_at,
          address: row.address ?? null,
          building_built_at: row.building_built_at ?? null,
          building_type: row.building_type ?? null,
          building_name: row.building_name ?? null,
          building_plot_id: row.building_plot_id ?? null,
          building_region_id: row.building_region_id ?? null,
          workplace_label: row.workplace_label ?? null,
          created_at: new Date().toISOString(),
        },
      ],
    })
  }

  // --- api/character.ts: handleCompleteBuilding's same-user sibling-plot
  // conflict check (지시서 가상 마을 건설 부지 확장 → 건물 종류별 크기
  // 차등 적용) — binds [userId, characterId, regionId]. Checked before
  // any other 'FROM characters' matcher since this one is also a plain
  // SELECT. BUILDING_SIZE_TIER와 plotSpanIdsFromAnchor는
  // api/character.ts와 반드시 같은 값·규칙이어야 한다. ---
  if (has(text, 'SELECT id, building_plot_id, building_type FROM characters')) {
    const [userId, characterId, regionId] = values
    const rows = state.characters.filter(
      (c) => c.user_id === userId && c.id !== characterId && c.building_region_id === regionId && c.building_plot_id != null,
    )
    return Promise.resolve({
      rows: rows.map((c) => ({ id: c.id, building_plot_id: c.building_plot_id, building_type: c.building_type })),
    })
  }

  // --- api/character.ts: handleCompleteBuilding — checked before the
  // generic 'UPDATE characters' profession matcher below, since both start
  // with "UPDATE characters" but this one's SET clause is "SET address =
  // COALESCE(...), building_built_at = COALESCE(...), building_type =
  // COALESCE(...), building_name = COALESCE(...), building_plot_id =
  // COALESCE(...), building_region_id = COALESCE(...)" and binds [address,
  // buildingType, buildingName, plotId, regionId, characterId, userId]
  // instead of [profession, customProfessionLabel, userId, companionType]. ---
  if (has(text, 'UPDATE characters', 'SET address = COALESCE')) {
    const [address, buildingType, buildingName, plotId, regionId, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (!row) return Promise.resolve({ rows: [] })
    row.address = address ?? row.address ?? null
    row.building_built_at = row.building_built_at ?? new Date().toISOString()
    row.building_type = row.building_type ?? buildingType ?? null
    row.building_name = row.building_name ?? buildingName ?? null
    row.building_plot_id = row.building_plot_id ?? plotId ?? null
    row.building_region_id = row.building_region_id ?? regionId ?? null
    return Promise.resolve({
      rows: [
        {
          id: row.id,
          user_id: row.user_id,
          companion_type: row.companion_type,
          stage: row.stage,
          profession: row.profession,
          custom_profession_label: row.custom_profession_label ?? null,
          level: row.level ?? 1,
          exp: row.exp ?? 0,
          mission_unlocked_tier: row.mission_unlocked_tier ?? null,
          focus_percent: row.focus_percent ?? 90,
          final_exam_attempts: row.final_exam_attempts ?? 0,
          final_exam_passed: row.final_exam_passed ?? false,
          active_final_exam_token: row.active_final_exam_token ?? null,
          reset_at: row.reset_at ?? null,
          address: row.address ?? null,
          building_built_at: row.building_built_at ?? null,
          building_type: row.building_type ?? null,
          building_name: row.building_name ?? null,
          building_plot_id: row.building_plot_id ?? null,
          building_region_id: row.building_region_id ?? null,
          workplace_label: row.workplace_label ?? null,
          created_at: new Date().toISOString(),
        },
      ],
    })
  }

  // --- api/character.ts: applyExpGain's exp update (checked before the
  // generic 'UPDATE characters' profession matcher below, since both start
  // with "UPDATE characters" but have completely different bound params) ---
  if (has(text, 'UPDATE characters', 'SET exp = exp +')) {
    const [delta, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (!row) return Promise.resolve({ rows: [] })
    row.exp = (row.exp ?? 0) + delta
    return Promise.resolve({ rows: [{ exp: row.exp }] })
  }

  // --- api/character.ts: applyExpGain's level update ---
  if (has(text, 'UPDATE characters', 'SET level =')) {
    const [newLevel, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) row.level = newLevel
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/characterMissions.ts: maybeEvolveAgeTier's pin/advance
  // write — checked before the generic 'UPDATE characters' profession
  // matcher below, since both start with "UPDATE characters" but have
  // completely different bound params. Same statement shape covers both
  // "hold at the current tier" (level outran missions) and "advance to the
  // next tier" (both conditions met) — only the bound value differs. ---
  // --- api/_lib/characterMissions.ts: maybeEvolveAgeTier's "advance"
  // UPDATE, now combined with an INSERT INTO character_growth_milestones
  // in a single WITH CTE statement(14번 필수 기능 — 최고성장 DB 기록
  // 저장). 더 구체적인 이 매처를 아래 일반 매처보다 먼저 둬야 한다 —
  // 둘 다 'UPDATE characters'/'SET mission_unlocked_tier ='를 포함하기
  // 때문. 템플릿 리터럴에 등장하는 순서 그대로 ${next}(UPDATE SET),
  // ${characterId}, ${userId}(WHERE 절), 그 다음 SELECT 목록의
  // ${userId}, ${characterId}, ${companionType}, ${next}가 이어진다.
  if (has(text, 'WITH evolved AS', 'INSERT INTO character_growth_milestones')) {
    const [tier, characterId, userId, , , companionType] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) {
      row.mission_unlocked_tier = tier
      row.final_exam_attempts = 0
      row.final_exam_passed = false
      const alreadyRecorded = state.characterGrowthMilestones.some(
        (m) => m.user_id === userId && m.character_id === characterId && m.age_tier === tier,
      )
      if (!alreadyRecorded) {
        state.characterGrowthMilestones.push({
          id: state.nextCharacterGrowthMilestoneId++,
          user_id: userId,
          character_id: characterId,
          companion_type: companionType,
          age_tier: tier,
          profession: row.profession ?? null,
          custom_profession_label: row.custom_profession_label ?? null,
          level_at_achievement: row.level,
          achieved_at: new Date().toISOString(),
        })
      }
    }
    return Promise.resolve({ rows: [] })
  }

  if (has(text, 'SELECT * FROM character_growth_milestones WHERE user_id =')) {
    const [userId, characterId] = values
    const rows = state.characterGrowthMilestones.filter((m) => m.user_id === userId && m.character_id === characterId)
    return Promise.resolve({ rows })
  }

  if (has(text, 'UPDATE characters', 'SET mission_unlocked_tier =')) {
    const [tier, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) {
      row.mission_unlocked_tier = tier
      // 지시서(전 연령대 종합 최종 시험 시스템): 티어를 실제로 전진시킨
      // 경우(advance)의 실제 SQL 문자열에는 final_exam_attempts = 0,
      // final_exam_passed = false 리터럴 절도 같이 붙는다(api/_lib/
      // characterMissions.ts의 maybeEvolveAgeTier 참고) — 다음 티어의
      // 시험을 다시 봐야 하므로, 이전 티어에서 썼던 시도 횟수와 합격
      // 플래그를 여기서 같이 지워야 한다. "hold"(레벨만 올라 그대로
      // 머무는 경우)는 이 문(advance)과 별개 분기라 이 매처를 타지
      // 않는다.
      row.final_exam_attempts = 0
      row.final_exam_passed = false
    }
    return Promise.resolve({ rows: [] })
  }

  // --- PR #65: api/character.ts's adjustFocusPercent (verify/study/save
  // knowledge's focus-gauge nudge) — checked before the generic
  // 'UPDATE characters' profession matcher below, same reasoning as the
  // exp/level/mission_unlocked_tier matchers above. Clamps 0~100, matching
  // the real query's LEAST(100, GREATEST(0, focus_percent + $delta)).
  if (has(text, 'UPDATE characters', 'SET focus_percent =')) {
    const [delta, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (!row) return Promise.resolve({ rows: [] })
    row.focus_percent = Math.min(100, Math.max(0, (row.focus_percent ?? 90) + delta))
    return Promise.resolve({ rows: [{ focus_percent: row.focus_percent }] })
  }

  // --- handlePurchaseFinalExamPass's combined UPDATE (final_exam_passed +
  // mission_unlocked_tier='teen' in one statement) — checked before the
  // narrower 'SET final_exam_passed = true' matcher below, since this one
  // also contains that substring. ---
  if (has(text, 'UPDATE characters', "mission_unlocked_tier = 'teen'")) {
    const [characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) {
      row.final_exam_passed = true
      row.mission_unlocked_tier = 'teen'
      row.active_final_exam_token = null
    }
    return Promise.resolve({ rows: [] })
  }

  // --- handleSubmitFinalExam's pass-path UPDATE (final_exam_passed +
  // active_final_exam_token = NULL, 둘 다 리터럴이라 바인드 값은
  // [characterId, userId] 그대로다 — 지시서(종합 최종 시험 제한 시간
  // 단축 및 긴장감 강화): 합격하면 재진입용 활성 토큰도 함께 지운다. ---
  if (has(text, 'UPDATE characters', 'SET final_exam_passed = true')) {
    const [characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) {
      row.final_exam_passed = true
      row.active_final_exam_token = null
    }
    return Promise.resolve({ rows: [] })
  }

  // --- handleSubmitFinalExam's fail-path UPDATE (final_exam_attempts +
  // active_final_exam_token). 지시서(종합 최종 시험 제한 시간 단축 및
  // 긴장감 강화): 1차 불합격이면 재시험 토큰(새 타이머 포함)으로
  // 갈아끼우고, 2차 불합격(blocked)이면 NULL로 지운다 — 둘 다 바인드
  // 값이라 순서가 [newAttempts, activeToken, characterId, userId]로
  // 하나 늘었다. ---
  if (has(text, 'UPDATE characters', 'SET final_exam_attempts =')) {
    const [newAttempts, activeToken, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) {
      row.final_exam_attempts = newAttempts
      row.active_final_exam_token = activeToken ?? null
    }
    return Promise.resolve({ rows: [] })
  }

  // --- handleGetFinalExam이 새로 발급한 시험 토큰을 재진입·새로고침
  // 대비용으로 저장하는 UPDATE(지시서: 종합 최종 시험 제한 시간 단축
  // 및 긴장감 강화). SET final_exam_attempts/_passed와 겹치지 않는
  // 유일한 'active_final_exam_token' 단독 SET이라 다른 매처들보다
  // 뒤에 둬도 안전하다. ---
  if (has(text, 'UPDATE characters', 'SET active_final_exam_token =') && !has(text, 'final_exam_attempts')) {
    const [examToken, characterId, userId] = values
    const row = state.characters.find((c) => c.id === characterId && c.user_id === userId)
    if (row) row.active_final_exam_token = examToken
    return Promise.resolve({ rows: [] })
  }

  // --- api/character.ts: change/set profession (checked before the
  // generic 'FROM characters' list matcher below, since this statement has
  // no FROM clause at all). PR #65: now also sets custom_profession_label
  // in the same statement. ---
  if (has(text, 'UPDATE characters')) {
    // 지시서(PR #161 긴급 보완): workplace_label = COALESCE($4, workplace_label)
    // 가 4번째 바인드로 추가됐다 — 직업 변경 호출부가 workplaceLabel을
    // 안 보내면(undefined/null) 기존 값을 유지한다("처음 쓴 값 유지").
    const [profession, customProfessionLabel, workplaceLabel, userId, companionType] = values
    const row = state.characters.find((c) => c.user_id === userId && c.companion_type === companionType)
    if (!row) return Promise.resolve({ rows: [] })
    row.profession = profession
    row.custom_profession_label = customProfessionLabel
    row.workplace_label = workplaceLabel || row.workplace_label || null
    const now = new Date().toISOString()
    return Promise.resolve({
      rows: [
        {
          id: row.id,
          user_id: row.user_id,
          companion_type: row.companion_type,
          stage: row.stage,
          profession: row.profession,
          custom_profession_label: row.custom_profession_label ?? null,
          level: row.level ?? 1,
          exp: row.exp ?? 0,
          mission_unlocked_tier: row.mission_unlocked_tier ?? null,
          focus_percent: row.focus_percent ?? 90,
          final_exam_attempts: row.final_exam_attempts ?? 0,
          final_exam_passed: row.final_exam_passed ?? false,
          reset_at: row.reset_at ?? null,
          address: row.address ?? null,
          building_built_at: row.building_built_at ?? null,
          building_type: row.building_type ?? null,
          building_name: row.building_name ?? null,
          building_plot_id: row.building_plot_id ?? null,
          building_region_id: row.building_region_id ?? null,
          workplace_label: row.workplace_label ?? null,
          created_at: now,
        },
      ],
    })
  }

  // --- api/character.ts: findOwnCharacter (verify/save/list-knowledge's
  // shared ownership lookup) — checked before the generic 'FROM characters'
  // list matcher below, since that one only filters by user_id and would
  // otherwise return the wrong character when a user has both 누리 and 두리.
  if (has(text, 'FROM characters', 'companion_type =')) {
    const [userId, companionType] = values
    const row = state.characters.find((c) => c.user_id === userId && c.companion_type === companionType)
    const now = new Date().toISOString()
    return Promise.resolve({
      rows: row
        ? [
            {
              id: row.id,
              user_id: row.user_id,
              companion_type: row.companion_type,
              stage: row.stage,
              profession: row.profession,
              custom_profession_label: row.custom_profession_label ?? null,
              level: row.level ?? 1,
              exp: row.exp ?? 0,
              mission_unlocked_tier: row.mission_unlocked_tier ?? null,
              focus_percent: row.focus_percent ?? 90,
              final_exam_attempts: row.final_exam_attempts ?? 0,
              final_exam_passed: row.final_exam_passed ?? false,
              active_final_exam_token: row.active_final_exam_token ?? null,
              reset_at: row.reset_at ?? null,
              address: row.address ?? null,
              building_built_at: row.building_built_at ?? null,
              building_type: row.building_type ?? null,
              building_name: row.building_name ?? null,
              building_plot_id: row.building_plot_id ?? null,
              building_region_id: row.building_region_id ?? null,
              workplace_label: row.workplace_label ?? null,
              created_at: now,
            },
          ]
        : [],
    })
  }

  // --- api/character.ts: list ---
  if (has(text, 'FROM characters')) {
    const [userId] = values
    const now = new Date().toISOString()
    const rows = state.characters
      .filter((c) => c.user_id === userId)
      .map((c) => ({
        id: c.id,
        user_id: c.user_id,
        companion_type: c.companion_type,
        stage: c.stage,
        profession: c.profession,
        custom_profession_label: c.custom_profession_label ?? null,
        level: c.level ?? 1,
        exp: c.exp ?? 0,
        mission_unlocked_tier: c.mission_unlocked_tier ?? null,
        focus_percent: c.focus_percent ?? 90,
        final_exam_attempts: c.final_exam_attempts ?? 0,
        final_exam_passed: c.final_exam_passed ?? false,
        active_final_exam_token: c.active_final_exam_token ?? null,
        reset_at: c.reset_at ?? null,
        address: c.address ?? null,
        building_built_at: c.building_built_at ?? null,
        building_type: c.building_type ?? null,
        building_name: c.building_name ?? null,
        building_plot_id: c.building_plot_id ?? null,
        building_region_id: c.building_region_id ?? null,
        workplace_label: c.workplace_label ?? null,
        created_at: now,
      }))
    return Promise.resolve({ rows })
  }

  // --- api/character.ts: create (ON CONFLICT DO NOTHING) ---
  // 'child' is a literal in the real query (api/character.ts never takes a
  // client-sent stage), not a bound parameter, so it's not in `values`.
  if (has(text, 'INSERT INTO characters')) {
    const [userId, companionType] = values
    const stage = 'child'
    const exists = state.characters.some((c) => c.user_id === userId && c.companion_type === companionType)
    if (exists) return Promise.resolve({ rows: [] })
    const id = state.nextCharacterId++
    const now = new Date().toISOString()
    state.characters.push({
      id,
      user_id: userId,
      companion_type: companionType,
      stage,
      profession: null,
      custom_profession_label: null,
      level: 1,
      exp: 0,
      mission_unlocked_tier: null,
      focus_percent: 90,
      final_exam_attempts: 0,
      final_exam_passed: false,
      active_final_exam_token: null,
      reset_at: null,
      address: null,
      building_built_at: null,
      building_type: null,
      building_name: null,
      building_plot_id: null,
      building_region_id: null,
      workplace_label: null,
    })
    return Promise.resolve({
      rows: [
        {
          id,
          user_id: userId,
          companion_type: companionType,
          stage,
          profession: null,
          custom_profession_label: null,
          level: 1,
          exp: 0,
          mission_unlocked_tier: null,
          focus_percent: 90,
          final_exam_attempts: 0,
          final_exam_passed: false,
          active_final_exam_token: null,
          reset_at: null,
          address: null,
          building_built_at: null,
          building_type: null,
          building_name: null,
          building_plot_id: null,
          building_region_id: null,
          workplace_label: null,
          created_at: now,
        },
      ],
    })
  }

  // --- api/_lib/knowledgeLimit.ts: reserveTeach (atomic conditional upsert,
  // same shape as daily_question_usage above but a fully separate table) ---
  if (has(text, 'INSERT INTO daily_teach_usage')) {
    const [userId, limit] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.teachUsage.get(key)
    if (!row) {
      state.teachUsage.set(key, { used_count: 1 })
      return Promise.resolve({ rows: [{ used_count: 1 }] })
    }
    if (row.used_count < limit) {
      row.used_count += 1
      return Promise.resolve({ rows: [{ used_count: row.used_count }] })
    }
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/knowledgeLimit.ts: refundTeach ---
  if (has(text, 'UPDATE daily_teach_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.teachUsage.get(key)
    if (row && row.used_count > 0) row.used_count -= 1
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/knowledgeLimit.ts: peekTeachUsage (PR #49, 소비 없는 조회) ---
  if (has(text, 'SELECT used_count FROM daily_teach_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.teachUsage.get(key)
    return Promise.resolve({ rows: row ? [{ used_count: row.used_count }] : [] })
  }

  // --- api/_lib/studyLimit.ts: reserveStudy (PR #45 checkpoint 3 — same
  // atomic conditional upsert shape as daily_teach_usage, fully separate
  // table/counter) ---
  if (has(text, 'INSERT INTO daily_study_usage')) {
    const [userId, limit] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.studyUsage.get(key)
    if (!row) {
      state.studyUsage.set(key, { used_count: 1 })
      return Promise.resolve({ rows: [{ used_count: 1 }] })
    }
    if (row.used_count < limit) {
      row.used_count += 1
      return Promise.resolve({ rows: [{ used_count: row.used_count }] })
    }
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/studyLimit.ts: refundStudy ---
  if (has(text, 'UPDATE daily_study_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.studyUsage.get(key)
    if (row && row.used_count > 0) row.used_count -= 1
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/studyLimit.ts: peekStudyUsage (PR #49, 소비 없는 조회) ---
  if (has(text, 'SELECT used_count FROM daily_study_usage')) {
    const [userId] = values
    const key = `${userId}|${state.fakeDateKST}`
    const row = state.studyUsage.get(key)
    return Promise.resolve({ rows: row ? [{ used_count: row.used_count }] : [] })
  }

  // --- api/_lib/ticketLimit.ts: consumeAiRecommendTicket (atomic
  // conditional decrement — checked before the plain "+1 refund" and
  // "+amount purchase" matchers below, since all three share the
  // 'ai_recommend_tickets' substring but this one alone contains '- 1'). ---
  if (has(text, 'ai_recommend_tickets = ai_recommend_tickets - 1')) {
    const [userId] = values
    const u = state.users.get(userId)
    if (!u || u.ai_recommend_tickets <= 0) return Promise.resolve({ rows: [] })
    u.ai_recommend_tickets -= 1
    return Promise.resolve({ rows: [{ ai_recommend_tickets: u.ai_recommend_tickets }] })
  }
  // --- api/_lib/ticketLimit.ts: refundAiRecommendTicket ---
  if (has(text, 'ai_recommend_tickets = ai_recommend_tickets + 1')) {
    const [userId] = values
    const u = state.users.get(userId)
    if (u) u.ai_recommend_tickets += 1
    return Promise.resolve({ rows: [] })
  }
  // --- api/_lib/ticketLimit.ts: addAiRecommendTickets (purchase) ---
  if (has(text, 'SET ai_recommend_tickets = ai_recommend_tickets +', 'RETURNING')) {
    const [amount, userId] = values
    const u = state.users.get(userId)
    if (u) u.ai_recommend_tickets += amount
    return Promise.resolve({
      rows: u ? [{ ai_recommend_tickets: u.ai_recommend_tickets, knowledge_validation_tickets: u.knowledge_validation_tickets }] : [],
    })
  }

  // --- api/_lib/ticketLimit.ts: consumeKnowledgeValidationTicket ---
  if (has(text, 'knowledge_validation_tickets = knowledge_validation_tickets - 1')) {
    const [userId] = values
    const u = state.users.get(userId)
    if (!u || u.knowledge_validation_tickets <= 0) return Promise.resolve({ rows: [] })
    u.knowledge_validation_tickets -= 1
    return Promise.resolve({ rows: [{ knowledge_validation_tickets: u.knowledge_validation_tickets }] })
  }
  // --- api/_lib/ticketLimit.ts: refundKnowledgeValidationTicket ---
  if (has(text, 'knowledge_validation_tickets = knowledge_validation_tickets + 1')) {
    const [userId] = values
    const u = state.users.get(userId)
    if (u) u.knowledge_validation_tickets += 1
    return Promise.resolve({ rows: [] })
  }
  // --- api/_lib/ticketLimit.ts: addKnowledgeValidationTickets (purchase) ---
  if (has(text, 'SET knowledge_validation_tickets = knowledge_validation_tickets +', 'RETURNING')) {
    const [amount, userId] = values
    const u = state.users.get(userId)
    if (u) u.knowledge_validation_tickets += amount
    return Promise.resolve({
      rows: u ? [{ ai_recommend_tickets: u.ai_recommend_tickets, knowledge_validation_tickets: u.knowledge_validation_tickets }] : [],
    })
  }

  // --- api/_lib/ticketLimit.ts: peekTickets (소비 없는 조회) ---
  if (has(text, 'SELECT ai_recommend_tickets, knowledge_validation_tickets FROM users')) {
    const [userId] = values
    const u = state.users.get(userId)
    return Promise.resolve({
      rows: u ? [{ ai_recommend_tickets: u.ai_recommend_tickets, knowledge_validation_tickets: u.knowledge_validation_tickets }] : [],
    })
  }

  // --- api/character.ts: handleSaveKnowledge's idempotency lookup (checked
  // before the general list/count matchers below, since this one also
  // selects FROM character_knowledge_entries) ---
  if (has(text, 'FROM character_knowledge_entries', 'client_request_id =')) {
    const [characterId, requestId] = values
    const row = state.knowledgeEntries.find((e) => e.character_id === characterId && e.client_request_id === requestId)
    return Promise.resolve({ rows: row ? [{ ...row }] : [] })
  }

  // --- api/_lib/characterMissions.ts: getMissionProgress's per-type count
  // (checked before the generic COUNT(*) matcher below, since this query
  // also contains 'COUNT(*)' and 'character_knowledge_entries' as
  // substrings but groups by mission_type instead of returning one total) ---
  if (has(text, 'GROUP BY mission_type')) {
    // 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템):
    // resetAt(4번째 바인드값, 같은 템플릿에서 두 번 쓰여 5번째에도
    // 똑같이 들어가지만 하나만 읽으면 충분하다)이 있으면 그 시각 이전
    // 저장은 진행도 집계에서 뺀다(소프트 리셋).
    const [characterId, userId, tier, resetAt] = values
    const counts = new Map()
    for (const e of state.knowledgeEntries) {
      if (e.character_id !== characterId || e.user_id !== userId) continue
      if (e.age_tier_at_save !== tier || !e.mission_type) continue
      if (resetAt && e.created_at <= resetAt) continue
      counts.set(e.mission_type, (counts.get(e.mission_type) ?? 0) + 1)
    }
    const rows = [...counts.entries()].map(([mission_type, count]) => ({ mission_type, count }))
    return Promise.resolve({ rows })
  }

  // --- api/character.ts: handleListKnowledge's count — 지시서(8세 학습
  // 기존 데이터 강제 삭제 및 8문제 순서 강제 고정): resetAt(3번째 바인드
  // 값) 이전 저장은 "처음부터 다시 키우기" 이후 더 이상 이 목록/총개수에
  // 집계되지 않는다(getMissionProgress의 진행도 집계와 같은 원칙). ---
  if (has(text, 'COUNT(*)', 'character_knowledge_entries')) {
    const [characterId, userId, resetAt] = values
    const count = state.knowledgeEntries.filter(
      (e) => e.character_id === characterId && e.user_id === userId && (!resetAt || e.created_at > resetAt),
    ).length
    return Promise.resolve({ rows: [{ count }] })
  }

  // --- api/character.ts: handleGenerateStudy's "already known titles" list
  // (checked before the generic list matcher below, which returns full
  // entry rows rather than just { title }) ---
  if (has(text, 'SELECT title FROM character_knowledge_entries')) {
    const [characterId, userId, limit] = values
    const rows = state.knowledgeEntries
      .filter((e) => e.character_id === characterId && e.user_id === userId)
      .slice()
      .reverse()
      .slice(0, limit)
      .map((e) => ({ title: e.title }))
    return Promise.resolve({ rows })
  }

  // --- 지시서(8~9세 문제 유형 변경 및 종합 최종 시험/패스권 시스템):
  // handleGetFinalExam's saved-entries-to-review lookup (checked before the
  // generic list matcher below — 'SELECT title, final_content' never
  // collides with 'SELECT title FROM...' above since the comma breaks that
  // substring match). resetAt is the 4th bound value (bound twice in the
  // same template, same reasoning as the GROUP BY mission_type matcher). ---
  if (has(text, 'SELECT title, final_content FROM character_knowledge_entries')) {
    const [characterId, userId, tier, resetAt] = values
    const rows = state.knowledgeEntries
      .filter((e) => e.character_id === characterId && e.user_id === userId && e.age_tier_at_save === tier)
      .filter((e) => !resetAt || e.created_at > resetAt)
      .map((e) => ({ title: e.title, final_content: e.final_content }))
    return Promise.resolve({ rows })
  }

  // --- api/character.ts: handleListKnowledge's page of entries — resetAt
  // (3번째 바인드 값)은 위 COUNT(*) 매처와 같은 이유로 똑같이 적용한다.
  // 같은 템플릿 안에서 resetAt을 두 번 인터폴레이션해서(IS NULL OR...)
  // 4번째 바인드 값으로 resetAt이 그대로 한 번 더 들어오므로(값은 같지만
  // 자리 하나를 차지한다), limit/offset을 읽기 전에 그 자리를 건너뛴다. ---
  if (has(text, 'FROM character_knowledge_entries')) {
    const [characterId, userId, resetAt, , limit, offset] = values
    const rows = state.knowledgeEntries
      .filter((e) => e.character_id === characterId && e.user_id === userId && (!resetAt || e.created_at > resetAt))
      .slice()
      .reverse() // newest first, matching ORDER BY created_at DESC on insertion order
      .slice(offset, offset + limit)
      .map((e) => ({ ...e }))
    return Promise.resolve({ rows })
  }

  // --- api/character.ts: handleSaveKnowledge's insert. 'appropriate' is a
  // literal in the real query (only ever-'appropriate' rows get inserted),
  // not a bound parameter, so it's not in `values`. ---
  if (has(text, 'INSERT INTO character_knowledge_entries')) {
    const [
      userId,
      characterId,
      profession,
      customProfessionLabel,
      title,
      originalContent,
      finalContent,
      verificationExplanation,
      requestId,
      source,
      missionType,
      ageTierAtSave,
      knowledgeCategory,
    ] = values
    const id = state.nextKnowledgeEntryId++
    const now = new Date().toISOString()
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      profession,
      custom_profession_label: customProfessionLabel ?? null,
      title,
      original_content: originalContent,
      final_content: finalContent,
      verification_status: 'appropriate',
      verification_explanation: verificationExplanation,
      client_request_id: requestId,
      source,
      mission_type: missionType ?? null,
      age_tier_at_save: ageTierAtSave ?? null,
      knowledge_category: knowledgeCategory ?? null,
      created_at: now,
    }
    state.knowledgeEntries.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }

  // --- api/character.ts: character_messages inserts (PR #45 checkpoint
  // 3.6) — four distinct call sites, each with a different literal
  // substring to disambiguate since the bound-param shape differs
  // slightly per site. Checked most-specific-first. ---

  // handleSaveKnowledge's "saved" log line — the only call site with a
  // literal 'appropriate' verification_status.
  if (has(text, 'INSERT INTO character_messages', "'appropriate'")) {
    const [userId, characterId, source, content, knowledgeEntryId] = values
    const id = state.nextCharacterMessageId++
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      speaker: 'character',
      source,
      content,
      verification_status: 'appropriate',
      knowledge_entry_id: knowledgeEntryId,
      created_at: new Date().toISOString(),
    }
    state.characterMessages.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }

  // handleVerifyKnowledge's user-submitted line.
  if (has(text, 'INSERT INTO character_messages', "'user', 'user_taught'")) {
    const [userId, characterId, content, verificationStatus, knowledgeEntryId] = values
    const id = state.nextCharacterMessageId++
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      speaker: 'user',
      source: 'user_taught',
      content,
      verification_status: verificationStatus,
      knowledge_entry_id: knowledgeEntryId,
      created_at: new Date().toISOString(),
    }
    state.characterMessages.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }

  // handleVerifyKnowledge's character reply line, and handleGenerateStudy's
  // character line — same shape, distinguished only by the literal source,
  // which the mock doesn't need to branch on separately.
  if (has(text, 'INSERT INTO character_messages', "'character', 'user_taught'")) {
    const [userId, characterId, content, verificationStatus, knowledgeEntryId] = values
    const id = state.nextCharacterMessageId++
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      speaker: 'character',
      source: 'user_taught',
      content,
      verification_status: verificationStatus,
      knowledge_entry_id: knowledgeEntryId,
      created_at: new Date().toISOString(),
    }
    state.characterMessages.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }
  if (has(text, 'INSERT INTO character_messages', "'character', 'ai_generated'")) {
    const [userId, characterId, content, verificationStatus, knowledgeEntryId] = values
    const id = state.nextCharacterMessageId++
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      speaker: 'character',
      source: 'ai_generated',
      content,
      verification_status: verificationStatus,
      knowledge_entry_id: knowledgeEntryId,
      created_at: new Date().toISOString(),
    }
    state.characterMessages.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }

  // --- api/character.ts: handleListMessages ---
  if (has(text, 'COUNT(*)', 'character_messages')) {
    const [characterId, userId] = values
    const count = state.characterMessages.filter((m) => m.character_id === characterId && m.user_id === userId).length
    return Promise.resolve({ rows: [{ count }] })
  }
  if (has(text, 'FROM character_messages')) {
    const [characterId, userId, limit, offset] = values
    const rows = state.characterMessages
      .filter((m) => m.character_id === characterId && m.user_id === userId)
      .slice() // already in insertion (= chronological) order, matching ORDER BY created_at ASC
      .slice(offset, offset + limit)
      .map((m) => ({ ...m }))
    return Promise.resolve({ rows })
  }

  // --- api/character.ts: handleSubmitQuiz's atomic "first correct answer"
  // guard — INSERT ... ON CONFLICT DO NOTHING RETURNING, simulated with a
  // Set keyed by (character_id, question_id). ---
  if (has(text, 'INSERT INTO character_quiz_firsts')) {
    const [characterId, questionId] = values
    const key = `${characterId}|${questionId}`
    if (state.quizFirsts.has(key)) return Promise.resolve({ rows: [] })
    state.quizFirsts.add(key)
    return Promise.resolve({ rows: [{ character_id: characterId }] })
  }

  // --- api/character.ts: handleSubmitExam's atomic "first pass" guard —
  // same ON CONFLICT DO NOTHING shape as quiz firsts above. ---
  if (has(text, 'INSERT INTO character_exam_firsts')) {
    const [characterId, profession] = values
    const key = `${characterId}|${profession}`
    if (state.examFirsts.has(key)) return Promise.resolve({ rows: [] })
    state.examFirsts.add(key)
    return Promise.resolve({ rows: [{ character_id: characterId }] })
  }

  // --- api/character.ts: handleGetExam's "already passed before?" check
  // (checked before the generic INSERT matcher above has no overlap here —
  // this is a SELECT, so no ambiguity) ---
  if (has(text, 'SELECT character_id FROM character_exam_firsts')) {
    const [characterId, profession] = values
    const key = `${characterId}|${profession}`
    return Promise.resolve({ rows: state.examFirsts.has(key) ? [{ character_id: characterId }] : [] })
  }

  // --- api/character.ts: handleSubmitQuiz/handleSubmitExam's attempt log ---
  if (has(text, 'INSERT INTO character_exam_attempts')) {
    const [userId, characterId, kind, profession, questionId, score, passed, expAwarded] = values
    const id = state.nextExamAttemptId++
    const entry = {
      id,
      user_id: userId,
      character_id: characterId,
      kind,
      profession,
      question_id: questionId,
      score,
      passed,
      exp_awarded: expAwarded,
      created_at: new Date().toISOString(),
    }
    state.examAttempts.push(entry)
    return Promise.resolve({ rows: [{ ...entry }] })
  }

  // --- api/auth/me.ts: 네이버/카카오 연결 여부를 한 번에 조회 ---
  if (has(text, 'SELECT provider FROM user_identities') && has(text, 'provider IN')) {
    const [userId] = values
    const rows = state.userIdentities.filter((r) => r.user_id === userId).map((r) => ({ provider: r.provider }))
    return Promise.resolve({ rows })
  }

  // --- api/auth/login.ts: 네이버/카카오/구글 OAuth 소셜 식별자(provider는
  // SQL 리터럴로 직접 적혀 있어 바인드 파라미터가 아니다 — 텍스트에서
  // 어느 쪽인지 직접 가려낸다) ---
  if (
    has(text, 'SELECT id, user_id FROM user_identities') &&
    (has(text, "provider = 'naver'") || has(text, "provider = 'kakao'") || has(text, "provider = 'google'"))
  ) {
    const provider = has(text, "provider = 'naver'") ? 'naver' : has(text, "provider = 'kakao'") ? 'kakao' : 'google'
    const [providerUserId] = values
    const row = state.userIdentities.find((r) => r.provider === provider && r.provider_user_id === providerUserId)
    return Promise.resolve({ rows: row ? [{ id: row.id, user_id: row.user_id }] : [] })
  }
  if (has(text, 'UPDATE user_identities SET last_login_at')) {
    const [id] = values
    const row = state.userIdentities.find((r) => r.id === id)
    if (row) row.last_login_at = new Date().toISOString()
    return Promise.resolve({ rows: [] })
  }
  // provider는 두 INSERT 문 모두 SQL 리터럴로 직접 적혀 있어(바인드
  // 파라미터가 아니다) values 배열에는 들어있지 않다 — (userId,
  // providerUserId, email) 3개만 온다.
  if (has(text, 'INSERT INTO user_identities') && has(text, 'DO NOTHING')) {
    const provider = has(text, "'naver'") ? 'naver' : has(text, "'kakao'") ? 'kakao' : 'google'
    const [userId, providerUserId, email] = values
    const exists = state.userIdentities.some((r) => r.provider === provider && r.provider_user_id === providerUserId)
    if (!exists) {
      state.userIdentities.push({
        id: state.nextUserIdentityId++,
        user_id: userId,
        provider,
        provider_user_id: providerUserId,
        email,
        last_login_at: new Date().toISOString(),
      })
    }
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'INSERT INTO user_identities') && has(text, 'DO UPDATE SET last_login_at')) {
    const provider = has(text, "'naver'") ? 'naver' : has(text, "'kakao'") ? 'kakao' : 'google'
    const [userId, providerUserId, email] = values
    const existing = state.userIdentities.find((r) => r.provider === provider && r.provider_user_id === providerUserId)
    if (existing) {
      existing.last_login_at = new Date().toISOString()
    } else {
      state.userIdentities.push({
        id: state.nextUserIdentityId++,
        user_id: userId,
        provider,
        provider_user_id: providerUserId,
        email,
        last_login_at: new Date().toISOString(),
      })
    }
    return Promise.resolve({ rows: [] })
  }
  if (
    has(text, 'DELETE FROM user_identities') &&
    (has(text, "provider = 'naver'") || has(text, "provider = 'kakao'") || has(text, "provider = 'google'"))
  ) {
    const provider = has(text, "provider = 'naver'") ? 'naver' : has(text, "provider = 'kakao'") ? 'kakao' : 'google'
    const [userId] = values
    state.userIdentities = state.userIdentities.filter((r) => !(r.user_id === userId && r.provider === provider))
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/naverLinkToken.ts ---
  if (has(text, 'INSERT INTO naver_link_tokens')) {
    const [tokenHash, providerUserId, email, expiresAt] = values
    state.naverLinkTokens.push({
      id: state.nextNaverLinkTokenId++,
      token_hash: tokenHash,
      provider_user_id: providerUserId,
      email,
      expires_at: expiresAt,
      used_at: null,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT provider_user_id, email FROM naver_link_tokens')) {
    const [tokenHash] = values
    const row = state.naverLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    return Promise.resolve({ rows: row ? [{ provider_user_id: row.provider_user_id, email: row.email }] : [] })
  }
  if (has(text, 'UPDATE naver_link_tokens') && has(text, 'SET used_at = now()')) {
    const [tokenHash] = values
    const row = state.naverLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    if (!row) return Promise.resolve({ rows: [] })
    row.used_at = new Date().toISOString()
    return Promise.resolve({ rows: [{ provider_user_id: row.provider_user_id, email: row.email }] })
  }
  if (has(text, 'DELETE FROM naver_link_tokens') && has(text, 'token_hash =') && has(text, 'used_at IS NULL')) {
    const [tokenHash] = values
    state.naverLinkTokens = state.naverLinkTokens.filter((r) => !(r.token_hash === tokenHash && r.used_at === null))
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'DELETE FROM naver_link_tokens') && has(text, 'expires_at <')) {
    const [cutoff] = values
    state.naverLinkTokens = state.naverLinkTokens.filter((r) => new Date(r.expires_at).getTime() >= new Date(cutoff).getTime())
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/kakaoLinkToken.ts (naver_link_tokens와 완전히 같은 구조,
  // 완전히 별도 테이블) ---
  if (has(text, 'INSERT INTO kakao_link_tokens')) {
    const [tokenHash, providerUserId, email, expiresAt] = values
    state.kakaoLinkTokens.push({
      id: state.nextKakaoLinkTokenId++,
      token_hash: tokenHash,
      provider_user_id: providerUserId,
      email,
      expires_at: expiresAt,
      used_at: null,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT provider_user_id, email FROM kakao_link_tokens')) {
    const [tokenHash] = values
    const row = state.kakaoLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    return Promise.resolve({ rows: row ? [{ provider_user_id: row.provider_user_id, email: row.email }] : [] })
  }
  if (has(text, 'UPDATE kakao_link_tokens') && has(text, 'SET used_at = now()')) {
    const [tokenHash] = values
    const row = state.kakaoLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    if (!row) return Promise.resolve({ rows: [] })
    row.used_at = new Date().toISOString()
    return Promise.resolve({ rows: [{ provider_user_id: row.provider_user_id, email: row.email }] })
  }
  if (has(text, 'DELETE FROM kakao_link_tokens') && has(text, 'token_hash =') && has(text, 'used_at IS NULL')) {
    const [tokenHash] = values
    state.kakaoLinkTokens = state.kakaoLinkTokens.filter((r) => !(r.token_hash === tokenHash && r.used_at === null))
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'DELETE FROM kakao_link_tokens') && has(text, 'expires_at <')) {
    const [cutoff] = values
    state.kakaoLinkTokens = state.kakaoLinkTokens.filter((r) => new Date(r.expires_at).getTime() >= new Date(cutoff).getTime())
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/googleLinkToken.ts (naver_link_tokens/kakao_link_tokens와
  // 완전히 같은 구조, 완전히 별도 테이블) ---
  if (has(text, 'INSERT INTO google_link_tokens')) {
    const [tokenHash, providerUserId, email, expiresAt] = values
    state.googleLinkTokens.push({
      id: state.nextGoogleLinkTokenId++,
      token_hash: tokenHash,
      provider_user_id: providerUserId,
      email,
      expires_at: expiresAt,
      used_at: null,
      created_at: new Date().toISOString(),
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT provider_user_id, email FROM google_link_tokens')) {
    const [tokenHash] = values
    const row = state.googleLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    return Promise.resolve({ rows: row ? [{ provider_user_id: row.provider_user_id, email: row.email }] : [] })
  }
  if (has(text, 'UPDATE google_link_tokens') && has(text, 'SET used_at = now()')) {
    const [tokenHash] = values
    const row = state.googleLinkTokens.find(
      (r) => r.token_hash === tokenHash && r.used_at === null && new Date(r.expires_at).getTime() > Date.now(),
    )
    if (!row) return Promise.resolve({ rows: [] })
    row.used_at = new Date().toISOString()
    return Promise.resolve({ rows: [{ provider_user_id: row.provider_user_id, email: row.email }] })
  }
  if (has(text, 'DELETE FROM google_link_tokens') && has(text, 'token_hash =') && has(text, 'used_at IS NULL')) {
    const [tokenHash] = values
    state.googleLinkTokens = state.googleLinkTokens.filter((r) => !(r.token_hash === tokenHash && r.used_at === null))
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'DELETE FROM google_link_tokens') && has(text, 'expires_at <')) {
    const [cutoff] = values
    state.googleLinkTokens = state.googleLinkTokens.filter((r) => new Date(r.expires_at).getTime() >= new Date(cutoff).getTime())
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/billing.ts: getUserPlan — 행이 없으면 FREE로 해석되므로
  // (호출부에서 처리) 여기서는 있는 그대로의 행만 돌려준다. ---
  if (has(text, 'SELECT plan_id, status, current_period_end FROM user_subscriptions')) {
    const [userId] = values
    const row = state.userSubscriptions.get(userId)
    return Promise.resolve({
      rows: row ? [{ plan_id: row.plan_id, status: row.status, current_period_end: row.current_period_end }] : [],
    })
  }

  // --- api/_lib/billing.ts: createPendingOrder/confirmOrderPayment/
  // listUserOrders (PR #188 — PG 테스트 결제 연동) ---
  if (has(text, 'INSERT INTO billing_orders')) {
    const [userId, orderNo, planId, amountKrw, productType, productId, isTestMode] = values
    const now = new Date().toISOString()
    state.billingOrders.push({
      id: state.nextBillingOrderId++,
      user_id: userId,
      order_no: orderNo,
      pg_payment_id: null,
      pg_provider: null,
      plan_id: planId,
      amount_krw: amountKrw,
      kind: 'subscribe',
      status: 'pending',
      product_type: productType,
      product_id: productId,
      is_test_mode: isTestMode,
      created_at: now,
      updated_at: now,
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'SELECT * FROM billing_orders WHERE order_no =') && has(text, 'AND user_id =')) {
    const [orderNo, userId] = values
    const row = state.billingOrders.find((o) => o.order_no === orderNo && o.user_id === userId)
    return Promise.resolve({ rows: row ? [row] : [] })
  }
  // 결제시스템 추가 오류 수정 1·4·7번: 오래된(= 토스가 결제키를 발급한
  // 적조차 없는) pending 주문을 일괄 만료 처리한다 — 파라미터가 없는
  // 전역 UPDATE라, 주문번호 하나만 대상으로 하는 아래 두 분기보다
  // 먼저 매칭되게 둔다.
  if (has(text, "WHERE status = 'pending' AND pg_payment_id IS NULL")) {
    const cutoff = Date.now() - 30 * 60 * 1000
    for (const o of state.billingOrders) {
      if (o.status === 'pending' && o.pg_payment_id === null && new Date(o.created_at).getTime() < cutoff) {
        o.status = 'canceled'
        o.updated_at = new Date().toISOString()
      }
    }
    return Promise.resolve({ rows: [] })
  }
  // 결제시스템 추가 오류 수정 3번: markOrderCanceled — 본인 소유 +
  // pending 상태인 주문만 닫고, 실제로 바뀐 행이 있어야만 RETURNING으로
  // id를 돌려준다(billing-cancel API가 이 값으로 성공 여부를 판단한다).
  if (has(text, "SET status = 'canceled'") && has(text, 'AND user_id =') && has(text, 'RETURNING id')) {
    const [orderNo, userId] = values
    const row = state.billingOrders.find((o) => o.order_no === orderNo && o.user_id === userId && o.status === 'pending')
    if (!row) return Promise.resolve({ rows: [] })
    row.status = 'canceled'
    row.updated_at = new Date().toISOString()
    return Promise.resolve({ rows: [{ id: row.id }] })
  }
  if (has(text, "UPDATE billing_orders SET status = 'failed'")) {
    const [orderNo] = values
    const row = state.billingOrders.find((o) => o.order_no === orderNo && o.status === 'pending')
    if (row) {
      row.status = 'failed'
      row.updated_at = new Date().toISOString()
    }
    return Promise.resolve({ rows: [] })
  }
  if (has(text, "SET status = 'paid'") && has(text, 'pg_payment_id =')) {
    const [paymentKey, orderNo] = values
    const row = state.billingOrders.find((o) => o.order_no === orderNo && o.status === 'pending')
    if (!row) return Promise.resolve({ rows: [] })
    row.status = 'paid'
    row.pg_payment_id = paymentKey
    row.pg_provider = 'toss'
    row.updated_at = new Date().toISOString()
    return Promise.resolve({ rows: [{ id: row.id }] })
  }
  if (has(text, 'SELECT * FROM billing_orders WHERE user_id =') && has(text, 'ORDER BY created_at DESC')) {
    const [userId] = values
    const rows = state.billingOrders
      .filter((o) => o.user_id === userId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 50)
    return Promise.resolve({ rows })
  }
  // --- api/account/delete.ts: Blob URL collection before deletion ---
  if (has(text, 'SELECT a.url') && has(text, 'FROM message_attachments a') && has(text, 'c.user_id =')) {
    const [userId] = values
    const convIds = new Set([...state.conversations.values()].filter((c) => c.user_id === userId).map((c) => c.id))
    const messageIds = new Set(state.messages.filter((m) => convIds.has(m.conversation_id)).map((m) => m.id))
    const rows = state.attachments.filter((a) => messageIds.has(a.message_id)).map((a) => ({ url: a.url }))
    return Promise.resolve({ rows })
  }

  // --- api/_lib/accountDeletion.ts: pre-check count before archiving ---
  if (has(text, 'SELECT COUNT(*)::int AS count FROM billing_orders WHERE user_id =')) {
    const [userId] = values
    const count = state.billingOrders.filter((o) => o.user_id === userId).length
    return Promise.resolve({ rows: [{ count }] })
  }

  // --- api/_lib/billingRetention.ts: archiveBillingOrdersForWithdrawal's
  // single DELETE...RETURNING -> INSERT...SELECT CTE ("move" pattern). The
  // mock does this as two explicit steps (filter-out + push) instead of a
  // real CTE, but the net effect (and the row count handed back) is the
  // same: every billing_orders row for this user is gone from
  // billing_orders and now exists in retainedBillingRecords. A test can
  // set state.forceBillingArchiveFailure to simulate the archive step
  // itself throwing (e.g. a transient DB error) — billing_orders is left
  // untouched in that case, mirroring Postgres rolling back the whole CTE.
  if (has(text, 'WITH removed AS', 'DELETE FROM billing_orders WHERE user_id =') && has(text, 'INSERT INTO retained_billing_records')) {
    if (state.forceBillingArchiveFailure) {
      throw new Error('simulated billing archive failure')
    }
    const [userId, accountEmailSnapshot, retentionUntil] = values
    const toArchive = state.billingOrders.filter((o) => o.user_id === userId)
    state.billingOrders = state.billingOrders.filter((o) => o.user_id !== userId)
    const archivedIds = []
    for (const o of toArchive) {
      const id = state.nextRetainedBillingRecordId++
      state.retainedBillingRecords.push({
        id,
        original_user_id: o.user_id,
        original_order_id: o.id,
        order_no: o.order_no,
        pg_payment_id: o.pg_payment_id,
        pg_provider: o.pg_provider,
        plan_id: o.plan_id,
        product_type: o.product_type,
        product_id: o.product_id,
        amount_krw: o.amount_krw,
        kind: o.kind,
        status: o.status,
        is_test_mode: o.is_test_mode,
        order_created_at: o.created_at,
        order_updated_at: o.updated_at,
        account_email_snapshot: accountEmailSnapshot,
        withdrawal_requested_at: new Date().toISOString(),
        retention_until: retentionUntil,
      })
      archivedIds.push({ id })
    }
    return Promise.resolve({ rows: archivedIds })
  }

  // --- api/_lib/accountDeletion.ts: DELETE FROM users ... RETURNING id —
  // simulates every ON DELETE CASCADE FK that actually exists in
  // api/_lib/db.ts, so a test can assert the full fan-out of what a
  // withdrawal removes. billing_orders is deliberately included here too
  // (even though the normal withdrawal flow already emptied it via the
  // archive step above) so this stays correct for any caller that deletes
  // a user without going through that step first.
  if (has(text, 'DELETE FROM users WHERE id =') && has(text, 'RETURNING id')) {
    const [userId] = values
    const existed = state.users.has(userId)
    if (!existed) return Promise.resolve({ rows: [] })
    const user = state.users.get(userId)
    state.users.delete(userId)
    state.usersByEmail.delete(user.email)
    state.passwordResetTokens = state.passwordResetTokens.filter((t) => t.user_id !== userId)
    state.emailVerificationTokens = state.emailVerificationTokens.filter((t) => t.user_id !== userId)
    state.userIdentities = state.userIdentities.filter((r) => r.user_id !== userId)
    const convIds = new Set([...state.conversations.values()].filter((c) => c.user_id === userId).map((c) => c.id))
    for (const id of convIds) state.conversations.delete(id)
    const removedMessageIds = new Set(state.messages.filter((m) => convIds.has(m.conversation_id)).map((m) => m.id))
    state.messages = state.messages.filter((m) => !convIds.has(m.conversation_id))
    state.attachments = state.attachments.filter((a) => !removedMessageIds.has(a.message_id))
    const charIds = new Set(state.characters.filter((c) => c.user_id === userId).map((c) => c.id))
    state.characters = state.characters.filter((c) => c.user_id !== userId)
    state.knowledgeEntries = state.knowledgeEntries.filter((e) => e.user_id !== userId)
    state.characterMessages = state.characterMessages.filter((m) => m.user_id !== userId)
    state.examAttempts = state.examAttempts.filter((a) => a.user_id !== userId)
    for (const id of charIds) {
      for (const key of [...state.quizFirsts]) if (key.startsWith(`${id}|`)) state.quizFirsts.delete(key)
      for (const key of [...state.examFirsts]) if (key.startsWith(`${id}|`)) state.examFirsts.delete(key)
    }
    state.userSubscriptions.delete(userId)
    state.billingOrders = state.billingOrders.filter((o) => o.user_id !== userId)
    return Promise.resolve({ rows: [{ id: userId }] })
  }

  // --- api/_lib/accountDeletion.ts: 탈퇴 결과 감사 로그 ---
  if (has(text, 'INSERT INTO account_deletion_events') && has(text, "'completed'")) {
    const [userId, email, billingRecordsArchived] = values
    state.accountDeletionEvents.push({
      id: state.nextAccountDeletionEventId++,
      original_user_id: userId,
      account_email_snapshot: email,
      requested_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      status: 'completed',
      billing_records_archived: billingRecordsArchived,
      error_message: null,
    })
    return Promise.resolve({ rows: [] })
  }
  if (has(text, 'INSERT INTO account_deletion_events') && has(text, "'failed'")) {
    const [userId, email, billingRecordsArchived, errorMessage] = values
    state.accountDeletionEvents.push({
      id: state.nextAccountDeletionEventId++,
      original_user_id: userId,
      account_email_snapshot: email,
      requested_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
      status: 'failed',
      billing_records_archived: billingRecordsArchived,
      error_message: errorMessage,
    })
    return Promise.resolve({ rows: [] })
  }

  // --- api/_lib/billingRetention.ts: admin-only summary/listing/purge ---
  if (has(text, 'COUNT(*)::int AS total') && has(text, 'FROM retained_billing_records')) {
    const total = state.retainedBillingRecords.length
    const pending = state.retainedBillingRecords.filter((r) => new Date(r.retention_until).getTime() < Date.now()).length
    return Promise.resolve({ rows: [{ total, pending_purge: pending }] })
  }
  if (has(text, 'SELECT * FROM retained_billing_records WHERE original_user_id =')) {
    const [originalUserId] = values
    const rows = state.retainedBillingRecords
      .filter((r) => r.original_user_id === originalUserId)
      .sort((a, b) => new Date(b.order_created_at).getTime() - new Date(a.order_created_at).getTime())
    return Promise.resolve({ rows })
  }
  if (has(text, 'DELETE FROM retained_billing_records') && has(text, 'WHERE retention_until < now()') && has(text, 'RETURNING id')) {
    const now = Date.now()
    const toPurge = state.retainedBillingRecords.filter((r) => new Date(r.retention_until).getTime() < now)
    state.retainedBillingRecords = state.retainedBillingRecords.filter((r) => new Date(r.retention_until).getTime() >= now)
    return Promise.resolve({ rows: toPurge.map((r) => ({ id: r.id })) })
  }

  if (has(text, 'INSERT INTO user_subscriptions') && has(text, 'ON CONFLICT (user_id) DO UPDATE')) {
    const [userId, planId, periodEnd] = values
    const now = new Date().toISOString()
    const existing = state.userSubscriptions.get(userId)
    state.userSubscriptions.set(userId, {
      user_id: userId,
      plan_id: planId,
      status: 'active',
      started_at: existing?.started_at ?? now,
      current_period_end: periodEnd,
      canceled_at: null,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    })
    return Promise.resolve({ rows: [] })
  }

  throw new Error(`mock-postgres: unhandled statement: ${text}`)
}

// api/_lib/naverLinkToken.ts's claimNaverLinkTokenAndLink uses the real
// @vercel/postgres pool's `.connect()` to run BEGIN/COMMIT/ROLLBACK on one
// connection — the mock has no real connection pool, so this just hands
// back the same single-call `sql` function wrapped as a "client". Since
// every mock call here resolves synchronously with no real I/O in
// between, there's nothing to isolate; the atomicity under test is the
// claiming UPDATE's own WHERE used_at IS NULL condition.
sql.connect = async function connect() {
  return {
    sql,
    release() {},
  }
}

module.exports = { sql, seedUser, seedConversation, seedSubscription, setFakeDate, reset, state }
