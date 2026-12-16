// 지시서(문서 분석·PDF 처리 기능 개선 2단계: DOCX 분석)의 회귀 테스트.
// api/_lib/documentExtraction.ts의 실제 동작(진짜 .docx 파싱, 매직 바이트
// 검증, 손상/암호화 문서 처리)과 api/conversations/[id].ts 통합(추출된
// 텍스트가 실제로 Gemini 요청에 실리는지, 접근 권한, 중복 과금 없음)을
// 모두 다룬다.
const { bundle } = require('./bundle.cjs')
const { mockRes, cookieHeaderFor, Tracker } = require('./helpers.cjs')
const { buildMinimalDocx } = require('./helpers-docx.cjs')

const TRUSTED_BLOB_HOST = 'https://x.public.blob.vercel-storage.com'

async function run() {
  process.env.AUTH_SECRET = 'test-secret-for-ci-only'
  process.env.GEMINI_API_KEY = 'fake-key-for-ci-only'
  process.env.DAILY_QUESTION_LIMIT_ENABLED = 'false'

  const t = new Tracker('document-extraction')
  const docExtraction = bundle('api/_lib/documentExtraction.ts')

  // --- 1. 단위: 실제로 생성한 .docx에서 문단 텍스트를 정확히 추출한다 ---
  {
    const buffer = await buildMinimalDocx(['첫 번째 문단입니다', '두 번째 문단입니다'])
    const doc = await docExtraction.extractDocxText(buffer)
    t.assert(doc.text.includes('첫 번째 문단입니다'), '첫 번째 문단 텍스트가 추출된다')
    t.assert(doc.text.includes('두 번째 문단입니다'), '두 번째 문단 텍스트도 추출된다')
    t.assert(doc.truncated === false, '짧은 문서는 잘리지 않는다')
  }

  // --- 2. 단위: 매직 바이트 위조 방어 — 실제로는 ZIP이 아닌데
  //     mimeType만 docx인 척하는 파일은 거부한다(클라이언트가 보낸
  //     mimeType·확장자를 신뢰하지 않음) ---
  {
    const fakeBuffer = Buffer.from('이것은 그냥 일반 텍스트일 뿐 docx가 아니에요')
    let threw = false
    try {
      await docExtraction.extractDocxText(fakeBuffer)
    } catch (err) {
      threw = true
      t.assert(err instanceof docExtraction.DocumentExtractionError, '실제 형식이 ZIP이 아니면 DocumentExtractionError를 던진다')
      t.assert(err.message.includes('형식'), '"올바른 형식이 아니다"라는 명확한 안내를 담는다')
    }
    t.assert(threw, 'mimeType을 속인 가짜 docx는 반드시 예외를 던진다')
  }

  // --- 3. 단위: 암호화된(OLE CFB) 문서는 구분해서 안내한다 ---
  {
    const encryptedLikeBuffer = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.alloc(100),
    ])
    let message = null
    try {
      await docExtraction.extractDocxText(encryptedLikeBuffer)
    } catch (err) {
      message = err.message
    }
    t.assert(message?.includes('비밀번호'), '암호화된(OLE) 문서는 일반 손상 문서와 구분해 비밀번호 보호를 안내한다')
  }

  // --- 4. 단위: 손상된 ZIP(매직 바이트는 맞지만 내용이 깨짐)은 명확히 안내한다 ---
  {
    const corruptZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(50, 0xff)])
    let message = null
    try {
      await docExtraction.extractDocxText(corruptZip)
    } catch (err) {
      message = err.message
    }
    t.assert(message?.includes('열 수 없') || message?.includes('손상'), '손상된 ZIP은 "열 수 없다"는 안내로 처리된다')
  }

  // --- 5. 단위: 글자 수 상한을 넘는 문서는 잘라내고 그 사실을 표시한다 ---
  {
    const longParagraph = '가'.repeat(25_000)
    const buffer = await buildMinimalDocx([longParagraph])
    const doc = await docExtraction.extractDocxText(buffer)
    t.assert(doc.truncated === true, '2만자를 넘는 문서는 잘린 것으로 표시된다')
    t.assert(doc.text.length <= 20_000, '추출된 텍스트가 실제로 상한 이하로 잘린다')
    const context = docExtraction.buildDocumentContext('긴문서.docx', doc)
    t.assert(context.includes('일부만 추출'), '잘렸다는 사실이 Gemini에게 전달되는 문맥 문자열에 명시된다(지시서: 추측하지 않고 제한을 안내)')
  }

  // --- 6. 통합: 실제 .docx 첨부가 채팅 요청에서 추출되어 Gemini에게
  //     텍스트로 전달되고(인라인 바이너리 아님), AI가 정상 응답한다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    const docxBuffer = await buildMinimalDocx(['계약 기간은 2026년 12월 16일부터 1년입니다'])

    let capturedBody = null
    global.fetch = async (url, init) => {
      if (typeof url === 'string' && url === `${TRUSTED_BLOB_HOST}/contract.docx`) {
        return { ok: true, arrayBuffer: async () => docxBuffer.buffer.slice(docxBuffer.byteOffset, docxBuffer.byteOffset + docxBuffer.byteLength) }
      }
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        capturedBody = init?.body ? JSON.parse(init.body) : null
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '계약 기간은 1년이에요.' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(20, { tokenVersion: 0 })
    mock.seedConversation(2000, 20)
    const cookie = cookieHeaderFor(auth, 20, 0)
    const res = mockRes()
    await convHandler(
      {
        method: 'POST',
        query: { id: '2000' },
        body: {
          text: '이 계약서 기간이 어떻게 되나요?',
          attachments: [
            {
              url: `${TRUSTED_BLOB_HOST}/contract.docx`,
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              name: 'contract.docx',
            },
          ],
        },
        headers: { cookie, host: 'test.local' },
      },
      res,
    )

    t.assert(res.statusCode === 201 && res.body.aiMessage.error === false, '실제 .docx 첨부로 채팅이 정상 처리된다')
    t.assert(
      capturedBody?.contents?.some((c) => c.parts?.some((p) => typeof p.text === 'string' && p.text.includes('계약 기간은 2026년 12월 16일부터'))),
      'DOCX에서 추출한 실제 텍스트가 Gemini 요청의 텍스트 파트에 그대로 실린다(바이너리 inlineData가 아님)',
    )
    t.assert(
      !capturedBody?.contents?.some((c) => c.parts?.some((p) => p.inlineData)),
      'DOCX는 inlineData로 보내지 않는다(Gemini가 읽지 못하는 형식이므로)',
    )
    t.assert(
      capturedBody?.contents?.some((c) => c.parts?.some((p) => typeof p.text === 'string' && p.text.includes('이 계약서 기간이 어떻게 되나요?'))),
      '사용자가 직접 입력한 질문 텍스트도 그대로 함께 전달된다',
    )
  }

  // --- 7. 통합: 손상된 .docx를 보내면 Gemini를 호출하지 않고(비용 발생
  //     없음) 사용자에게 명확한 오류 메시지를 저장한다 ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default

    let geminiCalled = false
    global.fetch = async (url) => {
      if (typeof url === 'string' && url === `${TRUSTED_BLOB_HOST}/broken.docx`) {
        return { ok: true, arrayBuffer: async () => Buffer.from('이건 docx가 아니에요').buffer }
      }
      if (typeof url === 'string' && url.includes('generativelanguage.googleapis.com')) {
        geminiCalled = true
        return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) }
      }
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(21, { tokenVersion: 0 })
    mock.seedConversation(2100, 21)
    const cookie = cookieHeaderFor(auth, 21, 0)
    const res = mockRes()
    await convHandler(
      {
        method: 'POST',
        query: { id: '2100' },
        body: {
          text: '이 문서 요약해줘',
          attachments: [
            {
              url: `${TRUSTED_BLOB_HOST}/broken.docx`,
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              name: 'broken.docx',
            },
          ],
        },
        headers: { cookie, host: 'test.local' },
      },
      res,
    )

    t.assert(res.statusCode === 201 && res.body.aiMessage.error === true, '손상된 문서는 500이 아니라 안내 메시지가 담긴 응답(201)으로 처리된다')
    t.assert(res.body.aiMessage.text.includes('broken.docx'), '어떤 파일이 문제였는지 파일명을 명시한다')
    t.assert(!geminiCalled, '추출에 실패하면 Gemini API 자체를 호출하지 않는다(비용 발생 없음)')
  }

  // --- 8. 접근 권한: 다른 회원의 대화에는 DOCX를 포함해 어떤 첨부로도
  //     메시지를 보낼 수 없다(기존 소유권 검사가 그대로 적용됨) ---
  {
    const mock = require('./setup-postgres-mock.cjs')
    mock.reset()
    const auth = bundle('api/_lib/auth.ts')
    const convHandler = bundle('api/conversations/[id].ts').default
    global.fetch = async (url) => {
      throw new Error(`unexpected fetch to ${url}`)
    }

    mock.seedUser(22, { tokenVersion: 0 })
    mock.seedUser(23, { tokenVersion: 0 })
    mock.seedConversation(2200, 22) // 22번 회원 소유

    const cookieOfOtherUser = cookieHeaderFor(auth, 23, 0)
    const res = mockRes()
    await convHandler(
      {
        method: 'POST',
        query: { id: '2200' },
        body: {
          text: '다른 사람 대화에 침투 시도',
          attachments: [
            {
              url: `${TRUSTED_BLOB_HOST}/x.docx`,
              mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              name: 'x.docx',
            },
          ],
        },
        headers: { cookie: cookieOfOtherUser, host: 'test.local' },
      },
      res,
    )
    t.assert(res.statusCode === 404, '다른 회원 소유의 대화에는 DOCX 첨부로도 접근할 수 없다(404)')
  }

  return t.summary()
}

module.exports = { run }

if (require.main === module) {
  run().then((ok) => process.exit(ok ? 0 : 1))
}
