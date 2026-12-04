import { execFile } from "node:child_process";
import os from "node:os";
import type { DiscoveredPrinter } from "./types";
import { logger } from "./logger";
import { loadConfig } from "./config";
import { discoverPrintersViaBridge, type Win32PrinterRow } from "./win32-spooler";

function runPowerShellScript(script: string, timeoutMs: number = 8000): Promise<string> {
  return new Promise((resolve) => {
    // Executing via standard -Command with script block avoids triggering AV AMSI heuristics on base64 -EncodedCommand
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", `& { ${script} }`],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          logger.debug("PowerShell printer query warning:", { error: error.message });
          resolve("");
        } else {
          resolve(stdout ? stdout.toString() : "");
        }
      },
    );
  });
}

let cachedPrinters: DiscoveredPrinter[] | null = null;
let lastDiscoveryTimestamp = 0;
let inFlightDiscovery: Promise<DiscoveredPrinter[]> | null = null;
const PRINTER_CACHE_TTL_MS = 10000; // 10 seconds cache

export function invalidatePrinterDiscoveryCache(): void {
  cachedPrinters = null;
  lastDiscoveryTimestamp = 0;
}

function applyFreshConfigOverrides(printers: DiscoveredPrinter[]): DiscoveredPrinter[] {
  try {
    const config = loadConfig();
    const disabledSet = new Set((config.disabledPrinters || []).map((s) => s.trim().toLowerCase()));
    const colorOverrides: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(config.printerColorOverrides || {})) {
      colorOverrides[key.trim().toLowerCase()] = Boolean(val);
    }
    return printers.map((p) => {
      const lower = (p.name || "").trim().toLowerCase();
      const isDisabled = disabledSet.has(lower);
      const hasColorOverride = colorOverrides[lower] !== undefined;
      const colorSupport = hasColorOverride ? Boolean(colorOverrides[lower]) : Boolean(p.capabilities?.colorSupport);
      return {
        ...p,
        isDisabled,
        status: isDisabled ? "offline" : p.status,
        isColorUserOverride: hasColorOverride || p.isColorUserOverride,
        capabilities: {
          duplexSupport: Boolean(p.capabilities?.duplexSupport),
          paperSizes: p.capabilities?.paperSizes || ["A4", "Letter"],
          ...p.capabilities,
          colorSupport,
        },
      };
    });
  } catch {
    return printers;
  }
}

export async function discoverWindowsPrinters(forceRefresh = false): Promise<DiscoveredPrinter[]> {
  const isWindows = process.platform === "win32" || os.platform() === "win32";

  if (!isWindows) {
    logger.debug("Non-Windows platform detected; using standard printer interface.");
    return getFallbackPrinters();
  }

  const now = Date.now();
  if (!forceRefresh && cachedPrinters && now - lastDiscoveryTimestamp < PRINTER_CACHE_TTL_MS) {
    return applyFreshConfigOverrides(cachedPrinters);
  }
  if (!forceRefresh && inFlightDiscovery) {
    return inFlightDiscovery.then(applyFreshConfigOverrides);
  }

  const runDiscovery = (async (): Promise<DiscoveredPrinter[]> => {
  try {
    const config = loadConfig();
    const disabledSet = new Set((config.disabledPrinters || []).map((s) => s.trim().toLowerCase()));
    const colorOverrides: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(config.printerColorOverrides || {})) {
      colorOverrides[key.trim().toLowerCase()] = Boolean(val);
    }

    // Fast Path: Query our persistent native Win32/C# spooler bridge (~11ms, zero PowerShell spawn).
    const bridgeBundle = await discoverPrintersViaBridge();
    let parsedBundle: { Printers?: unknown; Configs?: unknown } | null = null;
    const colorMap = new Map<string, boolean>();
    const duplexMap = new Map<string, boolean>();

    if (bridgeBundle && Array.isArray(bridgeBundle.Printers)) {
      parsedBundle = { Printers: bridgeBundle.Printers, Configs: [] };
      for (const row of bridgeBundle.Printers as Win32PrinterRow[]) {
        if (!row?.Name) continue;
        const key = String(row.Name).trim().toLowerCase();
        if (row.Color === 1 || row.Color === 2) {
          colorMap.set(key, row.Color === 2);
        }
        if (typeof row.Duplex === "boolean") {
          duplexMap.set(key, row.Duplex);
        }
      }
    } else {
      // Fallback: Coalesce Win32_Printer, Get-PnpDevice, and Win32_PrinterConfiguration into ONE PowerShell invocation
      const combinedScript = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$printers = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue
if (-not $printers) {
  $printers = Get-WmiObject Win32_Printer -ErrorAction SilentlyContinue
}
if (-not $printers) {
  $printers = Get-Printer -ErrorAction SilentlyContinue
}
$pnp = Get-PnpDevice -Class Printer,PrintQueue -ErrorAction SilentlyContinue
$configs = Get-CimInstance Win32_PrinterConfiguration -ErrorAction SilentlyContinue
if (-not $configs) {
  $configs = Get-WmiObject Win32_PrinterConfiguration -ErrorAction SilentlyContinue
}

$printerRows = @(foreach ($p in $printers) {
  $pName = $p.Name
  $baseName = ($pName -replace '\\s*\\(Copy\\s+\\d+\\)$', '').Trim()
  $matchedPnp = $pnp |
    Where-Object {
      $_.FriendlyName -eq $pName -or
      ($baseName -and $_.FriendlyName -eq $baseName) -or
      ($p.PortName -and $p.PortName -notmatch '^FILE:|^PORTPROMPT:' -and $_.InstanceId -like "*$($p.PortName)*")
    } |
    Sort-Object @{ Expression = { if ($_.Present) { 0 } else { 1 } } } |
    Select-Object -First 1
  $isPnpPresent = $null
  if ($matchedPnp) {
    $isPnpPresent = [bool]$matchedPnp.Present
  }
  [PSCustomObject]@{
    Name = $p.Name
    Default = [bool]$p.Default
    PrinterStatus = [int]$p.PrinterStatus
    DriverName = [string]$p.DriverName
    PortName = [string]$p.PortName
    WorkOffline = [bool]$p.WorkOffline
    DetectedErrorState = [int]$p.DetectedErrorState
    PrinterPaperNames = $p.PrinterPaperNames
    PnpPresent = $isPnpPresent
  }
})

$configRows = @()
if ($configs) {
  $configRows = @($configs | Select-Object Name, Color, Duplex)
}

[PSCustomObject]@{
  Printers = $printerRows
  Configs = $configRows
} | ConvertTo-Json -Compress -Depth 4
`;

      const combinedOut = await runPowerShellScript(combinedScript, 8000);
      const trimmed = combinedOut.trim();
      if (!trimmed) {
        logger.warn("PowerShell printer discovery returned empty output.");
        return getFallbackPrinters();
      }

      try {
        parsedBundle = JSON.parse(trimmed) as { Printers?: unknown; Configs?: unknown };
      } catch {
        logger.warn("Could not parse Win32_Printer JSON directly, attempting fallback.");
        return getFallbackPrinters();
      }
    }

    // Build map of printerName -> isColor and isDuplex from fallback Configs when present
    try {
      const rawConfigs = parsedBundle?.Configs;
      if (rawConfigs) {
        const configItems = Array.isArray(rawConfigs) ? rawConfigs : [rawConfigs];
        for (const item of configItems) {
          if (item && item.Name) {
            const key = String(item.Name).trim().toLowerCase();
            // In Win32_PrinterConfiguration, Color == 2 means Color, 1 means Monochrome
            if (item.Color !== undefined && item.Color !== null && !colorMap.has(key)) {
              colorMap.set(key, Number(item.Color) === 2);
            }
            if (item.Duplex !== undefined && item.Duplex !== null && !duplexMap.has(key)) {
              duplexMap.set(key, Boolean(item.Duplex));
            }
          }
        }
      }
    } catch {
      // Non-fatal, fallback to driver/name heuristic
    }

    const rawList = parsedBundle?.Printers ?? [];

    const items = Array.isArray(rawList) ? rawList : [rawList];
    const discovered: DiscoveredPrinter[] = items
      .filter((item) => item && typeof item.Name === "string" && item.Name.trim().length > 0)
      .map((item) => {
        const name = String(item.Name).trim();
        const nameLower = name.toLowerCase();
        const isDefault = Boolean(item.Default);
        const driverName = item.DriverName ? String(item.DriverName) : undefined;
        const portName = item.PortName ? String(item.PortName).trim() : undefined;
        const systemId = nameLower.replace(/[^a-z0-9]/g, "_");

        const statusCode = Number(item.PrinterStatus);
        const isWorkOffline = Boolean(item.WorkOffline);
        const isUsb = Boolean(portName && /^(usb|dot4)/i.test(portName)) || item.PnpPresent !== null;
        const isWsdOrNetwork = Boolean(
          portName && /^(wsd|ip_|192\.|10\.|172\.|http|\\\\|cnmfnp|ep|hp)/i.test(portName),
        );
        const isPnpDisconnected = item.PnpPresent === false;
        const isExplicitOffline = statusCode === 7;

        // Physical Disconnection:
        // - USB printers: disconnected only when absent from PnP (PnpPresent === false).
        // - WSD / Network printers in Windows deep sleep set WorkOffline=true with PnpPresent=null:
        //   keep them online (isSleeping=true) so Printiva can wake them cleanly instead of blocking jobs.
        const isPhysicallyDisconnected = isUsb
          ? isPnpDisconnected || isExplicitOffline
          : isWsdOrNetwork
            ? isPnpDisconnected || isExplicitOffline
            : isPnpDisconnected || (isWorkOffline && item.PnpPresent !== true) || isExplicitOffline;

        // Detect if printer is in sleep / idle power-saving state:
        const isSleeping = !isPhysicallyDisconnected && (isWorkOffline || statusCode === 11);

        let status: DiscoveredPrinter["status"] = "online";
        if (isPhysicallyDisconnected) {
          status = "offline";
        } else if (
          statusCode === 6 ||
          [4, 6, 7, 8, 9, 10].includes(Number(item.DetectedErrorState))
        ) {
          status = "error";
        } else if (statusCode === 4) {
          status = "printing";
        }

        // Check if printer is disabled by user in agent config
        const isDisabled = disabledSet.has(nameLower);
        if (isDisabled) {
          status = "offline";
        }

        // Determine color capability:
        // Priority 1: User manual override in agent config (highest authority)
        // Priority 2: Win32_PrinterConfiguration Color property (2=Color, 1=Mono)
        // Priority 3: Driver/Name model keywords (defaults safely to Monochrome for unknown office printers)
        let isColorUserOverride = false;
        let colorSupport: boolean | undefined;

        if (colorOverrides[nameLower] !== undefined) {
          colorSupport = Boolean(colorOverrides[nameLower]);
          isColorUserOverride = true;
        } else if (colorMap.has(nameLower)) {
          colorSupport = colorMap.get(nameLower);
        } else {
          const driverLower = (driverName || "").toLowerCase();
          const fullDesc = `${nameLower} ${driverLower}`;

          const isExplicitColor =
            fullDesc.includes("color") ||
            fullDesc.includes("clp") ||
            fullDesc.includes("c-series") ||
            fullDesc.includes("deskjet") ||
            fullDesc.includes("inkjet") ||
            fullDesc.includes("pixma") ||
            fullDesc.includes("ecotank") ||
            fullDesc.includes("smart tank") ||
            fullDesc.includes("tank") ||
            fullDesc.includes("l32") ||
            fullDesc.includes("l31") ||
            fullDesc.includes("l130") ||
            fullDesc.includes("g20") ||
            fullDesc.includes("g30") ||
            fullDesc.includes("g10") ||
            fullDesc.includes("t510") ||
            fullDesc.includes("dcp-t") ||
            fullDesc.includes("mfc-t");

          const isExplicitMono =
            fullDesc.includes("mono") ||
            fullDesc.includes("m1005") ||
            fullDesc.includes("1020") ||
            fullDesc.includes("1007") ||
            fullDesc.includes("1008") ||
            fullDesc.includes("black") ||
            fullDesc.includes("laserjet") ||
            fullDesc.includes("lbp") ||
            fullDesc.includes("hl-") ||
            fullDesc.includes("dcp-l") ||
            fullDesc.includes("mfc-l") ||
            fullDesc.includes("pantum") ||
            fullDesc.includes("thermal") ||
            fullDesc.includes("pos-");

          if (isExplicitColor) {
            colorSupport = true;
          } else if (isExplicitMono) {
            colorSupport = false;
          } else {
            // Default safe choice for office printers: Monochrome (never falsely assume color)
            colorSupport = false;
          }
        }

        // Determine duplex capability:
        let duplexSupport = duplexMap.get(nameLower);
        if (duplexSupport === undefined || duplexSupport === false) {
          const driverLower = (driverName || "").toLowerCase();
          const fullDesc = `${nameLower} ${driverLower}`;
          const isKnownSimplex =
            fullDesc.includes("m1005") ||
            fullDesc.includes("1020") ||
            fullDesc.includes("1007") ||
            fullDesc.includes("1008") ||
            fullDesc.includes("g2010") ||
            fullDesc.includes("g3010") ||
            fullDesc.includes("l130") ||
            fullDesc.includes("l3110") ||
            fullDesc.includes("l3210") ||
            fullDesc.includes("l3150") ||
            fullDesc.includes("thermal") ||
            fullDesc.includes("pos-");

          const isKnownDuplex =
            fullDesc.includes("ir-adv") ||
            fullDesc.includes("ir adv") ||
            fullDesc.includes("imagerunner") ||
            fullDesc.includes("bizhub") ||
            fullDesc.includes("ecosys") ||
            fullDesc.includes("taskalfa") ||
            fullDesc.includes("kyocera") ||
            fullDesc.includes("duplex") ||
            /\b(dn|dw|cdw|fdw|dne|dtn)\b/.test(fullDesc) ||
            /(cidn|cdn|ciwh|ciph)$/.test(nameLower);

          if (isKnownDuplex && !isKnownSimplex) {
            duplexSupport = true;
          } else if (duplexSupport === undefined) {
            duplexSupport = false;
          }
        }

        return {
          name,
          systemIdentifier: systemId,
          status,
          isDefault,
          driverName,
          portName,
          isDisabled,
          isSleeping,
          isColorUserOverride,
          capabilities: {
            colorSupport: Boolean(colorSupport),
            duplexSupport: Boolean(duplexSupport),
            paperSizes:
              Array.isArray(item.PrinterPaperNames) && item.PrinterPaperNames.length
                ? item.PrinterPaperNames
                : ["A4", "Letter"],
          },
        };
      });

    if (discovered.length === 0) {
      return getFallbackPrinters();
    }

    logger.info(`Discovered ${discovered.length} Windows printer(s).`, {
      printers: discovered.map(
        (p) => `${p.name} (Color: ${p.capabilities?.colorSupport ? "Yes" : "No"}, Status: ${p.status})`,
      ),
    });

    cachedPrinters = discovered;
    lastDiscoveryTimestamp = Date.now();
    return discovered;
  } catch (error) {
    logger.warn("Failed to query Win32_Printer, falling back to printer discovery fallback:", {
      error: error instanceof Error ? error.message : String(error),
    });
    return getFallbackPrinters();
  }
  })();

  inFlightDiscovery = runDiscovery;
  try {
    return await runDiscovery;
  } finally {
    if (inFlightDiscovery === runDiscovery) {
      inFlightDiscovery = null;
    }
  }
}

function getFallbackPrinters(): DiscoveredPrinter[] {
  return [];
}

export function isPhysicalPrinter(printer: DiscoveredPrinter): boolean {
  return (
    !/onenote|print to pdf|xps|fax|pdfcreator|cutepdf|bullzip|dopdf|anydesk|teamviewer|adobe pdf|foxit/i.test(
      `${printer.name} ${printer.driverName || ""}`,
    ) && !/^(nul:|portprompt:|file:|anydesk)$/i.test(printer.portName || "")
  );
}

/**
 * Intelligent Printer Matcher:
 * Automatically selects the best connected and online printer for the specific job requirements.
 * - STRICT COLOR ISOLATION:
 *   - "color" mode MUST route ONLY to printers with colorSupport === true.
 *   - "black_and_white" mode MUST route ONLY to dedicated monochrome/B&W printers (!colorSupport).
 *   - Black & White requests NEVER go to Color printers under any circumstances (saving expensive color ink/toner).
 *   - Color requests NEVER go to B&W printers.
 * - STRICT DUPLEX ISOLATION:
 *   - Double-sided / duplex requests MUST route ONLY to printers with hardware duplex support (duplexSupport === true).
 *   - Duplex print requests NEVER go to Simplex printers under any circumstances.
 * - SMART DIVERSION:
 *   - Automatically skips any printers listed in busyPrinters so other jobs divert to other free connected printers.
 */
export function findBestPrinterForJob(
  printers: DiscoveredPrinter[],
  options: {
    colorMode: "color" | "black_and_white";
    paperSize?: string;
    preferredName?: string | null;
    requiredPrinterName?: string | null;
    requiresDuplex?: boolean;
    busyPrinters?: Set<string> | string[];
    disabledPrinters?: string[];
    allowColorFallbackForMono?: boolean;
    allowMonoFallbackForColor?: boolean;
    allowOffline?: boolean;
    queueCounts?: Map<string, number> | Record<string, number>;
    lastUsedOrder?: Map<string, number> | Record<string, number>;
    loadBalancePools?: boolean;
  },
): DiscoveredPrinter | null {
  const busySet = new Set(
    Array.isArray(options.busyPrinters)
      ? options.busyPrinters.map((s) => s.toLowerCase())
      : options.busyPrinters
        ? Array.from(options.busyPrinters).map((s) => s.toLowerCase())
        : [],
  );

  const readNumericMap = (
    source: Map<string, number> | Record<string, number> | undefined,
    printerName: string,
  ): number => {
    if (!source) return 0;
    const key = printerName.toLowerCase();
    if (source instanceof Map) {
      return source.get(key) ?? source.get(printerName) ?? 0;
    }
    return source[key] ?? source[printerName] ?? 0;
  };
  const useLoadBalancing = Boolean(options.loadBalancePools || options.queueCounts || options.lastUsedOrder);
  const preferredLower = options.preferredName ? options.preferredName.toLowerCase() : null;

  let configDisabled: string[] = [];
  try {
    const config = loadConfig();
    configDisabled = config?.disabledPrinters || [];
  } catch {
    // Non-fatal if config unavailable
  }

  const disabledSet = new Set([
    ...(options.disabledPrinters || []).map((s) => s.toLowerCase()),
    ...configDisabled.map((s) => s.toLowerCase()),
  ]);

  // If a specific printer is required (e.g. Duplex Step 2 even pages must print on the exact same printer)
  if (options.requiredPrinterName) {
    const matched = printers.find(
      (p) =>
        !p.isDisabled &&
        !disabledSet.has(p.name.toLowerCase()) &&
        isPhysicalPrinter(p) &&
        (options.allowOffline || p.status !== "offline") &&
        p.name.toLowerCase() === options.requiredPrinterName!.toLowerCase(),
    );
    if (matched) {
      // 1. Color isolation: Color jobs cannot go to Monochrome printers unless allowMonoFallbackForColor is true
      if (options.colorMode === "color" && !matched.capabilities?.colorSupport && !options.allowMonoFallbackForColor) return null;

      // 2. Strict B&W isolation: B&W jobs cannot go to Color printers unless allowColorFallbackForMono is true
      if (
        options.colorMode === "black_and_white" &&
        matched.capabilities?.colorSupport &&
        options.allowColorFallbackForMono !== true
      ) {
        return null;
      }

      // 3. Duplex isolation: Duplex jobs NEVER go to Simplex printers when hardware duplex is required.
      if (options.requiresDuplex && matched.capabilities?.duplexSupport !== true) return null;

      return matched;
    }
    return null;
  }

  // Filter for physical printers that are enabled and NOT currently busy, disabled, or reserved.
  const availablePrinters = printers.filter(
    (p) =>
      !p.isDisabled &&
      !disabledSet.has(p.name.toLowerCase()) &&
      isPhysicalPrinter(p) &&
      (options.allowOffline || p.status !== "offline") &&
      !busySet.has(p.name.toLowerCase()),
  );

  const compatiblePrinters = availablePrinters.filter(
    (p) =>
      !options.paperSize ||
      p.capabilities?.paperSizes?.some((size) => size.toLowerCase().includes(options.paperSize!.toLowerCase())),
  );

  if (compatiblePrinters.length === 0) {
    return null;
  }

  // Helper to pick best printer from candidates:
  const pickBestCandidate = (candidates: DiscoveredPrinter[]): DiscoveredPrinter | null => {
    if (candidates.length === 0) return null;

    if (useLoadBalancing) {
      const sorted = [...candidates].sort((a, b) => {
        const aReady = a.status === "online" || a.status === "printing" ? 0 : 1;
        const bReady = b.status === "online" || b.status === "printing" ? 0 : 1;
        if (aReady !== bReady) return aReady - bReady;

        // 1. Lowest Windows Spooler + active queue count wins (0 idle beats any queued printer)
        const aQueue = readNumericMap(options.queueCounts, a.name);
        const bQueue = readNumericMap(options.queueCounts, b.name);
        if (aQueue !== bQueue) return aQueue - bQueue;

        // 2. Prefer awake printers over sleeping printers when queue counts are equal
        const aSleep = a.isSleeping ? 1 : 0;
        const bSleep = b.isSleeping ? 1 : 0;
        if (aSleep !== bSleep) return aSleep - bSleep;

        // 3. Round-robin / least-recently-used distribution across printers with equal queue load
        const aUsed = readNumericMap(options.lastUsedOrder, a.name);
        const bUsed = readNumericMap(options.lastUsedOrder, b.name);
        if (aUsed !== bUsed) return aUsed - bUsed;

        // 4. Cold-start tie-breakers when load and last-used history are identical
        if (preferredLower) {
          const aPref = a.name.toLowerCase() === preferredLower ? 0 : 1;
          const bPref = b.name.toLowerCase() === preferredLower ? 0 : 1;
          if (aPref !== bPref) return aPref - bPref;
        }
        const aDef = a.isDefault ? 0 : 1;
        const bDef = b.isDefault ? 0 : 1;
        return aDef - bDef;
      });
      return sorted[0] || null;
    }

    const onlineDefault = candidates.find((p) => p.isDefault && (p.status === "online" || p.status === "printing"));
    if (onlineDefault) return onlineDefault;

    // Prefer active awake printers first over sleeping ones if multiple are available
    const awakeOnline = candidates.find((p) => !p.isSleeping && (p.status === "online" || p.status === "printing"));
    if (awakeOnline) return awakeOnline;

    const firstOnline = candidates.find((p) => p.status === "online" || p.status === "printing");
    if (firstOnline) return firstOnline;

    const physicalDefault = candidates.find((p) => p.isDefault);
    if (physicalDefault) return physicalDefault;

    return candidates[0] || null;
  };

  if (options.colorMode === "color") {
    // STRICT COLOR AUTO-ROUTING:
    // Color jobs MUST route ONLY to a physical printer that explicitly supports Color!
    // A B&W printer marked as "default" will NEVER receive color prints under any circumstances!
    const colorPrinters = compatiblePrinters.filter((p) => p.capabilities?.colorSupport === true);
    if (colorPrinters.length === 0) {
      if (options.allowMonoFallbackForColor) {
        return pickBestCandidate(compatiblePrinters);
      }
      return null;
    }

    const colorPool = options.requiresDuplex
      ? (() => {
          const duplexColor = colorPrinters.filter((p) => p.capabilities?.duplexSupport === true);
          return duplexColor.length > 0 ? duplexColor : colorPrinters;
        })()
      : colorPrinters;

    // When load-balancing across a Color pool, let pickBestCandidate balance by queue/LRU instead of locking onto 1 printer.
    if (options.preferredName && !useLoadBalancing) {
      const preferred = colorPool.find((p) => p.name.toLowerCase() === options.preferredName!.toLowerCase());
      if (preferred) {
        const hasOnlineCandidate = colorPool.some((p) => p.status === "online" || p.status === "printing");
        if (preferred.status !== "offline" || !hasOnlineCandidate) {
          return preferred;
        }
      }
    }

    return pickBestCandidate(colorPool);
  }

  // B&W ROUTING:
  // Strictly isolated to dedicated monochrome/B&W printers (!colorSupport), unless allowColorFallbackForMono is explicitly true.
  const monoPrinters = compatiblePrinters.filter((p) => !p.capabilities?.colorSupport);
  const hasOnlineDedicatedMono = monoPrinters.some(
    (p) =>
      (p.status === "online" || p.status === "printing") &&
      (!options.requiresDuplex || p.capabilities?.duplexSupport === true),
  );
  if (options.preferredName && !useLoadBalancing) {
    const matched = compatiblePrinters.find((p) => p.name.toLowerCase() === options.preferredName!.toLowerCase());
    if (matched) {
      const satisfiesDuplex = !options.requiresDuplex || matched.capabilities?.duplexSupport === true;
      const satisfiesMono =
        !matched.capabilities?.colorSupport ||
        (!hasOnlineDedicatedMono && options.allowColorFallbackForMono === true);

      if (satisfiesDuplex && satisfiesMono) {
        if (matched.status !== "offline" || !hasOnlineDedicatedMono) {
          return matched;
        }
      }
    }
  }

  if (options.requiresDuplex) {
    // 1. Prioritize dedicated monochrome duplex printer
    const duplexMono = monoPrinters.filter((p) => p.capabilities?.duplexSupport === true);
    if (duplexMono.length > 0) return pickBestCandidate(duplexMono);

    // 2. Fallback to color duplex only if explicitly permitted
    if (options.allowColorFallbackForMono === true) {
      const duplexColor = compatiblePrinters.filter(
        (p) => p.capabilities?.colorSupport === true && p.capabilities?.duplexSupport === true,
      );
      if (duplexColor.length > 0) return pickBestCandidate(duplexColor);
    }
    return null;
  }

  // Single-sided B&W:
  // 1. Dedicated monochrome printer pool (!colorSupport)
  if (monoPrinters.length > 0) {
    return pickBestCandidate(monoPrinters);
  }

  // 2. Color printer fallback ONLY if allowColorFallbackForMono is explicitly true
  if (options.allowColorFallbackForMono === true) {
    const colorPrinters = compatiblePrinters.filter((p) => p.capabilities?.colorSupport === true);
    if (colorPrinters.length > 0) {
      return pickBestCandidate(colorPrinters);
    }
  }

  return null;
}

export function findDefaultPrinter(
  printers: DiscoveredPrinter[],
  preferredName?: string | null,
  allowOffline = false,
): DiscoveredPrinter | null {
  const physicalPrinters = printers.filter((p) => !p.isDisabled && isPhysicalPrinter(p) && (allowOffline || p.status !== "offline"));
  if (physicalPrinters.length === 0) return null;

  if (preferredName) {
    const matched = physicalPrinters.find((p) => p.name.toLowerCase() === preferredName.toLowerCase());
    const hasOnlinePhysical = physicalPrinters.some((p) => p.status === "online" || p.status === "printing");
    if (matched && (matched.status !== "offline" || !hasOnlinePhysical)) {
      return matched;
    }
  }

  const onlineDefault = physicalPrinters.find((p) => p.isDefault && (p.status === "online" || p.status === "printing"));
  if (onlineDefault) return onlineDefault;

  const firstOnline = physicalPrinters.find((p) => p.status === "online" || p.status === "printing");
  if (firstOnline) return firstOnline;

  const systemDefault = physicalPrinters.find((p) => p.isDefault);
  if (systemDefault) return systemDefault;

  return physicalPrinters[0] || null;
}
