// Tests api/character.ts — character creation and per-user listing. See
// tests/README.md for why this is a bundled-handler test, not an in-process
// one.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'

  const mock = require('./setup-postgres-mock.cjs')
  const characterHandler = bundle('api/character.ts').default

  const t = new Tracker('character')

  // --- auth required ---
  mock.reset()
  {
    const res = mockRes()
    await characterHandler({ method: 'GET', headers: {} }, res)
    t.assert(res.statusCode === 401, 'GET without a session is rejected (401)')
  }
  {
    const res = mockRes()
    await characterHandler({ method: 'POST', headers: {}, body: { companionType: 'nuri' } }, res)
    t.assert(res.statusCode === 401, 'POST without a session is rejected (401)')
  }

  // --- create ---
  mock.reset()
  mock.seedUser(1, { email: 'alice@test.com' })

  // getSessionUser needs a real signed cookie, so build one the same way
  // core-regression.test.cjs does.
  const auth = bundle('api/_lib/auth.ts')
  const cookie = cookieHeaderFor(auth, 1, 0, 'alice@test.com')
  const authedReq = (overrides = {}) => ({ headers: { cookie }, ...overrides })

  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'POST', body: { companionType: 'nuri' } }), res)
    t.assert(res.statusCode === 201, 'creating a 누리 character succeeds (201)')
    t.assert(res.body.character?.companion_type === 'nuri', 'response carries companion_type nuri')
    t.assert(res.body.character?.stage === 'child', 'a brand-new character always starts as child (no plan/payment system yet)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'POST', body: { companionType: 'duri' } }), res)
    t.assert(res.statusCode === 201, 'creating a 두리 character for the same user also succeeds (both allowed)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'POST', body: { companionType: 'nuri' } }), res)
    t.assert(res.statusCode === 409, 'creating a second 누리 for the same user is rejected (409, already has one)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'POST', body: { companionType: 'robot' } }), res)
    t.assert(res.statusCode === 400, 'an invalid companionType is rejected (400)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'POST', body: {} }), res)
    t.assert(res.statusCode === 400, 'a missing companionType is rejected (400)')
  }

  // --- list, scoped to the caller ---
  mock.seedUser(2, { email: 'bob@test.com' })
  const bobCookie = cookieHeaderFor(auth, 2, 0, 'bob@test.com')
  {
    const res = mockRes()
    await characterHandler({ headers: { cookie } , method: 'GET' }, res)
    t.assert(res.statusCode === 200, 'GET for alice succeeds (200)')
    t.assert(res.body.characters?.length === 2, "alice's list has both characters she created")
  }
  {
    const res = mockRes()
    await characterHandler({ headers: { cookie: bobCookie }, method: 'GET' }, res)
    t.assert(res.statusCode === 200, 'GET for bob succeeds (200)')
    t.assert(res.body.characters?.length === 0, "bob's list is empty — alice's characters never leak to another user")
  }

  // --- method not allowed ---
  {
    const res = mockRes()
    await characterHandler({ headers: { cookie }, method: 'DELETE' }, res)
    t.assert(res.statusCode === 405, 'an unsupported method is rejected (405)')
  }

  // --- profession: select, change, isolation (PR #43) ---

  // auth required
  {
    const res = mockRes()
    await characterHandler({ method: 'PATCH', headers: {}, body: { companionType: 'nuri', profession: 'accountant' } }, res)
    t.assert(res.statusCode === 401, 'PATCH without a session is rejected (401, 인증되지 않은 API 요청 차단)')
  }

  // 누리 직업 선택 및 저장
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'accountant' } }), res)
    t.assert(res.statusCode === 200, '누리의 직업을 회계사로 선택하면 성공한다 (200)')
    t.assert(res.body.character?.profession === 'accountant', '응답에 선택한 직업(회계사)이 담긴다')
    t.assert(res.body.character?.stage === 'child', '기존 캐릭터 데이터(stage)는 직업 선택으로 바뀌지 않는다')
  }

  // 두리 직업 선택 및 저장 — 두 캐릭터의 동일한 직업 선택도 허용
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'duri', profession: 'accountant' } }), res)
    t.assert(res.statusCode === 200, '두리도 같은 직업(회계사)을 선택할 수 있다 (200)')
    t.assert(res.body.character?.profession === 'accountant', '두리의 직업도 정상적으로 회계사로 저장된다')
  }

  // 두 캐릭터의 서로 다른 직업 저장
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'duri', profession: 'singer' } }), res)
    t.assert(res.statusCode === 200, '두리의 직업을 가수로 바꾸면 성공한다 (200, 직업 변경)')
    t.assert(res.body.character?.profession === 'singer', '두리의 직업이 가수로 바뀐다')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'GET' }), res)
    const nuri = res.body.characters.find((c) => c.companion_type === 'nuri')
    const duri = res.body.characters.find((c) => c.companion_type === 'duri')
    t.assert(nuri?.profession === 'accountant', '누리는 여전히 회계사 — 두리의 변경이 누리에 영향을 주지 않는다')
    t.assert(duri?.profession === 'singer', '두리는 가수 — 두 캐릭터가 서로 다른 직업을 동시에 가질 수 있다')
  }

  // 새로고침 후 직업 유지 (같은 쿠키로 다시 GET — 서버 상태는 그대로 DB에 남아있어야 함)
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'GET' }), res)
    const nuri = res.body.characters.find((c) => c.companion_type === 'nuri')
    t.assert(nuri?.profession === 'accountant', '새로고침(동일 세션으로 재조회)해도 직업이 유지된다')
  }

  // 재로그인 후 직업 유지 (같은 사용자, 새로 서명된 세션 쿠키로 조회)
  {
    const freshLoginCookie = cookieHeaderFor(auth, 1, 0, 'alice@test.com')
    const res = mockRes()
    await characterHandler({ headers: { cookie: freshLoginCookie }, method: 'GET' }, res)
    const nuri = res.body.characters.find((c) => c.companion_type === 'nuri')
    t.assert(nuri?.profession === 'accountant', '재로그인(새 세션 토큰)으로 조회해도 직업이 유지된다')
  }

  // 다른 사용자 캐릭터 수정 차단
  {
    const res = mockRes()
    await characterHandler({ headers: { cookie: bobCookie }, method: 'PATCH', body: { companionType: 'nuri', profession: 'singer' } }, res)
    t.assert(res.statusCode === 404, '다른 사용자(bob)가 alice의 누리 직업을 바꾸려 하면 404로 차단된다(소유권 없음)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'GET' }), res)
    const nuri = res.body.characters.find((c) => c.companion_type === 'nuri')
    t.assert(nuri?.profession === 'accountant', 'bob의 시도 이후에도 alice의 누리 직업은 그대로다(실제로 바뀌지 않았음)')
  }

  // PR #51(직업 선택 제한 해제): 50개 직업 전체가 목표 직업으로 저장될
  // 수 있다 — doctor(시험 콘텐츠는 없지만 50개 카탈로그에는 있는 직업)
  // 를 골라도 더 이상 거부되지 않는다.
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'doctor' } }), res)
    t.assert(res.statusCode === 200, '50개 카탈로그에 있는 직업(doctor)은 이제 저장된다 (200)')
    t.assert(res.body.character?.profession === 'doctor', '응답에 실제로 저장된 직업명이 반영된다')
  }
  // 잘못된 입력 검증 — 카탈로그에 아예 없는 임의 문자열은 여전히 거부된다.
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'astronaut' } }), res)
    t.assert(res.statusCode === 400, '50개 카탈로그에 없는 직업명(astronaut)은 거부된다 (400)')
  }
  {
    const res = mockRes()
    await characterHandler(authedReq({ method: 'PATCH', body: { companionType: 'robot', profession: 'singer' } }), res)
    t.assert(res.statusCode === 400, '잘못된 companionType은 거부된다 (400)')
  }

  // 존재하지 않는 캐릭터
  {
    mock.seedUser(3, { email: 'carol@test.com' })
    const carolCookie = cookieHeaderFor(auth, 3, 0, 'carol@test.com')
    const res = mockRes()
    await characterHandler({ headers: { cookie: carolCookie }, method: 'PATCH', body: { companionType: 'nuri', profession: 'singer' } }, res)
    t.assert(res.statusCode === 404, '아직 캐릭터를 만들지 않은 사용자가 직업을 선택하려 하면 404')
  }

  // --- PR #65: 자유 직업 입력("custom") sentinel 값의 기본 검증 — 실제
  // 가르치기/스스로 공부하기/집중력 통합 흐름은 tests/knowledge.test.cjs
  // 에서 다룬다. 여기서는 PATCH 자체의 입력 검증만 확인한다. ---
  {
    mock.seedUser(10, { email: 'frank@test.com' })
    const frankCookie = cookieHeaderFor(auth, 10, 0, 'frank@test.com')
    const frankReq = (overrides = {}) => ({ headers: { cookie: frankCookie }, ...overrides })
    await characterHandler(frankReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())

    {
      const res = mockRes()
      await characterHandler(frankReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '' } }), res)
      t.assert(res.statusCode === 400, "빈 문자열 customProfessionLabel은 거부된다 (400, profession='custom')")
    }
    {
      const res = mockRes()
      await characterHandler(frankReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '   ' } }), res)
      t.assert(res.statusCode === 400, '공백만 있는 customProfessionLabel도 거부된다 (400)')
    }
    {
      const res = mockRes()
      await characterHandler(frankReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '  수산물 감별사  ' } }), res)
      t.assert(res.statusCode === 200, '앞뒤 공백이 있는 자유 직업명은 trim되어 저장된다 (200)')
      t.assert(res.body.character?.custom_profession_label === '수산물 감별사', '저장된 값은 trim된 결과다')
    }
  }

  // --- 지시서(PR #161 긴급 보완: 프로필 직장·상호·기관명 추가) ---
  {
    mock.seedUser(11, { email: 'helen@test.com' })
    const helenCookie = cookieHeaderFor(auth, 11, 0, 'helen@test.com')
    const helenReq = (overrides = {}) => ({ headers: { cookie: helenCookie }, ...overrides })
    await characterHandler(helenReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())

    {
      const res = mockRes()
      await characterHandler(
        helenReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '복지공무원', workplaceLabel: '삼성동 주민센터' } }),
        res,
      )
      t.assert(res.statusCode === 200, '직장·상호·기관명과 함께 직업을 저장하면 성공한다 (200)')
      t.assert(res.body.character?.workplace_label === '삼성동 주민센터', '응답에 저장된 직장명이 그대로 담긴다')
      t.assert(res.body.character?.custom_profession_label === '복지공무원', '직업명은 직장명과 별도로 저장된다')
    }

    // "처음 쓴 값 유지": workplaceLabel 없이 다시 직업만 바꿔도 기존
    // 직장명을 지우지 않는다(building_name/address와 같은 COALESCE 원칙).
    {
      const res = mockRes()
      await characterHandler(helenReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '주무관' } }), res)
      t.assert(res.statusCode === 200, 'workplaceLabel을 보내지 않아도 직업 변경은 성공한다 (200)')
      t.assert(res.body.character?.workplace_label === '삼성동 주민센터', 'workplaceLabel을 다시 보내지 않으면 기존 직장명이 유지된다')
      t.assert(res.body.character?.custom_profession_label === '주무관', '직업명만 새 값으로 바뀐다')
    }

    {
      const res = mockRes()
      await characterHandler(helenReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '주무관', workplaceLabel: 'x'.repeat(41) } }), res)
      t.assert(res.statusCode === 400, '직장·상호·기관명이 40자를 넘으면 거부된다 (400)')
    }

    {
      const res = mockRes()
      await characterHandler(helenReq({ method: 'PATCH', body: { companionType: 'nuri', profession: 'custom', customProfessionLabel: '주무관', workplaceLabel: 123 } }), res)
      t.assert(res.statusCode === 400, '문자열이 아닌 workplaceLabel은 거부된다 (400)')
    }

    {
      const getRes = mockRes()
      await characterHandler(helenReq({ method: 'GET', query: {} }), getRes)
      const nuri = getRes.body.characters.find((c) => c.companion_type === 'nuri')
      t.assert(nuri.workplace_label === '삼성동 주민센터', '새로고침(재조회) 후에도 직장명이 유지된다')
    }
  }

  // --- 지시서(프로필 주소 기반 2.5D 동네 건물 짓기 시스템 구현, 1단계):
  // 'complete-building' 액션 — 위치 선정→건설 애니메이션을 끝낸 뒤 한 번
  // 호출된다. ---
  {
    mock.seedUser(20, { email: 'grace@test.com' })
    const graceCookie = cookieHeaderFor(auth, 20, 0, 'grace@test.com')
    const graceReq = (overrides = {}) => ({ headers: { cookie: graceCookie }, ...overrides })

    {
      const res = mockRes()
      await characterHandler(graceReq({ method: 'POST', query: { action: 'complete-building' }, body: { companionType: 'nuri', address: '서울시 강남구' } }), res)
      t.assert(res.statusCode === 404, '아직 캐릭터를 만들지 않았으면 404')
    }

    await characterHandler(graceReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())

    {
      const getRes = mockRes()
      await characterHandler(graceReq({ method: 'GET', query: {} }), getRes)
      const nuri = getRes.body.characters.find((c) => c.companion_type === 'nuri')
      t.assert(nuri.building_built_at === null, '건물을 짓기 전에는 building_built_at이 null이다')
      t.assert(nuri.address === null, '건물을 짓기 전에는 address도 null이다')
    }

    {
      const res = mockRes()
      await characterHandler(
        graceReq({ method: 'POST', query: { action: 'complete-building' }, body: { companionType: 'nuri', address: '서울시 강남구 압구정동' } }),
        res,
      )
      t.assert(res.statusCode === 200, '위치 선정→건설을 마치면 complete-building이 성공한다 (200)')
      t.assert(res.body.character?.address === '서울시 강남구 압구정동', '응답에 저장한 주소가 그대로 담긴다')
      t.assert(res.body.character?.building_built_at !== null, '건물이 지어진 시각이 채워진다')
    }

    // 멱등성: 이미 지은 뒤 다시 호출해도(예: 화면 재진입) 기존
    // building_built_at을 덮어쓰지 않는다 — "다시 짓기"가 아니다.
    {
      const first = mockRes()
      await characterHandler(graceReq({ method: 'GET', query: {} }), first)
      const firstBuiltAt = first.body.characters.find((c) => c.companion_type === 'nuri').building_built_at

      const res = mockRes()
      await characterHandler(
        graceReq({ method: 'POST', query: { action: 'complete-building' }, body: { companionType: 'nuri', address: '다른 주소로 바꿔보기' } }),
        res,
      )
      t.assert(res.statusCode === 200, '이미 지은 뒤 다시 호출해도 성공한다 (200, 멱등)')
      t.assert(res.body.character?.building_built_at === firstBuiltAt, '이미 지어진 시각은 덮어쓰지 않는다')
      t.assert(res.body.character?.address === '다른 주소로 바꿔보기', '다만 주소는 매번 갱신할 수 있다(다른 위치 보기 대응)')
    }

    // address를 생략하면(예: 자동 트리거된 기존 캐릭터가 주소 없이
    // 재방문) 기존 주소를 그대로 둔다.
    {
      const res = mockRes()
      await characterHandler(graceReq({ method: 'POST', query: { action: 'complete-building' }, body: { companionType: 'nuri' } }), res)
      t.assert(res.statusCode === 200, 'address를 생략해도 성공한다 (200)')
      t.assert(res.body.character?.address === '다른 주소로 바꿔보기', 'address를 생략하면 기존 값을 그대로 유지한다')
    }

    {
      const res = mockRes()
      await characterHandler(graceReq({ method: 'POST', query: { action: 'complete-building' }, body: { companionType: 'nuri', address: 123 } }), res)
      t.assert(res.statusCode === 400, '문자열이 아닌 address는 거부된다 (400)')
    }
  }

  // --- 지시서(가상 마을 건설 부지 확장): 같은 사용자의 누리·두리가
  // 같은 소형 부지(regionId+plotId)에 동시에 건설하지 못하도록 서버가
  // 검증한다. ---
  {
    mock.seedUser(21, { email: 'iris@test.com' })
    const irisCookie = cookieHeaderFor(auth, 21, 0, 'iris@test.com')
    const irisReq = (overrides = {}) => ({ headers: { cookie: irisCookie }, ...overrides })

    await characterHandler(irisReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())
    await characterHandler(irisReq({ method: 'POST', body: { companionType: 'duri' } }), mockRes())

    {
      const res = mockRes()
      await characterHandler(
        irisReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'nuri', address: '서울시', buildingType: 'office', buildingName: '누리오피스', plotId: 'plot-1-2', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '누리가 plot-1-2에 처음 건설하면 성공한다 (200)')
    }

    {
      const res = mockRes()
      await characterHandler(
        irisReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-1-2', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 409, '두리가 누리와 같은 부지(plot-1-2, seoul)에 건설을 시도하면 거부된다 (409)')
    }

    {
      const res = mockRes()
      await characterHandler(
        irisReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-1-2', regionId: 'busan' },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '같은 plotId라도 regionId(지역)가 다르면 충돌이 아니다 (200)')
    }

    {
      const res = mockRes()
      await characterHandler(
        irisReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'nuri', address: '서울시', plotId: 'plot-1-2', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '이미 자기 건물이 있는 캐릭터가 같은 요청을 다시 보내도 자기 자신과는 충돌하지 않는다 (200, 멱등)')
    }
  }

  // --- 지시서(건물 종류별 크기 차등 적용): 지하철역처럼 소형 부지
  // 여러 칸을 차지하는 건물은, 겹치는 칸이 정확히 같은 plotId가
  // 아니어도 충돌로 처리돼야 한다. ---
  {
    mock.seedUser(22, { email: 'jin@test.com' })
    const jinCookie = cookieHeaderFor(auth, 22, 0, 'jin@test.com')
    const jinReq = (overrides = {}) => ({ headers: { cookie: jinCookie }, ...overrides })

    await characterHandler(jinReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())
    await characterHandler(jinReq({ method: 'POST', body: { companionType: 'duri' } }), mockRes())

    {
      const res = mockRes()
      await characterHandler(
        jinReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'nuri', address: '서울시', buildingType: 'transit', buildingName: '신설동역', plotId: 'plot-2', regionId: 'seoul' },
        }),
        res,
      )
      // transit(지하철역)은 4칸을 차지한다 — plot-2(0번째)부터
      // plot-2-2, plot-2-3, plot-2-4(1~3번째)까지.
      t.assert(res.statusCode === 200, '누리가 지하철역(4칸, transit)을 plot-2에 건설하면 성공한다 (200)')
    }

    {
      const res = mockRes()
      await characterHandler(
        jinReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-2-3', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 409, '두리가 신설동역이 차지한 칸(plot-2-3, 지하철역의 3번째 칸)에 건설을 시도하면 거부된다 — plotId가 정확히 같지 않아도 겹치면 충돌 (409)')
    }

    {
      const res = mockRes()
      await characterHandler(
        jinReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-2-5', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '신설동역이 차지한 4칸(plot-2~plot-2-4) 바로 다음 칸(plot-2-5)은 겹치지 않으므로 건설할 수 있다 (200)')
    }
  }

  // --- 지시서(공공기관 건물 유형 추가): 'public_institution' 유형도
  // 3칸짜리 큰 건물로 서버가 겹침을 검증한다. ---
  {
    mock.seedUser(23, { email: 'kim@test.com' })
    const kimCookie = cookieHeaderFor(auth, 23, 0, 'kim@test.com')
    const kimReq = (overrides = {}) => ({ headers: { cookie: kimCookie }, ...overrides })

    await characterHandler(kimReq({ method: 'POST', body: { companionType: 'nuri' } }), mockRes())
    await characterHandler(kimReq({ method: 'POST', body: { companionType: 'duri' } }), mockRes())

    {
      const res = mockRes()
      await characterHandler(
        kimReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: {
            companionType: 'nuri',
            address: '서울시',
            buildingType: 'public_institution',
            buildingName: '삼성동 주민센터',
            plotId: 'plot-4',
            regionId: 'seoul',
          },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '누리가 공공기관(3칸, public_institution)을 plot-4에 건설하면 성공한다 (200)')
    }

    {
      const res = mockRes()
      await characterHandler(
        kimReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-4-3', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 409, '두리가 삼성동 주민센터가 차지한 칸(plot-4-3, 3번째 칸)에 건설을 시도하면 거부된다 (409)')
    }

    {
      const res = mockRes()
      await characterHandler(
        kimReq({
          method: 'POST',
          query: { action: 'complete-building' },
          body: { companionType: 'duri', address: '서울시', buildingType: 'store', buildingName: '두리상점', plotId: 'plot-4-4', regionId: 'seoul' },
        }),
        res,
      )
      t.assert(res.statusCode === 200, '삼성동 주민센터가 차지한 3칸(plot-4~plot-4-3) 바로 다음 칸(plot-4-4)은 겹치지 않으므로 건설할 수 있다 (200)')
    }
  }

  return t.summary()
}

module.exports = { run }
