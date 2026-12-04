import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logger } from "./logger";

export interface Win32PrinterRow {
  Name: string;
  Default: boolean;
  PrinterStatus: number;
  Attributes: number;
  DriverName: string;
  PortName: string;
  WorkOffline: boolean;
  DetectedErrorState: number;
  cJobs: number;
  Color: number | null;
  Duplex: boolean | null;
  PnpPresent: boolean | null;
}

export interface Win32DiscoverySnapshot {
  Printers: Win32PrinterRow[];
}

export interface Win32QueueSnapshot {
  counts: Record<string, number>;
  errored: Record<string, string>;
}

const RESIDENT_SPOOLER_PS = `
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ErrorActionPreference = 'SilentlyContinue'

$cs = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class PrintivaWin32Spooler {
  private const uint PRINTER_ENUM_LOCAL = 0x00000002;
  private const uint PRINTER_ENUM_CONNECTIONS = 0x00000004;
  private const uint PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400;
  private const uint PRINTER_ACCESS_USE = 0x00000008;
  private const uint PRINTER_ACCESS_ADMINISTER = 0x00000004;
  private const uint PRINTER_CONTROL_RESUME = 2;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct PRINTER_DEFAULTS {
    public IntPtr pDatatype;
    public IntPtr pDevMode;
    public uint DesiredAccess;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct PRINTER_INFO_2 {
    public IntPtr pServerName;
    public IntPtr pPrinterName;
    public IntPtr pShareName;
    public IntPtr pPortName;
    public IntPtr pDriverName;
    public IntPtr pComment;
    public IntPtr pLocation;
    public IntPtr pDevMode;
    public IntPtr pSepFile;
    public IntPtr pPrintProcessor;
    public IntPtr pDatatype;
    public IntPtr pParameters;
    public IntPtr pSecurityDescriptor;
    public uint Attributes;
    public uint Priority;
    public uint DefaultPriority;
    public uint StartTime;
    public uint UntilTime;
    public uint Status;
    public uint cJobs;
    public uint AveragePPM;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct DEVMODEW_PARTIAL {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string dmDeviceName;
    public ushort dmSpecVersion;
    public ushort dmDriverVersion;
    public ushort dmSize;
    public ushort dmDriverExtra;
    public uint dmFields;
    public short dmOrientation;
    public short dmPaperSize;
    public short dmPaperLength;
    public short dmPaperWidth;
    public short dmScale;
    public short dmCopies;
    public short dmDefaultSource;
    public short dmPrintQuality;
    public short dmColor;
    public short dmDuplex;
  }

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool EnumPrinters(
    uint Flags,
    string Name,
    uint Level,
    IntPtr pPrinterEnum,
    uint cbBuf,
    out uint pcbNeeded,
    out uint pcReturned
  );

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool GetDefaultPrinter(StringBuilder pszBuffer, ref uint pcchBuffer);

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool OpenPrinter(string pPrinterName, out IntPtr phPrinter, ref PRINTER_DEFAULTS pDefault);

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool SetPrinter(IntPtr hPrinter, uint Level, IntPtr pPrinter, uint Command);

  [DllImport("winspool.drv", SetLastError = true)]
  private static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern int DeviceCapabilities(string pDevice, string pPort, ushort fwCapability, IntPtr pOutput, IntPtr pDevMode);

  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern IntPtr SetupDiGetClassDevs(
    ref Guid ClassGuid,
    string Enumerator,
    IntPtr hwndParent,
    uint Flags
  );

  [DllImport("setupapi.dll", SetLastError = true)]
  private static extern bool SetupDiEnumDeviceInfo(
    IntPtr DeviceInfoSet,
    uint MemberIndex,
    ref SP_DEVINFO_DATA DeviceInfoData
  );

  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool SetupDiGetDeviceRegistryProperty(
    IntPtr DeviceInfoSet,
    ref SP_DEVINFO_DATA DeviceInfoData,
    uint Property,
    out uint PropertyRegDataType,
    byte[] PropertyBuffer,
    uint PropertyBufferSize,
    out uint RequiredSize
  );

  [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool SetupDiGetDeviceInstanceId(
    IntPtr DeviceInfoSet,
    ref SP_DEVINFO_DATA DeviceInfoData,
    StringBuilder DeviceInstanceId,
    int DeviceInstanceIdSize,
    out int RequiredSize
  );

  [DllImport("setupapi.dll", SetLastError = true)]
  private static extern bool SetupDiDestroyDeviceInfoList(IntPtr DeviceInfoSet);

  [StructLayout(LayoutKind.Sequential)]
  private struct SP_DEVINFO_DATA {
    public uint cbSize;
    public Guid ClassGuid;
    public uint DevInst;
    public IntPtr Reserved;
  }

  public class PnpEntry {
    public string FriendlyName;
    public string InstanceId;
    public bool Present;
  }

  public static PnpEntry[] ListPnpPrinters() {
    var list = new List<PnpEntry>();
    Guid[] classGuids = new Guid[] {
      new Guid("4d36e979-e325-11ce-bfc1-08002be10318"), // Printer
      new Guid("1ed2bbf9-11f0-4084-b21f-ad83a8e6dcdc")  // PrintQueue
    };
    const uint DIGCF_PRESENT = 0x00000002;
    const uint SPDRP_DEVICEDESC = 0x00000000;
    const uint SPDRP_FRIENDLYNAME = 0x0000000C;

    foreach (var g in classGuids) {
      Guid guid = g;
      var presentIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      IntPtr hPresent = SetupDiGetClassDevs(ref guid, null, IntPtr.Zero, DIGCF_PRESENT);
      if (hPresent != IntPtr.Zero && hPresent.ToInt64() != -1) {
        try {
          var devInfo = new SP_DEVINFO_DATA();
          devInfo.cbSize = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA));
          uint idx = 0;
          while (SetupDiEnumDeviceInfo(hPresent, idx++, ref devInfo)) {
            var idSb = new StringBuilder(512);
            int req = 0;
            if (SetupDiGetDeviceInstanceId(hPresent, ref devInfo, idSb, idSb.Capacity, out req)) {
              presentIds.Add(idSb.ToString());
            }
          }
        } finally {
          SetupDiDestroyDeviceInfoList(hPresent);
        }
      }

      IntPtr hAll = SetupDiGetClassDevs(ref guid, null, IntPtr.Zero, 0);
      if (hAll != IntPtr.Zero && hAll.ToInt64() != -1) {
        try {
          var devInfo = new SP_DEVINFO_DATA();
          devInfo.cbSize = (uint)Marshal.SizeOf(typeof(SP_DEVINFO_DATA));
          uint idx = 0;
          byte[] buf = new byte[512];
          while (SetupDiEnumDeviceInfo(hAll, idx++, ref devInfo)) {
            var idSb = new StringBuilder(512);
            int req = 0;
            if (!SetupDiGetDeviceInstanceId(hAll, ref devInfo, idSb, idSb.Capacity, out req)) continue;
            string instanceId = idSb.ToString();

            uint regType = 0, reqSize = 0;
            string name = "";
            if (SetupDiGetDeviceRegistryProperty(hAll, ref devInfo, SPDRP_FRIENDLYNAME, out regType, buf, (uint)buf.Length, out reqSize) && reqSize >= 2) {
              name = Encoding.Unicode.GetString(buf, 0, (int)reqSize).TrimEnd((char)0);
            }
            if (string.IsNullOrWhiteSpace(name)) {
              if (SetupDiGetDeviceRegistryProperty(hAll, ref devInfo, SPDRP_DEVICEDESC, out regType, buf, (uint)buf.Length, out reqSize) && reqSize >= 2) {
                name = Encoding.Unicode.GetString(buf, 0, (int)reqSize).TrimEnd((char)0);
              }
            }

            list.Add(new PnpEntry {
              FriendlyName = name ?? "",
              InstanceId = instanceId,
              Present = presentIds.Contains(instanceId)
            });
          }
        } finally {
          SetupDiDestroyDeviceInfoList(hAll);
        }
      }
    }
    return list.ToArray();
  }

  public class PrinterEntry {
    public string Name;
    public string DriverName;
    public string PortName;
    public uint Attributes;
    public uint Status;
    public uint cJobs;
    public bool IsDefault;
    public bool WorkOffline;
    public int? Color;
    public bool? Duplex;
  }

  public static string GetDefaultPrinterName() {
    uint len = 512;
    StringBuilder sb = new StringBuilder((int)len);
    if (GetDefaultPrinter(sb, ref len)) {
      return sb.ToString();
    }
    return "";
  }

  public static PrinterEntry[] ListPrinters() {
    uint flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    uint needed = 0;
    uint returned = 0;
    EnumPrinters(flags, null, 2, IntPtr.Zero, 0, out needed, out returned);
    if (needed == 0) return new PrinterEntry[0];

    IntPtr buffer = Marshal.AllocHGlobal((int)needed);
    try {
      if (!EnumPrinters(flags, null, 2, buffer, needed, out needed, out returned)) {
        return new PrinterEntry[0];
      }

      string defaultName = GetDefaultPrinterName();
      int structSize = Marshal.SizeOf(typeof(PRINTER_INFO_2));
      var result = new List<PrinterEntry>((int)returned);

      for (int i = 0; i < returned; i++) {
        IntPtr ptr = new IntPtr(buffer.ToInt64() + i * structSize);
        PRINTER_INFO_2 info = (PRINTER_INFO_2)Marshal.PtrToStructure(ptr, typeof(PRINTER_INFO_2));
        string name = info.pPrinterName != IntPtr.Zero ? Marshal.PtrToStringUni(info.pPrinterName) : "";
        if (string.IsNullOrWhiteSpace(name)) continue;

        string trimmedName = name.Trim();
        string portName = info.pPortName != IntPtr.Zero ? Marshal.PtrToStringUni(info.pPortName) : "";

        int? dmColor = null;
        bool? dmDuplex = null;
        if (info.pDevMode != IntPtr.Zero) {
          try {
            DEVMODEW_PARTIAL dm = (DEVMODEW_PARTIAL)Marshal.PtrToStructure(info.pDevMode, typeof(DEVMODEW_PARTIAL));
            if (dm.dmColor == 1 || dm.dmColor == 2) dmColor = (int)dm.dmColor;
            if (dm.dmDuplex >= 1) dmDuplex = dm.dmDuplex > 1;
          } catch {}
        }

        // Hardware capabilities via Win32 DeviceCapabilities (immune to Windows Grayscale/Simplex default Printing Preferences)
        try {
          const ushort DC_DUPLEX = 7;
          const ushort DC_COLORDEVICE = 32;
          int colorCap = DeviceCapabilities(trimmedName, portName, DC_COLORDEVICE, IntPtr.Zero, IntPtr.Zero);
          if (colorCap > 0) dmColor = 2;
          else if (colorCap == 0) dmColor = 1;

          int duplexCap = DeviceCapabilities(trimmedName, portName, DC_DUPLEX, IntPtr.Zero, IntPtr.Zero);
          if (duplexCap > 0) dmDuplex = true;
          else if (duplexCap == 0) dmDuplex = false;
        } catch {}

        result.Add(new PrinterEntry {
          Name = trimmedName,
          DriverName = info.pDriverName != IntPtr.Zero ? Marshal.PtrToStringUni(info.pDriverName) : "",
          PortName = portName,
          Attributes = info.Attributes,
          Status = info.Status,
          cJobs = info.cJobs,
          IsDefault = !string.IsNullOrEmpty(defaultName) && string.Equals(trimmedName, defaultName.Trim(), StringComparison.OrdinalIgnoreCase),
          WorkOffline = (info.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0,
          Color = dmColor,
          Duplex = dmDuplex
        });
      }
      return result.ToArray();
    } finally {
      Marshal.FreeHGlobal(buffer);
    }
  }

  public static bool ResumePrinterQueue(string printerName) {
    IntPtr hPrinter;
    var defaults = new PRINTER_DEFAULTS { DesiredAccess = PRINTER_ACCESS_ADMINISTER };
    if (!OpenPrinter(printerName, out hPrinter, ref defaults)) {
      defaults.DesiredAccess = PRINTER_ACCESS_USE;
      if (!OpenPrinter(printerName, out hPrinter, ref defaults)) {
        return false;
      }
    }
    try {
      return SetPrinter(hPrinter, 0, IntPtr.Zero, PRINTER_CONTROL_RESUME);
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
'@

Add-Type -TypeDefinition $cs -ErrorAction Stop | Out-Null

$script:cachedPnp = @()
$script:lastPnpAt = [DateTime]::MinValue

function Get-ExpandedPnpPrinters {
  $now = [DateTime]::UtcNow
  if (($now - $script:lastPnpAt).TotalSeconds -lt 10 -and $script:cachedPnp.Count -gt 0) {
    return $script:cachedPnp
  }
  try {
    $devs = @([PrintivaWin32Spooler]::ListPnpPrinters())
    $script:cachedPnp = $devs
    $script:lastPnpAt = $now
    return $devs
  } catch {
    return @()
  }
}

Write-Output '{"ready":true}'

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }
  if ($trimmed -eq 'QUIT') { break }

  try {
    $req = $trimmed | ConvertFrom-Json
    $id = $req.id
    $cmd = [string]$req.cmd

    if ($cmd -eq 'queues') {
      $entries = [PrintivaWin32Spooler]::ListPrinters()
      $counts = @{}
      $errored = @{}
      foreach ($e in $entries) {
        $key = $e.Name.Trim().ToLower()
        if ($e.cJobs -gt 0) { $counts[$key] = [int]$e.cJobs }
        # Check spooler error / paper jam / paper out / door open flags
        $errFlags = @()
        if (($e.Status -band 0x00000002) -ne 0) { $errFlags += 'error' }
        if (($e.Status -band 0x00000008) -ne 0) { $errFlags += 'paper_jam' }
        if (($e.Status -band 0x00000010) -ne 0) { $errFlags += 'paper_out' }
        if (($e.Status -band 0x00400000) -ne 0) { $errFlags += 'door_open' }
        if ($errFlags.Count -gt 0) { $errored[$key] = ($errFlags -join ',') }
      }
      @{ id = $id; ok = $true; data = @{ counts = $counts; errored = $errored } } | ConvertTo-Json -Compress -Depth 4
    }
    elseif ($cmd -eq 'discover') {
      $entries = [PrintivaWin32Spooler]::ListPrinters()
      $pnp = Get-ExpandedPnpPrinters
      $rows = @(foreach ($e in $entries) {
        $pName = $e.Name
        $baseName = ($pName -replace '\\s*\\(Copy\\s+\\d+\\)$', '').Trim()
        $port = [string]$e.PortName
        $matchedPnp = $pnp | Where-Object {
          $_.FriendlyName -eq $pName -or
          ($baseName -and $_.FriendlyName -eq $baseName) -or
          ($port -and $port -notmatch '^FILE:|^PORTPROMPT:' -and $_.InstanceId -like "*$port*")
        } | Sort-Object @{ Expression = { if ($_.Present) { 0 } else { 1 } } } | Select-Object -First 1

        $isPnpPresent = $null
        if ($matchedPnp) { $isPnpPresent = [bool]$matchedPnp.Present }

        # Map Win32 Status bitmask cleanly to status & DetectedErrorState
        $st = [int]$e.Status
        $mappedStatus = 3
        $detectedErr = 0
        if (($st -band 0x00000008) -ne 0) { $mappedStatus = 6; $detectedErr = 8 }
        elseif (($st -band 0x00000010) -ne 0) { $mappedStatus = 6; $detectedErr = 4 }
        elseif (($st -band 0x00400000) -ne 0) { $mappedStatus = 6; $detectedErr = 7 }
        elseif (($st -band 0x00000002) -ne 0) { $mappedStatus = 6; $detectedErr = 6 }
        elseif (($st -band 0x00000080) -ne 0) { $mappedStatus = 7 }
        elseif (($st -band 0x00000001) -ne 0) { $mappedStatus = 1 }
        elseif (($st -band 0x01000000) -ne 0) { $mappedStatus = 11 }
        elseif (($st -band 0x00000400) -ne 0 -or $e.cJobs -gt 0) { $mappedStatus = 4 }

        [PSCustomObject]@{
          Name = $e.Name
          Default = [bool]$e.IsDefault
          PrinterStatus = $mappedStatus
          Attributes = [int]$e.Attributes
          DriverName = [string]$e.DriverName
          PortName = [string]$e.PortName
          WorkOffline = [bool]$e.WorkOffline
          DetectedErrorState = $detectedErr
          cJobs = [int]$e.cJobs
          Color = $e.Color
          Duplex = $e.Duplex
          PnpPresent = $isPnpPresent
        }
      })
      @{ id = $id; ok = $true; data = @{ Printers = $rows } } | ConvertTo-Json -Compress -Depth 4
    }
    elseif ($cmd -eq 'wake') {
      $target = [string]$req.printer
      $resumed = [PrintivaWin32Spooler]::ResumePrinterQueue($target)
      $entries = [PrintivaWin32Spooler]::ListPrinters()
      $match = $entries | Where-Object { $_.Name -eq $target } | Select-Object -First 1
      $woke = $resumed
      try {
        if ($match -and $match.WorkOffline) {
          $cimP = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $target -or $_.DeviceID -eq $target } | Select-Object -First 1
          if ($cimP) {
            Set-CimInstance -InputObject $cimP -Property @{ WorkOffline = $false } -ErrorAction SilentlyContinue | Out-Null
            $woke = $true
          }
        }
        Get-PrintJob -PrinterName $target -ErrorAction SilentlyContinue | Where-Object { $_.JobStatus -like '*Paused*' } | Resume-PrintJob -ErrorAction SilentlyContinue | Out-Null
      } catch {}
      $statusTag = if (-not $match -and -not $resumed) { 'MISSING' } elseif ($woke) { 'WOKE' } else { 'READY' }
      @{ id = $id; ok = $true; data = @{ result = $statusTag } } | ConvertTo-Json -Compress -Depth 3
    }
    else {
      @{ id = $id; ok = $false; error = "Unknown command" } | ConvertTo-Json -Compress
    }
  } catch {
    @{ id = $id; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  }
}
`;

interface PendingCall {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class Win32SpoolerBridge {
  private child: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private stdoutBuf = "";
  private nextReqId = 1;
  private pending = new Map<number, PendingCall>();
  private disabled = false;

  private canUseBridge(): boolean {
    return (
      !this.disabled &&
      (process.platform === "win32" || os.platform() === "win32") &&
      process.env.NODE_ENV !== "test" &&
      !process.env.VITEST
    );
  }

  private cleanupChild(reason: string): void {
    const oldPending = Array.from(this.pending.values());
    this.pending.clear();
    for (const call of oldPending) {
      clearTimeout(call.timer);
      call.reject(new Error(reason));
    }
    if (this.child) {
      try {
        this.child.stdin.end("QUIT\n");
      } catch {}
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }
    this.stdoutBuf = "";
  }

  private async ensureStarted(): Promise<void> {
    if (!this.canUseBridge()) {
      throw new Error("Win32 bridge disabled outside Windows runtime");
    }
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = new Promise<void>((resolve, reject) => {
      try {
        const scriptPath = path.join(os.tmpdir(), "printiva-win32-spooler-bridge.ps1");
        fs.writeFileSync(scriptPath, RESIDENT_SPOOLER_PS, "utf8");

        const proc = spawn(
          "powershell.exe",
          ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
          {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
          },
        );
        this.child = proc;
        this.stdoutBuf = "";

        let settled = false;
        const bootTimer = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.cleanupChild("Win32 spooler bridge startup timed out");
            reject(new Error("Win32 spooler bridge startup timed out"));
          }
        }, 12000);

        proc.stdout.setEncoding("utf8");
        proc.stdout.on("data", (chunk: string) => {
          this.stdoutBuf += chunk;
          let idx: number;
          while ((idx = this.stdoutBuf.indexOf("\n")) !== -1) {
            const rawLine = this.stdoutBuf.slice(0, idx).trim();
            this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
            if (!rawLine) continue;

            try {
              const msg = JSON.parse(rawLine) as { id?: number; ok?: boolean; ready?: boolean; data?: unknown; error?: string };
              if (msg.ready) {
                if (!settled) {
                  settled = true;
                  clearTimeout(bootTimer);
                  resolve();
                }
                continue;
              }
              if (typeof msg.id === "number") {
                const call = this.pending.get(msg.id);
                if (call) {
                  this.pending.delete(msg.id);
                  clearTimeout(call.timer);
                  if (msg.ok) call.resolve(msg.data);
                  else call.reject(new Error(msg.error || "Win32 spooler command failed"));
                }
              }
            } catch {
              // Ignore non-JSON noise lines
            }
          }
        });

        proc.stderr.on("data", () => {});

        proc.on("exit", (code) => {
          if (!settled) {
            settled = true;
            clearTimeout(bootTimer);
            reject(new Error(`Win32 spooler bridge exited during startup (code ${code})`));
          }
          if (this.child === proc) {
            this.child = null;
          }
          this.cleanupChild(`Win32 spooler bridge exited (${code})`);
        });

        proc.on("error", (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(bootTimer);
            this.disabled = true;
            reject(err);
          }
          this.cleanupChild(err.message);
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }).finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async sendCommand<T>(cmd: string, payload: Record<string, unknown> = {}, timeoutMs = 4500): Promise<T> {
    await this.ensureStarted();
    if (!this.child || this.child.exitCode !== null) {
      throw new Error("Win32 spooler bridge unavailable");
    }

    const id = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Win32 spooler "${cmd}" timed out`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const line = JSON.stringify({ id, cmd, ...payload }) + "\n";
      try {
        this.child!.stdin.write(line, "utf8");
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  shutdown(): void {
    this.cleanupChild("Win32 spooler bridge stopped");
  }
}

export const win32SpoolerBridge = new Win32SpoolerBridge();

export async function discoverPrintersViaBridge(): Promise<Win32DiscoverySnapshot | null> {
  try {
    return await win32SpoolerBridge.sendCommand<Win32DiscoverySnapshot>("discover", {}, 10000);
  } catch (err) {
    logger.debug("Win32 spooler bridge discover fallback triggered:", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function getQueueSnapshotViaBridge(): Promise<Win32QueueSnapshot | null> {
  try {
    return await win32SpoolerBridge.sendCommand<Win32QueueSnapshot>("queues", {}, 3000);
  } catch {
    return null;
  }
}

export async function wakePrinterViaBridge(printer: string): Promise<string | null> {
  try {
    const res = await win32SpoolerBridge.sendCommand<{ result?: string }>("wake", { printer }, 4000);
    return res?.result || null;
  } catch {
    return null;
  }
}

export function shutdownWin32SpoolerBridge(): void {
  win32SpoolerBridge.shutdown();
}
