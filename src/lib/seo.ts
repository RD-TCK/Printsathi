import type { Metadata } from "next";
import { getAppUrl } from "@/lib/env";

export const SITE_NAME = "Printiva";
export const SITE_TAGLINE = "#1 Print Automation Software & Photocopy Management System";
export const SITE_ALTERNATE_NAMES = [
  "printiva.co.in",
  "printiva.in",
  "www.printiva.co.in",
  "Printiva App",
  "Printiva Software",
  "Printiva India",
  "Printiva Agent",
  "Printiva Desktop",
  "Printiva Shop",
  "Printiva QR",
  "Printsathi",
  "PrintSathi",
  "PrintSaathi",
  "Print Sathi",
  "Print Saathi",
  "Printsathi App",
  "PrintSaathi App",
  "Print iva",
  "Printeva",
  "Printiwa",
  "Printva",
  "Printivia",
  "Printvia",
  "Prinitva",
  "Prentiva",
  "Prntiva",
  "Pritiva",
  "Preentiva",
  "Printivaa",
  "Printivva",
  "Printivo",
  "Printia",
  "Printeewa",
] as const;

export const SITE_DESCRIPTION =
  "Printiva is India's leading print automation software and photocopy management system for print shops, xerox stores, and cyber cafes. Customers scan a counter QR code, upload documents from their phone, and paid files print automatically on your Windows printer.";

export const SITE_KEYWORDS = [
  "printing software",
  "print automation software",
  "printing software for Windows",
  "printing software for shop",
  "photocopy software",
  "photocopy shop software",
  "photocopy billing software",
  "photostat shop software",
  "photostate shop software",
  "photocopy machine software",
  "xerox shop software",
  "zerox shop software",
  "zerox billing software",
  "xeros shop software",
  "xeros software",
  "xerox shop billing software",
  "xerox counter software",
  "xerox automation",
  "print shop management software",
  "automatic printing software",
  "print out software",
  "printout shop software",
  "printout billing software",
  "photo copy software",
  "digital printing service",
  "cyber cafe printing software",
  "cyber cafe billing and printing software",
  "CSC center printing software",
  "college print shop software",
  "campus printing automation",
  "stationery shop printing software",
  "cloud printing software India",
  "print queue management software",
  "print shop billing software",
  "automatic print spooler software",
  "self service printing India",
  "self service print kiosk software",
  "unattended printing software",
  "QR code printing software",
  "QR scan and print",
  "scan QR to print",
  "scan and print software",
  "UPI print shop software",
  "UPI QR print counter",
  "WhatsApp print bot",
  "WhatsApp to printer software",
  "WhatsApp auto print software",
  "WhatsApp document printing software",
  "Windows printer automation",
  "B&W and color split printing",
  "bulk PDF printing software",
  "auto page count print calculator",
  "PDF page count billing software",
  "document printing online",
  "online printing service India",
  "xerox shop billing and printing",
  "colour printout near me",
  "print shop near me",
  "pay and print",
  "Printiva",
  "Printiva software",
  "Printiva download",
  "Printiva App",
  "Printsathi",
  "PrintSathi",
  "PrintSaathi",
  "Printsathi download",
  "PrintSaathi app",
  "Printeva",
  "Printiwa",
  "Printva",
  "Printvia",
  "Prinitva",
  "Prentiva",
  "Prntiva",
  "Print iva",
];

export function siteUrl(path = "/") {
  return new URL(path, `${getAppUrl()}/`).toString();
}

/** Per-page metadata with a canonical URL and matching Open Graph / Twitter cards. */
export function pageMetadata({
  title,
  description,
  path,
  keywords,
  absoluteTitle = false,
  locale = "en_IN",
}: {
  title: string;
  description: string;
  path: string;
  keywords?: string[];
  absoluteTitle?: boolean;
  locale?: string;
}): Metadata {
  const socialTitle = absoluteTitle ? title : `${title} | ${SITE_NAME}`;
  const ogImage = siteUrl("/opengraph-image");
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    keywords: keywords ? Array.from(new Set([...keywords, ...SITE_KEYWORDS])) : SITE_KEYWORDS,
    alternates: {
      canonical: path,
      languages: {
        "en-IN": path,
        "x-default": path,
      },
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    openGraph: {
      title: socialTitle,
      description,
      url: path,
      siteName: SITE_NAME,
      locale,
      type: "website",
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: `${SITE_NAME} — ${SITE_TAGLINE}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: [ogImage],
    },
  };
}

/** Keeps private workspaces and token-bearing pages out of search indexes. */
export const NO_INDEX: Metadata["robots"] = { index: false, follow: false };

const organizationId = () => `${siteUrl("/")}#organization`;
const websiteId = () => `${siteUrl("/")}#website`;
const softwareId = () => `${siteUrl("/")}#software`;

export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": organizationId(),
    name: SITE_NAME,
    alternateName: [...SITE_ALTERNATE_NAMES],
    legalName: "Printiva Inc.",
    url: siteUrl("/"),
    logo: siteUrl("/icon.png"),
    description: SITE_DESCRIPTION,
    disambiguatingDescription:
      "Printiva (formerly Printsathi / PrintSaathi, also searched as Printiva App, printiva.co.in, Printeva, or Printiwa) is India's automated QR-to-printer and photocopy shop management software for Windows.",
    sameAs: ["https://github.com/RD-TCK/Printsathi"],
    brand: {
      "@type": "Brand",
      name: SITE_NAME,
      alternateName: [...SITE_ALTERNATE_NAMES],
      logo: siteUrl("/icon.png"),
      url: siteUrl("/"),
    },
    areaServed: { "@type": "Country", name: "India" },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer support",
      url: siteUrl("/contact"),
      areaServed: "IN",
      availableLanguage: ["en", "hi"],
    },
    knowsAbout: [
      "Print automation software",
      "Photocopy software",
      "Printing software",
      "Xerox shop software",
      "Zerox shop software",
      "Photostat and xerox billing software",
      "Digital printing service",
      "Print shop management software",
      "QR code ordering",
      "Self-service QR print kiosk",
      "WhatsApp document printing automation",
      "Online payments for print shops",
      "Color and monochrome split print routing",
      "Automatic print spooling",
      "Windows Print Spooler automation",
    ],
  };
}

export function websiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": websiteId(),
    name: SITE_NAME,
    alternateName: [`${SITE_NAME} — ${SITE_TAGLINE}`, ...SITE_ALTERNATE_NAMES],
    url: siteUrl("/"),
    description: SITE_DESCRIPTION,
    inLanguage: "en-IN",
    about: { "@id": organizationId() },
    publisher: { "@id": organizationId() },
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", "#stats-strip", "#faq-section"],
    },
    potentialAction: {
      "@type": "SearchAction",
      target: `${siteUrl("/shops")}?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };
}

export function softwareJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": softwareId(),
    name: `${SITE_NAME} — Print Automation Software & Photocopy System`,
    alternateName: [
      "Print Automation Software",
      "Photocopy Software",
      "Printing Software",
      "Xerox Shop Software",
      "Zerox Shop Software",
      "Print Shop Management Software",
      ...SITE_ALTERNATE_NAMES,
    ],
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Print Shop Management & Windows Print Spooler Automation",
    operatingSystem: "Web, Windows 10, Windows 11 (64-bit)",
    softwareVersion: "1.8.43",
    memoryRequirements: "48 MB RAM",
    downloadUrl: siteUrl("/api/agent/download"),
    installUrl: siteUrl("/download"),
    screenshot: [siteUrl("/opengraph-image"), siteUrl("/hero-printer.webp")],
    softwareHelp: { "@type": "WebPage", url: siteUrl("/how-it-works") },
    inLanguage: ["en-IN", "hi-IN"],
    url: siteUrl("/"),
    description:
      "India's #1 print automation software and photocopy management system. Automate customer QR document intake, instant per-page pricing, Razorpay UPI payments, and physical Windows printing.",
    disambiguatingDescription:
      "Official Printiva Windows Desktop Agent and cloud portal (formerly PrintSathi / PrintSaathi) connecting smartphone QR document uploads directly to Windows USB, Wi-Fi, and LAN printers.",
    keywords: SITE_KEYWORDS.join(", "),
    author: { "@id": organizationId() },
    creator: { "@id": organizationId() },
    publisher: { "@id": organizationId() },
    featureList: [
      "Automated native Windows printing without manual download",
      "QR-code ordering from customer phone with zero app installation",
      "Instant PDF, Word, Excel, and image auto-pricing and page-counting",
      "Split-queue hardware routing for color and monochrome printers",
      "Integrated UPI, card, and counter cash payments via Razorpay",
      "Hardware duplex (double-sided) print support for all major printers",
    ],
    offers: [
      {
        "@type": "Offer",
        name: "7-day trial",
        price: "100",
        priceCurrency: "INR",
        availability: "https://schema.org/InStock",
        url: siteUrl("/register"),
      },
      {
        "@type": "Offer",
        name: "Monthly plan",
        price: "699",
        priceCurrency: "INR",
        availability: "https://schema.org/InStock",
        url: siteUrl("/pricing"),
      },
      {
        "@type": "Offer",
        name: "Yearly plan",
        price: "7499",
        priceCurrency: "INR",
        availability: "https://schema.org/InStock",
        url: siteUrl("/pricing"),
      },
    ],
  };
}

export function serviceJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: "Digital printing service",
    alternateName: ["Online document printing service", "QR print and photocopy service"],
    serviceType: "Document printing",
    provider: { "@id": organizationId() },
    areaServed: { "@type": "Country", name: "India" },
    url: siteUrl("/digital-printing-service"),
    description:
      "Upload PDFs, Word files, presentations, spreadsheets, or photos from your phone and get them printed at a local print shop. Choose colour or black and white, paper size, page ranges, copies, and single or double-sided printing, then pay online or at the counter.",
    availableChannel: {
      "@type": "ServiceChannel",
      serviceUrl: siteUrl("/shops"),
      name: "Find a print shop",
    },
  };
}

export function webPageJsonLd({
  title,
  description,
  path,
  alternateName,
}: {
  title: string;
  description: string;
  path: string;
  alternateName?: string[];
}) {
  const canonicalUrl = siteUrl(path);
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": `${canonicalUrl}#webpage`,
    name: title,
    alternateName: alternateName ?? [...SITE_ALTERNATE_NAMES],
    description,
    url: canonicalUrl,
    inLanguage: "en-IN",
    isPartOf: { "@id": websiteId() },
    about: { "@id": organizationId() },
    primaryImageOfPage: {
      "@type": "ImageObject",
      url: siteUrl("/opengraph-image"),
    },
  };
}

export function faqJsonLd(items: ReadonlyArray<readonly [question: string, answer: string]>) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map(([question, answer]) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

export function howToJsonLd({
  name,
  description,
  steps,
}: {
  name: string;
  description: string;
  steps: ReadonlyArray<{ title: string; desc: string }>;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name,
    description,
    step: steps.map((step, index) => ({
      "@type": "HowToStep",
      position: index + 1,
      name: step.title,
      text: step.desc,
    })),
  };
}

export function breadcrumbJsonLd(trail: ReadonlyArray<readonly [name: string, path: string]>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map(([name, path], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item: siteUrl(path),
    })),
  };
}

export function blogPostingJsonLd({
  title,
  description,
  path,
  publishedAt,
  updatedAt,
  keywords,
  inLanguage = "en-IN",
}: {
  title: string;
  description: string;
  path: string;
  publishedAt: string;
  updatedAt?: string;
  keywords?: string[];
  inLanguage?: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: title,
    description,
    url: siteUrl(path),
    mainEntityOfPage: { "@type": "WebPage", "@id": siteUrl(path) },
    datePublished: publishedAt,
    dateModified: updatedAt || publishedAt,
    inLanguage,
    keywords: keywords?.join(", "),
    author: { "@type": "Organization", name: SITE_NAME, url: siteUrl("/") },
    publisher: { "@id": organizationId() },
    image: siteUrl("/opengraph-image"),
  };
}
