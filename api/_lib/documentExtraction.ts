import mammoth from 'mammoth'

// 지시서(문서 분석·PDF 처리 기능 개선 2단계): DOCX는 Gemini의
// generateContent가 inlineData로 직접 읽을 수 있는 형식이 아니므로(이미지·
// PDF·오디오·비디오·text/plain만 지원), 서버에서 먼저 텍스트를 추출해
// 일반 텍스트로 Gemini에 전달한다.
export const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// DOCX(및 모든 최신 Office 포맷)는 내부적으로 ZIP 컨테이너다 — 실제
// 파일 형식은 Content-Type 헤더나 확장자가 아니라 이 매직 바이트로
// 확인한다(클라이언트가 보낸 mimeType은 신뢰할 수 없음: 악의적으로
// 이름만 바꾼 실행 파일 등을 걸러내기 위함).
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
// 비밀번호로 암호화된 .docx는 ZIP이 아니라 OLE 복합 문서(CFB) 형식으로
// 저장되므로 매직 바이트가 다르다 — 이를 구분해 "암호화된 문서"라고
// 명확히 안내할 수 있다.
const OLE_CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

// 긴 문서가 Gemini 토큰 비용·타임아웃을 과도하게 늘리지 않도록 추출
// 텍스트 길이에 상한을 둔다 — 8MB 업로드 상한과 별개로, "읽을 수 있는
// 텍스트"의 양 자체를 제한한다.
const MAX_EXTRACTED_CHARS = 20_000

export class DocumentExtractionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DocumentExtractionError'
  }
}

function startsWith(buffer: Buffer, magic: Buffer): boolean {
  return buffer.length >= magic.length && buffer.subarray(0, magic.length).equals(magic)
}

// 실제로 추출한 텍스트와, 길이 제한으로 잘렸는지 여부를 함께 반환한다 —
// 잘렸다면 Gemini에게 그 사실을 알려 "문서 전체를 다 봤다"고 착각하지
// 않게 한다(지시서: 분석할 수 없는 내용은 추측하지 않는다).
export interface ExtractedDocument {
  text: string
  truncated: boolean
}

export async function extractDocxText(buffer: Buffer): Promise<ExtractedDocument> {
  if (startsWith(buffer, OLE_CFB_MAGIC)) {
    throw new DocumentExtractionError('비밀번호로 보호된 문서는 분석할 수 없어요. 보호를 해제한 뒤 다시 첨부해주세요.')
  }
  if (!startsWith(buffer, ZIP_MAGIC)) {
    throw new DocumentExtractionError('손상되었거나 올바른 Word 문서(.docx) 형식이 아니에요.')
  }

  let result: { value: string }
  try {
    result = await mammoth.extractRawText({ buffer })
  } catch {
    throw new DocumentExtractionError('문서를 열 수 없어요. 손상되었거나 지원하지 않는 형식일 수 있어요.')
  }

  const text = result.value.trim()
  if (!text) {
    throw new DocumentExtractionError('문서에서 읽을 수 있는 텍스트를 찾지 못했어요(이미지로만 이루어진 문서일 수 있어요).')
  }

  const truncated = text.length > MAX_EXTRACTED_CHARS
  return { text: truncated ? text.slice(0, MAX_EXTRACTED_CHARS) : text, truncated }
}

export function buildDocumentContext(fileName: string, doc: ExtractedDocument): string {
  const truncationNote = doc.truncated
    ? '\n(문서가 길어 앞부분 일부만 추출했어요 — 전체 내용을 다 확인한 것은 아니에요.)'
    : ''
  return `[첨부 문서: ${fileName}]${truncationNote}\n${doc.text}`
}
