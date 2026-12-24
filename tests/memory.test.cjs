const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const path = require('node:path')

// Load the actual TypeScript module, substituting only DB/usage dependencies.
// No network or DB credentials needed; Node 22.15+ (CI uses Node 22).
async function run() {
  const originalFetch = global.fetch
  const originalEnv = { ...process.env }
  const calls = []
  let mode = 'normal'
  let consent = true
  let prior = true
  let httpStatus = 200
  let values = Array.from({ length: 768 }, (_, i) => i + 1)
  const requests = []
  const usage = []
  const key = '__nuriMemoryTestDeps'
  global[key] = {
    sql: async (strings, ...params) => {
      const query = strings.join('?').replace(/\s+/g, ' ').trim()
      calls.push({ query, params })
      if (mode === 'db-error') throw new Error('mock DB unavailable')
      if (query.includes('SELECT revision')) return { rows: consent ? [{ revision: 'r1' }] : [] }
      if (query.includes('SELECT n.id')) return { rows: prior ? [{ id: 7 }] : [] }
      if (query.includes('SELECT n.content')) return { rows: [{ content: '관련 기억', distance: 0.25 }, { content: '무관한 기억', distance: 0.8 }] }
      if (query.includes('SELECT to_regclass')) return { rows: [{ table_name: 'nuri_memory_preferences' }] }
      if (query.includes('SELECT enabled')) return { rows: [{ enabled: consent }] }
      if (query.startsWith('INSERT INTO public.nuri_memory_preferences')) consent = params[1]
      return { rows: [] }
    },
    reserveBudget: async (userId, feature, extra) => { usage.push({ reserve: userId, feature, extra }); return { enforced: true, period: 'test' } },
    recordAiUsageEvent: async (event) => { usage.push(event) },
    settleBudget: async () => {},
    perCallReserveUsd: () => 0.01,
    monthlyBudgetUsd: () => null,
  }
  try {
    const source = readFileSync(path.join(__dirname, '../api/_lib/memory.ts'), 'utf8')
    const deps = 'globalThis.' + key
    const js = stripTypeScriptTypes(source)
      .replace("import { sql } from './db'", 'const { sql } = ' + deps)
      .replace(/import \{([^}]+)\} from '\.\/aiUsage'/, 'const {$1} = ' + deps)
    // data: imports use the real code with only I/O mocked.
    const m = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
    process.env.GEMINI_API_KEY = 'mock-key'
    global.fetch = async (url, options) => {
      requests.push({ url, options })
      return { ok: httpStatus === 200, status: httpStatus, json: async () => ({ embedding: { values } }) }
    }
    process.env.NURI_MEMORY_ENABLED = 'false'
    assert.deepEqual(await m.prepareMemory(10, 20, 'hello'), { revision: null, recalled: [] })
    assert.equal(calls.length, 0)
    assert.equal(requests.length, 0)
    process.env.NURI_MEMORY_ENABLED = 'true'
    consent = false
    assert.equal((await m.prepareMemory(10, 20, 'hello')).revision, null)
    assert.equal(requests.length, 0)
    consent = true
    prior = false
    assert.deepEqual(await m.prepareMemory(10, 20, 'hello'), { revision: 'r1', recalled: [] })
    assert.equal(requests.length, 0)
    prior = true
    assert.deepEqual(await m.prepareMemory(10, 20, 'hello'), { revision: 'r1', recalled: ['관련 기억'] })
    const req = requests.at(-1)
    assert.match(req.url, /gemini-embedding-2:embedContent$/)
    assert.equal(req.options.headers['x-goog-api-key'], 'mock-key')
    assert.equal(JSON.parse(req.options.body).outputDimensionality, 768)
    assert.match(JSON.parse(req.options.body).content.parts[0].text, /^task: search result/)
    const retrieval = calls.find(c => c.query.includes('SELECT n.content'))
    assert.match(retrieval.query, /c.user_id = n.user_id/)
    assert.match(retrieval.query, /n.user_id = \?.*p.revision = \?/)
    assert.match(retrieval.query, /c.id <> \?/)
    assert(retrieval.params.includes(10) && retrieval.params.includes(20) && retrieval.params.includes('r1'))
    assert.match(retrieval.query, /n.embedding_model = \?/)
    assert.throws(() => m.vectorLiteral([1, 2]))
    assert.throws(() => m.vectorLiteral(Array(768).fill(NaN)))
    assert.throws(() => m.vectorLiteral(Array(768).fill(0)))
    assert.equal(JSON.parse(m.vectorLiteral(values)).length, 768)
    await m.saveMemorySafely(10, 20, 30, 'r1', 'hello')
    const insert = calls.find(c => c.query.includes('INSERT INTO public.nuri_memories'))
    assert.match(insert.query, /FOR UPDATE/)
    assert.match(insert.query, /c.user_id = \?.*m.role = 'user'/)
    assert.match(insert.query, /ON CONFLICT.*DO NOTHING/)
    assert(insert.params.includes(10) && insert.params.includes(20) && insert.params.includes(30))
    assert.match(JSON.parse(requests.at(-1).options.body).content.parts[0].text, /^title: none/)
    assert(usage.some(u => u.feature === 'memory_embedding' && u.model === 'gemini-embedding-2'))
    httpStatus = 429
    assert.deepEqual((await m.prepareMemory(10, 20, 'hello')).recalled, [])
    httpStatus = 200
    await m.setMemoryPreference(10, false)
    assert(calls.some(c => c.query.startsWith('DELETE FROM public.nuri_memories') && c.params[0] === 10))
    const requestCount = requests.length
    await m.saveMemorySafely(10, 20, 30, 'r1', 'hello')
    assert.equal(requests.length, requestCount)
    mode = 'db-error'
    assert.equal((await m.prepareMemory(10, 20, 'hello')).revision, null)
    const migration = readFileSync(path.join(__dirname, '../db/migrations/20261224_nuri_memory.sql'), 'utf8')
    assert.match(migration, /REFERENCES public.messages\(id\) ON DELETE CASCADE/)
    assert.match(migration, /VECTOR\(768\)/)
    assert.match(migration, /ENABLE ROW LEVEL SECURITY/)
    console.log('memory: embedding contract, scoped retrieval, consent, opt-out, failure fallback and migration assertions passed')
    return true
  } finally {
    global.fetch = originalFetch
    delete global[key]
    for (const k of Object.keys(process.env)) if (!(k in originalEnv)) delete process.env[k]
    Object.assign(process.env, originalEnv)
  }
}
module.exports = { run }
if (require.main === module) run().catch(err => { console.error(err); process.exitCode = 1 })
