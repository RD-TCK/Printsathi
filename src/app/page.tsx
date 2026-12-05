import Link from "next/link";
import { ArrowRight, Check, Download, X } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { FaqList, MarketingFooter, faqItems, workflowSteps } from "@/components/marketing-site";
import { Button } from "@/components/ui/button";
import { LandingScrollStage } from "@/components/landing-scroll-stage";
import { StatsStrip } from "@/components/stats-strip";
import { SupportedPrinters } from "@/components/supported-printers";
import { JsonLd } from "@/components/json-ld";
import { faqJsonLd, howToJsonLd, pageMetadata, softwareJsonLd, webPageJsonLd } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Printiva — Printing Software & Print Automation System for Xerox Shops",
  description:
    "India's automated printing software and photocopy shop system. Customers scan your counter QR, upload files, and pay via UPI; your Windows printer prints automatically in 2 seconds. Start 7-day trial for ₹100.",
  path: "/",
  keywords: [
    "printing software",
    "print automation software",
    "printing software for Windows",
    "photocopy software",
    "photocopy shop software",
    "xerox shop software",
    "print shop management software",
    "cyber cafe printing software",
  ],
  absoluteTitle: true,
});

export default function Home() {
  return (
    <div className="min-h-screen bg-white text-ink overflow-x-clip dark:bg-[#121722] dark:text-slate-100">
      <JsonLd
        data={[
          webPageJsonLd({
            title: "Printiva — Printing Software & Print Automation System for Xerox Shops",
            description:
              "India's automated printing software and photocopy shop system. Customers scan your counter QR, upload files, and pay via UPI; your Windows printer prints automatically in 2 seconds.",
            path: "/",
          }),
          softwareJsonLd(),
          faqJsonLd(faqItems),
          howToJsonLd({
            name: "How Printiva automates printing from phone to Windows printer",
            description:
              "Customers scan a shop counter QR code, upload documents, pay via UPI or cash, and the Windows Desktop Agent prints automatically.",
            steps: workflowSteps,
          }),
        ]}
      />
      <SiteHeader heroSurface />

      <main className="relative isolate">
        {/* Hero + Scroll-Driven Right->Left Printer & How It Works 3D Simulation */}
        <LandingScrollStage />

        {/* Solid Foreground Sections sit at z-20 above PrintPhysicsCanvas (z-10) */}
        <div className="relative z-20 bg-white dark:bg-[#121722]">
          {/* ━━━ SPECS STRIP (Scroll Reveal) ━━━ */}
          <StatsStrip />

          {/* ━━━ BEFORE vs AFTER VISUAL COMPARISON ━━━ */}
          <section className="py-14 sm:py-20 lg:py-24 px-4 sm:px-6 lg:px-8 font-sans">
            <div className="mx-auto max-w-5xl">
              <h2 className="text-center font-sans text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-brand-950 dark:text-white leading-[1.12]">
                Skip the counter chaos.
              </h2>

              <div className="mt-8 sm:mt-10 grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
                {/* Left: Manual Counter */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 sm:p-8 dark:border-white/10 dark:bg-[#151b28]">
                  <span className="block font-sans text-base font-bold tracking-[-0.02em] text-slate-900 dark:text-slate-100">
                    Manual counter
                  </span>

                  <div className="mt-5 space-y-3">
                    {[
                      "Download files from WhatsApp",
                      "Plug in customer pen drives",
                      "Count pages and calculate rates",
                      "Check UPI and click Ctrl+P",
                    ].map((item) => (
                      <div
                        key={item}
                        className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 font-sans text-sm font-medium text-slate-600 dark:border-white/10 dark:bg-[#192030] dark:text-slate-300"
                      >
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400 dark:bg-white/10 dark:text-slate-400">
                          <X className="size-3" />
                        </span>
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: With Printiva */}
                <div className="rounded-2xl border border-emerald-200 bg-white p-6 sm:p-8 shadow-sm transition-transform duration-200 hover:-translate-y-0.5 dark:border-emerald-500/30 dark:bg-[#182230] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_20px_48px_-16px_rgba(0,0,0,0.55)]">
                  <span className="block font-sans text-base font-bold tracking-[-0.02em] text-brand-950 dark:text-white">
                    With Printiva
                  </span>

                  <div className="mt-5 space-y-3">
                    {[
                      "Customer uploads via desk QR",
                      "Zero files or USB drives on PC",
                      "Auto page count and UPI check",
                      "Prints straight to your printers",
                    ].map((item) => (
                      <div
                        key={item}
                        className="flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 font-sans text-sm font-medium text-brand-950 dark:border-emerald-500/20 dark:bg-[#132620] dark:text-slate-100"
                      >
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white dark:bg-emerald-500 dark:text-slate-950">
                          <Check className="size-3" />
                        </span>
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ━━━ WHATSAPP + ₹100 TRIAL HIGHLIGHTS ━━━ */}
          <section className="border-t border-slate-200 dark:border-white/10 font-sans">
            <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-white/10">
                {/* WhatsApp Ordering Support */}
                <div className="py-12 sm:py-14 md:pr-10 flex flex-col justify-between">
                  <div>
                    <div aria-label="WhatsApp" className="inline-flex items-center">
                      <svg viewBox="0 0 32 32" className="size-8" fill="none" aria-hidden="true">
                        <circle cx="16" cy="16" r="16" fill="#25D366" />
                        <path
                          fillRule="evenodd"
                          clipRule="evenodd"
                          d="M16 7.4C11.25 7.4 7.4 11.21 7.4 15.92c0 1.69.5 3.34 1.45 4.74l-.95 3.45 3.55-.93a8.63 8.63 0 0 0 4.55 1.28c4.75 0 8.6-3.82 8.6-8.54C24.6 11.21 20.75 7.4 16 7.4Zm4.99 12.1c-.21.58-1.21 1.1-1.69 1.17-.43.06-.99.09-1.6-.1a14.4 14.4 0 0 1-1.45-.54c-2.55-1.1-4.21-3.68-4.34-3.85-.13-.17-1.03-1.37-1.03-2.62 0-1.25.65-1.86.88-2.11.23-.25.5-.31.67-.31h.48c.15 0 .36-.06.56.43.21.51.72 1.76.78 1.89.06.13.1.28.02.45-.08.17-.13.28-.25.43-.13.15-.27.33-.38.44-.13.13-.26.27-.11.53.15.25.67 1.11 1.44 1.8.99.88 1.83 1.16 2.09 1.29.25.13.4.11.55-.06.15-.17.63-.73.8-.98.17-.25.33-.21.56-.13.23.08 1.47.69 1.72.81.25.13.42.19.48.3.06.1.06.6-.15 1.18Z"
                          fill="#FFFFFF"
                        />
                      </svg>
                    </div>
                    <h2 className="mt-4 font-sans text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-brand-950 dark:text-white leading-[1.15]">
                      Print from WhatsApp too.
                    </h2>
                    <p className="mt-3 font-sans text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300 max-w-md">
                      Customers message PDFs to your shop number, pay from a link, and your printer starts automatically.
                    </p>
                  </div>

                  <div className="mt-6">
                    <Link
                      href="/features"
                      className="btn-dir btn-dir-light group inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 font-sans text-sm font-semibold text-brand-950 dark:border-white/10 dark:bg-[#1a2232] dark:text-white"
                    >
                      All features
                      <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-1" />
                    </Link>
                  </div>
                </div>

                {/* ₹100 7-Day Trial Plan */}
                <div className="py-12 sm:py-14 md:pl-10 flex flex-col justify-between">
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-sans text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-brand-950 dark:text-white tabular-nums">
                        ₹100
                      </span>
                      <span className="font-sans text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        7-day trial
                      </span>
                    </div>
                    <h2 className="mt-3 font-sans text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-brand-950 dark:text-white leading-[1.15]">
                      Test it on your counter PC.
                    </h2>
                    <p className="mt-3 font-sans text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300 max-w-md">
                      Includes QR and WhatsApp ordering. Continue for ₹699/month with 0% per-order commission.
                    </p>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <Link
                      href="/register"
                      className="btn-dir btn-dir-dark inline-flex items-center justify-center rounded-xl bg-brand-950 px-5 py-2.5 font-sans text-sm font-semibold text-white hover:-translate-y-0.5 hover:shadow-md dark:bg-emerald-500 dark:text-slate-950"
                    >
                      Try 7 days for ₹100
                    </Link>
                    <Link
                      href="/pricing"
                      className="btn-dir btn-dir-light inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 font-sans text-sm font-semibold text-slate-700 dark:border-white/10 dark:bg-[#1a2232] dark:text-slate-200"
                    >
                      Compare plans
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ━━━ WINDOWS AGENT ━━━ */}
          <section className="bg-slate-50/75 dark:bg-[#161d2b] py-14 sm:py-20 lg:py-24 relative overflow-hidden text-ink dark:text-slate-100 border-y border-line dark:border-white/[0.09]">
            <div
              className="hidden dark:block pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_60%_at_75%_50%,rgba(16,185,129,0.09),transparent_72%)]"
              aria-hidden="true"
            />
            <div className="relative mx-auto max-w-7xl px-5 sm:px-6 lg:px-8">
              <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-10 lg:gap-12 items-center">
                <div>
                  <h2 className="text-2xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-brand-950 dark:text-white">
                    The Windows Desktop Agent
                  </h2>
                  <p className="mt-3 sm:mt-4 text-sm sm:text-lg leading-relaxed text-slate-600 dark:text-slate-300">
                    Browsers cannot control paper trays or talk directly to USB drivers. Printiva runs a tray service that hands paid files to the Windows Print Spooler without manual dialogs.
                  </p>
                  <div className="mt-6 sm:mt-8 flex flex-col sm:flex-row gap-3">
                    <Button asChild variant="primary" className="w-full sm:w-auto">
                      <Link href="/download">
                        <Download className="size-4" />
                        Download v1.8.45 (.exe)
                      </Link>
                    </Button>
                    <Link
                      href="/download#previous-versions"
                      className="btn-dir btn-dir-light inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-brand-950 shadow-2xs hover:-translate-y-0.5 hover:shadow-sm active:scale-[0.98] dark:border-white/[0.14] dark:bg-[#1d2536] dark:text-slate-100"
                    >
                      Old Agent Versions
                    </Link>
                    <Link
                      href="/shop/printer"
                      className="btn-dir btn-dir-light inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-line bg-white px-5 py-2.5 text-sm font-semibold text-brand-950 shadow-2xs hover:-translate-y-0.5 hover:shadow-sm active:scale-[0.98] dark:border-white/[0.14] dark:bg-[#1d2536] dark:text-slate-100"
                    >
                      Setup Guide
                    </Link>
                  </div>
                </div>

                {/* Technical Spec Card */}
                <div className="rounded-2xl border border-line bg-white p-5 sm:p-7 shadow-2xs space-y-3.5 dark:border-white/[0.12] dark:bg-[#1a2232] dark:bg-gradient-to-b dark:from-[#212a3e] dark:to-[#182030] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_20px_48px_-16px_rgba(0,0,0,0.55)]">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/[0.08] pb-3 text-xs">
                    <span className="font-semibold text-brand-950 dark:text-white">System Specification</span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400 font-mono">
                      v1.8.45 Release
                    </span>
                  </div>
                  {[
                    ["Operating System", "Windows 10 / 11 (64-bit)"],
                    ["Memory Footprint", "< 48 MB RAM"],
                    ["Supported Protocols", "USB, Wi-Fi, Ethernet, WSD"],
                    ["Spool Latency", "< 500ms Dispatch"],
                    ["Spooler Driver", "Direct Win32 Print Spooler API"],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-4 py-1.5 text-xs font-mono border-b border-slate-100 dark:border-white/[0.06] last:border-b-0">
                      <span className="text-slate-500 dark:text-slate-400">{label}</span>
                      <span className={`font-medium text-right ${label === "Spool Latency" ? "text-emerald-700 dark:text-emerald-400 font-bold" : "text-brand-950 dark:text-slate-200"}`}>
                        {value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* ━━━ FAQ ━━━ */}
          <section id="faq-section" className="mx-auto max-w-4xl px-5 sm:px-6 py-14 sm:py-20 lg:py-24 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-brand-950 dark:text-white">
                Frequently asked questions.
              </h2>
              <p className="mt-3 text-sm sm:text-lg leading-relaxed text-muted">
                Setup, printer compatibility, payments, and trial terms.
              </p>
            </div>
            <div className="mt-8 sm:mt-10">
              <FaqList />
            </div>
          </section>

          {/* ━━━ SUPPORTED PRINTERS AUTO-SCROLL ABOVE FOOTER ━━━ */}
          <SupportedPrinters />
        </div>
      </main>

      <MarketingFooter />
    </div>
  );
}
