// Makes every `require('@vercel/postgres')` anywhere in this process
// resolve to the in-memory mock, without needing a node_modules shim (which
// .gitignore's bare `node_modules` pattern would exclude at any depth) and
// without esbuild inlining a separate copy per bundle (which would give
// each bundled handler its own disconnected state instead of one shared
// in-memory "database"). Must be required before any api/*.ts file is
// bundled+required.
const Module = require('module')
const mock = require('./mock-postgres-impl.cjs')

const VIRTUAL_ID = '\0@vercel/postgres-mock'
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@vercel/postgres') return VIRTUAL_ID
  return originalResolveFilename.call(this, request, ...rest)
}
require.cache[VIRTUAL_ID] = {
  id: VIRTUAL_ID,
  filename: VIRTUAL_ID,
  loaded: true,
  // 지시서(Solar Mini 4.5 Preview 안전성 검증): api/_lib/db.ts가 격리된
  // memory/Solar Preview 풀을 만들 때 쓰는 createPool도 함께 모의해야
  // 한다 — 실제 @vercel/postgres의 createPool(...)이 반환하는 객체의
  // .sql이 기본 sql과 동일한 태그드 템플릿 함수이듯, 이 모의 객체도
  // 같은 인메모리 sql을 그대로 재사용한다(테스트는 "어떤 물리 DB에
  // 붙는지"가 아니라 "쿼리가 실행되는지"만 검증하면 충분함). connect()도
  // 함께 모의한다 — api/_lib/accountDeletion.ts가 트랜잭션을 위해
  // sql.connect()를 쓰는데, isolatedMemoryPreview 경로에서는 이 Pool의
  // connect()로 라우팅되기 때문이다.
  exports: {
    sql: mock.sql,
    createPool: () => ({
      sql: mock.sql,
      connect: async () => ({ sql: mock.sql, release: () => {} }),
    }),
  },
}

module.exports = Object.assign(mock, { VIRTUAL_ID })
