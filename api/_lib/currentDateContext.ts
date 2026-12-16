// 지시서(AI 현재 날짜·연도 자동 인식): Gemini(및 앞으로 연결할 GPT·
// Claude·DeepSeek 등 다른 모델)가 자신의 학습 데이터 마감 시점을
// "지금"으로 착각하지 않도록, 매 요청마다 서버가 실제 시계로 계산한
// 한국(Asia/Seoul) 현재 날짜·요일·시각을 시스템 프롬프트에 실어 보낸다.
// 연도·날짜를 코드에 고정으로 적어두지 않는다 — 이 파일 자체에는
// "2024"/"2026" 같은 숫자가 전혀 등장하지 않고, 전부 `new Date()`
// (또는 테스트가 넘기는 기준 시각)에서 매번 다시 계산한다. 서버리스
// 함수의 런타임 시간대가 UTC든 다른 무엇이든 Intl의 Asia/Seoul
// 타임존 계산 결과는 항상 동일하다.
const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토']

export interface KstNow {
  year: number
  month: number // 1-12
  day: number
  weekday: number // 0=일 ... 6=토
  hour: number
  minute: number
}

export function getKstNow(referenceDate: Date = new Date()): KstNow {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
    weekday: 'short',
  }).formatToParts(referenceDate)

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const weekdayShort = get('weekday') // "Mon", "Tue", ...
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

  // Intl은 자정을 "24시"로 돌려줄 때가 있다(hour12:false일 때 0 대신
  // 24) — 그대로 두면 다음 계산에 혼란을 주므로 0으로 정규화한다.
  const hourRaw = Number(get('hour'))

  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: weekdayMap[weekdayShort] ?? 0,
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(get('minute')),
  }
}

// AI 모델(Gemini든 추후 GPT·Claude·DeepSeek든)에 공통으로 넘길 수 있는
// 날짜 안내 — 모델 전용 API 형식과 무관한 순수 텍스트이므로, systemInstruction
// (Gemini) 뿐 아니라 다른 모델의 system/developer 메시지에도 그대로
// 재사용할 수 있다.
export function buildCurrentDateSystemInstruction(referenceDate: Date = new Date()): string {
  const now = getKstNow(referenceDate)
  const weekdayLabel = WEEKDAY_KO[now.weekday]
  const dateLabel = `${now.year}년 ${now.month}월 ${now.day}일 (${weekdayLabel}요일)`
  const timeLabel = `${String(now.hour).padStart(2, '0')}시 ${String(now.minute).padStart(2, '0')}분`

  return [
    `오늘은 한국 표준시(KST) 기준으로 ${dateLabel}, 현재 시각은 ${timeLabel}이에요.`,
    '이 날짜·시각은 서버가 매 요청마다 실제 시계로 계산해 알려준 값이니, 너의 학습 데이터 마감 시점을 "지금"으로 착각하지 말고 이 날짜를 기준으로 연도·날짜·요일 계산을 해.',
    '다만 이 날짜 정보를 안다고 해서 최신 뉴스·행사 결과·가격처럼 실시간으로 바뀌는 정보를 실제로 검색하거나 확인한 것처럼 답하지 마. 그런 질문을 받으면 너에게는 실시간 검색·확인 기능이 없다는 점을 솔직히 밝히고, 확인되지 않은 추측을 사실처럼 말하지 마.',
    '사용자가 대화 중 다른 날짜를 알려주거나 정정하면 그 맥락은 존중해. 다만 사용자가 질문에서 특정 과거·미래 날짜를 명시적으로 지정한 경우에는, 그 날짜 기준의 가정과 지금 실제 현재 날짜를 혼동하지 말고 구분해서 답해.',
  ].join(' ')
}
