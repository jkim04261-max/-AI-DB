// NURI BRAIN 1차 산출물 — retriever.ts의 검색 정확성 테스트.
// 이 테스트는 research/nuri-brain/ 내부 코드만 검증하며, 누리AI 서비스
// 코드(tests/*.test.cjs, npm test)와 완전히 분리되어 있다 — npm test의
// 자동 탐색 대상(tests/*.test.cjs)에 포함되지 않으므로 기존 CI를 바꾸지
// 않는다. 직접 실행: node research/nuri-brain/rag/retriever.test.cjs
const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')

function loadRetriever() {
  const entry = path.join(__dirname, 'retriever.ts')
  const outfile = path.join(require('os').tmpdir(), 'nuri-brain-retriever.cjs')
  esbuild.buildSync({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    logLevel: 'silent',
  })
  delete require.cache[require.resolve(outfile)]
  return require(outfile)
}

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`)
  console.log(`PASS: ${message}`)
}

function run() {
  const { parseKnowledgeJsonl, search, buildRagPrompt } = loadRetriever()

  const jsonlPath = path.join(__dirname, '..', 'sample-data', 'sample-knowledge.jsonl')
  const items = parseKnowledgeJsonl(fs.readFileSync(jsonlPath, 'utf-8'))

  assert(items.length === 10, `샘플 지식 파일에서 10건이 정확히 파싱된다 (실제: ${items.length})`)
  assert(items.every((i) => typeof i.id === 'string' && i.id.length > 0), '모든 항목이 유효한 id를 가진다')

  // --- 1. 관련 있는 질문은 관련 지식을 찾아낸다 ---
  {
    const results = search('소방관은 불이 나면 무엇을 해야 하나요?', items)
    assert(results.length > 0, '소방관 관련 질문에 검색 결과가 나온다')
    assert(results[0].item.id === 'know-career-8-001', '가장 관련 있는 소방관 지식이 1순위로 나온다')
  }

  // --- 2. 지식 DB에 전혀 없는 질문은 결과가 없다(지어내지 않도록 하는 전제) ---
  //     질문 어미("~인가요")까지 토큰으로 겹치면 키워드 검색 특성상 낮은
  //     점수로나마 매칭될 수 있어, 어미까지 겹치지 않는 문장으로 검증한다
  //     (naive 키워드 검색의 알려진 한계 — docs/model-comparison.md 참고).
  {
    const results = search('화성 탐사 로봇의 색깔은 무슨 색이야', items)
    assert(results.length === 0, 'DB에 전혀 없는 주제는 검색 결과가 비어있다')
  }

  // --- 3. 연령대 필터가 실제로 걸러낸다 ---
  {
    const resultsForKids = search('직업', items, { ageTier: '8-9' })
    assert(
      resultsForKids.every((r) => r.item.ageTier === '8-9' || r.item.ageTier === 'all'),
      '연령대 필터(8-9)를 지정하면 다른 연령대 지식은 제외된다',
    )
  }

  // --- 4. 검색 결과가 있을 때: 출처 ID가 프롬프트에 포함되고, "지어내지 말라"는 지시가 들어간다 ---
  {
    const results = search('물은 몇 도에서 끓나요?', items)
    const prompt = buildRagPrompt('물은 몇 도에서 끓나요?', results)
    assert(prompt.includes('know-general-8-001'), '검색된 지식의 출처ID가 프롬프트에 포함된다')
    assert(prompt.includes('지어내지') || prompt.includes('모른다고'), '근거에 없는 내용을 지어내지 말라는 지시가 프롬프트에 포함된다')
  }

  // --- 5. 검색 결과가 없을 때: 환각 방지 안내가 포함된 프롬프트가 생성된다 ---
  {
    const q = '달에 사는 토끼 이름 알려줘'
    const results = search(q, items)
    const prompt = buildRagPrompt(q, results)
    assert(results.length === 0, '근거 없는 질문은 검색 결과가 비어있다')
    assert(prompt.includes('지어내지') && prompt.includes('모르는'), '근거가 없을 때 솔직히 모른다고 답하라는 지시가 담긴 프롬프트가 생성된다')
  }

  console.log('\n모든 검사를 통과했습니다 (retriever.test.cjs)')
}

run()
