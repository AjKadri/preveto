// The website: a fixed list of files, so no request can reach anything else.
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';

const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8';
const PAGES: Record<string, [string, string]> = {
  '/': ['index.html', HTML],
  '/app': ['app.html', HTML], '/app/feed': ['app.html', HTML], '/app/verify': ['app.html', HTML],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/ui.js': ['ui.js', JS], '/landing.js': ['landing.js', JS], '/app.js': ['app.js', JS],
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";

export function serveStatic(path: string, res: ServerResponse): boolean {
  if (!Object.hasOwn(PAGES, path)) return false;
  const [file, type] = PAGES[path];
  res.writeHead(200, { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
  res.end(readFileSync(new URL(`../web/${file}`, import.meta.url)));
  return true;
}
