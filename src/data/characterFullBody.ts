import type { CompanionType } from '../context/GrowthContext'
import type { AgeTier } from './characterAge'

import nuriToddler from '../assets/grow/full-body/nuri-toddler.webp'
import nuriTeen from '../assets/grow/full-body/nuri-teen.webp'
import nuriJunior20s from '../assets/grow/full-body/nuri-junior-20s.webp'
import nuriCareer30s from '../assets/grow/full-body/nuri-career-30s.webp'
import nuriVeteran40s from '../assets/grow/full-body/nuri-veteran-40s.webp'
import nuriMaster50s from '../assets/grow/full-body/nuri-master-50s.webp'
import nuriMaster60s from '../assets/grow/full-body/nuri-master-60s.webp'
import duriToddler from '../assets/grow/full-body/duri-toddler.webp'
import duriTeen from '../assets/grow/full-body/duri-teen.webp'
import duriJunior20s from '../assets/grow/full-body/duri-junior-20s.webp'
import duriCareer30s from '../assets/grow/full-body/duri-career-30s.webp'
import duriVeteran40s from '../assets/grow/full-body/duri-veteran-40s.webp'
import duriMaster50s from '../assets/grow/full-body/duri-master-50s.webp'
import duriMaster60s from '../assets/grow/full-body/duri-master-60s.webp'

// 지시서(캐릭터 이미지 파일 없이... 로직 우선 구현 → 연령대별 성장
// 캐릭터 이미지 적용 → 원본 고화질 14장 적용 → 배경 제거): 원장님이
// 제공한 NURI_AI_fullbody_14_PNG 원본(캐릭터당 8세/10대/20대/30대/40대/
// 50대/60대 7장, 총 14장)에서 배경 제거 모델(rembg, birefnet-general)로
// 배경을 완전히 투명하게 걷어낸 전신 컷아웃을 쓴다 — 스테이지 자체
// 배경(기본 로비 일러스트, 마켓에서 산 CSS 배경) 위에 캐릭터 그림의
// 네모난 배경이 겹쳐 보이던 문제(1차 적용분은 원본 배경을 그대로 둔
// 사각 컷이었다)를 없앴다. 레벨·연령 해금 조건·미션 규칙 등 기존
// 로직은 전혀 바꾸지 않았다.
//
// 지시서(50대/60대 독립 티어 분리): AgeTier가 이제 7단계(master_50s와
// master_60s가 독립)이므로, 원본 7장 그림을 ageNumber 분기 없이 티어
// 키로 직접 매핑한다. 레벨·연령 해금 조건·미션 규칙 등 기존 로직은
// 전혀 바꾸지 않았고, 오직 "어떤 그림을 보여줄지"만 달라진다.
export const FULL_BODY_PORTRAIT_SRC: Record<CompanionType, Record<AgeTier, string>> = {
  nuri: {
    toddler: nuriToddler,
    teen: nuriTeen,
    junior_20s: nuriJunior20s,
    career_30s: nuriCareer30s,
    veteran_40s: nuriVeteran40s,
    master_50s: nuriMaster50s,
    master_60s: nuriMaster60s,
  },
  duri: {
    toddler: duriToddler,
    teen: duriTeen,
    junior_20s: duriJunior20s,
    career_30s: duriCareer30s,
    veteran_40s: duriVeteran40s,
    master_50s: duriMaster50s,
    master_60s: duriMaster60s,
  },
}

export function fullBodyPortraitSrc(companion: CompanionType, ageTier: AgeTier): string {
  return FULL_BODY_PORTRAIT_SRC[companion][ageTier]
}
