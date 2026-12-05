"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { Download, Play } from "lucide-react";
import { HeroAnimatedHeading } from "@/components/hero-animated-heading";
import type { AnchorCoords } from "@/components/print-physics-canvas";
import { cn } from "@/lib/utils";

const PrintPhysicsCanvas = dynamic(
  () => import("@/components/print-physics-canvas").then((mod) => mod.PrintPhysicsCanvas),
  { ssr: false },
);

const SCROLL_STORY_STEPS = [
  {
    step: "01",
    line1: "Customer scans",
    line2: "your desk QR.",
  },
  {
    step: "02",
    line1: "Files fly straight",
    line2: "to your printer.",
  },
  {
    step: "03",
    line1: "Verified UPI pay",
    line2: "via Razorpay.",
  },
  {
    step: "04",
    line1: "Prints out paid",
    line2: "pages automatically.",
  },
] as const;

export function LandingScrollStage() {
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const heroPrinterDockRef = useRef<HTMLDivElement | null>(null);
  const howPrinterDockRef = useRef<HTMLDivElement | null>(null);
  const howQrDockRef = useRef<HTMLDivElement | null>(null);
  const howUpiDockRef = useRef<HTMLDivElement | null>(null);
  const howStageRef = useRef<HTMLDivElement | null>(null);
  const stickyBoxRef = useRef<HTMLDivElement | null>(null);

  const heroPersonBreathRef = useRef<HTMLDivElement | null>(null);
  const heroPhoneDotRef = useRef<HTMLDivElement | null>(null);
  const howPersonBreathRef = useRef<HTMLDivElement | null>(null);
  const howPhoneDotRef = useRef<HTMLDivElement | null>(null);

  const [activeStep, setActiveStep] = useState(0);
  const [personVisible, setPersonVisible] = useState(false);
  const [printerDelayDone, setPrinterDelayDone] = useState(false);
  const [is3dReady, setIs3dReady] = useState(false);
  const handleCanvasReady = useCallback(() => {
    setIs3dReady(true);
  }, []);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    if (reduced) {
      const id = window.requestAnimationFrame(() => {
        setPersonVisible(true);
        setPrinterDelayDone(true);
      });
      return () => window.cancelAnimationFrame(id);
    }

    const personTimer = window.setTimeout(() => setPersonVisible(true), 360);
    const printerTimer = window.setTimeout(() => setPrinterDelayDone(true), 760);

    return () => {
      window.clearTimeout(personTimer);
      window.clearTimeout(printerTimer);
    };
  }, []);

  const anchorsRef = useRef<AnchorCoords>({
    heroPhoneX: 0,
    heroPhoneY: 0,
    howPhoneX: 0,
    howPhoneY: 0,
    printerX: 0,
    printerY: 0,
    printerWidthPx: 320,
    printerYaw: -0.58,
    printerBankZ: 0,
    printerScaleMult: 1,
    printerVisible: true,
    qrX: 0,
    qrY: 0,
    qrScalePx: 120,
    qrVisible: false,
    upiX: 0,
    upiY: 0,
    upiVisible: false,
    heroBeamActive: true,
    howBeamActive: false,
    scrollVelocity: 0,
    scrollProgress: 0,
    stepIndex: 0,
  });

  const reMeasureRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let mouseX = 0;
    let lastScrollY = window.scrollY;
    let smoothedVel = 0;
    let rafId = 0;
    let lastReportedStep = -1;
    const startMs = performance.now();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

    const layout = {
      ready: false,
      vpW: window.innerWidth,
      vpH: window.innerHeight,
      stickyTop: window.innerWidth >= 640 ? 80 : 64,
      heroBottom: 800,
      heroDockLeft: 0,
      heroDockDocTop: 0,
      heroDockW: 200,
      heroDockH: 150,
      heroPhoneLeft: 0,
      heroPhoneDocTop: 0,
      heroPhoneW: 1,
      heroPhoneH: 1,
      hasHeroPhone: false,
      howStageDocTop: 900,
      howStageHeight: 1600,
      howStageBottom: 2500,
      stickyH: 600,
      howDockLeft: 0,
      howDockRelTop: 0,
      howDockW: 200,
      howDockH: 150,
      howQrLeft: 0,
      howQrRelTop: 0,
      howQrW: 0,
      howQrH: 0,
      hasQr: false,
      howUpiLeft: 0,
      howUpiRelTop: 0,
      howUpiW: 0,
      howUpiH: 0,
      hasUpi: false,
      howPhoneLeft: 0,
      howPhoneRelTop: 0,
      howPhoneW: 1,
      howPhoneH: 1,
      hasHowPhone: false,
    };

    const measureLayout = () => {
      const heroAnchor = heroPrinterDockRef.current;
      const howAnchor = howPrinterDockRef.current;
      const stickyBox = stickyBoxRef.current;
      const howStage = howStageRef.current;
      if (!heroAnchor || !howAnchor || !stickyBox || !howStage) return;

      const sy = window.scrollY;
      const vpW = window.innerWidth;
      const vpH = window.innerHeight;
      const hRect = heroAnchor.getBoundingClientRect();
      const tRect = howAnchor.getBoundingClientRect();
      const hsRect = howStage.getBoundingClientRect();
      const stRect = stickyBox.getBoundingClientRect();
      const heroSecRect = heroSectionRef.current?.getBoundingClientRect();
      const qrRect = howQrDockRef.current?.getBoundingClientRect();
      const upiRect = howUpiDockRef.current?.getBoundingClientRect();
      const hpRect = heroPhoneDotRef.current?.getBoundingClientRect();
      const sPhoneRect = howPhoneDotRef.current?.getBoundingClientRect();

      layout.vpW = vpW;
      layout.vpH = vpH;
      layout.stickyTop = vpW >= 640 ? 80 : 64;
      layout.heroBottom = heroSecRect ? heroSecRect.bottom + sy : hRect.bottom + sy;

      layout.heroDockLeft = hRect.left;
      layout.heroDockDocTop = hRect.top + sy;
      layout.heroDockW = hRect.width;
      layout.heroDockH = hRect.height;

      if (hpRect) {
        layout.hasHeroPhone = true;
        layout.heroPhoneLeft = hpRect.left;
        layout.heroPhoneDocTop = hpRect.top + sy;
        layout.heroPhoneW = hpRect.width;
        layout.heroPhoneH = hpRect.height;
      }

      layout.howStageDocTop = hsRect.top + sy;
      layout.howStageHeight = hsRect.height;
      layout.howStageBottom = hsRect.bottom + sy;
      layout.stickyH = stRect.height || Math.round(vpH * 0.72);

      layout.howDockLeft = tRect.left;
      layout.howDockRelTop = tRect.top - stRect.top;
      layout.howDockW = tRect.width;
      layout.howDockH = tRect.height;

      if (qrRect) {
        layout.hasQr = true;
        layout.howQrLeft = qrRect.left;
        layout.howQrRelTop = qrRect.top - stRect.top;
        layout.howQrW = qrRect.width;
        layout.howQrH = qrRect.height;
      }
      if (upiRect) {
        layout.hasUpi = true;
        layout.howUpiLeft = upiRect.left;
        layout.howUpiRelTop = upiRect.top - stRect.top;
        layout.howUpiW = upiRect.width;
        layout.howUpiH = upiRect.height;
      }
      if (sPhoneRect) {
        layout.hasHowPhone = true;
        layout.howPhoneLeft = sPhoneRect.left;
        layout.howPhoneRelTop = sPhoneRect.top - stRect.top;
        layout.howPhoneW = sPhoneRect.width;
        layout.howPhoneH = sPhoneRect.height;
      }
      layout.ready = true;
    };

    reMeasureRef.current = measureLayout;
    measureLayout();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureLayout) : null;
    if (ro) {
      if (heroSectionRef.current) ro.observe(heroSectionRef.current);
      if (howStageRef.current) ro.observe(howStageRef.current);
      if (stickyBoxRef.current) ro.observe(stickyBoxRef.current);
    }
    window.addEventListener("resize", measureLayout, { passive: true });
    window.addEventListener("load", measureLayout, { passive: true });
    void document.fonts?.ready?.then(measureLayout);

    const onPointerMove = (ev: PointerEvent) => {
      mouseX = (ev.clientX / Math.max(layout.vpW, 1) - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const applyBreathing = (el: HTMLDivElement | null, elapsed: number, phaseOffset: number) => {
      if (!el || reducedMotion) return;
      const breath = Math.sin(elapsed * 1.65 + phaseOffset);
      const liftY = breath * -3.5;
      const scaleY = 1 + breath * 0.013;
      const scaleX = 1 - breath * 0.005;
      const swayDeg = Math.sin(elapsed * 0.9 + phaseOffset) * 0.65 + mouseX * 0.85;
      el.style.transform = `translate3d(0, ${liftY}px, 0) scale(${scaleX}, ${scaleY}) rotate(${swayDeg}deg)`;
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (!layout.ready) {
        measureLayout();
        if (!layout.ready) return;
      }

      const elapsed = (now - startMs) / 1000;
      const curScroll = window.scrollY;
      const rawVel = Math.abs(curScroll - lastScrollY);
      lastScrollY = curScroll;
      smoothedVel = smoothedVel * 0.85 + rawVel * 0.15;

      const heroVisible = layout.heroBottom - curScroll > 80;
      const hsTop = layout.howStageDocTop - curScroll;
      const hsBottom = layout.howStageBottom - curScroll;
      const hsVisible = hsTop < layout.vpH * 0.85 && hsBottom > 120;

      // Living breathing human characters only while their section is in view
      if (heroVisible) {
        applyBreathing(heroPersonBreathRef.current, elapsed, 0);
      }
      if (hsVisible) {
        applyBreathing(howPersonBreathRef.current, elapsed, 1.1);
      }

      const endScroll = Math.max(layout.howStageDocTop - 84, 1);
      const rawTravel = Math.max(0, Math.min(1, curScroll / endScroll));
      const travelT = rawTravel * rawTravel * (3 - 2 * rawTravel);

      const scrollable = Math.max(layout.howStageHeight - layout.stickyH, 1);
      const howProgress = Math.max(0, Math.min(1, (-hsTop + layout.stickyTop) / scrollable));

      const nextStepIdx =
        howProgress >= 0.68
          ? 3
          : howProgress >= 0.45
            ? 2
            : howProgress >= 0.22
              ? 1
              : 0;
      if (nextStepIdx !== lastReportedStep) {
        lastReportedStep = nextStepIdx;
        setActiveStep(nextStepIdx);
      }

      const naturalStickyVpTop = hsTop;
      const maxStickyVpTop = layout.howStageDocTop + layout.howStageHeight - layout.stickyH - curScroll;
      const stickyVpTop = Math.min(maxStickyVpTop, Math.max(layout.stickyTop, naturalStickyVpTop));

      const hTop = layout.heroDockDocTop - curScroll;
      const tTop = stickyVpTop + layout.howDockRelTop;
      const tBottom = tTop + layout.howDockH;

      // Lerp center coordinates smoothly from Hero Right -> How-It-Works Left
      const hCx = layout.heroDockLeft + layout.heroDockW * 0.5;
      const hCy = hTop + layout.heroDockH * 0.5;
      const tCx = layout.howDockLeft + layout.howDockW * 0.5;
      const tCy = tTop + layout.howDockH * 0.5;

      const printerX = hCx + (tCx - hCx) * travelT;
      const printerY = hCy + (tCy - hCy) * travelT;
      const printerWidthPx = layout.heroDockW + (layout.howDockW - layout.heroDockW) * travelT;

      // Smooth continuous 3D rotation (360° + 60° turn) with zero sudden pop:
      const smoothTurn = travelT * (Math.PI * 2 + 1.05);
      const stepRotate = howProgress * 0.32;
      const printerYaw = -0.55 + smoothTurn + stepRotate;
      const printerBankZ = Math.sin(travelT * Math.PI) * 0.12;
      const printerScaleMult = 1 + Math.max(0, (howProgress - 0.7) / 0.3) * 0.04 * travelT;

      const pastHowBottom = tBottom < -40;
      const printerVisible = !pastHowBottom && printerY > -180 && printerY < layout.vpH + 180;

      anchorsRef.current = {
        heroPhoneX: layout.hasHeroPhone ? layout.heroPhoneLeft + layout.heroPhoneW * 0.5 : 0,
        heroPhoneY: layout.hasHeroPhone ? (layout.heroPhoneDocTop - curScroll) + layout.heroPhoneH * 0.5 : 0,
        howPhoneX: layout.hasHowPhone ? layout.howPhoneLeft + layout.howPhoneW * 0.5 : 0,
        howPhoneY: layout.hasHowPhone ? stickyVpTop + layout.howPhoneRelTop + layout.howPhoneH * 0.5 : 0,
        printerX,
        printerY,
        printerWidthPx,
        printerYaw,
        printerBankZ,
        printerScaleMult,
        printerVisible,
        qrX: layout.hasQr ? layout.howQrLeft + layout.howQrW * 0.5 : 0,
        qrY: layout.hasQr ? stickyVpTop + layout.howQrRelTop + layout.howQrH * 0.5 : 0,
        qrScalePx: layout.hasQr ? layout.howQrW : 120,
        qrVisible: hsVisible && nextStepIdx === 0,
        upiX: layout.hasUpi ? layout.howUpiLeft + layout.howUpiW * 0.5 : 0,
        upiY: layout.hasUpi ? stickyVpTop + layout.howUpiRelTop + layout.howUpiH * 0.5 : 0,
        upiVisible: hsVisible && nextStepIdx === 2,
        heroBeamActive: heroVisible,
        howBeamActive: hsVisible && nextStepIdx === 1,
        scrollVelocity: smoothedVel,
        scrollProgress: howProgress,
        stepIndex: nextStepIdx,
      };
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", measureLayout);
      window.removeEventListener("load", measureLayout);
      window.removeEventListener("pointermove", onPointerMove);
      reMeasureRef.current = null;
    };
  }, []);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => reMeasureRef.current?.());
    const settleId = window.setTimeout(() => reMeasureRef.current?.(), 340);
    const fadeId = window.setTimeout(() => reMeasureRef.current?.(), 750);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(settleId);
      window.clearTimeout(fadeId);
    };
  }, [activeStep, personVisible]);

  const currentStep = SCROLL_STORY_STEPS[activeStep] ?? SCROLL_STORY_STEPS[0];

  return (
    <>
      {/* Real 3D Three.js Stage loads immediately in background and fades in cleanly after text + person appear */}
      <PrintPhysicsCanvas
        anchorsRef={anchorsRef}
        onReady={handleCanvasReady}
        visible={is3dReady && printerDelayDone}
      />

      {/* ━━━ HERO SECTION ━━━ */}
      <section
        ref={heroSectionRef}
        className="relative sm:min-h-[calc(100svh-4rem)] flex flex-col justify-between sm:justify-center overflow-x-clip border-b border-line dark:border-white/[0.08]"
      >
        <div className="absolute inset-0 -z-20 bg-gradient-to-b from-[#e8f6ee] via-[#f7fbf9] to-sky-50/75 dark:from-[#17232e] dark:via-[#121722] dark:to-[#172030]" />
        <div
          className="hidden dark:block absolute inset-0 -z-10 pointer-events-none bg-[radial-gradient(ellipse_78%_54%_at_50%_18%,rgba(16,185,129,0.14),rgba(56,189,248,0.08)_48%,transparent_76%)]"
          aria-hidden="true"
        />

        {/* Centered Headline & CTAs (always crisp z-20 in front of background man & 3D printer) */}
        <div className="relative z-20 mx-auto max-w-3xl px-5 sm:px-6 pt-14 pb-4 sm:pt-24 sm:pb-8 lg:px-8 w-full flex flex-col items-center text-center">
          <HeroAnimatedHeading />

          <p className="reveal reveal-d2 mt-5 sm:mt-6 max-w-[34ch] sm:max-w-lg mx-auto text-[15px] sm:text-base leading-[1.6] text-slate-600 dark:text-slate-300 font-normal text-center">
            No WhatsApp downloads or pen drives. Works on any Windows printer.
          </p>

          <div className="reveal reveal-d3 mt-8 sm:mt-10 flex flex-col items-center gap-4 w-full">
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 w-full">
              <Link
                href="/register"
                className="btn-dir btn-dir-emerald inline-flex items-center justify-center w-[240px] sm:w-auto h-11 px-6 rounded-full bg-emerald-600 text-white hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-md hover:shadow-emerald-600/25 dark:bg-emerald-500 dark:text-slate-950 text-sm font-semibold shadow-sm shadow-emerald-600/15 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.38),0_12px_28px_-8px_rgba(16,185,129,0.42)] active:scale-[0.98] whitespace-nowrap"
              >
                Try 7 days for ₹100
              </Link>

              <a
                href="#how-it-works-simulation"
                className="btn-dir btn-dir-light group inline-flex items-center justify-center gap-2 w-[240px] sm:w-auto h-11 px-6 rounded-full border border-slate-300/85 bg-white/95 text-slate-800 hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-md shadow-2xs active:scale-[0.98] dark:border-white/[0.15] dark:bg-[#1c2435] dark:text-slate-100 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_10px_24px_-10px_rgba(0,0,0,0.55)] text-sm font-medium whitespace-nowrap"
              >
                <Play className="size-3.5 fill-current shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:scale-110" />
                <span>See how it works</span>
              </a>
            </div>

            <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <Link
                href="/download"
                className="group font-medium text-emerald-800 hover:text-emerald-950 dark:text-emerald-400 dark:hover:text-emerald-300 hover:underline inline-flex items-center gap-1 transition-all duration-200 hover:-translate-y-0.5"
              >
                Download for Windows (v1.8.43)
                <Download className="size-3 text-emerald-800 dark:text-emerald-400 transition-transform duration-200 group-hover:translate-y-0.5" />
              </Link>
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
              <Link
                href="/download#previous-versions"
                className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:underline"
              >
                Older versions
              </Link>
            </div>
          </div>
        </div>

        {/* Dedicated Bottom Background Visual Stage (receded behind text & buttons) */}
        <div className="relative z-0 opacity-75 sm:opacity-80 w-full h-[175px] sm:h-0 mt-5 sm:mt-0 pointer-events-none select-none shrink-0">
          {/* Left Hero Actor: Living Breathing Person fades in softly after hero text */}
          <div
            className={cn(
              "absolute bottom-0 left-3 sm:left-3 lg:left-[4%] z-0 w-[124px] sm:w-[215px] md:w-[255px] lg:w-[305px] xl:w-[335px] transition-all duration-700 ease-out",
              personVisible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4",
            )}
          >
            <div ref={heroPersonBreathRef} className="relative origin-bottom will-change-transform">
              <Image
                src="/hero-person-phone.webp"
                alt="Customer sending PDF directly from smartphone to Printiva printer"
                width={787}
                height={952}
                priority
                fetchPriority="high"
                sizes="(max-width: 640px) 124px, (max-width: 1024px) 255px, 335px"
                className="w-full h-auto object-contain"
              />
              <div
                ref={heroPhoneDotRef}
                className="pointer-events-none absolute right-[8%] top-[42%] size-px opacity-0"
                aria-hidden="true"
              />
            </div>
          </div>

          {/* Right Hero Dock: 3D Printer renders smoothly once WebGL is ready & Beat 3 arrives */}
          <div
            ref={heroPrinterDockRef}
            className="absolute bottom-2 sm:bottom-20 lg:bottom-24 right-3 sm:right-6 lg:right-[6%] z-0 w-[140px] sm:w-[190px] md:w-[225px] lg:w-[255px] xl:w-[275px] aspect-[4/3] flex items-center justify-center"
            aria-hidden="true"
          />
        </div>
      </section>

      {/* ━━━ HOW IT WORKS: MOBILE (TOP PRINTER / MID TEXT / BOTTOM MAN) · DESKTOP (LEFT / CENTER / RIGHT) ━━━ */}
      <section
        id="how-it-works-simulation"
        className="relative border-b border-line dark:border-white/[0.08]"
      >
        <div
          className="absolute inset-0 -z-20 bg-gradient-to-b from-sky-50/75 via-[#f9fcfb] to-emerald-50/55 dark:from-[#172030] dark:via-[#121722] dark:to-[#162129]"
          aria-hidden="true"
        />
        <div
          className="hidden dark:block absolute inset-0 -z-10 pointer-events-none bg-[radial-gradient(ellipse_62%_55%_at_50%_50%,rgba(56,189,248,0.10),rgba(16,185,129,0.08)_52%,transparent_78%)]"
          aria-hidden="true"
        />
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div ref={howStageRef} className="relative min-h-[195vh] sm:min-h-[200vh] lg:min-h-[205vh]">
            <div
              ref={stickyBoxRef}
              className="sticky top-16 sm:top-20 z-20 min-h-[calc(100svh-4rem)] sm:min-h-[calc(100svh-5rem)] flex flex-col lg:flex-row items-center justify-between gap-2 lg:gap-4 py-4 sm:py-6"
            >
              {/* MOBILE TOP / DESKTOP LEFT: Real 3D Printer */}
              <div className="order-1 w-full lg:w-[27%] pt-7 sm:pt-8 lg:pt-0 h-[180px] sm:h-[215px] lg:h-[420px] flex items-center justify-center shrink-0">
                <div
                  ref={howPrinterDockRef}
                  className="w-[145px] sm:w-[195px] lg:w-[255px] aspect-[4/3]"
                  aria-hidden="true"
                />
              </div>

              {/* MOBILE MIDDLE / DESKTOP CENTER: Background Faded Razorpay Shield (Step 03) + LARGE Rising Bold Text */}
              <div className="order-2 w-full lg:w-[46%] relative z-20 flex flex-col items-center justify-center text-center px-3 sm:px-6 py-4 my-auto">
                <div
                  ref={howUpiDockRef}
                  className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-36 w-36 sm:h-44 sm:w-44 -z-10"
                  aria-hidden="true"
                />

                <div className="overflow-hidden py-1 relative z-10">
                  <h2
                    key={currentStep.step}
                    className="animate-step-enter text-[2.15rem] sm:text-5xl lg:text-[3.35rem] xl:text-[3.85rem] font-bold tracking-[-0.035em] text-brand-950 dark:text-white leading-[1.06] max-w-2xl mx-auto"
                  >
                    <span className="block">{currentStep.line1}</span>
                    <span className="block text-emerald-700 dark:text-emerald-400">
                      {currentStep.line2}
                    </span>
                  </h2>
                </div>
              </div>

              {/* MOBILE BOTTOM / DESKTOP RIGHT: QR Scanner (Step 01 only) + Customer With Phone */}
              <div className="order-3 w-full lg:w-[27%] h-[165px] sm:h-[210px] lg:h-[420px] flex items-end justify-center pb-0 shrink-0">
                {/* 3D Acrylic QR Stand beside customer — hidden after Step 01 */}
                <div
                  ref={howQrDockRef}
                  className={cn(
                    "pointer-events-none mb-6 sm:mb-14 aspect-square shrink-0 transition-all duration-300",
                    activeStep === 0
                      ? "w-[74px] sm:w-[96px] lg:w-[112px] mr-2 opacity-100 scale-100"
                      : "w-0 mr-0 opacity-0 scale-75",
                  )}
                  aria-hidden="true"
                />

                {/* Customer With Phone at the bottom on mobile, right on desktop */}
                <div
                  className={cn(
                    "pointer-events-none select-none w-[112px] sm:w-[155px] lg:w-[205px] transition-all duration-500",
                    activeStep <= 2
                      ? "opacity-100 translate-y-0 scale-100"
                      : "opacity-35 translate-y-2 scale-95",
                  )}
                >
                  <div ref={howPersonBreathRef} className="relative origin-bottom will-change-transform">
                    <Image
                      src="/hero-person-phone.webp"
                      alt="Customer scanning Printiva counter QR with smartphone"
                      width={787}
                      height={952}
                      loading="lazy"
                      sizes="(max-width: 640px) 112px, 205px"
                      style={{
                        maskImage: "linear-gradient(to bottom, black 78%, transparent 100%)",
                        WebkitMaskImage: "linear-gradient(to bottom, black 78%, transparent 100%)",
                      }}
                      className="w-full h-auto object-contain scale-x-[-1]"
                    />
                    <div
                      ref={howPhoneDotRef}
                      className="pointer-events-none absolute left-[10%] top-[42%] size-px opacity-0"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
