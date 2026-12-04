import { describe, expect, it } from "vitest";
import {
  organizationJsonLd,
  pageMetadata,
  serviceJsonLd,
  SITE_ALTERNATE_NAMES,
  SITE_KEYWORDS,
  softwareJsonLd,
  webPageJsonLd,
  websiteJsonLd,
} from "./seo";

describe("Schema.org JSON-LD helpers", () => {
  it("includes alternate brand spellings and disambiguating description on Organization schema", () => {
    const org = organizationJsonLd();
    expect(org["@context"]).toBe("https://schema.org");
    expect(org["@type"]).toBe("Organization");
    expect(org.name).toBe("Printiva");
    expect(org.alternateName).toEqual(expect.arrayContaining([...SITE_ALTERNATE_NAMES]));
    expect(org.alternateName).toEqual(
      expect.arrayContaining(["Printsathi", "PrintSaathi", "Printeva", "Printiwa", "Prinitva", "Pritiva"]),
    );
    expect(org.brand.alternateName).toEqual(expect.arrayContaining([...SITE_ALTERNATE_NAMES]));
    expect(org.disambiguatingDescription).toContain("Printsathi");
    expect(org.sameAs).toContain("https://github.com/RD-TCK/Printsathi");
    expect(org.knowsAbout).toEqual(
      expect.arrayContaining(["WhatsApp document printing automation", "Photostat and xerox billing software"]),
    );
  });

  it("includes brand and spelling variants in WebSite, SoftwareApplication, and metadata keywords", () => {
    const website = websiteJsonLd();
    const software = softwareJsonLd();
    const meta = pageMetadata({
      title: "Print Automation",
      description: "Test description",
      path: "/print-automation",
      keywords: ["print automation", "printing software"],
    });

    expect(website["@type"]).toBe("WebSite");
    expect(website.alternateName).toEqual(expect.arrayContaining(["Printiva App", "Printsathi", "Printeva"]));
    expect(website.potentialAction["@type"]).toBe("SearchAction");

    expect(software["@type"]).toBe("SoftwareApplication");
    expect(software.alternateName).toEqual(
      expect.arrayContaining(["Xerox Shop Software", "Zerox Shop Software", "Printsathi", "PrintSaathi"]),
    );
    expect(software.keywords).toContain("WhatsApp print bot");
    expect(software.keywords).toContain("zerox shop software");
    expect(software.disambiguatingDescription).toContain("PrintSaathi");

    expect(Array.isArray(meta.keywords)).toBe(true);
    expect(meta.keywords).toEqual(expect.arrayContaining([...SITE_KEYWORDS]));
  });

  it("builds valid WebPage and Service schemas linked to the Printiva entity", () => {
    const page = webPageJsonLd({
      title: "Printiva Home",
      description: "Automated printing software.",
      path: "/",
    });
    const service = serviceJsonLd();

    expect(page["@context"]).toBe("https://schema.org");
    expect(page["@type"]).toBe("WebPage");
    expect(page.alternateName).toEqual(expect.arrayContaining([...SITE_ALTERNATE_NAMES]));
    expect(page.isPartOf["@id"]).toMatch(/#website$/);
    expect(page.about["@id"]).toMatch(/#organization$/);

    expect(service["@type"]).toBe("Service");
    expect(service.alternateName).toContain("QR print and photocopy service");
  });
});
