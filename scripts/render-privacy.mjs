// Builds apps/web/public/privacy/index.html from the SAME source as the Privacy page, so the static copy that crawlers and
// reviewers see can never disagree with the page people read. Run: npm run build:privacy
import { mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const pages = join(root, "apps/web/src/pages");
const tmp = join(root, "node_modules/.cache/render-privacy");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

// Light stand-ins for the few app components the page uses, so it can be rendered with no browser.
const stubs = {
  "@/components/ui/PageHead": `import React from "react"; export const PageHead = ({ title, sub }) => React.createElement("header", null, React.createElement("h1", null, title), sub && React.createElement("p", null, sub));`,
  "@/components/ui/Panel": `import React from "react"; export const Panel = ({ id, children }) => React.createElement("section", { id }, children);`,
  "@/components/story/House3D": `import React from "react"; export const House3D = ({ style }) => React.createElement("div", { style, "aria-hidden": true });`,
  "@/components/story/motion": `import React from "react"; export const ReadingBar = () => null; export const Reveal = ({ as = "div", children, className }) => React.createElement(as, { className }, children); export const Words = ({ text, className }) => React.createElement("span", { className }, text);`,
  "react-router-dom": `import React from "react"; export const Link = ({ to, children, className }) => React.createElement("a", { href: to, className }, children); export const useLocation = () => ({ hash: "" });`,
};
for (const [name, code] of Object.entries(stubs)) writeFileSync(join(tmp, name.replace(/[@/]/g, "_") + ".mjs"), code);

function compile(file) {
  const src = readFileSync(join(pages, file), "utf8");
  let out = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const name of Object.keys(stubs)) out = out.replaceAll(`"${name}"`, `"./${name.replace(/[@/]/g, "_")}.mjs"`);
  out = out.replace(/from "\.\/(\w+)"/g, 'from "./$1.mjs"').replace(/from 'react'/g, 'from "react"');
  writeFileSync(join(tmp, file.replace(/\.tsx?$/, ".mjs")), out);
}
["aboutConfig.ts", "legalConfig.ts", "legalShared.tsx", "Privacy.tsx"].forEach(compile);
// make "react" resolvable from the temp folder
writeFileSync(join(tmp, "package.json"), JSON.stringify({ type: "module" }));
mkdirSync(join(tmp, "node_modules"), { recursive: true });
const reactDir = dirname(require.resolve("react/package.json"));
symlinkSync(reactDir, join(tmp, "node_modules", "react"), "junction");

const { default: Privacy } = await import(pathToFileURL(join(tmp, "Privacy.mjs")).href);
const body = renderToStaticMarkup(React.createElement(Privacy));
const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="Privacy Policy for HousePlug Kenya, operated by Referraliq Solutions: what we collect, why, who sees it, how we protect it, and your rights." />
    <meta name="robots" content="index,follow" />
    <title>Privacy Policy | HousePlug Kenya</title>
  </head>
  <body>
    <p><a href="/">HousePlug Kenya</a> · <a href="/terms">Terms of Service</a></p>
    <main>${body}</main>
  </body>
</html>
`;
mkdirSync(join(root, "apps/web/public/privacy"), { recursive: true });
writeFileSync(join(root, "apps/web/public/privacy/index.html"), html);
rmSync(tmp, { recursive: true, force: true });
console.log("wrote apps/web/public/privacy/index.html", html.length, "bytes");
