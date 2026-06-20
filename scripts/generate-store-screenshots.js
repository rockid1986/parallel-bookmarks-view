const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { spawn } = require("child_process");

const rootDir = path.resolve(__dirname, "..");
const chromePathCandidates = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
];
const chromePath = chromePathCandidates.find((candidate) => fs.existsSync(candidate));

if (!chromePath) {
  throw new Error("Chrome executable was not found.");
}

const outputDir = path.join(rootDir, "store", "assets", "screenshots-1.1");
fs.mkdirSync(outputDir, { recursive: true });

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "parallel-bookmarks-screens-"));
const port = 9337 + Math.floor(Math.random() * 1000);
const pageUrl = pathToFileURL(path.join(rootDir, "bookmarks.html")).href;
const largeDemoUrl = `${pageUrl}?demo=large`;
const flatDemoUrl = `${pageUrl}?demo=flat`;

const chrome = spawn(chromePath, [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--allow-file-access-from-files",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profileDir}`,
  "about:blank"
], {
  stdio: "ignore",
  windowsHide: true
});

let ws;
let nextId = 1;
const pending = new Map();
const eventWaiters = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJson(url, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return await response.json();
      }
    } catch (_) {
      // Chrome is still starting.
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function connectWebSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => resolve(socket), { once: true });
    socket.addEventListener("error", reject, { once: true });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { resolve: done, reject: fail } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) {
          fail(new Error(message.error.message || JSON.stringify(message.error)));
        } else {
          done(message.result || {});
        }
        return;
      }

      if (message.method && eventWaiters.has(message.method)) {
        const waiters = eventWaiters.get(message.method);
        eventWaiters.delete(message.method);
        waiters.forEach((done) => done(message.params || {}));
      }
    });
  });
}

function cdp(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
  });
}

function waitForEvent(method, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const list = eventWaiters.get(method) || [];
    list.push(resolve);
    eventWaiters.set(method, list);
    setTimeout(() => {
      const waiters = eventWaiters.get(method) || [];
      const index = waiters.indexOf(resolve);
      if (index >= 0) {
        waiters.splice(index, 1);
        if (!waiters.length) {
          eventWaiters.delete(method);
        }
        reject(new Error(`Timed out waiting for ${method}`));
      }
    }, timeoutMs).unref();
  });
}

async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Runtime.evaluate failed");
  }
  return result.result ? result.result.value : undefined;
}

async function navigate(url) {
  const loaded = waitForEvent("Page.loadEventFired", 15000);
  await cdp("Page.navigate", { url });
  await loaded;
  await evaluate(`new Promise((resolve) => {
    const ready = () => document.querySelectorAll(".bookmark-link").length > 20;
    if (ready()) { resolve(true); return; }
    const started = Date.now();
    const timer = setInterval(() => {
      if (ready() || Date.now() - started > 5000) {
        clearInterval(timer);
        resolve(ready());
      }
    }, 50);
  })`);
  await sleep(350);
}

async function screenshot(filename) {
  const result = await cdp("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false
  });
  fs.writeFileSync(path.join(outputDir, filename), Buffer.from(result.data, "base64"));
}

async function dispatchMouse(type, x, y, button = "none") {
  await cdp("Input.dispatchMouseEvent", {
    type,
    x,
    y,
    button,
    clickCount: type === "mousePressed" ? 1 : 0
  });
}

async function hoverFirstFolder() {
  const point = await evaluate(`(() => {
    const folders = Array.from(document.querySelectorAll("button.bookmark-link.folder-link"));
    const target = folders.find((button) => button.textContent.includes("Tools")) || folders[0];
    if (!target) throw new Error("No folder button found");
    const rect = target.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  await dispatchMouse("mouseMoved", point.x, point.y);
  await sleep(700);
}

async function contextMenuFirstBookmark() {
  await evaluate(`(() => {
    const target = document.querySelector("a.bookmark-link");
    if (!target) throw new Error("No bookmark link found");
    const rect = target.getBoundingClientRect();
    const x = rect.left + Math.min(rect.width - 18, 180);
    const y = rect.top + rect.height / 2;
    target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 2,
      clientX: x,
      clientY: y
    }));
  })()`);
  await sleep(350);
}

async function setSearch(value) {
  await evaluate(`(() => {
    const input = document.querySelector("#searchInput");
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(350);
}

async function setTheme(theme) {
  await evaluate(`(() => {
    const button = document.querySelector('[data-theme="${theme}"]');
    if (button) button.click();
  })()`);
  await sleep(250);
}

function createThemeComparisonUrl() {
  const htmlPath = path.join(profileDir, "theme-comparison.html");
  const frame = (theme, label) => `
    <section class="tile">
      <iframe src="${pageUrl}?demo=flat&theme=${theme}" title="${label}"></iframe>
      <span>${label}</span>
    </section>`;
  fs.writeFileSync(htmlPath, `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Theme comparison</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      width: 1280px;
      height: 800px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      gap: 12px;
      padding: 12px;
      background: #eef2f7;
      font-family: Arial, sans-serif;
      overflow: hidden;
    }
    .tile {
      position: relative;
      overflow: hidden;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      background: #fff;
      box-shadow: 0 10px 28px rgba(15, 23, 42, .12);
    }
    iframe {
      width: 1280px;
      height: 800px;
      border: 0;
      transform: scale(.49);
      transform-origin: top left;
      pointer-events: none;
    }
    span {
      position: absolute;
      left: 14px;
      bottom: 14px;
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(15, 23, 42, .84);
      color: #fff;
      font-size: 16px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  ${frame("default", "Original")}
  ${frame("cool", "Cool")}
  ${frame("cute", "Cute")}
  ${frame("fresh", "Fresh")}
</body>
</html>`, "utf8");

  return pathToFileURL(htmlPath).href;
}

async function main() {
  const pages = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const page = pages.find((entry) => entry.type === "page") || pages[0];
  ws = await connectWebSocket(page.webSocketDebuggerUrl);
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false
  });

  await navigate(flatDemoUrl);
  await screenshot("01-main-multi-column.png");

  await navigate(largeDemoUrl);
  await hoverFirstFolder();
  await screenshot("02-folder-flyout.png");

  await navigate(flatDemoUrl);
  await setSearch("bookmark 12");
  await screenshot("03-local-search.png");

  await navigate(flatDemoUrl);
  await contextMenuFirstBookmark();
  await screenshot("04-right-click-management.png");

  await navigate(createThemeComparisonUrl());
  await sleep(1200);
  await screenshot("05-theme-comparison.png");

  console.log(outputDir);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (ws) {
        ws.close();
      }
    } catch (_) {
      // Ignore shutdown errors.
    }
    chrome.kill();
    await sleep(300);
    fs.rmSync(profileDir, { recursive: true, force: true });
  });
