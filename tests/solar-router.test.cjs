const assert = require('node:assert/strict')
const { bundle } = require('./bundle.cjs')

async function run() {
  const mock = require('./setup-postgres-mock.cjs')
  mock.reset()
  const oldFetch = global.fetch
  const keys = ['VERCEL_ENV','NURI_SOLAR_PREVIEW_ENABLED','NURI_SOLAR_PREVIEW_USER_IDS','UPSTAGE_API_KEY','GEMINI_API_KEY','AI_MONTHLY_BUDGET_USD','AI_PER_CALL_RESERVE_USD']
  const prior = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  Object.assign(process.env, {
    VERCEL_ENV: 'preview', NURI_SOLAR_PREVIEW_ENABLED: 'true',
    NURI_SOLAR_PREVIEW_USER_IDS: '2', UPSTAGE_API_KEY: 'test-only',
    GEMINI_API_KEY: 'test-only', AI_MONTHLY_BUDGET_USD: '10', AI_PER_CALL_RESERVE_USD: '0.01',
  })
  const { callLLM, estimateSolarCostUsd } = bundle('api/_lib/llmRouter.ts')
  const usage = { userId: 2, feature: 'chat' }
  let calls = [], solarStatus = 200, solarData
  global.fetch = async (url, options) => {
    const isSolar = String(url).includes('api.upstage.ai')
    calls.push({ provider: isSolar ? 'Solar' : 'Gemini', body: JSON.parse(options.body) })
    if (isSolar) return { ok: solarStatus === 200, status: solarStatus, json: async () => solarData ?? ({
      choices: [{ message: { content: 'Solar answer' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }) }
    return { ok: true, status: 200, json: async () => ({
      candidates: [{ content: { parts: [{ text: 'Gemini answer' }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
    }) }
  }
  try {
    assert.equal(estimateSolarCostUsd(1_000_000, 1_000_000), 0.5)
    let result = await callLLM('안녕', [{ role:'ai',text:'이전 답변' }], [], usage)
    assert.equal(result.provider, 'Solar')
    assert.equal(calls[0].body.model, 'solar-mini-4-5')
    assert.equal(calls[0].body.messages[1].role, 'assistant')
    assert.equal(calls[0].body.max_tokens, 2048)
    assert.equal(calls[0].body.stream, false)
    for (const [msg, attachments, context, memory, enabled, account] of [
      ['오늘 날씨', [], undefined, [], false, usage],
      ['인터넷 검색', [], undefined, [], false, usage],
      ['파일 분석', [{mimeType:'image/png',data:'aa'}], undefined, [], false, usage],
      ['문서 분석', [], '문서 내용', [], false, usage],
      ['기억', [], undefined, ['비밀'], false, usage],
      ['기억', [], undefined, [], true, usage],
      ['안녕', [], undefined, [], false, {userId:3,feature:'chat'}],
      ['가'.repeat(25000), [], undefined, [], false, usage],
    ]) {
      calls = []
      result = await callLLM(msg, [], attachments, account, context, memory, enabled)
      assert.equal(result.provider, 'Gemini')
      assert.deepEqual(calls.map(c => c.provider), ['Gemini'])
    }
    calls = []
    process.env.VERCEL_ENV = 'production'
    assert.equal((await callLLM('안녕', [], [], usage)).provider, 'Gemini')
    assert.deepEqual(calls.map(c => c.provider), ['Gemini'])
    process.env.VERCEL_ENV = 'preview'
    calls = []
    solarStatus = 503
    assert.equal((await callLLM('안녕', [], [], usage)).provider, 'Gemini')
    assert.deepEqual(calls.map(c => c.provider), ['Solar','Gemini'])
    calls = []
    solarStatus = 200
    solarData = { choices: [{ finish_reason:'content_filter' }] }
    await assert.rejects(callLLM('안녕', [], [], usage))
    assert.deepEqual(calls.map(c => c.provider), ['Solar'])
    calls = []
    process.env.AI_MONTHLY_BUDGET_USD = '0.001'
    await assert.rejects(callLLM('안녕', [], [], usage), /이번 달/)
    assert.deepEqual(calls, [])
    console.log('Solar preview routing assertions passed')
    return true
  } finally {
    global.fetch = oldFetch
    for (const k of keys) prior[k] === undefined ? delete process.env[k] : process.env[k] = prior[k]
  }
}
module.exports = { run }
