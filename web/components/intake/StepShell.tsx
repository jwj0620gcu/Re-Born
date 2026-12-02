"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import BrandMark from "@/components/brand/BrandMark";
import ArrowButton from "@/components/ui/ArrowButton";
import { OUTLINE_BTN } from "@/components/ui/outlineButton";

export const STEPS = [
  { key: "upload", label: "업로드" },
  { key: "deid", label: "비식별" },
  { key: "analyze", label: "분석" },
  { key: "interview", label: "인터뷰" },
  { key: "confirm", label: "확정" },
] as const;

export type StepKey = (typeof STEPS)[number]["key"];

/** 진행 표시 선이 마지막으로 채워져 있던 단계 — 단계가 바뀌어도 이어서 움직이도록 컴포넌트 밖에 둔다 */
let lastShownIdx = 0;

/** 진행 표시에서 단계 이동: reached(가 본 단계)만 누를 수 있다. IntakeFlow가 제공한다 */
export const StepNavContext = createContext<{ reached: StepKey[]; go: (k: StepKey) => void } | null>(null);

interface StepShellProps {
  current: StepKey;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** 하단 고정 줄 위에 함께 붙는 영역 (예: 인터뷰 입력창). 스크롤해도 화면 아래에 고정된다 */
  dock?: ReactNode;
  onBack?: () => void;
  /** 뒤로 버튼 위치. 기본: 하단 액션 줄이 있으면 footer, 없으면 top(동그라미 ←) */
  backPosition?: "top" | "footer";
  maxWidth?: number;
  /** 화살표 하단 줄: →는 상단 "3 분석" 원과 같은 세로선, ←는 왼쪽 끝에서 같은 거리(좌우 대칭) */
  arrowFooter?: boolean;
  /** 가운데 정렬 (제목·본문을 수평 중앙으로) */
  align?: "left" | "center";
  /** 히어로: 본문을 화면 세로 중앙에 두고 제목을 크게 — 메인(①) 화면용 */
  hero?: boolean;
  /** 화면 높이에 딱 맞춤: 페이지는 스크롤되지 않고 본문(children)이 남은 높이를 채운다 — 인터뷰(채팅 내부 스크롤)용 */
  fillViewport?: boolean;
  /** 쟁점 확정 뒤의 작업 화면은 자체 단계 내비게이션을 제공한다. */
  hideProgress?: boolean;
  /** 로고를 눌렀을 때 할 일. 주면 진행 표시가 없는 화면(조사 화면)에서도 로고가 첫 화면으로 가는 버튼이 된다 */
  onLogo?: () => void;
  /** 진행 표시를 누를 수 없게 한다 — 조사 화면용(단계를 옮기면 조사 결과가 사라지므로) */
  lockNav?: boolean;
  /**
   * 하단 줄(입력창)을 본문 위에 띄운다 — 인터뷰 채팅용(메신저처럼 말풍선이 입력창 뒤로 흘러가며 흐릿하게 비친다).
   * 하단 줄 높이는 CSS 변수 --dock-h로 알려 준다: 본문은 아래 여백을 그만큼 둬서 마지막 내용이 가려지지 않게 한다.
   */
  dockOverlay?: boolean;
}

/** 로고 너비: 좁은 화면에서는 진행 표시와 한 줄에 들어가게 줄인다 */
const LOGO = "!w-[88px] sm:!w-[128px]";

/** 띄운 하단 줄 배경이 위쪽 48px에 걸쳐 서서히 생기게 */
const DOCK_FADE_IN = "linear-gradient(to bottom, transparent, #000 48px)";

/** 모든 위자드 단계가 공유하는 풀블리드 프레임: 상단 진행 표시 + 가운데 본문 + 하단 고정 액션. */
export default function StepShell({
  current,
  title,
  subtitle,
  children,
  footer,
  dock,
  onBack,
  maxWidth = 820,
  arrowFooter = false,
  align = "left",
  hero = false,
  backPosition,
  fillViewport = false,
  hideProgress = false,
  lockNav = false,
  onLogo,
  dockOverlay = false,
}: StepShellProps) {
  const backAt = backPosition ?? (footer ? "footer" : "top");
  const currentIdx = STEPS.findIndex((s) => s.key === current);
  const centered = align === "center";
  const navContext = useContext(StepNavContext);
  const nav = lockNav ? null : navContext;
  // 가 본 가장 먼 단계 (선의 연파랑 구간)
  const furthestIdx = Math.max(currentIdx, ...STEPS.map((st, i) => (nav?.reached.includes(st.key) ? i : 0)));
  // 단계마다 StepShell이 새로 그려지므로, 직전 단계 위치에서 시작해 지금 단계까지 선이 채워지게 한다
  const [shownIdx, setShownIdx] = useState(lastShownIdx);
  // 화면 전환 효과의 방향: 앞 단계로 가면 오른쪽에서, 이전 단계로 돌아가면 왼쪽에서 들어온다 (같은 단계 안 전환은 제자리에서)
  const [cameFromIdx] = useState(lastShownIdx);
  const stepIn = currentIdx > cameFromIdx ? "step-in step-in-next" : currentIdx < cameFromIdx ? "step-in step-in-back" : "step-in";
  useEffect(() => {
    lastShownIdx = currentIdx;
    const id = requestAnimationFrame(() => setShownIdx(currentIdx));
    return () => cancelAnimationFrame(id);
  }, [currentIdx]);
  const rootRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);

  // 하단 줄을 띄울 때: 그 높이(추천 칩·여러 줄 입력으로 바뀐다)를 --dock-h로 알린다
  useEffect(() => {
    const root = rootRef.current;
    const foot = footerRef.current;
    if (!dockOverlay || !root || !foot) return;
    const sync = () => root.style.setProperty("--dock-h", `${foot.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(foot);
    return () => ro.disconnect();
  }, [dockOverlay]);

  return (
    <div ref={rootRef} className={["relative flex flex-col overflow-clip bg-white", fillViewport ? "h-dvh" : "min-h-dvh"].join(" ")}>
      <div
        aria-hidden="true"
        className={[
          "pointer-events-none absolute",
          // 첫 화면(hero): 위쪽 왼편 파랑 + 오른편 노랑 빛. 그 밖의 단계: 아래쪽 노랑 빛
          // hero 빛은 좌우로 ±2.5% 흔들리므로(glowDrift) 양옆을 3%씩 넓혀 가장자리 흰 띠가 드러나지 않게 한다
          hero
            ? "inset-y-0 -inset-x-[3%] hero-glow bg-[radial-gradient(ellipse_48%_30%_at_24%_0%,rgb(37_99_235/0.17),transparent_72%),radial-gradient(ellipse_34%_28%_at_74%_0%,rgb(255_216_96/0.42),transparent_74%)]"
            : "inset-0 step-glow bg-[radial-gradient(ellipse_62%_44%_at_50%_86%,rgb(255_216_96/0.22),rgb(255_216_96/0.08)_46%,transparent_72%)]",
        ].join(" ")}
      />

      {/* 진행 표시 */}
      <header className="relative z-[1] flex items-center justify-between gap-3 px-[clamp(1rem,4vw,2.5rem)] pt-5 sm:gap-4">
        {/* 로고 → 첫 화면(업로드). 진행 내용은 지우지 않아서 진행 표시로 다시 돌아올 수 있다 */}
        {onLogo || (nav && current !== "upload" && !hideProgress) ? (
          <button
            type="button"
            onClick={onLogo ?? (() => nav?.go("upload"))}
            aria-label="첫 화면(업로드)으로 이동"
            title="첫 화면으로"
            className="flex-none cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-blue"
          >
            <BrandMark className={LOGO} />
          </button>
        ) : (
          <BrandMark className={`flex-none ${LOGO}`} />
        )}
        {!hideProgress && (
          <ol aria-label="진행 단계" className="relative flex min-w-0 items-start">
            {/* 가는 선 하나가 첫 점 중심에서 마지막 점 중심까지 — 가 본 데까지는 연파랑, 지금 단계까지는 파랑으로 채운다 */}
            <span aria-hidden="true" className="pointer-events-none absolute left-[18px] right-[18px] top-[7px] h-[2px] rounded-full bg-gray-200 sm:left-[22px] sm:right-[22px]">
              <span
                className="absolute inset-y-0 left-0 rounded-full bg-secondary-200 transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${(furthestIdx / (STEPS.length - 1)) * 100}%` }}
              />
              <span
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#7fa8ff] to-brand-blue shadow-[0_0_8px_rgb(37_99_235/0.55)] transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${(shownIdx / (STEPS.length - 1)) * 100}%` }}
              />
            </span>
            {STEPS.map((s, i) => {
              const done = i < currentIdx;
              const active = i === currentIdx;
              // 가 본 단계: 앞 단계로 돌아왔어도, 이미 가 봤던 뒤 단계로 다시 갈 수 있다
              const visited = nav ? nav.reached.includes(s.key) : done || active;
              const ahead = visited && i > currentIdx; // 가 봤던 뒤 단계
              const reached = done || active || ahead;
              const canGo = !!nav && visited && !active;
              const Item = canGo ? "button" : "div";
              return (
                <li key={s.key} aria-current={active ? "step" : undefined} className="relative flex items-start">
                  <Item
                    {...(canGo
                      ? {
                          type: "button" as const,
                          onClick: () => nav!.go(s.key),
                          title: `${s.label} 단계로 이동`,
                          "aria-label": `${i + 1}단계 ${s.label} 단계로 이동`,
                        }
                      : {})}
                    className={[
                      "group flex w-9 flex-col items-center gap-1.5 sm:w-11",
                      canGo
                        ? "cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"
                        : "cursor-default",
                    ].join(" ")}
                  >
                    {/* 점: 끝난 단계 = 파란 체크, 지금 = 노란 점 + 파란 테두리(은은히 번짐), 가 봤던 뒤 단계 = 빈 파란 테두리, 남은 단계 = 작은 회색 점 */}
                    <span className="relative flex size-4 items-center justify-center">
                      {active && <span aria-hidden="true" className="step-halo absolute inset-0 rounded-full bg-brand-blue/25" />}
                      <span
                        className={[
                          "relative flex items-center justify-center rounded-full transition-all duration-300 motion-reduce:transition-none",
                          active
                            ? "step-pop size-4 border-2 border-brand-blue bg-brand-yellow"
                            : done
                              ? "size-3.5 bg-brand-blue text-white"
                              : ahead
                                ? "size-2.5 border-2 border-brand-blue bg-white"
                                : "size-1.5 bg-gray-300",
                          canGo ? "group-hover:scale-125" : "",
                        ].join(" ")}
                      >
                        {done && (
                          <svg viewBox="0 0 24 24" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m20 6-11 11-5-5" />
                          </svg>
                        )}
                      </span>
                    </span>
                    <span
                      className={[
                        // 좁은 화면: 자리가 없어 지금 단계 이름만 보여 준다
                        "whitespace-nowrap text-[0.68rem] transition-colors duration-300 sm:block",
                        active ? "" : "hidden",
                        active ? "font-bold text-[#0f1b3d]" : reached ? "font-medium text-brand-blue/80" : "font-medium text-gray-400",
                      ].join(" ")}
                    >
                      {s.label}
                    </span>
                  </Item>
                  {/* 점 사이 간격 — 선은 위의 한 줄이 그린다 */}
                  {i < STEPS.length - 1 && <span aria-hidden="true" className="w-3 sm:w-6" />}
                </li>
              );
            })}
          </ol>
        )}
      </header>

      {/* 본문 */}
      <main
        className={[
          "relative z-[1] flex min-h-0 flex-1 flex-col px-[clamp(1rem,4vw,2.5rem)]",
          hero ? "justify-center py-10" : dockOverlay ? "pt-6" : "py-6",
          // 첫 화면(hero)은 제목·입력창·드롭존이 따로 차례로 떠오르므로(rise-in) 겹쳐 주지 않는다
          hero ? "" : stepIn,
        ].join(" ")}
      >
        <div
          className={[
            "mx-auto flex min-h-0 w-full flex-col",
            hero ? "" : "flex-1",
            centered ? "items-center text-center" : "",
          ].join(" ")}
          style={{ maxWidth }}
        >
          {/* 위쪽 동그라미 ← 뒤로 */}
          {onBack && backAt === "top" && (
            // 넓은 화면: 하단 "이전 단계"와 같은 가로 위치(왼쪽 끝에서 여백+82px). 세로 자리는 빈 칸으로 유지
            <div className="mb-2 h-[50px] self-start">
              <ArrowButton
                direction="back"
                onClick={onBack}
                className="lg:absolute lg:left-[calc(clamp(1rem,4vw,2.5rem)+82px)]"
              />
            </div>
          )}
          {(title || subtitle) && (
          <div className={hero ? "mb-8" : "mb-6"}>
            <h1
              className={[
                "font-thin [word-break:keep-all] [&_strong]:font-bold [&_strong]:text-brand-blue",
                hero
                  ? "text-[clamp(1.9rem,5vw,2.9rem)] leading-[1.22] tracking-[-0.045em] text-[#0f1b3d]"
                  : "text-[clamp(1.4rem,3.4vw,2rem)] leading-[1.3] tracking-[-0.04em] text-[#0f1b3d]",
              ].join(" ")}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                className={[
                  "leading-relaxed [word-break:keep-all]",
                  hero
                    ? "mx-auto mt-4 max-w-[46ch] text-[1.02rem] text-[#415178]"
                    : "mt-2 text-[0.95rem] text-gray-500",
                ].join(" ")}
              >
                {subtitle}
              </p>
            )}
          </div>
          )}

          <div className={hero ? "w-full" : fillViewport ? "flex min-h-0 flex-1 flex-col" : "flex-1"}>{children}</div>
        </div>
      </main>

      {/* 하단 액션 */}
      {(footer || dock || (onBack && backAt === "footer")) && (
        <footer
          ref={footerRef}
          className={[
            "bottom-0 z-[2] pt-6",
            dockOverlay ? "absolute inset-x-0" : "sticky bg-gradient-to-t from-white via-white/95 to-transparent",
          ].join(" ")}
        >
          {/* 띄운 하단 줄의 배경: 반투명 흰색 + 약한 흐림. 위쪽 48px은 서서히 생겨서 경계선이 보이지 않는다 */}
          {dockOverlay && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-white/55 backdrop-blur-[5px]"
              style={{ maskImage: DOCK_FADE_IN, WebkitMaskImage: DOCK_FADE_IN }}
            />
          )}
          <div
            className={[
              "relative",
              hero ? "" : stepIn,
              // dock(입력창)이 있으면: 버튼을 입력창 아래 선에 맞추고(items-end — 위의 추천 칩과 겹쳐 보이지 않게) 입력창과 간격을 넓힌다
              dock
                ? "mx-auto flex w-full flex-wrap items-end justify-between gap-3 px-[clamp(1rem,4vw,2.5rem)] py-4 lg:gap-8"
                : "mx-auto flex w-full flex-wrap items-center justify-between gap-3 px-[clamp(1rem,4vw,2.5rem)] py-4",
              // 진행 표시 기준: 단계 칸 44px + 간격 24px → "3 분석" 점 중심이 오른쪽 여백에서 158px, 152px 버튼(ArrowButton)이면 오른쪽 끝은 82px.
              // "이전 단계"도 왼쪽에서 같은 거리에 둬서 좌우 여백을 맞춘다.
              arrowFooter ? "lg:px-[calc(clamp(1rem,4vw,2.5rem)+82px)]" : "",
            ].join(" ")}
            style={arrowFooter ? undefined : { maxWidth }}
          >
            <div className={dock ? "lg:w-[152px] lg:flex-none" : ""}>
              {onBack && backAt === "footer" && <ArrowButton direction="back" onClick={onBack} />}
            </div>
            {/* dock(예: 인터뷰 입력창): 넓은 화면에서는 이전/다음 단계 버튼과 같은 줄 가운데, 좁은 화면에서는 버튼 위 한 줄 */}
            {dock && (
              <div className="order-first w-full lg:order-none lg:w-auto lg:min-w-0 lg:flex-1">
                <div className="mx-auto w-full" style={{ maxWidth }}>
                  {dock}
                </div>
              </div>
            )}
            <div className={["flex items-center gap-2", dock ? "lg:w-[152px] lg:flex-none lg:justify-end" : ""].join(" ")}>
              {footer}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}

/** 공용 주요 버튼 (파란 버튼, 예: "COI 조사 시작하기"). "다음 단계"와 같은 파란 그림자(.step-raised-blue) */
export function PrimaryButton({
  children,
  disabled,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${OUTLINE_BTN} step-raised-blue`}
    >
      {children}
    </button>
  );
}

