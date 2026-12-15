// Regression suite for "15번 필수 기능 — 관리자·백업·보안": admin
// endpoints must record an audit log entry on every access attempt (allow,
// deny, error) without ever storing passwords/tokens, and must be rate
// limited per IP like the rest of the auth-adjacent endpoints.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.ADMIN_EMAILS = 'admin@test.com'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const stats = bundle('api/admin/stats.ts').default
  const aiUsage = bundle('api/admin/ai-usage.ts').default

  const t = new Tracker('admin-security')

  // --- 1. 관리자 접근 → 200 + 감사 로그 success ---
  mock.reset()
  mock.seedUser(1, { email: 'admin@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 1, 0, 'admin@test.com')
    const res = mockRes()
    await stats({ method: 'GET', headers: { cookie }, query: {} }, res)
    t.assert(res.statusCode === 200, '관리자는 /api/admin/stats에 접근할 수 있다')
    const log = mock.state.adminAuditLogs.find((l) => l.action === 'admin-stats:view')
    t.assert(!!log && log.actor_email === 'admin@test.com' && log.result === 'success', '정상 접근이 감사 로그에 success로 기록된다')
  }

  // --- 2. 일반 회원 접근 → 403 + 감사 로그 denied ---
  mock.reset()
  mock.seedUser(2, { email: 'member@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'member@test.com')
    const res = mockRes()
    await stats({ method: 'GET', headers: { cookie }, query: {} }, res)
    t.assert(res.statusCode === 403, '일반 회원은 /api/admin/stats에 접근할 수 없다')
    const log = mock.state.adminAuditLogs.find((l) => l.action === 'admin-stats:view')
    t.assert(!!log && log.result === 'denied', '권한 없는 접근 시도도 denied로 기록된다')
  }

  // --- 3. 비로그인 접근 → 401, 감사 로그는 아예 남기지 않는다(신원 미확인) ---
  mock.reset()
  {
    const res = mockRes()
    await stats({ method: 'GET', headers: {}, query: {} }, res)
    t.assert(res.statusCode === 401, '로그인하지 않으면 401')
    t.assert(mock.state.adminAuditLogs.length === 0, '신원이 확인되지 않은 요청은 감사 로그에 남기지 않는다')
  }

  // --- 4. AI 사용량 엔드포인트도 동일하게 동작 ---
  mock.reset()
  mock.seedUser(3, { email: 'admin@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 3, 0, 'admin@test.com')
    const res = mockRes()
    await aiUsage({ method: 'GET', headers: { cookie }, query: {} }, res)
    t.assert(res.statusCode === 200, '관리자는 /api/admin/ai-usage에 접근할 수 있다')
    const log = mock.state.adminAuditLogs.find((l) => l.action === 'admin-ai-usage:view')
    t.assert(!!log && log.result === 'success', 'AI 사용량 조회도 success로 기록된다')
  }

  // --- 5. 감사 로그에는 비밀번호·토큰·세션 쿠키 등 민감 정보를 담을 컬럼 자체가 없다 ---
  {
    const sample = mock.state.adminAuditLogs[0]
    const keys = Object.keys(sample)
    t.assert(
      !keys.some((k) => /password|token|cookie|secret/i.test(k)),
      '감사 로그 레코드에 비밀번호·토큰 등을 담는 필드가 전혀 없다'
    )
  }

  // --- 6. 같은 IP에서 짧은 시간에 반복 요청하면 429로 차단된다 ---
  mock.reset()
  mock.seedUser(4, { email: 'admin@test.com' })
  {
    const cookie = cookieHeaderFor(auth, 4, 0, 'admin@test.com')
    let lastStatus = 200
    for (let i = 0; i < 35; i++) {
      const res = mockRes()
      await stats({ method: 'GET', headers: { cookie, 'x-forwarded-for': '9.9.9.9' }, query: {} }, res)
      lastStatus = res.statusCode
    }
    t.assert(lastStatus === 429, '짧은 시간에 반복 요청하면 관리자여도 429로 차단된다')
  }

  // --- 7. 비밀번호 재설정 요청도 IP 기준으로 속도 제한된다 ---
  mock.reset()
  const passwordReset = bundle('api/auth/password-reset.ts').default
  {
    let lastStatus = 200
    let lastBody = null
    for (let i = 0; i < 12; i++) {
      const res = mockRes()
      await passwordReset(
        { method: 'POST', query: { action: 'request' }, headers: { 'x-forwarded-for': '8.8.8.8' }, body: { email: `nouser${i}@test.com` } },
        res
      )
      lastStatus = res.statusCode
      lastBody = res.body
    }
    // 속도 제한에 걸려도 "존재하지 않는 계정" 메시지와 구분되지 않는 동일한
    // 200 응답을 유지해야 한다(계정 존재 여부를 노출하지 않기 위함).
    t.assert(lastStatus === 200 && lastBody && lastBody.message, '속도 제한에 걸려도 응답 형태는 일반 성공 메시지와 동일하게 유지된다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
