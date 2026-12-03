import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const ssrDir = path.join(rootDir, "dist-ssr");

const siteUrl = (
  process.env.VITE_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "") ||
  "https://diffactly.vercel.app"
).replace(/\/+$/, "");

const template = fs.readFileSync(path.join(distDir, "index.html"), "utf-8");

const ssrEntry = fs
  .readdirSync(ssrDir)
  .find((f) => f.startsWith("entry-server.") && (f.endsWith(".mjs") || f.endsWith(".js")));

if (!ssrEntry) {
  throw new Error(`Could not locate SSR entry bundle in ${ssrDir}`);
}

const { renderRoute } = await import(pathToFileURL(path.join(ssrDir, ssrEntry)).href);

const routes = [
  { route: "/", outFile: path.join(distDir, "index.html") },
  { route: "/diff", outFile: path.join(distDir, "diff", "index.html") },
];

for (const { route, outFile } of routes) {
  const { html, head } = renderRoute(route, siteUrl);
  const page = template
    .replace("<!--app-head-->", head)
    .replace('<div id="root"><!--app-html--></div>', `<div id="root" data-route="${route}">${html}</div>`);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, page, "utf-8");
  console.log(`Prerendered ${route} -> ${path.relative(rootDir, outFile)} (${page.length} bytes)`);
}

// Keep robots.txt, sitemap.xml, and llms.txt aligned with the configured production domain
for (const fileName of ["robots.txt", "sitemap.xml", "llms.txt"]) {
  const target = path.join(distDir, fileName);
  if (fs.existsSync(target)) {
    const content = fs.readFileSync(target, "utf-8");
    fs.writeFileSync(
      target,
      content.replaceAll("https://diffactly.vercel.app", siteUrl),
      "utf-8"
    );
  }
}

fs.rmSync(ssrDir, { recursive: true, force: true });
