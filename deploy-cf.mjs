#!/usr/bin/env node
// 部署到 Cloudflare Pages（直接上传，不经 Git）。
//
// 用法：
//   node deploy-cf.mjs --project classics-site           预检 + 上传
//   node deploy-cf.mjs --project classics-site --dry     只做预检，不上传
//   node deploy-cf.mjs --project classics-site --keep    上传后保留 .cf-stage 目录
//
// 依赖：wrangler（npm i -g wrangler）。认证二选一：
//   a) wrangler login（浏览器授权，最省事）
//   b) 环境变量 CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
//
// 为什么不直接上传仓库根目录：wrangler pages deploy 只按硬编码表忽略
// .git / node_modules 等，不读 .gitignore 也不读 .assetsignore，
// 直接上传根目录会把 build/、serve.mjs、脚本等一并发布出去。
// 这里用硬链接搭一个只含可发布文件的 .cf-stage 目录再上传（不占额外磁盘）。

import { readdirSync, statSync, mkdirSync, linkSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = dirname(fileURLToPath(import.meta.url));
const STAGE = join(ROOT, ".cf-stage");
// 404.html 必须发布：没有它时 Cloudflare Pages 会把缺失路径回落到 index.html（200），
// 前端 fetch 到 HTML 再解析 JSON 就会报「Unexpected token '<'」而不是干净的 404。
const PUBLISH = ["index.html", "404.html", "_headers", "assets", "vendor", "data"];
const SKIP_DIRS = new Set(["fixture"]);          // data/fixture 是开发用示例数据
const MAX_FILES = 20000;                          // Pages 免费版每站文件数上限
const MAX_FILE = 25 * 1024 * 1024;                // 单文件 25 MiB

const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf("--" + name);
  if (i < 0) return def;
  const v = args[i + 1];
  return v && !v.startsWith("--") ? v : true;
}
const project = String(opt("project", process.env.CF_PAGES_PROJECT || "classics-site"));
const dry = !!opt("dry", false);
const keep = !!opt("keep", false);

function linkOrCopy(src, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  try { linkSync(src, dest); } catch (e) { copyFileSync(src, dest); }
}

function stageEntry(name) {
  const src = join(ROOT, name);
  if (!existsSync(src)) { console.warn("跳过（不存在）：" + name); return; }
  const st = statSync(src);
  if (st.isFile()) { linkOrCopy(src, join(STAGE, name)); return; }
  const stack = [[src, join(STAGE, name), name === "data"]];
  while (stack.length) {
    const [from, to, underData] = stack.pop();
    mkdirSync(to, { recursive: true });
    for (const e of readdirSync(from, { withFileTypes: true })) {
      if (underData && e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
      const f = join(from, e.name), t = join(to, e.name);
      if (e.isDirectory()) stack.push([f, t, underData]);
      else if (e.isFile()) linkOrCopy(f, t);
    }
  }
}

function preflight() {
  let files = 0, bytes = 0, biggest = { size: 0, path: "" };
  const stack = [STAGE];
  while (stack.length) {
    const dir = stack.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { stack.push(p); continue; }
      const st = statSync(p);
      files++; bytes += st.size;
      if (st.size > biggest.size) biggest = { size: st.size, path: p.slice(STAGE.length + 1) };
    }
  }
  const problems = [];
  if (files > MAX_FILES) problems.push("文件数 " + files + " 超过免费版上限 " + MAX_FILES);
  if (biggest.size > MAX_FILE) problems.push("最大文件 " + biggest.path + " 为 " + (biggest.size / 1048576).toFixed(1) + " MiB，超过 25 MiB");
  return { files, bytes, biggest, problems };
}

// Windows 上 Node 不能直接 spawn .cmd（无 shell 会抛 EINVAL），故统一加 shell
const IS_WIN = process.platform === "win32";
function hasWrangler() {
  const r = spawnSync(IS_WIN ? "wrangler.cmd" : "wrangler", ["--version"], { encoding: "utf8", shell: IS_WIN });
  return r.status === 0 ? "wrangler" : "npx";
}

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
for (const name of PUBLISH) stageEntry(name);

const pf = preflight();
console.log("上传目录：" + STAGE);
console.log("文件数：" + pf.files + " / " + MAX_FILES);
console.log("总大小：" + (pf.bytes / 1048576).toFixed(1) + " MiB");
console.log("最大文件：" + pf.biggest.path + "（" + (pf.biggest.size / 1048576).toFixed(1) + " MiB）");
if (pf.problems.length) {
  console.error("预检未通过：");
  for (const p of pf.problems) console.error("  - " + p);
  process.exit(1);
}
console.log("预检通过。");

if (dry) {
  console.log("--dry：不上传。");
  if (!keep) { rmSync(STAGE, { recursive: true, force: true }); console.log("已清理 .cf-stage。"); }
  process.exit(0);
}

const bin = hasWrangler();
const cmd = bin === "wrangler"
  ? [bin, ["pages", "deploy", STAGE, "--project-name", project, "--branch", "main"]]
  : ["npx", ["--yes", "wrangler", "pages", "deploy", STAGE, "--project-name", project, "--branch", "main"]];
console.log("执行：" + cmd[0] + " " + cmd[1].join(" "));
const r = spawnSync(IS_WIN && bin === "wrangler" ? "wrangler.cmd" : cmd[0], cmd[1], { stdio: "inherit", cwd: ROOT, shell: IS_WIN && bin === "wrangler" });
const code = r.status == null ? 1 : r.status;
if (code === 0 && !keep) { rmSync(STAGE, { recursive: true, force: true }); console.log("已清理 .cf-stage。"); }
process.exit(code);
