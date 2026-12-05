import fs from "node:fs";
import type { ClaimedJob, DiscoveredPrinter } from "./types";
import { logger } from "./logger";

export class AgentApiClient {
  private serverUrl: string;
  private token: string | null;

  constructor(serverUrl: string, token: string | null = null) {
    this.serverUrl = serverUrl.replace(/\/+$/, "");
    this.token = token;
  }

  setToken(token: string | null) {
    this.token = token;
  }

  setServerUrl(serverUrl: string) {
    this.serverUrl = serverUrl.replace(/\/+$/, "");
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "Printiva-WindowsAgent/1.0",
    };
    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
      headers["x-agent-token"] = this.token;
    }
    return headers;
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number = 15000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async pairWithCode(params: {
    pairingCode: string;
    agentName?: string;
    version?: string;
    machineInfo?: Record<string, unknown>;
  }): Promise<{
    success: boolean;
    agentId: string;
    shopId: string;
    shopName: string;
    agentToken: string;
  }> {
    const url = `${this.serverUrl}/api/agent/pair`;
    logger.info(`Sending pairing request to ${url}...`);

    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.error || `Pairing failed with HTTP status ${response.status}`);
    }

    this.token = data.agentToken;
    return data;
  }

  async loginWithCredentials(params: {
    email: string;
    password: string;
    agentName?: string;
    version?: string;
    machineInfo?: Record<string, unknown>;
  }): Promise<{
    success: boolean;
    agentId: string;
    shopId: string;
    shopName: string;
    agentToken: string;
  }> {
    const url = `${this.serverUrl}/api/agent/login`;
    logger.info(`Sending direct login request to ${url}...`);

    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.error || `Login failed with HTTP status ${response.status}`);
    }

    this.token = data.agentToken;
    return data;
  }

  async sendHeartbeat(params: {
    printers?: DiscoveredPrinter[];
    currentJobId?: string | null;
    version?: string;
    machineInfo?: Record<string, unknown>;
  }): Promise<{ success: boolean; timestamp: string }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/heartbeat`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify(params),
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("AGENT_UNAUTHORIZED_OR_REVOKED");
      }
      throw new Error(data.error || `Heartbeat failed with HTTP status ${response.status}`);
    }

    return data;
  }

  async claimNextJob(leaseSeconds: number = 45): Promise<ClaimedJob | null> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/claim`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify({ leaseSeconds }),
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      if (response.status === 401 || response.status === 403) {
        throw new Error("AGENT_UNAUTHORIZED_OR_REVOKED");
      }
      throw new Error(data.error || `Claim request failed with HTTP status ${response.status}`);
    }

    return (data.job as ClaimedJob) || null;
  }

  async downloadDocument(documentId: string, jobId: string | null | undefined, destinationFilePath: string): Promise<void> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    let url = `${this.serverUrl}/api/agent/document?documentId=${encodeURIComponent(documentId)}`;
    if (jobId) {
      url += `&jobId=${encodeURIComponent(jobId)}`;
    }

    let lastError: Error | null = null;
    const maxRetries = 3;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 60000); // 60s timeout

        const response = await fetch(url, {
          method: "GET",
          headers: this.getHeaders(),
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (!response.ok) {
          let errorMsg = `Download failed with HTTP status ${response.status}`;
          try {
            const json = await response.json();
            errorMsg = json.error || errorMsg;
          } catch {
            // Not JSON
          }
          throw new Error(errorMsg);
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        fs.writeFileSync(destinationFilePath, buffer);
        return; // Download succeeded
      } catch (err: unknown) {
        lastError = err instanceof Error ? err : new Error(String(err));
        logger.warn(
          `Document download attempt ${attempt}/${maxRetries} for ${jobId ? `Job #${jobId.slice(0, 8)}` : `Doc #${documentId.slice(0, 8)}`} failed: ${lastError.message}`,
        );
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        }
      }
    }

    throw lastError || new Error("Failed to download document after retries");
  }

  async reportSubmit(
    jobId: string,
    printerName?: string,
    duplexStep?: "none" | "odd" | "even" | "all" | "completed",
    retries = 3,
  ): Promise<boolean> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/submit`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await this.fetchWithTimeout(url, {
          method: "POST",
          headers: this.getHeaders(),
          body: JSON.stringify({
            jobId,
            ...(printerName ? { printerName } : {}),
            ...(duplexStep ? { duplexStep } : {}),
          }),
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok && data.success) {
          return true;
        }

        throw new Error(data.error || `Job submission report failed with status ${response.status}`);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
      }
    }

    throw lastError || new Error("Job submission report failed after retries");
  }

  async reportComplete(jobId: string, retries = 3): Promise<boolean> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/complete`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await this.fetchWithTimeout(url, {
          method: "POST",
          headers: this.getHeaders(),
          body: JSON.stringify({ jobId }),
        });

        const data = await response.json().catch(() => ({}));
        if (response.ok && data.success) {
          return true;
        }
        const statusErr = new Error(data.error || `Job completion report failed with status ${response.status}`);
        (statusErr as Error & { status?: number }).status = response.status;
        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
          throw statusErr;
        }
        throw statusErr;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const errStatus = (lastError as Error & { status?: number }).status;
        if (errStatus && errStatus >= 400 && errStatus < 500 && errStatus !== 408 && errStatus !== 429) {
          break;
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
      }
    }

    throw lastError || new Error("Job completion report failed.");
  }

  async getRealtimeConfig(): Promise<{ success: boolean; supabaseUrl: string; supabaseAnonKey: string }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/realtime-config`;
    const response = await this.fetchWithTimeout(url, {
      method: "GET",
      headers: this.getHeaders(),
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(`Server returned non-JSON response (status ${response.status}). The server may need to be updated to support Realtime configuration.`);
    }

    if (!response.ok || !data.success) {
      throw new Error(data.error || `Failed to fetch realtime config with status ${response.status}`);
    }

    return data;
  }

  async reportFailure(jobId: string, reason: string, isRetryable: boolean = true): Promise<boolean> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/agent/fail`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify({ jobId, reason, isRetryable }),
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.error || `Job failure report failed with status ${response.status}`);
    }

    return true;
  }

  async getCounterQueue(): Promise<{
    queue: Array<{
      id: string;
      publicId: string;
      tokenNumber: number | null;
      status: string;
      totalAmount: number;
      totalPages: number;
      colorPages: number;
      blackAndWhitePages: number;
      expiresAt: string | null;
      remainingSeconds: number;
      isExpired: boolean;
      createdAt: string;
      documents: Array<{ id: string; filename: string; pageCount: number }>;
      jobs: Array<{ id: string; status: string; totalPages: number }>;
    }>;
    pendingCount: number;
  }> {
    if (!this.token) {
      return { queue: [], pendingCount: 0 };
    }

    try {
      const url = `${this.serverUrl}/api/shop/counter-queue`;
      const response = await this.fetchWithTimeout(url, {
        method: "GET",
        headers: this.getHeaders(),
      });
      if (response.ok) {
        return await response.json();
      }
      throw new Error(`Failed to fetch counter queue: HTTP ${response.status}`);
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  async approveCounterOrder(
    orderId: string,
    duplexStep?: "odd" | "even" | "all",
  ): Promise<{ success: boolean; message: string; order?: unknown; claimedJob?: ClaimedJob }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/shop/counter-order/approve`;
    const response = await this.fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: this.getHeaders(),
        body: JSON.stringify({ orderId, duplexStep: duplexStep || "all" }),
      },
      30000,
    );

    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) {
      return data;
    }

    throw new Error(data.error || `Approval failed with HTTP ${response.status}`);
  }

  async cancelCounterOrder(orderId: string): Promise<{ success: boolean; message: string }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/shop/counter-order/cancel`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify({ orderId }),
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) {
      return data;
    }

    throw new Error(data.error || `Cancellation failed with HTTP ${response.status}`);
  }

  async completeCounterOrder(orderId: string): Promise<{ success: boolean }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/shop/complete-job`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify({ orderId, status: "completed" }),
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) {
      return data;
    }

    throw new Error(data.error || `Completion failed with HTTP ${response.status}`);
  }

  async editCounterOrder(payload: {
    orderId: string;
    previewOnly?: boolean;
    documents: Array<{
      documentId: string;
      ranges: Array<{
        startPage: number;
        endPage: number;
        colorMode: "black_and_white" | "color";
        paperSize: "a4" | "a3" | "letter" | "legal";
        sideMode: "single_sided" | "double_sided";
        copies: number;
      }>;
    }>;
  }): Promise<{
    success: boolean;
    preview?: boolean;
    orderId: string;
    tokenNumber: number | null;
    totalAmount: number;
    totalPages: number;
    colorPages: number;
    blackAndWhitePages: number;
    replacedJobIds?: string[];
  }> {
    if (!this.token) {
      throw new Error("Agent is not authenticated.");
    }

    const url = `${this.serverUrl}/api/shop/counter-order/configure`;
    const response = await this.fetchWithTimeout(url, {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok && data.success) {
      return data;
    }

    throw new Error(data.error || `Configuration update failed with HTTP ${response.status}`);
  }

  async reportPrecacheComplete(documentId: string, orderId: string): Promise<void> {
    if (!this.token) return;
    try {
      const url = `${this.serverUrl}/api/agent/precache-complete`;
      await this.fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: this.getHeaders(),
          body: JSON.stringify({ documentId, orderId }),
        },
        8000,
      );
    } catch {
      // Non-fatal background report
    }
  }
}
