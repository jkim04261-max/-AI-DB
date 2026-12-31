// 지시서(이미지 업로드 CSP 차단 오류 수정): 실제 Preview에서 Blob
// 업로드가 "connect-src" CSP 위반(https://vercel.com/api/blob/ 차단)
// 으로 실패했다. @vercel/blob/client의 upload()는 클라이언트 토큰을
// 받은 뒤 실제 파일 바이트를 직접 https://vercel.com/api/blob 로
// PUT한다(node_modules/@vercel/blob/dist/chunk-YYMLUMXS.js의
// defaultVercelBlobApiUrl) — 이 요청은 우리 서버를 거치지 않는
// 브라우저→Vercel 직접 통신이라, connect-src에 이 출처가 없으면
// 브라우저가 차단한다. 이 테스트는 vercel.json의 실제 CSP 문자열을
// 읽어 필요한 출처가 전부 허용되고, 동시에 와일드카드(*)나 CSP
// 비활성화로 느슨해지지 않았는지 확인한다.
const fs = require('fs')
const path = require('path')

class Tracker {
  constructor(label) { this.label = label; this.passes = 0; this.failures = [] }
  assert(cond, message) {
    if (cond) this.passes++
    else { this.failures.push(message); console.log(`  FAIL: ${message}`) }
  }
  summary() {
    console.log(`${this.label}: ${this.passes}/${this.passes + this.failures.length} passed`)
    return this.failures.length === 0
  }
}

function run() {
  const t = new Tracker('csp-policy')
  const vercelJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'))
  const headerRoute = vercelJson.routes.find((r) => r.headers && r.headers['Content-Security-Policy'])
  t.assert(Boolean(headerRoute), 'vercel.json에 Content-Security-Policy 헤더를 설정하는 라우트가 있다')

  const csp = headerRoute.headers['Content-Security-Policy']
  const directives = Object.fromEntries(
    csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
      const [name, ...values] = d.split(/\s+/)
      return [name, values]
    }),
  )

  // --- 1. connect-src에 Blob 업로드에 필요한 출처가 모두 있다 ---
  const connectSrc = directives['connect-src'] || []
  t.assert(connectSrc.includes("'self'"), "connect-src에 'self'가 있다(우리 /api/blob/upload 토큰 교환용)")
  t.assert(connectSrc.includes('https://*.public.blob.vercel-storage.com'), 'connect-src에 Blob 공개 저장소 호스트가 있다(업로드 완료 후 조회용)')
  t.assert(connectSrc.includes('https://vercel.com'), 'connect-src에 https://vercel.com이 있다(실제 파일 바이트를 PUT하는 Vercel Blob API 엔드포인트) — 이게 없으면 업로드가 CSP로 차단된다')
  t.assert(connectSrc.includes('https://*.tosspayments.com'), 'connect-src에 토스페이먼츠 결제 API 출처가 그대로 유지된다')

  // --- 2. 와일드카드 전체 허용이나 CSP 무력화가 없다 ---
  t.assert(!connectSrc.includes('*') && !connectSrc.includes('https:'), 'connect-src가 모든 HTTPS 출처를 허용하는 와일드카드로 느슨해지지 않았다')
  t.assert(csp.includes("default-src 'self'"), "default-src 'self'가 유지된다(CSP 비활성화 없음)")
  t.assert(csp.includes("frame-ancestors 'none'"), "frame-ancestors 'none'이 유지된다(클릭재킹 방지 — 기존 보안 정책 유지)")

  // --- 3. 토스페이먼츠 관련 다른 지시어도 그대로 유지된다(회귀 확인) ---
  t.assert((directives['script-src'] || []).includes('https://*.tosspayments.com'), 'script-src의 토스페이먼츠 허용이 유지된다')
  t.assert((directives['frame-src'] || []).includes('https://*.tosspayments.com'), 'frame-src의 토스페이먼츠 허용이 유지된다')

  return t.summary()
}

module.exports = { run: async () => run() }

if (require.main === module) {
  process.exit(run() ? 0 : 1)
}
