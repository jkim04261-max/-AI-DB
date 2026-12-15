// Regression suite for "14번 필수 기능 — 최고성장 DB 기록 저장":
// api/_lib/characterMissions.ts의 maybeEvolveAgeTier가 연령대 전환
// 때마다 character_growth_milestones에 최초 달성 기록을 남기는지,
// 그리고 api/character.ts의 ?action=growth-milestones 조회 API가
// 회원별 접근권한을 지키는지 검증한다. 실제 미션/시험 전체 커리큘럼을
// 다시 돌리지 않고 getMissionProgress가 읽는 character_knowledge_entries
// 집계만 직접 시딩해(teen 등 이미 toddler→teen 경로는 knowledge.test.cjs
// 가 저렴하게 검증하고 있다) master_50s→master_60s("명장 AI" 달성, 지시서
// 4번이 명시적으로 요구하는 시나리오) 전환에 집중한다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')
const characterAge = bundle('api/_lib/characterAge.ts')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const auth = bundle('api/_lib/auth.ts')
  const characterHandler = bundle('api/character.ts').default
  const { maybeEvolveAgeTier } = bundle('api/_lib/characterMissions.ts')

  const t = new Tracker('growth-milestones')

  function seedCharacter(id, userId, overrides = {}) {
    mock.state.characters.push({
      id,
      user_id: userId,
      companion_type: 'nuri',
      stage: 'adult',
      profession: 'doctor',
      custom_profession_label: null,
      level: 55,
      exp: 0,
      mission_unlocked_tier: 'master_50s',
      focus_percent: 90,
      final_exam_attempts: 0,
      final_exam_passed: true,
      active_final_exam_token: null,
      reset_at: null,
      created_at: new Date().toISOString(),
      ...overrides,
    })
  }

  // master_50s 전환에 필요한 전체 미션(80개)을 그대로 커리큘럼으로
  // 다시 풀지 않고, getMissionProgress가 세는 집계 결과만 직접 채운다.
  function seedConfirmedMissions(characterId, userId, tier) {
    const required = characterAge.MISSIONS_REQUIRED_PER_TYPE_BY_TIER[tier]
    for (const [missionType, count] of Object.entries(required)) {
      for (let i = 0; i < count; i++) {
        mock.state.knowledgeEntries.push({
          id: mock.state.nextKnowledgeEntryId++,
          user_id: userId,
          character_id: characterId,
          profession: 'doctor',
          custom_profession_label: null,
          title: `t${i}`,
          original_content: 'c',
          final_content: 'c',
          verification_status: 'appropriate',
          verification_explanation: '',
          client_request_id: `seed-${tier}-${missionType}-${i}`,
          source: 'user_taught',
          mission_type: missionType,
          age_tier_at_save: tier,
          knowledge_category: null,
        })
      }
    }
  }

  // --- 1) 명장 AI(60대) 최초 달성 시 성장 기록이 저장된다 ---
  mock.reset()
  mock.seedUser(1, { email: 'u1@test.com' })
  seedCharacter(1, 1)
  seedConfirmedMissions(1, 1, 'master_50s')
  {
    const result = await maybeEvolveAgeTier(1, 1, 'nuri', 55, 'master_50s', true, null)
    t.assert(result.evolved === true && result.newAgeTier === 'master_60s', '미션 전부 확정 + 시험 합격이면 master_60s로 진화한다')

    const milestones = mock.state.characterGrowthMilestones.filter((m) => m.user_id === 1 && m.character_id === 1)
    t.assert(milestones.length === 1, '명장 AI 달성 기록이 정확히 1건 저장된다')
    t.assert(milestones[0].age_tier === 'master_60s', '저장된 기록의 성장 단계는 master_60s다')
    t.assert(milestones[0].companion_type === 'nuri', '캐릭터 종류(누리/두리)가 함께 저장된다')
    t.assert(milestones[0].profession === 'doctor', '직업이 함께 저장된다')
    t.assert(milestones[0].level_at_achievement === 55, '달성 당시 레벨이 함께 저장된다')
    t.assert(typeof milestones[0].achieved_at === 'string' && milestones[0].achieved_at.length > 0, '최초 달성일이 기록된다')
  }

  // --- 2) 같은 달성 이벤트가 재시도 등으로 두 번 들어와도 중복 저장되지
  // 않는다(DB UNIQUE 제약 + ON CONFLICT DO NOTHING) ---
  {
    const result = await maybeEvolveAgeTier(1, 1, 'nuri', 55, 'master_50s', true, null)
    t.assert(result.evolved === true, '재시도 호출도 같은 진화 결과를 돌려준다(이미 그 상태라 해가 되지 않음)')
    const milestones = mock.state.characterGrowthMilestones.filter((m) => m.user_id === 1 && m.character_id === 1)
    t.assert(milestones.length === 1, '같은 성장 단계를 다시 "달성"해도 기록이 중복 저장되지 않는다')
  }

  // --- 3) 일반적인 재시험/성장 초기화로는 이미 저장된 기록이 지워지지
  // 않는다 — reset-character-progress는 final_exam_attempts/passed만
  // 바꿀 뿐 character_growth_milestones를 전혀 건드리지 않는다 ---
  mock.reset()
  mock.seedUser(2, { email: 'u2@test.com' })
  seedCharacter(2, 2)
  seedConfirmedMissions(2, 2, 'master_50s')
  await maybeEvolveAgeTier(2, 2, 'nuri', 55, 'master_50s', true, null)
  // maybeEvolveAgeTier가 진화하면서 final_exam_attempts를 0으로 되돌려
  // 두므로(다음 티어의 시험을 다시 봐야 함), "재시험 2회 불합격" 상황은
  // 그 이후에 새로 쌓인 것으로 시뮬레이션한다.
  mock.state.characters.find((c) => c.id === 2 && c.user_id === 2).final_exam_attempts = 2
  {
    const cookie = cookieHeaderFor(auth, 2, 0, 'u2@test.com')
    const resetRes = mockRes()
    await characterHandler(
      { method: 'POST', query: { action: 'reset-character-progress' }, body: { companionType: 'nuri' }, headers: { cookie } },
      resetRes,
    )
    t.assert(resetRes.statusCode === 200, '재시험 2회 불합격 후 성장 초기화 요청은 정상 처리된다')
    const milestones = mock.state.characterGrowthMilestones.filter((m) => m.user_id === 2 && m.character_id === 2)
    t.assert(milestones.length === 1, '성장 초기화("처음부터 다시 키우기")로도 이미 저장된 최고성장 기록은 지워지지 않는다')
  }

  // --- 4) 조회 API는 본인 캐릭터만, 회원별 접근권한을 지켜 응답한다 ---
  mock.reset()
  mock.seedUser(10, { email: 'owner@test.com' })
  mock.seedUser(20, { email: 'other@test.com' })
  seedCharacter(1, 10)
  seedConfirmedMissions(1, 10, 'master_50s')
  await maybeEvolveAgeTier(10, 1, 'nuri', 55, 'master_50s', true, null)
  {
    const ownerCookie = cookieHeaderFor(auth, 10, 0, 'owner@test.com')
    const ownRes = mockRes()
    await characterHandler({ method: 'GET', query: { action: 'growth-milestones', companionType: 'nuri' }, headers: { cookie: ownerCookie } }, ownRes)
    t.assert(ownRes.statusCode === 200 && ownRes.body.milestones.length === 1, '본인은 자신의 성장 기록을 조회할 수 있다')
    t.assert(ownRes.body.milestones[0].age_tier === 'master_60s', '조회 결과에 달성한 성장 단계가 포함된다')

    const otherCookie = cookieHeaderFor(auth, 20, 0, 'other@test.com')
    const otherRes = mockRes()
    await characterHandler({ method: 'GET', query: { action: 'growth-milestones', companionType: 'nuri' }, headers: { cookie: otherCookie } }, otherRes)
    t.assert(otherRes.statusCode === 404, '다른 회원은 자신이 아직 만들지 않은 캐릭터 종류로 조회하면 404를 받을 뿐, 남의 성장 기록을 볼 수 없다')

    const noAuthRes = mockRes()
    await characterHandler({ method: 'GET', query: { action: 'growth-milestones', companionType: 'nuri' }, headers: {} }, noAuthRes)
    t.assert(noAuthRes.statusCode === 401, '로그인하지 않으면 성장 기록 조회 자체가 거부된다')
  }

  // --- 5) 회원 탈퇴 시 성장 기록도 함께 삭제된다(users ON DELETE CASCADE,
  // 지시서 5번 "회원 탈퇴 시에는 ... 함께 삭제") ---
  mock.reset()
  mock.seedUser(30, { email: 'withdraw@test.com' })
  seedCharacter(1, 30)
  seedConfirmedMissions(1, 30, 'master_50s')
  await maybeEvolveAgeTier(30, 1, 'nuri', 55, 'master_50s', true, null)
  t.assert(mock.state.characterGrowthMilestones.some((m) => m.user_id === 30), '탈퇴 전에는 성장 기록이 존재한다')
  {
    const accountDeletion = bundle('api/_lib/accountDeletion.ts')
    await accountDeletion.deleteAccountWithRetention(30, 'withdraw@test.com')
    // 이 저장소는 실제 CASCADE를 흉내 내지 않고 DELETE FROM users만
    // 모의하므로(테스트 설계상 다른 파일들도 동일), 캐스케이드 자체가
    // 아니라 "이 기록이 users와 함께 지워지도록 설계돼 있다"는 스키마
    // 의도(ON DELETE CASCADE)는 api/_lib/db.ts 코드 검토로 확인한다.
    const fs = require('fs')
    const dbSrc = fs.readFileSync(require('path').join(__dirname, '..', 'api/_lib/db.ts'), 'utf8')
    const tableBlock = dbSrc.slice(dbSrc.indexOf('CREATE TABLE IF NOT EXISTS character_growth_milestones'))
    t.assert(/user_id INTEGER NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/.test(tableBlock), 'character_growth_milestones.user_id는 users(id) ON DELETE CASCADE로 걸려 있어, 회원 탈퇴 시 함께 삭제되도록 설계되어 있다')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
