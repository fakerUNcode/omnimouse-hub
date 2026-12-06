/**
 * Zero-dependency Local HTTP Server for OmniMouse Hub (WebHID Universal Mouse Driver)
 * Serves static ES modules from /src and /presets on http://localhost:8765
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_PORT = Number(process.env.PORT) || 8765;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
};

function resolveSafePath(urlPath) {
  const cleanUrl = decodeURIComponent(urlPath.split('?')[0]);
  if (cleanUrl === '/' || cleanUrl === '/index.html') {
    return path.join(ROOT_DIR, 'index.html');
  }
  const rel = cleanUrl.replace(/^\/+/, '');
  const candidate = path.resolve(ROOT_DIR, rel);
  if (!candidate.startsWith(ROOT_DIR)) return null;
  return candidate;
}

export function createServer() {
  return http.createServer((req, res) => {
    const reqUrl = req.url || '/';

    if (reqUrl === '/api/presets') {
      const presetsDir = path.join(ROOT_DIR, 'presets');
      try {
        const files = fs
          .readdirSync(presetsDir)
          .filter((f) => f.endsWith('.json') && f !== 'index.json')
          .sort();
        const presets = files.map((file) => {
          const content = JSON.parse(fs.readFileSync(path.join(presetsDir, file), 'utf8'));
          return { file, ...content };
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ presets }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    const filePath = resolveSafePath(reqUrl);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function openInBrowser(url) {
  if (process.platform === 'win32') {
    // Prefer Chromium browsers (Chrome / Edge) for native WebHID support, then fall back to default browser
    const candidates = [
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    ];
    const browserExe = candidates.find((p) => p && fs.existsSync(p));
    if (browserExe) {
      const child = spawn(browserExe, [url], { detached: true, stdio: 'ignore' });
      child.unref();
      return;
    }
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true });
    return;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
  child.unref();
}

async function isOmniMouseAlreadyRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/presets`, {
      signal: AbortSignal.timeout(800),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Array.isArray(data?.presets);
  } catch {
    return false;
  }
}

async function startWithFallback(startPort, shouldOpen) {
  for (let port = startPort; port < startPort + 15; port++) {
    if (await isOmniMouseAlreadyRunning(port)) {
      const url = `http://127.0.0.1:${port}`;
      console.log(`检测到 OmniMouse Hub 已在运行: ${url}`);
      if (shouldOpen) {
        console.log('正在打开浏览器窗口...');
        openInBrowser(url);
      }
      return;
    }

    const server = createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      const url = `http://127.0.0.1:${port}`;
      console.log(`OmniMouse Hub 通用鼠标驱动已启动: ${url}`);
      console.log('提示: 请保持此窗口开启以维持本地网页服务；烧录至板载内存后即可随时关闭。');
      if (shouldOpen) {
        openInBrowser(url);
      }
      return;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        continue;
      }
      throw err;
    }
  }
  throw new Error(`端口 ${startPort}-${startPort + 14} 均已被占用，请指定环境变量 PORT 后重试。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const shouldOpen = process.argv.includes('--open') || process.env.OPEN_BROWSER === '1';
  startWithFallback(DEFAULT_PORT, shouldOpen).catch((err) => {
    console.error(`启动失败: ${err.message}`);
    process.exit(1);
  });
}
