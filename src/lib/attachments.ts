// Shared with the backend — keep these in sync with:
//  - ALLOWED_ATTACHMENT_MIME_TYPES / MAX_ATTACHMENTS_PER_MESSAGE / MAX_ATTACHMENT_BYTES
//    / MAX_TOTAL_ATTACHMENT_BYTES in api/conversations/[id].ts
//  - the upload-time limit (ALLOWED_CONTENT_TYPES) in api/blob/upload.ts
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
// 지시서(문서 분석·PDF 처리 기능 개선): 이미지·PDF·TXT는 Gemini가
// inlineData로 직접 읽는다. DOCX는 Gemini가 바이너리를 못 읽어 서버
// (api/_lib/documentExtraction.ts)에서 mammoth로 텍스트를 먼저 추출한
// 뒤 전달한다. 엑셀(.xlsx)은 이번 범위에서 제외했다 — npm에 공개된
// XLSX 파싱 패키지들이 전부 이 시점 기준 패치되지 않은 보안 취약점
// (ReDoS·프로토타입 오염, 또는 ZIP 추출 관련 취약점)을 갖고 있어
// 사용자 업로드 파일을 다루는 이 기능에 추가하기에 안전하지 않다고
// 판단했다 — 안전한 방법을 확인한 뒤 별도 PR로 추가할 예정이다.
export const ALLOWED_DOCUMENT_TYPES = ['application/pdf', 'text/plain', DOCX_MIME_TYPE]
export const ALLOWED_ATTACHMENT_TYPES = [...ALLOWED_IMAGE_TYPES, ...ALLOWED_DOCUMENT_TYPES]
export const MAX_FILE_COUNT = 10
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024 // per file
export const MAX_TOTAL_ATTACHMENT_BYTES = 15 * 1024 * 1024 // combined, to stay under Gemini's inline payload cap

// 지시서(PR #206 DOCX 첨부 실패 긴급 수정): Windows Chrome은 OS의 파일
// 형식 연결(레지스트리) 설정에 따라 .docx 같은 파일의 File.type을 빈
// 문자열이나 예상과 다른 값으로 보고하는 경우가 있다 — MIME 타입만
// 믿으면 "허용되지 않는 파일"로 오판해 정상 파일을 거부하게 된다.
// file.type이 비어있거나 못 알아볼 때는 확장자로 한 번 더 판단한다
// (file.type이 이미 허용 목록에 있으면 그 값을 그대로 쓴다 — 확장자
// 추정은 어디까지나 보강책일 뿐, 실제 내용 검증은 서버의 매직 바이트
// 확인(api/_lib/documentExtraction.ts)이 담당한다).
const EXTENSION_TO_MIME_TYPE: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.docx': DOCX_MIME_TYPE,
}

// HTML <input accept> 속성에 쓸 값 — MIME 타입만으로는 일부 Windows
// 환경에서 파일 선택창의 형식 필터가 올바르게 동작하지 않을 수 있어,
// 확장자도 함께 나열한다(두 형식을 모두 받아들이는 게 accept 속성의
// 표준 동작이며, 상호 보완적으로 작동한다).
export const ALLOWED_ATTACHMENT_ACCEPT = [...ALLOWED_ATTACHMENT_TYPES, ...Object.keys(EXTENSION_TO_MIME_TYPE)].join(
  ',',
)

function extensionOf(fileName: string): string | null {
  const i = fileName.lastIndexOf('.')
  if (i === -1) return null
  return fileName.slice(i).toLowerCase()
}

// 신뢰할 수 있는 MIME 타입을 반환한다 — 브라우저가 보고한 file.type이
// 이미 허용 목록에 있으면 그것을 쓰고, 아니면 파일 확장자로 추정한다.
// 둘 다 실패하면 null(허용되지 않는 파일)을 반환한다.
export function resolveAttachmentMimeType(file: { type: string; name: string }): string | null {
  if (ALLOWED_ATTACHMENT_TYPES.includes(file.type)) return file.type
  const ext = extensionOf(file.name)
  if (ext && EXTENSION_TO_MIME_TYPE[ext]) return EXTENSION_TO_MIME_TYPE[ext]
  return null
}
