import { afterEach, describe, expect, it, vi } from "vitest";
import { getAgentDownloadUrl, getAppUrl, resolveOriginFromHeaders } from "./env";

describe("env URL helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ignores localhost NEXT_PUBLIC_APP_URL when running in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");

    expect(getAppUrl()).toBe("https://www.printiva.co.in");
  });

  it("uses configured production domain when set", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://www.printiva.co.in/");

    expect(getAppUrl()).toBe("https://www.printiva.co.in");
  });

  it("resolves active request origin from forwarded headers", () => {
    const headers = new Headers({
      "x-forwarded-host": "www.printiva.co.in",
      "x-forwarded-proto": "https",
    });

    expect(resolveOriginFromHeaders(headers)).toBe("https://www.printiva.co.in");
  });

  it("defaults local hosts to http and ignores 0.0.0.0", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://www.printiva.co.in");

    expect(resolveOriginFromHeaders(new Headers({ host: "localhost:3000" }))).toBe("http://localhost:3000");
    expect(resolveOriginFromHeaders(new Headers({ host: "0.0.0.0:3000" }))).toBe("https://www.printiva.co.in");
  });

  it("resolves versioned old agent download URLs safely and falls back to latest", () => {
    expect(getAgentDownloadUrl("v1.8.39")).toBe(
      "https://github.com/RD-TCK/Printsathi/releases/download/v1.8.39/PrintivaAgent.exe",
    );
    expect(getAgentDownloadUrl("v1.8.40")).toBe(
      "https://github.com/RD-TCK/Printsathi/releases/download/v1.8.40/PrintivaAgent.exe",
    );
    expect(getAgentDownloadUrl()).toBe(
      "https://github.com/RD-TCK/Printsathi/releases/latest/download/PrintivaAgent.exe",
    );
  });
});
