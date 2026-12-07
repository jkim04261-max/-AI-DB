import { useEffect, useMemo, useRef, useState } from 'react'
import type { CompanionType } from '../../context/GrowthContext'
import type { AgeTier } from '../../data/characterAge'
import type { ProfessionId } from '../../data/characterProfessions'
import { PROFESSION_LABEL } from '../../data/characterProfessions'
import {
  BUILDING_SIZE_TIER,
  BUILDING_TYPES,
  BUILDING_TYPE_ICON,
  BUILDING_TYPE_IMAGE,
  BUILDING_TYPE_LABEL,
  buildingNameFieldLabel,
  suggestedBuildingType,
  type BuildingType,
} from '../../data/buildingTypes'
import { fullBodyPortraitSrc } from '../../data/characterFullBody'
import { walkingPortraitSrc } from '../../data/characterWalking'
import { useImageFallback } from '../../hooks/useImageFallback'
import { sceneForCharacterBackground } from '../../data/buildingInteriors'
import { suggestedBuildingTypeFromKeywords } from '../../data/jobBackgroundCategories'
import type { SceneTheme } from '../../data/growthScenes'
import { DEFAULT_REGION_ID, TOWN_REGIONS, guessRegionIdFromAddress, plotSpanIds, townRegionById } from '../../data/townRegions'

const COMPANION_LABEL: Record<CompanionType, string> = { nuri: '누리', duri: '두리' }
const DEFAULT_ADDRESS = '우리 동네'

type BuildingStep = 'intro' | 'wizard' | 'building' | 'walking' | 'entering'

// 건물 유형별 내부 이미지(PC/모바일 두 해상도) — 건물 입장
// 직전(entering 단계)에만 마운트되므로, 선택된 유형 1장만 실제로
// 네트워크에서 받아온다(지시서 "9장을 한꺼번에 로딩하지 마세요").
//
// 지시서(PR #161 긴급 보완): "건설 완료 화면"도 AI 키우기 메인
// 화면(GrowPage)과 똑같은 sceneForCharacterBackground()로 내부 배경을
// 고른다 — 전엔 이 화면만 buildingType 그대로(buildingInteriorFor)를
// 써서, buildingType이 'other'인 직업(예: 복지공무원)은 직업군 분류를
// 거치지 않고 집 모양 other-interior가 그대로 나왔다. 사용자가 뚜렷한
// 유형(상가·회사 등)을 직접 골랐다면 sceneForCharacterBackground가
// 그 유형을 그대로 존중하므로 동작은 바뀌지 않는다.
function BuildingInteriorImage({ scene, buildingType, alt }: { scene: SceneTheme; buildingType: BuildingType; alt: string }) {
  return (
    <img
      data-testid="town-building-interior-image"
      // data-building-type은 사용자가 고른 건물 유형 그대로(e2e가 이
      // 속성으로 "약국을 지었으면 약국 내부가 뜬다"를 검증) — 실제로
      // 쓰인 배경 이미지(scene)와는 분리한다. buildingType이 'other'일
      // 때 scene이 직업군별 이미지를 쓰더라도 이 값은 그대로 'other'다.
      data-building-type={buildingType}
      src={scene.backgroundImageSrc}
      srcSet={scene.backgroundImageSrcSet}
      sizes={scene.backgroundImageSizes}
      loading="lazy"
      alt={alt}
      className="absolute inset-0 h-full w-full object-cover"
    />
  )
}

// 지시서(전국 17개 지역 2.5D 우리동네 지도): 부지 좌표는 더 이상
// 이 파일에 고정돼 있지 않다 — 지역마다 지도 이미지와 부지 좌표가
// 다르므로 src/data/townRegions.ts의 TOWN_REGIONS에서 선택된 지역의
// plots를 가져와 쓴다(렌더링·클릭 처리 전부 그 배열 길이에 의존하지
// 않으므로 지역/부지가 늘어도 이 컴포넌트는 그대로 동작한다).

// 긴급 수정 지시서 2번: 건물 지붕 위에 상호명 간판을 띄운 실제 건물
// 그래픽. 지도(와이드 화면)와 걷기/입장 화면에서 공통으로 쓴다 —
// 부지 좌표(%)에 bottom-center 기준으로 배치해 건물이 "땅 위에 선"
// 것처럼 보이게 한다.
// 지시서(가상 마을 건설 부지 확장): 지도 1장에 최대 50~60채가 들어가면
// 기존 크기(sm:h-20 w-24)로는 서로 겹친다 — 간판·건물 그림을
// 줄이고, 간판 글자는 더 짧게 잘라 보이되(onClick으로 선택하면
// 전체 이름이 보이도록) 클릭 가능하게 한다(지시서 "건물 선택 시
// 직장·상호·기관명 전체가 표시").
// 지시서(건물 종류별 크기 차등 적용): 모든 건물을 같은 크기로
// 그리지 않는다 — BUILDING_SIZE_TIER(차지하는 소형 부지 칸 수)에
// 비례해 간판·건물 그림 자체를 키운다(기본 1칸 크기 대비 배율).
const TIER_SCALE: Record<number, number> = { 1: 1, 2: 1.35, 3: 1.7, 4: 2.1 }

// 지시서(전국 건물짓기 시스템 — 건물 크기 확대 및 명칭 가독성 개선
// 1번): "기존 대비 약 2.5~3배 확대"를 그대로 수치화한 배율. 2.6배로
// 고정해(요청 범위 중간값) 2.25rem×1.75rem(tier 1 기준)이던 건물
// 그림을 5.85rem×4.55rem으로, 간판 최대 폭(3.5rem)을 9.1rem으로
// 키운다. 소형 부지(SUBPLOT_OFFSETS)는 가로 3%p·세로 2%p 간격이라,
// 인접한 두 칸에 동시에 건물이 들어서면 이 크기에서도 그림이 서로
// 살짝 겹칠 수 있다 — 완벽한 충돌 회피(레이아웃 엔진 추가)는 "건물
// 크기·가독성 개선"이라는 이번 작업 범위를 넘으므로, 겹칠 때는
// 기존 2.5D 게임들처럼 그림자(drop-shadow)로 앞뒤 구분이 되는 선에서
// 둔다(최종 보고서에 투명하게 남긴다). 전국 17개 지역이 전부 이
// 하나의 공통 컴포넌트(BuildingMarker)를 그대로 쓰므로, 지역별로
// 따로 손대지 않아도 어디서나 동일하게 확대된다.
const BUILDING_SIZE_MULTIPLIER = 2.6

function BuildingMarker({
  left,
  top,
  buildingType,
  buildingName,
  tier = 1,
  dimmed,
  sparkle,
  onSelect,
}: {
  left: number
  top: number
  buildingType: BuildingType
  buildingName: string
  tier?: number
  dimmed?: boolean
  // 지시서(4번 "건설 완료 및 이동 연출"): 건설 완료 직후 ~2초 동안
  // 건물 주변에 황금빛 반짝임을 보여준다 — 'walking' 단계 진입과
  // 동시에 부모가 true로 켜고 2초 뒤 스스로 꺼서 이 prop을 내린다.
  sparkle?: boolean
  onSelect?: () => void
}) {
  const Tag = onSelect ? 'button' : 'div'
  const scale = TIER_SCALE[tier] ?? 1
  const imgWidthRem = 2.25 * BUILDING_SIZE_MULTIPLIER * scale
  const imgHeightRem = 1.75 * BUILDING_SIZE_MULTIPLIER * scale
  const signMaxWidthRem = 3.5 * BUILDING_SIZE_MULTIPLIER * scale
  return (
    <Tag
      type={onSelect ? 'button' : undefined}
      data-testid="town-building-placed"
      data-plot-building-type={buildingType}
      data-building-tier={tier}
      onClick={onSelect}
      // 지시서(2번 "실제 기관의 공식 인증이나 소속을 의미하지 않는
      // 가상 건물임을 명확하게 구분"): 상호명 자체는 사용자 입력
      // 그대로 보여주되, 말풍선(title)에는 누리AI 안의 가상 시설임을
      // 덧붙인다.
      title={`${buildingName} — 누리AI 안의 가상 건물이에요(실제 기관 인증·소속과 무관).`}
      className={`absolute flex -translate-x-1/2 -translate-y-full flex-col items-center ${onSelect ? 'cursor-pointer' : 'pointer-events-none'} ${dimmed ? 'opacity-80' : ''}`}
      style={{ left: `${left}%`, top: `${top}%` }}
    >
      {/* 지시서(2번 "말줄임표로 명칭을 강제로 생략하지 마세요"): truncate
          대신 자동 줄바꿈 — 긴 이름은 2줄 이상으로 자연스럽게 늘어난다.
          PC(sm 이상) 16px, 모바일 14px(요청 범위 13~15px 안). */}
      <div
        data-testid="town-building-placed-sign"
        style={{ maxWidth: `${signMaxWidthRem}rem` }}
        className="mb-1 whitespace-normal break-words rounded-lg border-2 border-yellow-400 bg-gradient-to-b from-amber-50 to-amber-100 px-2 py-1 text-center text-[14px] font-extrabold leading-tight text-amber-950 shadow-md sm:text-[16px]"
      >
        {buildingName}
      </div>
      <div className="relative">
        {sparkle && (
          <div
            data-testid="town-building-sparkle"
            aria-hidden
            className="motion-safe:animate-[grow-evolution-glow_2s_ease-out] pointer-events-none absolute left-1/2 top-1/2 h-[180%] w-[180%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(252,211,77,0.8)_0%,rgba(252,211,77,0.3)_45%,transparent_75%)] blur-md"
          />
        )}
        <img
          src={BUILDING_TYPE_IMAGE[buildingType]}
          alt={`${buildingName} 건물(가상 건물 이미지)`}
          style={{ width: `${imgWidthRem}rem`, height: `${imgHeightRem}rem` }}
          className="relative object-contain drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]"
        />
      </div>
    </Tag>
  )
}

export default function TownBuildingScreen({
  companionType,
  address,
  onComplete,
  submitting,
  error,
  profession,
  customProfessionLabel,
  workplaceLabel,
  ageTier,
  occupiedPlots = [],
  initialRegionId = null,
}: {
  companionType: CompanionType
  address: string
  onComplete: (building: { buildingType: BuildingType; buildingName: string; plotId: string; regionId: string }) => void
  submitting: boolean
  error: string | null
  profession: ProfessionId | null
  customProfessionLabel: string | null
  // 지시서(프로필 직장·상호·기관명 추가): 등록돼 있으면 건물 이름
  // 초안에서 직업명보다 우선한다 — "삼성동 주민센터"처럼 실제
  // 일터 이름이 있는데 직업명("복지공무원")을 간판에 쓰면 안 된다.
  workplaceLabel: string | null
  ageTier: AgeTier
  occupiedPlots?: { regionId: string | null; plotId: string; buildingType: BuildingType; buildingName: string }[]
  // 이 캐릭터가 이미 건물을 지었다면 그 지역(building_region_id)을,
  // 아니면 프로필 주소에서 추정한 지역을 받는다 — null이면 기본
  // 지역(서울)에서 시작하되 사용자가 "지역 변경"으로 자유롭게
  // 둘러볼 수 있다(지시서 "지도 열람 지역과 실제 건물이 등록된
  // 지역은 구분한다").
  initialRegionId?: string | null
}) {
  const [step, setStep] = useState<BuildingStep>('intro')
  const [progress, setProgress] = useState(0)
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null)
  // 지시서(가상 마을 건설 부지 확장): 지도 위 간판 글자는 좁은
  // 자리 때문에 줄여 보이지만(BuildingMarker), 클릭하면 이 패널에
  // 직장·상호·기관명 전체를 보여준다.
  const [selectedOccupiedName, setSelectedOccupiedName] = useState<string | null>(null)
  const [buildingType, setBuildingType] = useState<BuildingType | null>(null)
  const [viewedRegionId, setViewedRegionId] = useState<string>(
    initialRegionId ?? guessRegionIdFromAddress(address) ?? DEFAULT_REGION_ID,
  )
  const [regionPickerOpen, setRegionPickerOpen] = useState(false)
  const viewedRegion = townRegionById(viewedRegionId) ?? TOWN_REGIONS[0]

  // 지역을 바꾸면 이전 지역에서 고른 부지 선택은 버린다 — regionId +
  // plotId 조합이 곧 부지 식별자라, 다른 지도로 넘어가면서 선택을
  // 들고 가면 "다른 지역 plot-3"을 고른 것처럼 보이는 혼선이 생긴다
  // (지시서 6번: 지역 변경 시 건물이 다른 지역에 나타나지 않도록).
  const handleChangeViewedRegion = (regionId: string) => {
    setViewedRegionId(regionId)
    setSelectedPlotId(null)
    setRegionPickerOpen(false)
  }
  // 지시서 2번: 프로필에 기존 직장명/상호명이 등록되어 있다면 자동
  // 입력 — 이 캐릭터는 직업명(custom_profession_label 또는
  // PROFESSION_LABEL)만 저장돼 있고 "상호명" 자체를 담는 별도 필드가
  // 없어서(기존 DB 구조), 직업명을 출발점으로 자동 채워주고 사용자가
  // 자유롭게 고쳐 쓰게 한다 — 완전한 자동완성이 아니라 "초안 채우기".
  const [buildingName, setBuildingName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [mapZoom, setMapZoom] = useState(1)
  const [skipWalking, setSkipWalking] = useState(false)

  const displayAddress = address.trim().length > 0 ? address.trim() : DEFAULT_ADDRESS
  const label = COMPANION_LABEL[companionType]
  const professionLabel = profession === 'custom' ? (customProfessionLabel ?? '') : profession ? PROFESSION_LABEL[profession] : ''
  // 지시서(PR #161 긴급 보완): 직장·상호·기관명이 등록돼 있으면 건물
  // 이름 초안에서 직업명보다 우선한다 — "삼성동 주민센터 복지공무원"
  // 처럼 직업명까지 붙여 보여주던 오류를 고친다("삼성동 주민센터"만).
  const nameDraftSource = workplaceLabel || professionLabel
  const nameFieldLabel = buildingType ? buildingNameFieldLabel(buildingType) : '건물 이름'

  // 유형을 아직 고르지 않았으면 추천 유형을 1회 기본 선택 — 직장·
  // 상호·기관명이나 자유 입력 직업명에 구체적인 키워드(예: "한국전력
  // 공사", "지하철")가 있으면 그걸 우선하고, 없으면 기존처럼 등록
  // 직업 카테고리로 추천한다. 어느 쪽이든 사용자가 직접 바꿀 수 있다.
  useEffect(() => {
    if (buildingType !== null) return
    setBuildingType(suggestedBuildingTypeFromKeywords(customProfessionLabel, workplaceLabel) ?? suggestedBuildingType(profession))
    // eslint 규칙(react-hooks/exhaustive-deps)과 달리, 이 효과는 "최초
    // 1회만 추천값을 채운다"는 의도라 buildingType을 의존성에 넣지
    // 않는다(넣으면 사용자가 직접 바꾼 값을 다시 덮어쓰게 된다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profession])

  // nameDraftSource(직장명 우선, 없으면 직업명)가 뒤늦게 로드되거나
  // buildingType이 바뀌면, 사용자가 아직 직접 고치지 않은 한(nameTouched)
  // 계속 최신 초안으로 다시 채운다.
  useEffect(() => {
    if (nameTouched) return
    if (nameDraftSource) setBuildingName(nameDraftSource.replace(/\(.*\)$/, '').trim())
  }, [nameDraftSource, nameTouched])

  const { src: walkingSrc, onError: handleWalkingError } = useImageFallback(
    walkingPortraitSrc(companionType, ageTier),
    fullBodyPortraitSrc(companionType, ageTier),
  )

  const selectedPlot = useMemo(() => viewedRegion.plots.find((p) => p.id === selectedPlotId) ?? null, [viewedRegion, selectedPlotId])

  // 지시서(건물 종류별 크기 차등 적용): 이 지역에서 이미 지어진 건물이
  // 차지하는 칸 전부(앵커 1칸이 아니라 건물 유형별 크기만큼)를
  // 모아, 빈 부지 목록에서 제외하고 중복 건설을 막는다.
  const occupiedSpanIds = useMemo(() => {
    const ids = new Set<string>()
    for (const p of occupiedPlots) {
      if ((p.regionId ?? DEFAULT_REGION_ID) !== viewedRegionId) continue
      for (const id of plotSpanIds(viewedRegion, p.plotId, BUILDING_SIZE_TIER[p.buildingType])) ids.add(id)
    }
    return ids
  }, [occupiedPlots, viewedRegion, viewedRegionId])

  // 지금 고른 건물 유형이라면 선택한 부지부터 몇 칸을 차지할지 미리
  // 계산해, 그중 하나라도 이미 다른 건물이 차지한 칸이면 건설을 막는다
  // (서버도 같은 규칙으로 한 번 더 검증한다 — api/character.ts 참고).
  const prospectiveSpanIds = useMemo(
    () => (selectedPlot && buildingType ? plotSpanIds(viewedRegion, selectedPlot.id, BUILDING_SIZE_TIER[buildingType]) : []),
    [selectedPlot, buildingType, viewedRegion],
  )
  const spanConflict = prospectiveSpanIds.some((id) => occupiedSpanIds.has(id))
  const canBuild = selectedPlot !== null && buildingType !== null && buildingName.trim().length > 0 && !spanConflict

  // 지시서(PR #161 긴급 보완): "건설 완료 화면"도 AI 키우기 메인 화면과
  // 동일한 sceneForCharacterBackground() 결과를 쓴다(통일) — buildingName은
  // 아직 사용자가 쓰고 있는 입력값(건물명도 키워드 단서로 쓰이므로)을 반영.
  const enteringScene = useMemo(
    () =>
      buildingType
        ? sceneForCharacterBackground({ buildingType, profession, customProfessionLabel, buildingName, workplaceLabel })
        : null,
    [buildingType, profession, customProfessionLabel, buildingName, workplaceLabel],
  )

  // 'building' 단계에 들어서면 0→100%까지 자동으로 차오른다 — 약
  // 2.5초(150ms * 약 17회) 동안 건물이 완성되는 연출(지시서 2번).
  useEffect(() => {
    if (step !== 'building') return
    setProgress(0)
    const interval = setInterval(() => {
      setProgress((prev) => {
        const next = Math.min(prev + 6, 100)
        if (next >= 100) {
          clearInterval(interval)
          setTimeout(() => setStep('walking'), 300)
        }
        return next
      })
    }, 150)
    return () => clearInterval(interval)
  }, [step])

  // 지시서(건물 크기 확대 및 명칭 가독성 개선 4번 "건설 완료 시 건물
  // 주변에 약 2초간 황금빛 반짝임 효과"): 건설이 막 끝난 그 순간(=
  // 'walking' 단계 진입) 딱 한 번만 2초짜리 타이머를 건다. 이 타이머는
  // justBuiltTimerStartedRef로 "이미 시작했는지"만 추적하고, 끝날 때만
  // setJustBuilt(false)를 부른다 — 'skip walking'으로 곧장 'entering'
  // 까지 건너뛰어 step이 바로 바뀌어도, 이 effect의 cleanup이 그 2초
  // 타이머 자체를 지우지 않으므로(언마운트 때만 지운다) 반짝임이
  // 예정대로 2초 뒤 꺼진다(이전 구현은 `if (step !== 'walking') return`
  // 가드가 딸린 effect의 cleanup이 step 변경 때마다 타이머를 지워버려,
  // skipWalking 시 반짝임이 영원히 꺼지지 않는 버그가 있었다).
  const [justBuilt, setJustBuilt] = useState(false)
  const justBuiltTimerStartedRef = useRef(false)
  const justBuiltTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (step !== 'walking' || justBuiltTimerStartedRef.current) return
    justBuiltTimerStartedRef.current = true
    setJustBuilt(true)
    justBuiltTimeoutRef.current = setTimeout(() => setJustBuilt(false), 2000)
  }, [step])
  useEffect(() => {
    if (step === 'wizard') justBuiltTimerStartedRef.current = false
  }, [step])
  // 언마운트 시에만 정리한다(step 변경으로는 지우지 않는다 — 바로 위
  // 설명 참고).
  useEffect(() => () => {
    if (justBuiltTimeoutRef.current) clearTimeout(justBuiltTimeoutRef.current)
  }, [])

  // 'walking' 단계 — 캐릭터가 동네 도로를 따라 선택한 부지까지 실제로
  // 이동한다(지시서 3번: "화면 중앙에서 제자리로 움직이거나 버튼 클릭
  // 즉시 전환되는 방식은 완료로 인정하지 않는다").
  //
  // 지시서(누리·두리 걷기 애니메이션 구현): 부지가 50~60개로 늘어난
  // 뒤에는(fix/town-plot-expansion) 출발점에서 목적지까지 대각선
  // 직선으로 걸으면 중간에 다른 건물들을 그대로 관통하는 것처럼
  // 보인다. 3D 엔진이나 실제 충돌 판정 없이도 "건물을 뚫고 지나가지
  // 않는 것처럼" 보이게 하는 가장 단순한 방법은, 모든 부지보다 아래
  // 쪽에 있는 가상의 "도로"(ROAD_TOP)를 하나 두고 2단계로 걷는 것이다:
  // 1단계(road) — 도로를 따라 좌우로 걸어 목적지와 같은 가로 위치까지
  // 간다. 2단계(approach) — 그 자리에서 도로를 벗어나 목적지 부지까지
  // 수직으로 다가간다. 두 구간 다 부지들이 모여 있는 영역을 가로지르지
  // 않으므로, 완벽한 경로탐색은 아니지만 건물을 관통하지 않는다.
  const WALK_START_LEFT = 6
  const ROAD_TOP = 92
  // 지시서(누리·두리 실제 걷기 및 건물 입장 구현): "이동 시간은
  // 거리별 약 5~10초를 권장" — 기존 2.4초는 너무 짧아 걷는 느낌이
  // 거의 안 났다. 6초로 늘리고, 반복 이용자를 위해 건너뛰기 버튼은
  // 그대로 둔다.
  const WALK_DURATION_MS = 6000
  // 처음 한 프레임은 출발 지점에 transition 없이 그대로 멈춰 있다가
  // (CSS transition은 "값이 실제로 바뀔 때"만 재생되므로, 마운트
  // 직후 바로 목적지 값으로 렌더링하면 아예 애니메이션 없이 순간
  // 이동해 버린다) 이 지연 이후에야 목적지로 값을 바꿔 1단계(road)
  // 이동을 재생한다.
  const WALK_START_DELAY_MS = 60
  const WALK_ROAD_MS = Math.round(WALK_DURATION_MS * 0.6)
  const WALK_APPROACH_MS = WALK_DURATION_MS - WALK_ROAD_MS
  const [walkPhase, setWalkPhase] = useState<'start' | 'road' | 'approach'>('start')
  const walkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (step !== 'walking' || skipWalking) return
    setWalkPhase('start')
    walkTimeoutRef.current = setTimeout(() => {
      setWalkPhase('road')
      walkTimeoutRef.current = setTimeout(() => {
        setWalkPhase('approach')
        walkTimeoutRef.current = setTimeout(() => setStep('entering'), WALK_APPROACH_MS)
      }, WALK_ROAD_MS)
    }, WALK_START_DELAY_MS)
    return () => {
      if (walkTimeoutRef.current) clearTimeout(walkTimeoutRef.current)
    }
  }, [step, skipWalking])
  useEffect(() => {
    if (step === 'walking' && skipWalking) setStep('entering')
  }, [step, skipWalking])

  // 'entering' 단계 — 지시서 4번: 작은 사진 두 장을 세로로 쌓지 않고,
  // "건물 외부 전체 화면 → 캐릭터 입장 → 건물 내부 전체 화면" 순서로
  // 하나씩 전체 화면 전환한다. DB 저장 성공(onComplete)까지는 내부
  // 화면에서 기다린다.
  const EXTERIOR_HOLD_MS = 900
  const DOOR_ANIMATION_MS = 700
  const [enteringPhase, setEnteringPhase] = useState<'exterior' | 'door' | 'interior'>('exterior')
  const enterTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (step !== 'entering') return
    setEnteringPhase('exterior')
    enterTimeoutRef.current = setTimeout(() => {
      setEnteringPhase('door')
      enterTimeoutRef.current = setTimeout(() => setEnteringPhase('interior'), DOOR_ANIMATION_MS)
    }, EXTERIOR_HOLD_MS)
    return () => {
      if (enterTimeoutRef.current) clearTimeout(enterTimeoutRef.current)
    }
  }, [step])

  const handleEnterConfirm = () => {
    if (!selectedPlot || !buildingType) return
    onComplete({ buildingType, buildingName: buildingName.trim() || nameFieldLabel, plotId: selectedPlot.id, regionId: viewedRegionId })
  }

  const walkTargetLeft = selectedPlot ? selectedPlot.left : 50
  const walkTargetTop = selectedPlot ? selectedPlot.top : 70
  // 이동 방향에 따라 캐릭터가 좌우로 자연스럽게 반전된다(지시서) —
  // 1단계(road)에서 걷는 가로 방향을 기준으로 정하고, 2단계(approach,
  // 수직 이동)에서는 그 방향을 그대로 유지한다.
  const walkFacingRight = walkTargetLeft >= WALK_START_LEFT

  return (
    <div
      data-testid="town-building-screen"
      role="dialog"
      aria-modal="true"
      aria-label="동네 건물 짓기"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950 px-2 py-3 sm:px-4 sm:py-4"
    >
      <div className="absolute inset-0 bg-gradient-to-b from-sky-400/20 via-emerald-900/30 to-slate-950" />

      {step === 'intro' && (
        <div className="relative z-10 flex w-full max-w-md flex-col gap-4 rounded-3xl border-2 border-emerald-400/40 bg-slate-900/90 p-5 shadow-[0_8px_40px_rgba(16,185,129,0.25)] backdrop-blur-xl">
          <div
            data-testid="town-building-address-chip"
            className="flex items-center gap-1.5 self-center rounded-full border border-emerald-300/40 bg-slate-800/80 px-3 py-1 text-xs font-semibold text-emerald-200"
          >
            📍 {displayAddress}
            <span className="text-emerald-300/60">· 가상 마을</span>
          </div>
          <div className="flex flex-col items-center gap-3 text-center">
            <p className="text-2xl">🏙️</p>
            <h1 className="text-lg font-bold text-emerald-100">{label}AI 키우기 시작</h1>
            <p className="text-sm text-emerald-200/80">어느 곳에 건물을 짓겠습니까?</p>
            <p className="text-xs text-emerald-200/60">지도를 보고 원하는 위치의 부지를 선택하세요.</p>
            <button
              type="button"
              data-testid="town-building-pick-location-button"
              onClick={() => setStep('wizard')}
              className="mt-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-[0_0_12px_rgba(16,185,129,0.4)] hover:from-emerald-400 hover:to-teal-500"
            >
              📍 위치 선정
            </button>
          </div>
        </div>
      )}

      {step === 'wizard' && (
        // 지시서 1번: PC 기준 화면 가로의 90~95%를 쓰는 지도+사이드바
        // 레이아웃 — 참고 이미지("우리동네 마을 만들기" UI)의 구성(좌측
        // 지도, 우측 1·2·3단계 위자드, 상단 제목/카운터)을 실제 작동
        // 하는 UI로 재현한다. 배경은 그 참고 이미지에서 UI(제목바·
        // 사이드바)만 잘라낸 순수 지도 원본(town-map-2.5d.webp)이다.
        <div className="relative z-10 flex h-[94vh] w-[94vw] max-w-[1800px] flex-col gap-2 overflow-hidden rounded-2xl border border-emerald-300/30 bg-slate-900 shadow-2xl">
          <div className="flex items-center justify-between gap-2 border-b border-emerald-300/20 bg-slate-950/80 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xl">🏠</span>
              <div>
                <p className="text-sm font-extrabold text-emerald-100 sm:text-base">우리동네 마을 만들기</p>
                <p className="hidden text-xs text-emerald-200/70 sm:block">빈 부지에 건물을 짓고, 우리 마을을 채워보세요!</p>
              </div>
            </div>
            <div
              data-testid="town-building-address-chip"
              className="hidden items-center gap-1.5 rounded-full border border-emerald-300/40 bg-slate-800/80 px-3 py-1 text-xs font-semibold text-emerald-200 md:flex"
            >
              📍 {displayAddress}
              <span className="text-emerald-300/60">· 가상 마을</span>
            </div>
            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                data-testid="town-building-region-button"
                onClick={() => setRegionPickerOpen((open) => !open)}
                className="flex items-center gap-1.5 rounded-full border border-emerald-300/30 bg-slate-800/70 px-3 py-1 text-xs font-bold text-emerald-100 hover:border-emerald-300/60"
              >
                🗺️ {viewedRegion.label}
                <span className="text-emerald-300/70">지역 변경 ▾</span>
              </button>
              {regionPickerOpen && (
                <div
                  data-testid="town-building-region-list"
                  role="listbox"
                  className="absolute right-0 top-full z-20 mt-1 grid max-h-72 w-48 grid-cols-1 gap-0.5 overflow-y-auto rounded-xl border border-emerald-300/30 bg-slate-900 p-1.5 shadow-2xl"
                >
                  {TOWN_REGIONS.map((region) => (
                    <button
                      key={region.id}
                      type="button"
                      data-testid={`town-building-region-option-${region.id}`}
                      onClick={() => handleChangeViewedRegion(region.id)}
                      className={`rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold ${
                        region.id === viewedRegionId ? 'bg-emerald-500/30 text-emerald-100' : 'text-emerald-200/80 hover:bg-slate-800'
                      }`}
                    >
                      {region.label}
                      {initialRegionId && region.id === initialRegionId ? ' · 건물 등록 지역' : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2 p-2 md:flex-row md:gap-3 md:p-3">
            {/* 지시서 1번: 모바일에서 터치로 지도를 좌우·상하 이동(pan)할
                수 있어야 하는데, 확대·축소(+/−) 버튼까지 스크롤되는
                내용물 안에 두면 패닝 중에 버튼이 같이 밀려 사라진다 —
                그래서 버튼은 스크롤되지 않는 바깥 래퍼(이 div, overflow-
                hidden으로 모서리도 정확히 잘린다)에 고정하고, 실제로
                팬·줌이 되는 내용물만 안쪽 overflow-auto 레이어에 둔다. */}
            <div
              data-testid="town-building-map"
              className="relative min-h-[45vh] flex-1 overflow-hidden rounded-xl border border-emerald-300/20 bg-slate-950"
            >
              <div className="h-full w-full touch-pan-x touch-pan-y overflow-auto">
                <div className="relative h-full min-h-full w-full origin-top-left" style={{ transform: `scale(${mapZoom})`, minWidth: '100%' }}>
                  <img
                    src={viewedRegion.mapSrc}
                    alt={`${viewedRegion.label} 2.5D 지도`}
                    loading="lazy"
                    className="block h-full w-full object-cover"
                  />

                  {viewedRegion.plots.map((plot) => {
                    // 지역 개념이 생기기 전에 지은 기존 건물은
                    // regionId가 null이다 — 그 시절 지도가 지금의
                    // 서울 지도이므로 서울로 간주한다(?? DEFAULT_REGION_ID).
                    const occupied = occupiedPlots.find((p) => (p.regionId ?? DEFAULT_REGION_ID) === viewedRegionId && p.plotId === plot.id)
                    // 다른 캐릭터가 이미 지은 부지는 빈 부지 핀 대신
                    // 실제 건물 그래픽을 보여주고, 클릭(재건설)을 막는다
                    // (지시서 "이미 건설된 부지에는 중복 건설되지 않도록").
                    // 이 앵커(건물을 지을 때 고른 바로 그 부지)에서만
                    // 마커를 그린다 — 나머지 차지한 칸은 occupiedSpanIds가
                    // 아래에서 빈 부지 목록에서 걸러낸다.
                    if (occupied) {
                      return (
                        <BuildingMarker
                          key={plot.id}
                          left={plot.left}
                          top={plot.top}
                          buildingType={occupied.buildingType}
                          buildingName={occupied.buildingName}
                          tier={BUILDING_SIZE_TIER[occupied.buildingType]}
                          onSelect={() => {
                            setSelectedPlotId(null)
                            setSelectedOccupiedName(occupied.buildingName)
                          }}
                        />
                      )
                    }
                    // 다른 건물이 차지한 칸(앵커가 아닌 나머지 칸)은 빈
                    // 부지 버튼 자체를 렌더링하지 않는다 — 큰 건물이
                    // 이웃 부지를 통합한 자리라는 뜻.
                    if (occupiedSpanIds.has(plot.id)) return null
                    const isSelected = plot.id === selectedPlotId
                    // 지금 고른 건물 유형이 이 부지에서 시작한다면 몇 칸을
                    // 차지할지 미리 보여준다(선택 중인 칸은 전부 노란
                    // 테두리로 강조).
                    const isInProspectiveSpan = isSelected ? false : prospectiveSpanIds.includes(plot.id) && selectedPlot !== null
                    return (
                      <button
                        key={plot.id}
                        type="button"
                        data-testid="town-building-plot"
                        data-plot-id={plot.id}
                        data-selected={isSelected}
                        onClick={() => {
                          setSelectedOccupiedName(null)
                          setSelectedPlotId(plot.id)
                        }}
                        aria-label={`빈 부지 ${plot.label}${isSelected ? ' (선택됨)' : ''}`}
                        // 지시서(가상 마을 건설 부지 확장): 지도 1장에 최대
                        // 50~60개 소형 부지가 들어가면서, 기존 원 크기(h-10/
                        // h-12)로는 바로 옆 부지와 겹친다 — 부지 간격(±3%p)에
                        // 맞춰 더 작은 원으로 줄인다.
                        className={`absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 shadow-[0_0_10px_rgba(0,0,0,0.5)] transition-transform hover:scale-125 sm:h-5 sm:w-5 ${
                          isSelected
                            ? spanConflict
                              ? 'border-rose-400 bg-rose-400/40'
                              : 'border-yellow-300 bg-yellow-400/40'
                            : isInProspectiveSpan
                              ? 'border-yellow-200/80 bg-yellow-300/20'
                              : 'border-emerald-200/50 bg-transparent'
                        }`}
                        style={{ left: `${plot.left}%`, top: `${plot.top}%` }}
                      />
                    )
                  })}
                </div>
              </div>

              <div className="pointer-events-none absolute inset-0 flex items-end justify-start p-3">
                <div className="pointer-events-auto flex flex-col gap-1">
                  <button
                    type="button"
                    data-testid="town-building-zoom-in"
                    onClick={() => setMapZoom((z) => Math.min(2, Math.round((z + 0.25) * 100) / 100))}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800/90 text-base font-bold text-emerald-100 shadow"
                    aria-label="지도 확대"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    data-testid="town-building-zoom-out"
                    onClick={() => setMapZoom((z) => Math.max(1, Math.round((z - 0.25) * 100) / 100))}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800/90 text-base font-bold text-emerald-100 shadow"
                    aria-label="지도 축소"
                  >
                    −
                  </button>
                </div>
              </div>
            </div>

            {/* 우측 1·2·3단계 위자드 패널 — 참고 이미지 레이아웃. */}
            <div className="flex w-full flex-col gap-3 overflow-y-auto rounded-xl border border-emerald-300/20 bg-slate-950/60 p-3 md:w-72">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-extrabold ${
                      selectedPlot ? 'bg-emerald-400 text-slate-900' : 'bg-slate-700 text-emerald-200'
                    }`}
                  >
                    1
                  </span>
                  <p className="text-sm font-bold text-emerald-100">건물 위치 선택</p>
                </div>
                <p data-testid="town-building-selected-plot" className="pl-7 text-xs text-emerald-200/70">
                  {selectedPlot ? `선택한 부지: ${selectedPlot.label}` : '지도에서 빈 부지를 클릭하세요.'}
                </p>
                {selectedOccupiedName && (
                  <p data-testid="town-building-occupied-name" className="pl-7 text-xs font-bold text-amber-200">
                    🏢 이미 지어진 건물: {selectedOccupiedName}
                  </p>
                )}
                {spanConflict && (
                  <p data-testid="town-building-span-conflict" className="pl-7 text-xs font-bold text-rose-300">
                    ⚠️ 이 건물 크기만큼 자리가 부족해요. 다른 부지를 선택하거나 더 작은 건물 유형을 골라주세요.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-extrabold ${
                      buildingType ? 'bg-emerald-400 text-slate-900' : 'bg-slate-700 text-emerald-200'
                    }`}
                  >
                    2
                  </span>
                  <p className="text-sm font-bold text-emerald-100">건물 종류 선택</p>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pl-1" data-testid="town-building-type-grid">
                  {BUILDING_TYPES.map((type) => (
                    <button
                      key={type}
                      type="button"
                      data-testid={`town-building-type-${type}`}
                      onClick={() => setBuildingType(type)}
                      className={`flex items-center gap-1.5 rounded-xl border-2 px-2 py-1.5 text-xs font-bold transition-colors ${
                        buildingType === type
                          ? 'border-yellow-300 bg-yellow-400/20 text-yellow-100'
                          : 'border-emerald-300/20 bg-slate-800/60 text-emerald-100 hover:border-emerald-300/50'
                      }`}
                    >
                      <span>{BUILDING_TYPE_ICON[type]}</span>
                      {BUILDING_TYPE_LABEL[type]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-xs font-extrabold ${
                      buildingName.trim() ? 'bg-emerald-400 text-slate-900' : 'bg-slate-700 text-emerald-200'
                    }`}
                  >
                    3
                  </span>
                  <p className="text-sm font-bold text-emerald-100">건물 정보 입력</p>
                </div>
                <input
                  data-testid="town-building-name-input"
                  value={buildingName}
                  onChange={(e) => {
                    setNameTouched(true)
                    setBuildingName(e.target.value)
                  }}
                  // 지시서(건물 크기 확대 및 명칭 가독성 개선 2번 "긴
                  // 명칭을 말줄임표로 생략하지 마세요"): 간판이 더 이상
                  // 한 줄로 잘리지 않고 자동 줄바꿈되므로, 실제 기관명
                  // (예: "OO구청 평생학습관 부설 시민행정복지종합지원
                  // 센터")이 들어갈 수 있도록 30자에서 60자로 늘렸다 —
                  // 서버 쪽 검증(api/character.ts의
                  // MAX_BUILDING_NAME_LENGTH)도 반드시 같은 값으로
                  // 맞춰야 한다.
                  maxLength={60}
                  placeholder={`건물 이름 (예: 누리${nameFieldLabel})`}
                  className="ml-7 rounded-xl border border-emerald-300/30 bg-slate-800/70 px-3 py-2 text-sm font-medium text-slate-100 placeholder:text-slate-500 focus:border-emerald-300/70 focus:outline-none"
                />
              </div>

              <button
                type="button"
                data-testid="town-building-start-button"
                disabled={!canBuild}
                onClick={() => setStep('building')}
                className="mt-1 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-[0_0_12px_rgba(16,185,129,0.4)] hover:from-emerald-400 hover:to-teal-500 disabled:cursor-not-allowed disabled:from-slate-700 disabled:to-slate-700 disabled:opacity-60"
              >
                🛠️ 건물 짓기
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'building' && buildingType && (
        <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-3 rounded-3xl border-2 border-emerald-400/40 bg-slate-900/90 p-6 text-center shadow-[0_8px_40px_rgba(16,185,129,0.25)] backdrop-blur-xl">
          <p className="text-3xl">
            {BUILDING_TYPE_ICON[buildingType]}
            🚧
          </p>
          <p data-testid="town-building-progress-label" className="text-sm font-semibold text-emerald-100">
            {buildingName || nameFieldLabel} 건설 중... {progress}%
          </p>
          <div className="h-3 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              data-testid="town-building-progress-bar"
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-400 transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
          {/* 지시서(1단계 PR #156) 5번: 건물 정면 간판 — 사용자 입력값을
              동적으로 렌더링(이미지에 고정하지 않는다). */}
          <div
            data-testid="town-building-sign"
            className="mt-1 rounded-xl border-2 border-amber-300/60 bg-gradient-to-b from-amber-100 to-amber-200 px-4 py-2 text-base font-extrabold text-amber-900 shadow-inner"
          >
            {buildingName || nameFieldLabel}
          </div>
        </div>
      )}

      {step === 'walking' && buildingType && (
        <div className="relative z-10 flex h-[90vh] w-[92vw] max-w-[1400px] flex-col gap-3">
          <p className="text-center text-sm font-bold text-emerald-100 sm:text-base">
            {label}(이)가 {buildingName || nameFieldLabel}(으)로 걸어가고 있어요
          </p>
          <div
            data-testid="town-building-walk-stage"
            className="relative min-h-0 flex-1 overflow-hidden rounded-2xl border border-emerald-300/30"
          >
            <img src={viewedRegion.mapSrc} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
            {occupiedPlots
              .filter((plot) => (plot.regionId ?? DEFAULT_REGION_ID) === viewedRegionId)
              .map((plot) => (
              <BuildingMarker
                key={plot.plotId}
                left={viewedRegion.plots.find((p) => p.id === plot.plotId)?.left ?? 0}
                top={viewedRegion.plots.find((p) => p.id === plot.plotId)?.top ?? 0}
                buildingType={plot.buildingType}
                buildingName={plot.buildingName}
                tier={BUILDING_SIZE_TIER[plot.buildingType]}
                dimmed
              />
            ))}
            {/* 목적지 건물 — 방금 지은 건물 그래픽+상호명 간판을 부지
                자리에 실제로 그려 넣는다(긴급 수정 지시서 1·2번: 완성
                문구만 표시하지 말고 지도 위에 실제 건물을 배치). */}
            <BuildingMarker
              left={walkTargetLeft}
              top={walkTargetTop}
              buildingType={buildingType}
              buildingName={buildingName || nameFieldLabel}
              tier={BUILDING_SIZE_TIER[buildingType]}
              sparkle={justBuilt}
            />

            {/* 지시서(누리·두리 걷기 애니메이션 구현): 대각선 직선이
                아니라 2단계로 걷는다 — ①도로(ROAD_TOP)를 따라 좌우로
                걸어 목적지와 같은 가로 위치까지 간 뒤, ②그 자리에서
                목적지 부지까지 수직으로 다가간다(건물이 모여 있는
                영역을 가로지르지 않기 위함). 이동 방향(가로 이동 중)에
                따라 scaleX로 좌우 반전하고, 수직 이동 구간에서는 그
                방향을 그대로 유지한다. */}
            <div
              data-testid="town-building-walking-character"
              data-walk-phase={walkPhase}
              className="absolute h-20 w-20 ease-linear sm:h-28 sm:w-28"
              style={
                skipWalking
                  ? {
                      left: `${walkTargetLeft}%`,
                      top: `${walkTargetTop}%`,
                      transitionDuration: '0ms',
                      transform: `translate(-50%, -20%) scaleX(${walkFacingRight ? 1 : -1})`,
                    }
                  : walkPhase === 'start'
                    ? {
                        left: `${WALK_START_LEFT}%`,
                        top: `${ROAD_TOP}%`,
                        transitionDuration: '0ms',
                        transform: `translate(-50%, -20%) scaleX(${walkFacingRight ? 1 : -1})`,
                      }
                    : walkPhase === 'road'
                      ? {
                          left: `${walkTargetLeft}%`,
                          top: `${ROAD_TOP}%`,
                          transitionProperty: 'left',
                          transitionDuration: `${WALK_ROAD_MS}ms`,
                          transform: `translate(-50%, -20%) scaleX(${walkFacingRight ? 1 : -1})`,
                        }
                      : {
                          left: `${walkTargetLeft}%`,
                          top: `${walkTargetTop}%`,
                          transitionProperty: 'top',
                          transitionDuration: `${WALK_APPROACH_MS}ms`,
                          transform: `translate(-50%, -20%) scaleX(${walkFacingRight ? 1 : -1})`,
                        }
              }
            >
              <img
                src={walkingSrc}
                onError={handleWalkingError}
                alt={`${label} 캐릭터, 걷는 중`}
                className="h-full w-full object-contain drop-shadow-[0_8px_14px_rgba(0,0,0,0.5)]"
              />
            </div>
          </div>

          <button
            type="button"
            data-testid="town-building-skip-walk-button"
            onClick={() => setSkipWalking(true)}
            className="self-center rounded-xl bg-white/10 px-4 py-1.5 text-xs font-bold text-emerald-100 hover:bg-white/20"
          >
            애니메이션 건너뛰기 »
          </button>
        </div>
      )}

      {step === 'entering' && buildingType && (
        // 지시서 4번: 350px짜리 작은 화면 두 장 세로 배치를 없애고,
        // PC 기준 최대 1400px의 큰 화면 하나로 "건물 외부 전체 화면 →
        // 캐릭터 입장 → 건물 내부 전체 화면" 순서로 전환한다.
        <div className="relative z-10 flex h-[90vh] w-[92vw] max-w-[1400px] flex-col overflow-hidden rounded-3xl border-2 border-emerald-400/40 bg-slate-900 shadow-2xl">
          <div className="px-4 pt-3 text-center">
            <p data-testid="town-building-complete-message" className="text-lg font-extrabold text-emerald-100 sm:text-xl">
              {buildingName || nameFieldLabel} 건물이 완성되었습니다!
            </p>
            {/* 지시서(2번 "실제 기관의 공식 인증이나 소속을 의미하지
                않는 가상 건물임을 명확하게 구분"): 완성 화면에서도
                한 번 더 짧게 안내한다. */}
            <p className="pb-1 text-xs font-medium text-emerald-200/70">누리AI 안에서만 쓰이는 가상 건물이에요. 실제 기관 인증·소속과는 무관해요.</p>
          </div>

          <div className="relative min-h-0 flex-1">
            <img
              src={viewedRegion.mapSrc}
              alt=""
              aria-hidden
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
                enteringPhase === 'interior' ? 'opacity-0' : 'opacity-100'
              }`}
            />
            {enteringPhase !== 'interior' && (
              <BuildingMarker
                left={walkTargetLeft}
                top={walkTargetTop}
                buildingType={buildingType}
                buildingName={buildingName || nameFieldLabel}
                tier={BUILDING_SIZE_TIER[buildingType]}
                sparkle={justBuilt}
              />
            )}
            {/* 내부 이미지는 문 애니메이션이 시작되는 시점(= 실제 표시
                직전)에야 마운트한다 — 'exterior' 단계에서는 아예 DOM에
                없으므로 외부 화면만 보고 바로 나가는 경우 내부 이미지를
                받아오지 않는다(지시서 "건물 입장 직전에 1장만 미리
                로딩"). */}
            {enteringPhase !== 'exterior' && enteringScene && (
              <div
                className={`absolute inset-0 transition-opacity duration-500 ${enteringPhase === 'interior' ? 'opacity-100' : 'opacity-0'}`}
              >
                <BuildingInteriorImage scene={enteringScene} buildingType={buildingType} alt={`${buildingName || nameFieldLabel} 내부`} />
              </div>
            )}
            {/* 지시서(누리·두리 실제 걷기 및 건물 입장 구현): 캐릭터가
                희미해지거나(opacity) 작아지면서(scale) 사라지는 연출은
                "순간이동/페이드"로 느껴진다는 지적에 따라, 문 바로
                앞(출입구 조금 아래)에서 실제 출입구 좌표까지 위치
                이동(translate)으로 걸어 들어가게 바꿨다 — 이동 중에는
                줄곧 완전히 불투명(opacity-100, scale-100)하고, 화면이
                내부로 바뀌는 바로 그 순간에만 사라진다(여기서는 아예
                DOM에서 빠진다). */}
            {enteringPhase !== 'interior' && (
              <div
                aria-hidden
                className="absolute h-16 w-16 -translate-x-1/2 ease-out sm:h-20 sm:w-20"
                style={{
                  left: `${walkTargetLeft}%`,
                  top: `${enteringPhase === 'door' ? walkTargetTop : walkTargetTop + 7}%`,
                  transitionProperty: 'top',
                  transitionDuration: `${DOOR_ANIMATION_MS}ms`,
                }}
              >
                <img src={walkingSrc} alt="" className="h-full w-full object-contain drop-shadow-[0_8px_14px_rgba(0,0,0,0.5)]" />
              </div>
            )}
          </div>

          {enteringPhase === 'interior' && (
            <div className="flex flex-col items-center gap-2 border-t border-emerald-300/20 bg-slate-950/70 px-4 py-4">
              <p className="text-center text-sm font-semibold text-emerald-200/90 sm:text-base">
                이제 {professionLabel ? `${professionLabel}님만의 ` : ''}
                {label}AI를 키워보세요.
              </p>
              {error && <p className="text-xs font-semibold text-rose-300">{error}</p>}
              <button
                type="button"
                data-testid="town-building-complete-button"
                onClick={handleEnterConfirm}
                disabled={submitting}
                className="w-full max-w-xs rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-6 py-3.5 text-base font-extrabold text-white shadow-[0_0_16px_rgba(16,185,129,0.5)] hover:from-emerald-400 hover:to-teal-500 disabled:opacity-50"
              >
                {submitting ? '시작하는 중...' : `${label}AI 키우기 시작 >`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
