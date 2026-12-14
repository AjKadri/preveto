// The website: a fixed list of files, so no request can reach anything else.
import { readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { PUBLIC_URL } from './config.ts';

const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8';
const PAGES: Record<string, [string, string]> = {
  '/': ['index.html', HTML],
  '/app': ['app.html', HTML], '/app/feed': ['app.html', HTML], '/app/verify': ['app.html', HTML], '/docs': ['docs.html', HTML],

  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/ui.js': ['ui.js', JS], '/live.js': ['live.js', JS], '/landing.js': ['landing.js', JS], '/app.js': ['app.js', JS],
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";

export function serveStatic(path: string, res: ServerResponse): boolean {
  // Every verdict link shows the same page; the id is read by the script.
  const page = /^\/app\/v\/[A-Za-z0-9_-]{8,32}$/.test(path) ? '/app' : path;
  if (!Object.hasOwn(PAGES, page)) return false;
  const [file, type] = PAGES[page];
  res.writeHead(200, { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
  const content = readFileSync(new URL(`../web/${file}`, import.meta.url), 'utf8');
  res.end(type === HTML ? content.replaceAll('{{PUBLIC_URL}}', PUBLIC_URL) : content);
  return true;
}
