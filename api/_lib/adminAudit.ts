import { ensureAdminAuditLogTable, sql } from './db'

export type AdminAuditResult = 'success' | 'denied' | 'error'

// 관리자 엔드포인트 공용 감사 로그 기록. action·target·result만 저장하며,
// 세션 쿠키·비밀번호·요청 바디 등은 호출부에서 애초에 넘기지 않는다 —
// admin_audit_logs 테이블 자체에 그런 컬럼이 없다.
export async function logAdminAction(
  actorEmail: string,
  action: string,
  result: AdminAuditResult,
  target?: string
) {
  try {
    await ensureAdminAuditLogTable()
    await sql`
      INSERT INTO admin_audit_logs (actor_email, action, target, result)
      VALUES (${actorEmail}, ${action}, ${target ?? null}, ${result})
    `
  } catch (err) {
    // 감사 로그 기록 실패가 실제 관리자 기능을 막아서는 안 된다 — 기록만 남기고 삼킨다.
    console.error('[admin audit] failed to record admin action', err)
  }
}
