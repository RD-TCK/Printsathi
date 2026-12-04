export interface AgentConfig {
  serverUrl: string;
  agentId: string | null;
  shopId: string | null;
  shopName: string | null;
  agentToken: string | null;
  agentName: string;
  selectedPrinter: string | null;
  version: string;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  enableSeparatorPage?: boolean;
  disabledPrinters?: string[];
  printerColorOverrides?: Record<string, boolean>;
}

export interface DiscoveredPrinter {
  name: string;
  systemIdentifier: string;
  status: "online" | "offline" | "printing" | "error" | "no_printer";
  isDefault: boolean;
  driverName?: string;
  portName?: string;
  isDisabled?: boolean;
  isSleeping?: boolean;
  isColorUserOverride?: boolean;
  capabilities?: {
    colorSupport?: boolean;
    duplexSupport?: boolean;
    paperSizes?: string[];
  };
}

export interface ClaimedJob {
  id: string;
  orderId: string;
  documentId: string;
  shopId: string;
  totalPages: number;
  totalAmount: number;
  currency: string;
  printAttempts: number;
  maxAttempts: number;
  claimedAt: string;
  claimExpiresAt: string;
  defaultPrinter: string | null;
  document: {
    id: string;
    storagePath: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: number;
    pageCount: number;
  };
  pagesConfig: Array<{
    startPage: number;
    endPage: number;
    colorMode: "black_and_white" | "color";
    paperSize: "a4" | "a3" | "letter" | "legal";
    sideMode?: "single_sided" | "double_sided";
    copies?: number;
  }>;
  duplexStep?: "none" | "odd" | "even" | "all";
  /** For even-step duplex jobs: the Windows printer name that printed the front (odd) side.
   *  The daemon must route the back side to this exact printer. Null for non-duplex or odd-step jobs. */
  requiredPrinterName?: string | null;
  /** When true, allows a B&W job to be spooled to a Color printer (in monochrome mode) if no dedicated mono printer exists */
  allowColorFallback?: boolean;
  /** When true, allows a Color job to be spooled to a Monochrome printer (in grayscale mode) if no dedicated color printer exists in the shop or on Force Print */
  allowMonoFallback?: boolean;
  /** Whether this job is the final job of the user's order batch. If false, an empty separator page is omitted until all jobs in the order have finished printing. Defaults to true. */
  isLastJobForOrder?: boolean;
  /** Sibling jobs belonging to the same order batch that can be printed together continuously without stopping the printer */
  siblingJobs?: ClaimedJob[];
}

export interface LogEntry {
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR" | "DEBUG";
  message: string;
  context?: Record<string, unknown>;
}

export interface AgentStatusSnapshot {
  agentName: string;
  agentId: string | null;
  shopId: string | null;
  shopName: string | null;
  serverUrl: string;
  isPaired: boolean;
  isConnected: boolean;
  isRealtimeActive?: boolean;
  lastHeartbeat: string | null;
  version: string;
  printers: DiscoveredPrinter[];
  selectedPrinter: string | null;
  currentJob: ClaimedJob | null;
  enableSeparatorPage?: boolean;
  disabledPrinters?: string[];
  printerColorOverrides?: Record<string, boolean>;
  stats: {
    jobsProcessed: number;
    jobsSubmitted: number;
    jobsFailed: number;
    totalPagesSubmitted: number;
  };
  recentLogs: LogEntry[];
  updateStatus?: DesktopUpdateStatus;
  activeDispatches?: Array<{
    orderId: string;
    jobId: string;
    filename: string;
    printerName: string;
    totalPages: number;
    isColorPrinter?: boolean;
  }>;
}

export interface DesktopUpdateStatus {
  status: "idle" | "checking" | "available" | "downloading" | "downloaded" | "installing" | "error";
  version?: string;
  percent?: number;
  message?: string;
  canInstallNow?: boolean;
  checkedAt?: string;
}
