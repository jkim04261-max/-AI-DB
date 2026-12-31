import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getSessionUser } from '../_lib/auth'
import { ensureUsersTable, ensureUserIdentitiesTable, sql, memoryPreviewConnectionString } from '../_lib/db'
import { DAILY_QUESTION_LIMIT, getRemainingQuestions, isDailyLimitEnabled } from '../_lib/dailyLimit'
import { isNaverLoginConfigured } from '../_lib/naverOAuth'
import { isKakaoLoginConfigured } from '../_lib/kakaoOAuth'
import { isGoogleLoginConfigured } from '../_lib/googleOAuth'
import {
  getUserPlan,
  createPendingOrder,
  confirmOrderPayment,
  listUserOrders,
  markOrderCanceled,
  InvalidProductError,
  type BillingProductType,
} from '../_lib/billing'
import { isTossPaymentsConfigured, isTossTestMode } from '../_lib/tossPayments'
import { tooManyRecentHits, recordHit, clientIp } from '../_lib/rateLimit'
import { getMemoryPreference, setMemoryPreference, memoryAvailable } from '../_lib/memory'

// 지시서(누리AI PR #188 — PG 테스트 결제 연동): api/auth/login.ts의
// naver/kakao/google와 완전히 같은 이유(Vercel Hobby 플랜 서버리스
// 함수 12개 한도 — 이미 꽉 차 있다)로 새 최상위 api 파일을 만들지
// 않고, "지금 로그인한 사용자 정보"를 다루는 이 파일에 ?action=
// billing-* 세 개를 더 다중화한다. 기존 GET(동작 없음, 프로필 조회)
// 호출은 전혀 바뀌지 않는다.
async function handleBillingCheckout(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  if (!isTossPaymentsConfigured()) {
    res.status(503).json({ error: '결제 기능을 사용할 수 없어요.' })
    return
  }
  const ip = clientIp(req)
  if (await tooManyRecentHits(`billing-checkout:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`billing-checkout:${ip}`)

  const { productType, productId } = (req.body ?? {}) as { productType?: unknown; productId?: unknown }
  if ((productType !== 'subscription' && productType !== 'ai_pass') || typeof productId !== 'string') {
    res.status(400).json({ error: '잘못된 요청이에요.' })
    return
  }
  try {
    const order = await createPendingOrder(session.sub, productType as BillingProductType, productId)
    res.status(200).json(order)
  } catch (err) {
    if (err instanceof InvalidProductError) {
      res.status(400).json({ error: '아직 구매할 수 없는 상품이에요.' })
      return
    }
    console.error('[api/auth/me:billing-checkout] unexpected error', err)
    res.status(500).json({ error: '주문을 생성하는 중 오류가 발생했어요.' })
  }
}

async function handleBillingConfirm(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  const ip = clientIp(req)
  if (await tooManyRecentHits(`billing-confirm:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`billing-confirm:${ip}`)

  const { orderNo, paymentKey, amount } = (req.body ?? {}) as { orderNo?: unknown; paymentKey?: unknown; amount?: unknown }
  if (typeof orderNo !== 'string' || typeof paymentKey !== 'string' || typeof amount !== 'number') {
    res.status(400).json({ error: '잘못된 요청이에요.' })
    return
  }
  try {
    const result = await confirmOrderPayment(session.sub, orderNo, paymentKey, amount)
    if (!result.ok) {
      res.status(400).json({ error: result.error ?? '결제 승인에 실패했어요.' })
      return
    }
    res.status(200).json({ ok: true, alreadyProcessed: result.alreadyProcessed })
  } catch (err) {
    console.error('[api/auth/me:billing-confirm] unexpected error', err)
    res.status(500).json({ error: '결제 확인 중 오류가 발생했어요.' })
  }
}

// 지시서(결제시스템 추가 오류 수정 3번 "PG 결제창 실행 실패 시 주문
// 상태를 적절하게 변경"): 프런트가 토스 결제창을 끝내 띄우지 못했을
// 때(SDK 로드 실패 등) 호출한다 — billing-confirm과 똑같이 본인 소유
// + pending 상태인 주문만 닫을 수 있다.
async function handleBillingCancel(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  const ip = clientIp(req)
  if (await tooManyRecentHits(`billing-cancel:${ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: '잠시 후 다시 시도해주세요.' })
    return
  }
  await recordHit(`billing-cancel:${ip}`)

  const { orderNo } = (req.body ?? {}) as { orderNo?: unknown }
  if (typeof orderNo !== 'string') {
    res.status(400).json({ error: '잘못된 요청이에요.' })
    return
  }
  try {
    const canceled = await markOrderCanceled(session.sub, orderNo)
    res.status(200).json({ ok: canceled })
  } catch (err) {
    console.error('[api/auth/me:billing-cancel] unexpected error', err)
    res.status(500).json({ error: '주문을 정리하는 중 오류가 발생했어요.' })
  }
}

async function handleBillingOrders(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const session = await getSessionUser(req)
  if (!session) {
    res.status(401).json({ error: '로그인이 필요해요.' })
    return
  }
  try {
    const orders = await listUserOrders(session.sub)
    res.status(200).json({
      orders: orders.map((o) => ({
        orderNo: o.order_no,
        productType: o.product_type,
        productId: o.product_id,
        planId: o.plan_id,
        amountKrw: o.amount_krw,
        status: o.status,
        isTestMode: o.is_test_mode,
        createdAt: o.created_at,
      })),
    })
  } catch (err) {
    console.error('[api/auth/me:billing-orders] unexpected error', err)
    res.status(500).json({ error: '결제내역을 불러오지 못했어요.' })
  }
}

// 지시서(누리AI 플랫폼 1차 개발 — 회원가입 및 로그인 이메일 확장):
// getSessionUser가 돌려주는 세션 페이로드에는 email_verified가 없다
// (서명된 토큰 안의 값이 아니라 DB의 현재 상태라, 인증 직후에도 쿠키를
// 다시 발급하지 않고 바로 반영되려면 매번 DB에서 읽어야 한다) — 이
// 엔드포인트에서만 별도로 조회한다. getSessionUser 자체의 반환 모양은
// 바꾸지 않는다(다른 호출부가 아주 많아 위험도가 높다).
async function handleMemoryPreference(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const session = await getSessionUser(req)
  if (!session) return res.status(401).json({ error: '로그인이 필요해요.' })
  try {
    if (req.method === 'GET') return res.status(200).json(await getMemoryPreference(session.sub))
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      return res.status(415).json({ error: 'JSON 요청이 필요해요.' })
    }
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: '기억 설정을 확인해주세요.' })
    if (enabled && !memoryAvailable()) return res.status(503).json({ error: '장기기억 기능은 아직 준비 중이에요.' })
    return res.status(200).json(await setMemoryPreference(session.sub, enabled))
  } catch {
    console.warn('[memory] settings unavailable')
    return res.status(503).json({ error: '장기기억 설정을 처리하지 못했어요.' })
  }
}

// Temporary read-only verification for this PR's Preview deployment only.
async function handleMemoryPreviewCheck(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
  // 지시서(Solar Mini 4.5 연동 및 Preview 안전성 검증): api/_lib/db.ts의
  // isolatedMemoryPreview와 같은 이유로, 특정 브랜치 이름 하나만 허용하던
  // 조건을 "이 Preview가 memory 또는 Solar 기능을 켰는가"로 통일한다 —
  // 그래야 이 진단 엔드포인트가 다른 Preview 브랜치(지금의
  // feat/nuri-solar-preview-20261228 포함)에서도 실제로 동작한다.
  if (process.env.VERCEL_ENV !== 'preview' ||
      (process.env.NURI_MEMORY_ENABLED !== 'true' && process.env.NURI_SOLAR_PREVIEW_ENABLED !== 'true')) {
    return res.status(404).json({ error: 'Not found' })
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const endpoint = req.query.endpoint
  if (typeof endpoint !== 'string' || !/^ep-[a-z0-9-]{1,100}$/.test(endpoint)) {
    return res.status(400).json({ error: 'Expected Neon endpoint ID required' })
  }
  try {
    const hostname = new URL(memoryPreviewConnectionString()).hostname
    const targetMatches = hostname.endsWith('.neon.tech') &&
      hostname.split('.')[0].replace(/-pooler$/, '') === endpoint
    if (!targetMatches) return res.status(200).json({ targetMatches, schemaReady: false })
    const result = await sql<{ ready: boolean }>`
      SELECT (
        to_regclass('public.nuri_memory_preferences') IS NOT NULL
        AND to_regclass('public.nuri_memories_message_idx') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM pg_attribute
          WHERE attrelid = to_regclass('public.nuri_memories')
            AND attname = 'embedding' AND NOT attisdropped
            AND format_type(atttypid, atttypmod) = 'vector(768)'
        )
      ) AS ready
    `
    return res.status(200).json({
      targetMatches, schemaReady: result.rows[0]?.ready === true,
      memoryEnabled: memoryAvailable(),
    })
  } catch {
    return res.status(503).json({ error: 'Preview database check failed' })
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = typeof req.query?.action === 'string' ? req.query.action : undefined
  if (action === 'memory-preview-check') return handleMemoryPreviewCheck(req, res)
  if (action === 'memory') return handleMemoryPreference(req, res)
  if (action === 'billing-checkout') return handleBillingCheckout(req, res)
  if (action === 'billing-confirm') return handleBillingConfirm(req, res)
  if (action === 'billing-cancel') return handleBillingCancel(req, res)
  if (action === 'billing-orders') return handleBillingOrders(req, res)

  const session = await getSessionUser(req)
  // 지시서(누리AI 신규 개발 PR — 네이버/카카오 간편 로그인 4번 "환경변수가
  // 누락된 경우 ... 로그인 기능만 안전하게 비활성화한다"): 로그인 여부와
  // 무관하게 항상 내려준다 — 로그인·회원가입 화면은 로그인 전 상태이므로
  // 이 값으로 버튼 표시 여부를 결정한다(AuthContext가 앱 시작 시 항상
  // 이 엔드포인트를 호출하므로 별도 API 호출이 늘지 않는다).
  const naverLoginEnabled = isNaverLoginConfigured()
  const kakaoLoginEnabled = isKakaoLoginConfigured()
  const googleLoginEnabled = isGoogleLoginConfigured()
  const tossPaymentsEnabled = isTossPaymentsConfigured()
  // 지시서(결제시스템 추가 오류 수정 6번 "테스트 주문과 실제 승인된
  // 결제를 명확하게 구분"): 결제 버튼을 보여주기 전에도(로그인 전
  // 화면은 없지만, 혹시 몰라) 같은 패턴으로 항상 내려준다.
  const tossTestMode = isTossTestMode()

  if (!session) {
    res
      .status(200)
      .json({ user: null, naverLoginEnabled, kakaoLoginEnabled, googleLoginEnabled, tossPaymentsEnabled, tossTestMode })
    return
  }

  await ensureUsersTable()
  const userResult = await sql<{ email_verified: boolean }>`
    SELECT email_verified FROM users WHERE id = ${session.sub}
  `
  const emailVerified = userResult.rows[0]?.email_verified ?? true

  // 지시서(누리AI 신규 개발 PR — 네이버/카카오 간편 로그인 "계정 연결
  // 해제"): 마이페이지가 "연결 해제" 버튼을 보여줄지 판단하는 값 —
  // user_identities에 그 계정의 naver/kakao 행이 각각 있는지만 본다.
  await ensureUserIdentitiesTable()
  const identityResult = await sql<{ provider: 'naver' | 'kakao' | 'google' }>`
    SELECT provider FROM user_identities WHERE user_id = ${session.sub} AND provider IN ('naver', 'kakao', 'google')
  `
  const naverLinked = identityResult.rows.some((r) => r.provider === 'naver')
  const kakaoLinked = identityResult.rows.some((r) => r.provider === 'kakao')
  const googleLinked = identityResult.rows.some((r) => r.provider === 'google')

  // 지시서(누리AI PR #187 — 결제정보 DB 및 회원별 구독관리 1단계 5번
  // "모든 DB 조회·변경은 서버 인증 및 회원별 권한 검사를 적용"):
  // session.sub(= getSessionUser로 이미 검증된 "지금 로그인한 본인"의
  // id)만 넘긴다 — 다른 회원의 구독 상태를 조회할 수 있는 경로가
  // 아예 없다.
  const plan = await getUserPlan(session.sub)

  // Both fields are omitted entirely when the feature flag is off, so a
  // client that doesn't know about them sees exactly the old response
  // shape — and no DB call for usage happens in that case either.
  if (!isDailyLimitEnabled()) {
    res.status(200).json({
      user: { id: session.sub, email: session.email, emailVerified, naverLinked, kakaoLinked, googleLinked },
      naverLoginEnabled,
      kakaoLoginEnabled,
      googleLoginEnabled,
      tossPaymentsEnabled,
      tossTestMode,
      subscriptionPlan: plan.planId,
      subscriptionStatus: plan.status,
      currentPeriodEnd: plan.currentPeriodEnd,
    })
    return
  }

  const remainingQuestions = await getRemainingQuestions(session.sub)
  res.status(200).json({
    user: { id: session.sub, email: session.email, emailVerified, naverLinked, kakaoLinked, googleLinked },
    dailyQuestionLimit: DAILY_QUESTION_LIMIT,
    remainingQuestions,
    naverLoginEnabled,
    kakaoLoginEnabled,
    googleLoginEnabled,
    tossPaymentsEnabled,
    tossTestMode,
    subscriptionPlan: plan.planId,
    subscriptionStatus: plan.status,
    currentPeriodEnd: plan.currentPeriodEnd,
  })
}
