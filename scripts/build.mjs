import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const MAX_MAIN_JS_BYTES = 5 * 1024 * 1024;
const MAX_STYLES_CSS_BYTES = 1 * 1024 * 1024;

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function run() {
  await mkdir(distDir, { recursive: true });

  // Validate manifest.json structure before emitting bundle
  const manifestRaw = await readFile(path.join(rootDir, "manifest.json"), "utf8");
  const manifest = JSON.parse(manifestRaw);
  if (
    manifest.type !== "plugin" ||
    manifest.apiVersion !== "2" ||
    manifest.settingsUi !== "host" ||
    manifest.entry !== "./main.js"
  ) {
    throw new Error("manifest.json does not satisfy EdgeEver Plugin API v2 contract.");
  }

  // Bundle single-file zero-dependency ESM plugin entry (with inline CSS fallback for raw Manifest installs)
  const stylesCssSource = await readFile(path.join(rootDir, "src", "styles.css"), "utf8");
  await build({
    entryPoints: [path.join(rootDir, "src", "index.ts")],
    outfile: path.join(distDir, "main.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    minify: false,
    legalComments: "inline",
    plugins: [
      {
        name: "alias-three-exact-webgpu",
        setup(b) {
          const webgpuEntry = path.join(rootDir, "node_modules", "three", "build", "three.webgpu.js");
          b.onResolve({ filter: /^three$/ }, () => ({ path: webgpuEntry }));
        },
      },
    ],
    define: {
      __EE_LG_INLINE_CSS__: JSON.stringify(stylesCssSource),
    },
    banner: {
      js: [
        "/*",
        " * EdgeEver Liquid Glass Appearance Plugin (MIT License)",
        " * Optical refraction adapted from glassy-liquid (MIT, Copyright (c) 2026 thirtynine),",
        " * rdev/liquid-glass-react (MIT), and shuding/liquid-glass (MIT).",
        " */",
      ].join("\n"),
    },
  });

  await copyFile(path.join(rootDir, "manifest.json"), path.join(distDir, "manifest.json"));
  await copyFile(path.join(rootDir, "src", "styles.css"), path.join(distDir, "styles.css"));
  // Mirror built entry & styles next to root manifest.json so both GitHub Releases
  // and direct GitHub raw manifest URLs work zero-config in EdgeEver Plugin Market.
  await copyFile(path.join(distDir, "main.js"), path.join(rootDir, "main.js"));
  await copyFile(path.join(distDir, "styles.css"), path.join(rootDir, "styles.css"));

  const [manifestBuf, mainBuf, stylesBuf] = await Promise.all([
    readFile(path.join(distDir, "manifest.json")),
    readFile(path.join(distDir, "main.js")),
    readFile(path.join(distDir, "styles.css")),
  ]);

  if (mainBuf.byteLength > MAX_MAIN_JS_BYTES) {
    throw new Error(`dist/main.js exceeds EdgeEver 5 MB limit (${mainBuf.byteLength} bytes).`);
  }
  if (stylesBuf.byteLength > MAX_STYLES_CSS_BYTES) {
    throw new Error(`dist/styles.css exceeds EdgeEver 1 MB limit (${stylesBuf.byteLength} bytes).`);
  }

  const checksums = {
    version: manifest.version,
    manifestJson: sha256(manifestBuf),
    mainJs: sha256(mainBuf),
    stylesCss: sha256(stylesBuf),
  };
  await writeFile(
    path.join(distDir, "checksums.json"),
    `${JSON.stringify(checksums, null, 2)}\n`,
    "utf8",
  );

  const [mStat, jsStat, cssStat] = await Promise.all([
    stat(path.join(distDir, "manifest.json")),
    stat(path.join(distDir, "main.js")),
    stat(path.join(distDir, "styles.css")),
  ]);

  console.log("Built EdgeEver Liquid Glass plugin artifacts:");
  console.log(`  dist/manifest.json  ${mStat.size} B   sha256:${checksums.manifestJson.slice(0, 12)}...`);
  console.log(`  dist/main.js        ${jsStat.size} B   sha256:${checksums.mainJs.slice(0, 12)}...`);
  console.log(`  dist/styles.css     ${cssStat.size} B   sha256:${checksums.stylesCss.slice(0, 12)}...`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
