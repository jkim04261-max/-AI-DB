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
