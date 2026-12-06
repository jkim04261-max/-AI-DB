import { useState } from 'react'
import CharacterSprite, { POSE_LABEL, OUTFIT_PALETTE_OVERRIDE, type CharacterPose } from './CharacterSprite'
import SpeechBubble from './SpeechBubble'
import { sceneForProfession, type SceneTheme } from '../../data/growthScenes'
import type { CompanionType } from '../../context/GrowthContext'
import type { ProfessionId } from '../../data/characterProfessions'
import type { AppearanceTier } from '../../data/characterAppearance'
import type { OutfitId } from '../../data/characterCustomization'
import type { AgeTier } from '../../data/characterAge'
import { fullBodyPortraitSrc } from '../../data/characterFullBody'
import { eatingPortraitSrc } from '../../data/characterEating'
import { useImageFallback } from '../../hooks/useImageFallback'

const COMPANION_NAME: Record<CompanionType, string> = { nuri: '누리', duri: '두리' }

// PR #54 요청 2번: PR #50~53까지는 "누리·두리가 함께 그려진 고정 배경
// 일러스트" 위에 지금 선택된 쪽의 연령대 초상화 카드를 겹쳐 올리고, 안
// 보고 있는 쪽 절반만 어둡게 가리는 방식이었다 — 그런데 이게 바로
// "상단 캐릭터 영역에 여러 일러스트가 중복으로 겹쳐 보인다"는 버그의
// 원인이었다: 같은 캐릭터가 (1) 배경 그림 속에 고정으로 한 번,
// (2) 그 위의 초상화 카드로 또 한 번, 총 두 장 겹쳐 보였고, 안 보고
// 있는 쪽도 어둡게만 가려질 뿐 '두리 화면' 자체는 여전히 그대로 떠
// 있었다. 이제는 배경 그림 전체(양쪽 다)를 똑같이 어둡게 가라앉혀
// 순수 분위기(ambient)용으로만 쓰고, 지금 선택된 캐릭터의 초상화
// 카드 하나만 프레임 정중앙에 크게 띄운다 — 화면에 "분명하게 보이는
// 캐릭터 그림"은 항상 딱 하나뿐이다.
const ILLUSTRATED_PORTRAIT_ANCHOR = '50%'

// 지시서(연령대별 식사 모습 이미지 적용): 'eating'은 이제 전용 전신
// 그림(characterEating.ts)이 있어 더 이상 이모지 오버레이로 표현하지
// 않는다 — 아래에서 portraitSrc 계산 시 직접 분기한다.
const MOOD_ICON: Partial<Record<CharacterPose, string>> = {
  happy: '✨',
  sad: '💧',
  studying: '📖',
}

// PR #52: 일러스트 모드에서 쓰는 연령대 배지 — CharacterSprite(CSS 모드)
// 의 SVG 배지와 같은 의도를 이모지로 표현한다(실일러스트는 통짜 이미지라
// 레이어 분리가 안 됨 — PR #50과 같은 한계). junior_20s는 기존
// "기본 모습"과 같은 뜻이라 배지를 붙이지 않는다.
const AGE_TIER_EMOJI: Partial<Record<AgeTier, string>> = {
  toddler: '🎒',
  teen: '📘',
  career_30s: '💼',
  veteran_40s: '👓',
  master_50s: '🏆',
}

// PR #52 후속: "배지만 있고 실제로는 안 바뀌는 것 같다"는 피드백을 반영해,
// 방 전체 액자 테두리 색도 연령대에 따라 함께 바뀌도록 했다 — 새 그림
// 에셋 없이도 화면 전체가 지금 몇 살 단계인지 한눈에 느껴지게 하는
// 가장 눈에 띄는 변화다. ageTier가 없으면(지정 안 함) 기존 amber 그대로.
const AGE_TIER_RING_CLASS: Record<AgeTier, string> = {
  toddler: 'ring-pink-300/80',
  teen: 'ring-sky-400/80',
  junior_20s: 'ring-amber-800/80',
  career_30s: 'ring-emerald-600/80',
  veteran_40s: 'ring-indigo-700/80',
  master_50s: 'ring-yellow-400/90',
  master_60s: 'ring-yellow-500/90',
}

// PR #52 후속: CSS 모드(마켓 배경)에서 캐릭터 자체의 크기를 연령대에 따라
// 실제로 다르게 그려서 "자라는" 느낌을 준다 — 내부 SVG는 전혀 건드리지
// 않고 바깥 래퍼에 CSS scale만 적용하므로(CharacterSprite.tsx 내부 좌표/
// path는 그대로) 기존 포즈·표정 로직이 깨질 위험이 없다.
const AGE_TIER_SCALE: Record<AgeTier, number> = {
  toddler: 0.78,
  teen: 0.88,
  junior_20s: 1,
  career_30s: 1,
  veteran_40s: 1,
  master_50s: 1.08,
  master_60s: 1.08,
}

// PR #46: the "room" the character stands in. 두 가지 렌더링 모드가 있다:
// (1) scene.backgroundImageSrc가 있으면(기본 로비) — 제공받은 실제
//     일러스트를 그대로 배경으로 쓰고, 그 위에 선택 표시·말풍선·기분
//     이모지만 얹는다(그림 속에 누리·두리가 이미 함께 그려져 있어서
//     SVG 캐릭터는 그리지 않는다).
// (2) 그 외(마켓에서 산 사무실/병원 등 전용 아트가 없는 8개 장소) — 기존
//     CSS 그라디언트 레이어 + CharacterSprite SVG로 그대로 그린다.
// 어느 쪽이든 바깥 role="img"/aria-label/data-testid 계약은 동일해서
// (companionType/pose 기반) 기존 e2e의 포즈·소품 검증이 그대로 통한다.
export default function GameStage({
  companionType,
  profession,
  pose,
  bubbleText,
  onTapCharacter,
  onPropClick,
  tier = 'rookie',
  outfitId,
  backgroundOverride,
  ageTier,
  ageNumber,
  evolving,
}: {
  companionType: CompanionType
  profession: ProfessionId | null
  pose: CharacterPose
  bubbleText: string | null
  onTapCharacter?: () => void
  // PR #49: 소품(책상/책 등)도 클릭 가능한 인터랙션으로 — 지정하지
  // 않으면 기존처럼 순수 장식(aria-hidden)으로 남는다.
  onPropClick?: (emoji: string) => void
  tier?: AppearanceTier
  // PR #50: 커스터마이징 룸에서 장착한 옷 — CharacterSprite로 그대로 전달.
  outfitId?: OutfitId
  // PR #50: 마켓에서 구매해 장착한 배경(BACKGROUND_SCENES) — 지정하면
  // 기존 직업 기반 배경(sceneForProfession) 대신 이걸 그린다.
  backgroundOverride?: SceneTheme
  // PR #52: 6단계 연령대 — 지정하지 않으면 배지를 아예 그리지 않는다
  // (기존 화면과 100% 동일).
  ageTier?: AgeTier
  // PR #52 후속 5차 요청 3번: 머리 위에 표시할 구체적인 나이 숫자 —
  // ageTier(6단계)보다 더 촘촘한 표시용 값이다. 지정하지 않으면 뱃지를
  // 그리지 않는다.
  ageNumber?: number
  // 지시서(종합 최종 시험 합격 및 캐릭터 성장 전환 연출 개선): 성장이
  // 막 확정된 직후(GrowPage의 evolvedTo와 같은 타이밍) ~2.5초간 true —
  // 캐릭터 그림 뒤에 황금빛 광채를 보여주고, ageTier가 바뀌는 순간
  // 그림 자체도 부드럽게 확대·페이드인되게 한다.
  evolving?: boolean
}) {
  const scene = backgroundOverride ?? sceneForProfession(profession)
  const [tapped, setTapped] = useState(false)
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const handleTap = () => {
    onTapCharacter?.()
    if (reduceMotion) return
    setTapped(true)
    window.setTimeout(() => setTapped(false), 320)
  }

  // PR #54 요청 1·2번: 기존엔 h-80/sm:h-96(320/384px) 고정 높이라, PC에서
  // 화면 가로폭이 넓어질수록(요청 1의 풀스크린 확장과 맞물려) 세로는
  // 그대로인데 가로만 늘어나 배경 그림이 object-cover로 과도하게
  // 눌려 잘리는 문제가 있었다(캐릭터 하반신이 통째로 잘려나가 거의
  // 얼굴만 남는 클로즈업처럼 보임 — 요청 2번 "얼굴만 나오는 클로즈업"
  // 피드백의 실제 원인). 가로폭과 무관하게 세로를 지금보다 눈에 띄게
  // 키워서(모바일도 더 커짐) 초상화가 훨씬 크고 길게 보이도록 했다 —
  // 실제 전신 에셋은 없지만(220x220 정사각 흉상 컷뿐, PR #52 5차에서
  // 확인), 카드 자체를 세로로 더 크게 보여줘서 "전신처럼 꽉 찬" 느낌에
  // 최대한 가깝게 만든다.
  // PR #55 긴급 패치: GrowPage의 풀스크린 캡을 완전히 제거(lg:max-w-none)
  // 했더니 스테이지 가로폭이 훨씬 넓어졌다 — 세로도 한 번 더 키워서
  // (32rem→42rem) 넓어진 가로폭에 맞는 비율을 유지하고, 캐릭터 영역이
  // 화면에서 실제로 더 크고 길게 느껴지도록 했다.
  const frameClassName = `relative h-96 w-full overflow-hidden rounded-2xl ring-4 ring-inset sm:h-[28rem] lg:h-[42rem] transition-[--tw-ring-color] duration-300 ${ageTier ? AGE_TIER_RING_CLASS[ageTier] : 'ring-amber-800/80'}`

  // PR #52 후속 3차(배경: CSS 모드에서 SVG 대신 실제 초상화를 쓰기
  // 시작) → PR #56(사용자가 제공한 실제 전신 일러스트로 교체): 한복처럼
  // 그림에 실제로 색이 반영되는 옷(OUTFIT_PALETTE_OVERRIDE에 있는
  // outfitId)을 장착한 경우에는 커스터마이징이 눈에 안 보이게 되므로
  // 계속 SVG를 쓴다 — 정적 그림 한 장으로는 옷 갈아입히기를 반영할 수
  // 없기 때문이다.
  // 지시서(연령대별 성장 캐릭터 이미지 적용): 연령대별 실제 그림이
  // 생겨서 이제 ageTier(+ ageNumber)로 이미지 자체를 고른다
  // (characterFullBody.ts 참고). ageTier가 없는 호출부는
  // 'junior_20s'(기존 "기본 모습"과 같은 뜻으로 쓰던 단계)를 기본값으로
  // 쓴다.
  const outfitHasVisualOverride = Boolean(outfitId && OUTFIT_PALETTE_OVERRIDE[outfitId])
  const idlePortraitSrc = fullBodyPortraitSrc(companionType, ageTier ?? 'junior_20s')
  const rawPortraitSrc = outfitHasVisualOverride
    ? null
    : pose === 'eating'
      ? eatingPortraitSrc(companionType, ageTier ?? 'junior_20s')
      : idlePortraitSrc
  // 지시서(밥 먹는 캐릭터 에셋 깨짐 방지): 식사 포즈 그림이 어떤
  // 이유로든 로드에 실패하면 평상시 전신 그림으로 조용히 되돌린다 —
  // 브라우저 기본 "깨진 이미지" 아이콘이 그대로 보이던 문제를 없앤다.
  const { src: fallbackSafeSrc, onError: handlePortraitError } = useImageFallback(rawPortraitSrc ?? '', idlePortraitSrc)
  const portraitSrc = outfitHasVisualOverride ? null : fallbackSafeSrc
  const name = COMPANION_NAME[companionType]
  const moodIcon = MOOD_ICON[pose]

  if (scene.backgroundImageSrc) {
    return (
      <div className={frameClassName}>
        {/* PR #56~60: 그때까지 쓰던 배경(사용자가 제공한 '성장 판타지
            랩' 포스터)에는 캐릭터·타이틀·가짜 메뉴 버튼이 한 장에
            합성돼 있어서, 그대로 쓰면 실제 화면의 캐릭터·UI와 중복
            되거나 클릭해도 반응 없는 가짜 버튼이 보이는 문제가 있었다
            — 그래서 블러+암전으로 형체를 알아볼 수 없게 가려야 했다.
            PR #61: 사용자가 캐릭터·글자·버튼이 전혀 없는 순수 배경
            이미지(마법진 도서관)를 새로 제공해, 가릴 대상 자체가
            없어졌다 — 블러·마스크·암전 오버레이를 전부 걷어내고
            원본 그대로 선명하게 쓴다. */}
        <img
          data-testid="illustrated-scene-background"
          src={scene.backgroundImageSrc}
          srcSet={scene.backgroundImageSrcSet}
          sizes={scene.backgroundImageSrcSet ? scene.backgroundImageSizes ?? '100vw' : undefined}
          alt=""
          aria-hidden
          className="absolute inset-0 z-0 h-full w-full object-cover"
        />
        {/* 아늑한 느낌의 상/하단 비네트 — 실제 일러스트 위에도 자연스럽게 얹힌다.
            opacity 조정이 아니라 테두리 쪽에만 살짝 그림자를 주는
            인셋 박스셰도우라, 중앙 색감·선명도에는 영향이 없다. */}
        <div
          aria-hidden
          className="absolute inset-0 z-0"
          style={{ boxShadow: 'inset 0 18px 24px -18px rgba(40, 24, 8, 0.45), inset 0 -10px 16px -10px rgba(40, 24, 8, 0.3)' }}
        />

        {/* 지금 선택된 캐릭터의 전신 일러스트 — 프레임 정중앙에 하나만
            크게 띄운다. role=img/aria-label은 기존 CharacterSprite와 동일한
            포맷이라 포즈 검증 e2e가 그대로 통한다.
            z-0(배경+ambient dim) < z-10(전신 일러스트) < z-20(말풍선·뱃지)로
            레이어를 명시적으로 분리해 서로 가리는 일이 없게 했다.
            PR #56 때는 전신 원화가 배경을 제거한 투명 PNG라, 사각형
            카드 테두리를 없애고 실루엣만 따라가는 drop-shadow로
            탭 피드백을 줬다. 지시서(연령대별 성장 캐릭터 이미지 적용)
            중간에 배경이 안 지워진 중간 산출물을 썼을 때는 rounded-2xl
            + ring 액자로 임시로 가렸지만, 지시서(배경 제거 요청: "캐릭터
            뒤에 배경없이 단독으로... 사진 겹침없이 뒤에 배경 없애주세요")
            이후 모든 연령대 그림이 다시 투명 PNG(배경 제거 모델로 직접
            제거)가 되어, PR #56의 원래 방식(액자 없이 drop-shadow만)으로
            되돌린다 — 그래야 스테이지 자체 배경과 캐릭터가 겹쳐 보이지
            않는다. */}
        <div
          data-testid="character-tap-target"
          role="img"
          aria-label={`${name} 캐릭터, ${POSE_LABEL[pose]}`}
          onClick={handleTap}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              handleTap()
            }
          }}
          tabIndex={0}
          className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center overflow-visible"
        >
          {portraitSrc && evolving && (
            <span
              aria-hidden
              data-testid="evolution-glow"
              className="motion-safe:animate-[grow-evolution-glow_2.5s_ease-out] pointer-events-none absolute h-[70%] w-[70%] rounded-full bg-[radial-gradient(circle,rgba(252,211,77,0.75)_0%,rgba(252,211,77,0.25)_45%,transparent_75%)] blur-xl"
            />
          )}
          {portraitSrc && (
            <img
              key={ageTier}
              data-testid={`illustrated-age-portrait-${companionType}`}
              src={portraitSrc}
              onError={handlePortraitError}
              alt=""
              aria-hidden
              // 캐릭터와 '○세' 나이 배지 겹침 수정: 92%였던 높이를 줄여서
              // (items-center로 세로 가운데 정렬되므로 위아래 여백이
              // 똑같이 늘어난다) 머리 위에 배지가 들어갈 여백을 확보한다.
              // key={ageTier}: 연령대가 바뀌면(성장 확정) img를 새로
              // 마운트시켜 아래 reveal 애니메이션이 매번 처음부터 다시
              // 재생되게 한다(성장 전→후 이미지 교체가 끊기지 않고
              // 부드럽게 보이도록).
              className={`relative z-10 pointer-events-none h-[78%] w-auto object-contain transition-[filter] duration-200 ${
                evolving ? 'motion-safe:animate-[grow-evolution-reveal_1.2s_ease-out]' : ''
              }`}
              style={{
                filter: tapped
                  ? 'drop-shadow(0 0 20px rgba(212, 175, 55, 0.85)) drop-shadow(0 8px 16px rgba(0, 0, 0, 0.35))'
                  : 'drop-shadow(0 8px 16px rgba(0, 0, 0, 0.35))',
              }}
            />
          )}
        </div>

        {bubbleText && (
          // 버그 수정(나이 배지 위 '요' 글자 깜빡임): 이 래퍼가 width:auto인
          // absolute 요소인데 자식(SpeechBubble)도 absolute라 정상 흐름
          // 콘텐츠가 전혀 없어 너비가 0으로 축소됐다 — 그 안에서
          // SpeechBubble의 max-w-[85%]가 0%(=0px)로 계산되어 말풍선 전체가
          // 세로로 한 글자씩 쌓이는 폭 16px짜리 기둥이 됐고, 그 기둥의
          // 꼬리 글자("요")만 프레임 안쪽(나이 배지 옆)에 삐져나와 보인
          // 것이었다. inset-x-0로 프레임 전체 너비를 그대로 차지하게 하면
          // max-w-[85%]가 그 실제 너비 기준으로 정상 계산되어 원래
          // 의도대로 1~2줄로 줄바꿈된다.
          // 너비를 고쳐도, 기존 top-[4%]는 SpeechBubble 자신의
          // -translate-y-full과 합쳐져 말풍선이 프레임 맨 위 경계
          // (overflow-hidden) 밖으로 일부 잘리고, 동시에 그 자리에 이미
          // 있는 나이/직업군 배지 줄(top-[1%])과도 겹친다 — top을 20%로
          // 내려 말풍선 전체가 프레임 안에, 배지 아래쪽에 완전히
          // 들어오게 했다.
          <div className="absolute inset-x-0 top-[20%] z-20">
            <SpeechBubble text={bubbleText} />
          </div>
        )}
        {moodIcon && (
          <span
            aria-hidden
            className="motion-safe:animate-[grow-bubble-pop_0.25s_ease-out] pointer-events-none absolute top-0 z-20 -translate-x-1/2 text-2xl drop-shadow"
            style={{ left: ILLUSTRATED_PORTRAIT_ANCHOR }}
          >
            {moodIcon}
          </span>
        )}
        <div
          // 캐릭터와 '○세' 나이 배지 겹침 수정: 위 포트레이트 높이를
          // 78%로 줄여 생긴 머리 위 여백 안으로, 배지 줄을 6%에서
          // 1%로 당겨 확실히 떨어뜨렸다(프레임이 overflow-hidden이라
          // top을 음수로는 못 내리므로, 포트레이트를 줄이는 쪽과
          // 함께 조정).
          className="pointer-events-none absolute top-[1%] z-20 flex -translate-x-1/2 items-center gap-1"
          style={{ left: ILLUSTRATED_PORTRAIT_ANCHOR }}
        >
          {tier === 'student' && (
            <span data-testid="appearance-accessory-student" aria-hidden className="text-lg drop-shadow">
              🤓
            </span>
          )}
          {tier === 'expert' && (
            <span data-testid="appearance-accessory-expert" aria-hidden className="text-lg drop-shadow">
              🏅
            </span>
          )}
          {ageTier && AGE_TIER_EMOJI[ageTier] && (
            <span
              data-testid={`age-badge-${ageTier.replace(/_/g, '-')}`}
              aria-hidden
              className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-amber-200/80 bg-amber-950/70 text-lg shadow-lg"
            >
              {AGE_TIER_EMOJI[ageTier]}
            </span>
          )}
          {ageNumber !== undefined && (
            <span
              data-testid="age-number-badge"
              aria-hidden
              className="rounded-full border-2 border-amber-200/80 bg-amber-950/85 px-2 py-0.5 text-xs font-bold text-amber-50 shadow-lg"
            >
              {ageNumber}세
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={frameClassName}>
      {/* 배경 레이어 (뒤->앞), 아주 약한 패럴랙스 오프셋만 — 스크롤 리스너 없이 CSS만 사용 */}
      {scene.layers.map((layer, i) => (
        <div
          key={i}
          aria-hidden
          className={`absolute inset-0 ${layer.className}`}
          style={{ transform: `translateY(${i * 2}px) scale(${1 + i * 0.015})` }}
        />
      ))}

      {/* PR #49: 목재 액자 느낌의 창문 — 이중 테두리로 프레임감을 준다
          (실제 에셋 전까지의 임시 표현, 구조는 PR #46과 동일). */}
      <div aria-hidden className="absolute right-4 top-3 h-12 w-16 rounded-lg border-2 border-amber-700/70 bg-sky-100/60 ring-2 ring-amber-900/40 ring-offset-1 ring-offset-amber-50/60 sm:h-14 sm:w-20" />
      {/* PR #49: 상단 비네트 — 방 안쪽으로 시선이 모이는 아늑한 느낌 */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ boxShadow: 'inset 0 18px 24px -18px rgba(120, 72, 24, 0.35), inset 0 -10px 16px -10px rgba(120, 72, 24, 0.25)' }}
      />
      {scene.props.map((emoji, i) =>
        onPropClick ? (
          <button
            key={emoji + i}
            type="button"
            aria-label={`소품 ${emoji} 살펴보기`}
            onClick={() => onPropClick(emoji)}
            className="absolute select-none text-xl opacity-80 transition-transform hover:scale-110 active:scale-95 sm:text-2xl"
            style={{
              left: `${12 + i * 28}%`,
              top: `${18 + (i % 2) * 10}%`,
              animation: reduceMotion ? undefined : `grow-prop-sway ${3.4 + i * 0.6}s ease-in-out infinite`,
            }}
          >
            {emoji}
          </button>
        ) : (
          <span
            key={emoji + i}
            aria-hidden
            className="absolute select-none text-xl opacity-80 sm:text-2xl"
            style={{
              left: `${12 + i * 28}%`,
              top: `${18 + (i % 2) * 10}%`,
              animation: reduceMotion ? undefined : `grow-prop-sway ${3.4 + i * 0.6}s ease-in-out infinite`,
            }}
          >
            {emoji}
          </span>
        ),
      )}

      {/* 바닥 + PR #49: 목재 마루 느낌의 가로 결(반복 그라디언트) 오버레이 —
          색은 scene.floorClassName(Tailwind 그라디언트)이 그대로 맡고,
          결 무늬는 별도 레이어로 얹어 인라인 style과 충돌하지 않게 했다. */}
      <div aria-hidden className={`absolute inset-x-0 bottom-0 h-16 ${scene.floorClassName}`} />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-16"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(120, 72, 24, 0.12) 0px, rgba(120, 72, 24, 0.12) 2px, transparent 2px, transparent 16px)',
        }}
      />

      {/* 캐릭터 + 그림자 + 말풍선.
          PR #56: 전신 원화는 이전 손그림 SVG/흉상 컷보다 훨씬 커서(세로
          길이가 크게 늘어남), 가운데 정렬을 위해 inset-x-0(프레임 전체
          가로폭)로 깔아둔 이 바깥 래퍼의 세로 높이도 같이 커졌다 —
          그러면 캐릭터가 실제로 없는 위쪽 빈 공간까지 "보이지 않는
          히트박스"로 프레임 전체 가로폭을 덮게 돼서, 그 위쪽에 따로
          떠 있는 소품(💻 등) 클릭을 가로채 버리는 버그가 생겼다
          (element.elementFromPoint로 직접 확인). 이 래퍼 자체는 아무
          onClick도 없는 순수 레이아웃용이라 pointer-events-none으로
          클릭을 그냥 통과시키고, 실제로 클릭을 받아야 하는 캐릭터
          탭 타깃에만 pointer-events-auto로 다시 켜준다. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2 flex flex-col items-center">
        <div className="relative">
          {bubbleText && <SpeechBubble text={bubbleText} />}
          {/* 일부러 role="button"을 주지 않는다 — button/role="button" 같은
              인터랙티브 요소는 ARIA 규칙상 자손을 접근성 트리에서
              "presentational"로 눌러버려, CharacterSprite 내부의
              <svg role="img" aria-label="..."> 가 사라진다(기존 테스트의
              포즈 검증이 의존하는 바로 그 role). 평범한 div로 클릭/터치
              반응만 유지하고 캐릭터 고유의 img 역할은 그대로 보존한다.
              (쓰다듬기는 부가 연출이라 키보드 접근성을 완전히 희생하지
              않는 선에서 tabIndex만 남겨둔다.) 실제 초상화 모드에서는
              역할/이름을 이 바깥 div가 직접 들고(일러스트 모드와 동일한
              계약), 안쪽 <img>는 장식용(aria-hidden)으로 둔다. */}
          <div
            data-testid="character-tap-target"
            role={portraitSrc ? 'img' : undefined}
            aria-label={portraitSrc ? `${name} 캐릭터, ${POSE_LABEL[pose]}` : undefined}
            onClick={handleTap}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                handleTap()
              }
            }}
            tabIndex={0}
            className={`pointer-events-auto relative z-10 cursor-pointer rounded-full transition-transform duration-200 ${tapped ? 'scale-110' : 'scale-100'} active:scale-95`}
          >
            {portraitSrc ? (
              // PR #54 요청 2번: 프레임 자체가 더 커졌으니(위 frameClassName
              // 참고) 카드도 같이 키워서 "더 꽉 차고 눈에 잘 들어오는" 느낌을
              // 살렸다 — 비율/스케일 로직은 그대로.
              // 지시서(배경 제거 요청): 연령대별 그림이 다시 배경 제거된
              // 투명 PNG가 되어, PR #56과 같은 방식(카드 없이
              // drop-shadow만)으로 되돌린다.
              <span
                data-testid="age-scale-wrapper"
                className="mx-auto block w-[190px] origin-bottom transition-transform duration-300 sm:w-[230px] lg:w-[320px]"
                style={{ transform: `scale(${ageTier ? AGE_TIER_SCALE[ageTier] : 1})` }}
              >
                <img
                  src={portraitSrc}
                  onError={handlePortraitError}
                  alt=""
                  aria-hidden
                  className="h-auto w-full object-contain"
                  style={{ filter: 'drop-shadow(0 6px 10px rgba(0, 0, 0, 0.35))' }}
                />
              </span>
            ) : (
              <span
                data-testid="age-scale-wrapper"
                className="mx-auto block w-[190px] origin-bottom transition-transform duration-300 [&>svg]:h-auto [&>svg]:w-full sm:w-[230px] lg:w-[320px]"
                style={{ transform: `scale(${ageTier ? AGE_TIER_SCALE[ageTier] : 1})` }}
              >
                <CharacterSprite companionType={companionType} pose={pose} size={220} tier={tier} outfitId={outfitId} ageTier={ageTier} />
              </span>
            )}
            {/* PR #52 후속 5차: 뱃지들이 카드 모서리에 딱 걸쳐 반쯤 잘려
                보이던 겹침 문제 — 한 줄로 묶어 카드 "위"(z-20, 음수
                top)로 확실히 띄우고, 기분 이모지는 그보다 더 위에
                둬서 서로도 겹치지 않게 했다. */}
            {portraitSrc && moodIcon && (
              <span
                aria-hidden
                className="motion-safe:animate-[grow-bubble-pop_0.25s_ease-out] pointer-events-none absolute -top-8 left-1/2 z-20 -translate-x-1/2 text-2xl drop-shadow"
              >
                {moodIcon}
              </span>
            )}
            {portraitSrc && (
              <div className="pointer-events-none absolute -top-3 inset-x-0 z-20 flex items-center justify-center gap-1">
                {tier === 'student' && (
                  <span data-testid="appearance-accessory-student" aria-hidden className="text-lg drop-shadow">
                    🤓
                  </span>
                )}
                {tier === 'expert' && (
                  <span data-testid="appearance-accessory-expert" aria-hidden className="text-lg drop-shadow">
                    🏅
                  </span>
                )}
                {ageTier && AGE_TIER_EMOJI[ageTier] && (
                  <span
                    data-testid={`age-badge-${ageTier.replace(/_/g, '-')}`}
                    aria-hidden
                    className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-amber-200/80 bg-amber-950/70 text-base shadow-lg"
                  >
                    {AGE_TIER_EMOJI[ageTier]}
                  </span>
                )}
                {ageNumber !== undefined && (
                  <span
                    data-testid="age-number-badge"
                    aria-hidden
                    className="rounded-full border-2 border-amber-200/80 bg-amber-950/85 px-2 py-0.5 text-xs font-bold text-amber-50 shadow-lg"
                  >
                    {ageNumber}세
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div aria-hidden className="-mt-1 h-3 w-24 rounded-[50%] bg-slate-900/15 blur-[2px] sm:w-28" />
      </div>
    </div>
  )
}
