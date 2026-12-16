// mammoth는 자체 타입 선언을 제공하지 않고 @types/mammoth도 존재하지
// 않는다 — 이 코드가 실제로 쓰는 부분만 최소한으로 선언한다.
declare module 'mammoth' {
  export function extractRawText(input: { buffer: Buffer }): Promise<{ value: string; messages: unknown[] }>
}
