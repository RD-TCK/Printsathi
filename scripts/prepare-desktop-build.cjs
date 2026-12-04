const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const ROOT_DIR = path.resolve(__dirname, "..");
const STAGE_DIR = path.join(ROOT_DIR, "dist", "desktop-stage");
const AGENT_DIST_DIR = path.join(ROOT_DIR, "dist", "agent");
const ROOT_NODE_MODULES = path.join(ROOT_DIR, "node_modules");

const SEED_RUNTIME_PACKAGES = [
  "@supabase/supabase-js",
  "@whiskeysockets/baileys",
  "qrcode",
  "pdf-lib",
  "pdfjs-dist",
  "pdf-to-printer",
  "mammoth",
  "sharp",
  "@napi-rs/canvas",
  "electron-updater",
];

const EXCLUDED_PACKAGE_PREFIXES = [
  "next",
  "@next/",
  "react",
  "react-dom",
  "three",
  "razorpay",
  "lucide-react",
  "@dnd-kit/",
  "@playwright/",
  "playwright",
  "vitest",
  "@vitest/",
  "eslint",
  "@typescript-eslint/",
  "typescript",
  "tailwindcss",
  "@tailwindcss/",
  "pdfkit",
  "@types/",
];

function isExcludedPackageName(pkgName) {
  if (!pkgName || pkgName === "electron") return true;
  return EXCLUDED_PACKAGE_PREFIXES.some((prefix) =>
    prefix.endsWith("/") ? pkgName.startsWith(prefix) : pkgName === prefix,
  );
}

function scanCompiledAgentRequires() {
  const builtins = new Set(Module.builtinModules);
  const found = new Set(SEED_RUNTIME_PACKAGES);
  if (!fs.existsSync(AGENT_DIST_DIR)) return found;

  const requireRegex = /require\(\s*["']([^"']+)["']\s*\)/g;
  for (const entry of fs.readdirSync(AGENT_DIST_DIR)) {
    if (!entry.endsWith(".js") || entry.endsWith(".test.js")) continue;
    const content = fs.readFileSync(path.join(AGENT_DIST_DIR, entry), "utf8");
    let m;
    while ((m = requireRegex.exec(content)) !== null) {
      const spec = m[1];
      if (!spec || spec.startsWith(".") || spec.startsWith("node:") || builtins.has(spec)) {
        continue;
      }
      const pkgName = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (!isExcludedPackageName(pkgName)) {
        found.add(pkgName);
      }
    }
  }
  return found;
}

function resolvePackageDir(pkgName, fromNodeModulesDir) {
  const candidates = [
    path.join(fromNodeModulesDir, pkgName),
    path.join(ROOT_NODE_MODULES, pkgName),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "package.json"))) {
      return dir;
    }
  }
  return null;
}

function isCompatibleWithWinX64(pkgJson) {
  if (Array.isArray(pkgJson.os) && pkgJson.os.length > 0) {
    const allowed = pkgJson.os.filter((v) => !v.startsWith("!"));
    const blocked = pkgJson.os.filter((v) => v.startsWith("!")).map((v) => v.slice(1));
    if (blocked.includes("win32")) return false;
    if (allowed.length > 0 && !allowed.includes("win32")) return false;
  }
  if (Array.isArray(pkgJson.cpu) && pkgJson.cpu.length > 0) {
    const allowed = pkgJson.cpu.filter((v) => !v.startsWith("!"));
    const blocked = pkgJson.cpu.filter((v) => v.startsWith("!")).map((v) => v.slice(1));
    if (blocked.includes("x64")) return false;
    if (allowed.length > 0 && !allowed.includes("x64")) return false;
  }
  // Skip explicit Linux / macOS / ARM prebuild packages even when metadata lacks os/cpu fields
  const lower = String(pkgJson.name || "").toLowerCase();
  if (/-(linux|darwin|freebsd|android|openbsd|sunos|win32-arm64|win32-ia32)/.test(lower)) {
    return false;
  }
  return true;
}

function collectRuntimeDependencyDirs(rootSeeds) {
  const visitedDirs = new Set();
  const topLevelPackageDirs = new Map();
  const queue = [];

  for (const pkgName of rootSeeds) {
    queue.push({ pkgName, fromDir: ROOT_NODE_MODULES });
  }

  while (queue.length > 0) {
    const { pkgName, fromDir } = queue.shift();
    if (isExcludedPackageName(pkgName)) continue;

    const resolvedDir = resolvePackageDir(pkgName, fromDir);
    if (!resolvedDir) continue;
    const realDir = fs.realpathSync(resolvedDir);
    if (visitedDirs.has(realDir)) continue;

    let pkgJson;
    try {
      pkgJson = JSON.parse(fs.readFileSync(path.join(realDir, "package.json"), "utf8"));
    } catch {
      continue;
    }

    if (!isCompatibleWithWinX64(pkgJson)) {
      continue;
    }

    visitedDirs.add(realDir);

    // Compute relative path inside node_modules if hoisted at root
    if (realDir.startsWith(ROOT_NODE_MODULES + path.sep)) {
      const rel = path.relative(ROOT_NODE_MODULES, realDir);
      if (!rel.includes(`${path.sep}node_modules${path.sep}`)) {
        topLevelPackageDirs.set(pkgName, realDir);
      }
    } else if (!topLevelPackageDirs.has(pkgName)) {
      topLevelPackageDirs.set(pkgName, realDir);
    }

    const nestedNm = path.join(realDir, "node_modules");
    const nextFromDir = fs.existsSync(nestedNm) ? nestedNm : ROOT_NODE_MODULES;

    const deps = {
      ...(pkgJson.dependencies || {}),
      ...(pkgJson.optionalDependencies || {}),
    };
    for (const childPkg of Object.keys(deps)) {
      queue.push({ pkgName: childPkg, fromDir: nextFromDir });
    }
  }

  return topLevelPackageDirs;
}

function copyFilteredPackage(srcDir, dstDir, pkgName) {
  fs.cpSync(srcDir, dstDir, {
    recursive: true,
    dereference: true,
    filter: (src) => {
      const norm = src.replace(/\\/g, "/");
      const base = path.basename(src);
      if (base === ".git" || base === ".github" || base === "__tests__") return false;
      if (/\/(test|tests|example|examples|benchmark|benchmarks)\//i.test(norm)) return false;
      if (norm.endsWith(".map") || norm.endsWith(".d.ts") || norm.endsWith(".d.mts") || norm.endsWith(".d.cts")) {
        return false;
      }
      if (norm.endsWith(".md") && !norm.endsWith("README.md")) {
        return false;
      }
      // Deduplicate SumatraPDF: keep dist/agent/SumatraPDF.exe as the single canonical binary
      if (pkgName === "pdf-to-printer" && base.toLowerCase() === "sumatrapdf-3.4.6-32.exe") {
        return false;
      }
      return true;
    },
  });
}

function prepareDesktopStage() {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
  if (!fs.existsSync(AGENT_DIST_DIR)) {
    throw new Error("dist/agent does not exist. Run `npm run build:agent:tsc` first.");
  }

  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(STAGE_DIR, "dist", "agent"), { recursive: true });
  fs.mkdirSync(path.join(STAGE_DIR, "node_modules"), { recursive: true });

  // 1. Copy dist/agent without test files or legacy renderer-data.json blob
  fs.cpSync(AGENT_DIST_DIR, path.join(STAGE_DIR, "dist", "agent"), {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      if (base === "renderer-data.json") return false;
      if (base.endsWith(".test.js") || base.endsWith(".d.ts") || base.endsWith(".map")) return false;
      return true;
    },
  });

  // 2. Copy desktop assets (tray/app icons)
  const assetsSrc = path.join(ROOT_DIR, "assets");
  if (fs.existsSync(assetsSrc)) {
    fs.cpSync(assetsSrc, path.join(STAGE_DIR, "assets"), { recursive: true });
  }

  // 3. Stage strictly the runtime dependency tree of the desktop agent
  const rootSeeds = scanCompiledAgentRequires();
  const runtimeDepsMap = collectRuntimeDependencyDirs(rootSeeds);
  for (const [pkgName, srcDir] of runtimeDepsMap.entries()) {
    const dstDir = path.join(STAGE_DIR, "node_modules", ...pkgName.split("/"));
    fs.mkdirSync(path.dirname(dstDir), { recursive: true });
    copyFilteredPackage(srcDir, dstDir, pkgName);
  }

  // 4. Write minimal runtime package.json in dist/desktop-stage (zero Next.js / web deps!)
  const stageDependencies = {};
  for (const pkgName of Array.from(rootSeeds).sort()) {
    stageDependencies[pkgName] =
      rootPkg.dependencies?.[pkgName] || rootPkg.devDependencies?.[pkgName] || "*";
  }

  const stagePkg = {
    name: rootPkg.name || "printiva",
    version: rootPkg.version || "1.0.0",
    description: rootPkg.description || "Printiva Cloud Print Desktop Agent",
    author: rootPkg.author || "Printiva",
    main: "dist/agent/desktop.js",
    dependencies: stageDependencies,
  };
  fs.writeFileSync(path.join(STAGE_DIR, "package.json"), JSON.stringify(stagePkg, null, 2));

  // 5. Write generated electron-builder configuration pointing to staged app dir
  const baseBuild = rootPkg.build || {};
  const generatedConfig = {
    ...baseBuild,
    directories: {
      app: "dist/desktop-stage",
      output: "dist",
    },
    publish: baseBuild.publish || [
      {
        provider: "github",
        owner: "RD-TCK",
        repo: "Printsathi",
      },
    ],
    electronLanguages: ["en-US"],
    files: [
      "dist/agent/**/*",
      "assets/**/*",
      "node_modules/**/*",
      "package.json",
    ],
    asarUnpack: [
      "dist/agent/SumatraPDF.exe",
      "node_modules/@napi-rs/canvas*/**/*",
      "node_modules/sharp/**/*",
      "node_modules/@img/**/*",
      "node_modules/**/*.node",
    ],
  };

  const generatedConfigPath = path.join(ROOT_DIR, "dist", "electron-builder.generated.json");
  fs.writeFileSync(generatedConfigPath, JSON.stringify(generatedConfig, null, 2));

  let stagedBytes = 0;
  function sumSize(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) sumSize(p);
      else try { stagedBytes += fs.statSync(p).size; } catch {}
    }
  }
  sumSize(STAGE_DIR);

  console.log(
    `[prepare-desktop-build] Staged ${runtimeDepsMap.size} runtime packages (${(stagedBytes / (1024 * 1024)).toFixed(2)} MB uncompressed) into dist/desktop-stage`,
  );
}

prepareDesktopStage();
