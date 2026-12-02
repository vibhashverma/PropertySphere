// usage: node render.mjs <input.html> <output.pdf> <withHeader 1|0>
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(path.resolve('../../../apps/web/package.json'));
const { chromium } = require('@playwright/test');

const [, , input, output, header] = process.argv;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(path.resolve(input)).href, { waitUntil: 'load' });
await page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; })))));
const tpl = (inner) => `<div style="width:100%;font-family:Segoe UI,Arial,sans-serif;font-size:8pt;color:#64748b;padding:0 16mm;">${inner}</div>`;
await page.pdf({
  path: path.resolve(output),
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: header !== '1',
  displayHeaderFooter: header === '1',
  headerTemplate: header === '1' ? tpl('<div style="display:flex;justify-content:space-between;border-bottom:1px solid #e2e8f0;padding-bottom:3px"><span>PropertySphere — Complete Project Explanation</span><span>Project 13 · synthetic data · sandbox integrations</span></div>') : '<span></span>',
  footerTemplate: header === '1' ? tpl('<div style="display:flex;justify-content:space-between"><span>Honest status: not deployed · Docker/CI not yet run · demo: captions only</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>') : '<span></span>',
  margin: header === '1' ? { top: '18mm', bottom: '16mm', left: '16mm', right: '16mm' } : { top: '0', bottom: '0', left: '0', right: '0' },
});
await browser.close();
