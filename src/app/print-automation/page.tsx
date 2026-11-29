import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { MarketingFooter, TrialCallout, FaqList } from "@/components/marketing-site";
import { SupportedPrinters } from "@/components/supported-printers";
import { Button } from "@/components/ui/button";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbJsonLd, faqJsonLd, pageMetadata, softwareJsonLd } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Print Automation Software for Xerox Shops & Print Counters | Printiva",
  description:
    "End-to-end print automation software for Windows print shops, cyber cafes, and xerox counters. Automate customer QR & WhatsApp file intake, page counting, Razorpay UPI checkout, B&W/color routing, and direct Win32 spooler printing.",
  path: "/print-automation",
  keywords: [
    "print automation",
    "print automation software",
    "automated printing system",
    "automatic printing software",
    "print shop automation",
    "WhatsApp print automation",
    "Windows print automation",
    "QR code print automation India",
  ],
  absoluteTitle: true,
});

const printAutomationFaqs: ReadonlyArray<readonly [string, string]> = [
  [
    "What is Printiva print automation software?",
    "Printiva automates every manual step at a print counter: customers scan your counter QR or send documents on WhatsApp, see exact page counts and live pricing, pay via UPI or cash token, and your Windows Desktop Agent prints directly to the connected laser or inkjet printer.",
  ],
  [
    "Does Printiva support WhatsApp print automation alongside QR ordering?",
    "Yes. When the Windows Desktop Agent is linked to WhatsApp, incoming customer PDFs, Word files, and photos automatically receive a configuration and payment link—eliminating manual downloads and chat scrolling.",
  ],
  [
    "Can I automate Color vs. Black & White printer selection?",
    "Yes. Printiva routes Black & White pages to your monochrome laser printer and Color pages to your color ink-tank or color laser printer automatically, even inside mixed-page PDFs.",
  ],
  [
    "How fast does automated printing start after customer payment?",
    "Paid files are pre-cached locally in the background during checkout and dispatched to the Windows Print Spooler in under 500ms—printing starts within 2 seconds without opening Acrobat or clicking Ctrl+P.",
  ],
];

export default function PrintAutomationPage() {
  return (
    <div className="min-h-screen bg-white text-ink overflow-x-clip dark:bg-[#121722] dark:text-slate-100">
      <JsonLd
        data={[
          softwareJsonLd(),
          breadcrumbJsonLd([
            ["Home", "/"],
            ["Print Automation", "/print-automation"],
          ]),
          faqJsonLd(printAutomationFaqs),
        ]}
      />
      <SiteHeader />

      <main>
        {/* Hero */}
        <section className="border-b border-line bg-gradient-to-b from-[#e8f6ee] via-[#f7fbf9] to-white dark:border-white/[0.08] dark:from-[#17232e] dark:via-[#121722] dark:to-[#121722] py-16 lg:py-24 px-6 lg:px-8">
          <div className="mx-auto max-w-4xl text-center">
            <p className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
              Print Automation Platform · Windows 10 &amp; 11
            </p>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-brand-950 dark:text-white sm:text-5xl lg:text-6xl">
              Print Automation Software Built for Real Print Shops
            </h1>
            <p className="mt-5 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg max-w-2xl mx-auto">
              Automate document intake, page counting, UPI checkout, dual-printer routing, and Windows Print Spooler execution—turning manual counter queues into a 2-second hands-free workflow.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <Button asChild size="lg" variant="primary" className="rounded-full px-7">
                <Link href="/register">Start ₹100 for 7 Days Trial</Link>
              </Button>
              <Link
                href="/download"
                className="inline-flex items-center justify-center rounded-full border border-line bg-white px-6 py-3 text-sm font-semibold text-brand-950 shadow-2xs transition hover:bg-slate-50 dark:border-white/[0.12] dark:bg-[#1c2435] dark:text-slate-100 dark:hover:bg-[#232d42]"
              >
                Download Windows Agent
              </Link>
            </div>
          </div>
        </section>

        {/* Automation Pipeline */}
        <section className="py-16 lg:py-24 px-6 lg:px-8">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl font-bold tracking-tight text-brand-950 dark:text-white sm:text-4xl">
                Every manual print counter step, automated
              </h2>
              <p className="mt-3 text-base text-slate-600 dark:text-slate-400">
                Works with your existing USB, Wi-Fi, or Ethernet printers—no proprietary kiosk hardware required.
              </p>
            </div>

            <div className="mt-12 grid gap-px rounded-2xl border border-line dark:border-white/[0.08] bg-line dark:bg-white/[0.08] overflow-hidden md:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  title: "Automated QR & WhatsApp Intake",
                  desc: "Customers scan your desk QR or message your shop WhatsApp. Printiva converts PDFs, Word, Excel, and photos into ready-to-print orders automatically.",
                },
                {
                  title: "Instant Page & Color Detection",
                  desc: "Automatically detects page counts, page ranges, color vs. monochrome selections, duplex layout, and copies before the customer checks out.",
                },
                {
                  title: "Verified UPI & Token Queue",
                  desc: "Online UPI payments unlock printing automatically via Razorpay webhooks, while pay-at-counter orders wait for single-click token approval.",
                },
                {
                  title: "Automated Win32 Print Spooling",
                  desc: "Background Windows agent (< 48 MB RAM) wakes sleeping USB printers and dispatches PDFs silently without browser print dialogs.",
                },
                {
                  title: "Automated Color / B&W Split Routing",
                  desc: "Splits mixed PDFs cleanly so B&W pages print on high-speed monochrome lasers and color sheets go only to color ink-tank printers.",
                },
                {
                  title: "Background Pre-Caching for Speed",
                  desc: "Downloads and normalizes uploaded files before checkout completes, cutting customer wait time at busy campus and office counters.",
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="bg-white dark:bg-[#171e2d] p-7 sm:p-8 hover:bg-slate-50/70 dark:hover:bg-[#1c2435] transition-colors"
                >
                  <h3 className="text-lg font-semibold text-brand-950 dark:text-white">{item.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <SupportedPrinters />

        {/* FAQ */}
        <section className="mx-auto max-w-4xl px-6 py-20 lg:py-24 lg:px-8">
          <div className="mx-auto max-w-2xl text-center mb-12">
            <h2 className="text-3xl font-bold tracking-tight text-brand-950 dark:text-white sm:text-4xl">
              Print automation questions, answered.
            </h2>
          </div>
          <FaqList items={printAutomationFaqs} />
        </section>

        <TrialCallout />
      </main>

      <MarketingFooter />
    </div>
  );
}
