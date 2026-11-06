import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { AsyncLocalStorage } from 'node:async_hooks';
globalThis.AsyncLocalStorage = AsyncLocalStorage;
const { default: testing } = await import('next/experimental/testing/server.js');
// The installed 16.3.4 runtime still exports the earlier name, even though
// its bundled Proxy guide documents doesProxyMatch. Use the verified API.
const { unstable_doesMiddlewareMatch: unstable_doesProxyMatch } = testing;

// Extract the actual literal config without loading auth clients or env secrets.
const source = readFileSync(new URL('../src/proxy.ts', import.meta.url),'utf8');
const file = ts.createSourceFile('proxy.ts',source,ts.ScriptTarget.Latest,true);
const declaration = file.statements.filter(ts.isVariableStatement)
  .flatMap(s=>s.declarationList.declarations).find(d=>d.name.getText(file)==='config');
assert.ok(declaration?.initializer,'proxy exports a matcher config');
const config = vm.runInNewContext(`(${declaration.initializer.getText(file)})`);
for (const url of ['/','/forgot-password','/reset-password','/terms','/privacy','/data-deletion','/dashboard','/dashboard/members/123','/dashboard/notifications','/login','/signup',
  '/onboarding/finish','/select-workspace','/access-disabled','/account-deactivated']) {
  assert.equal(unstable_doesProxyMatch({config,nextConfig:{},url}),true,url);
}
for (const url of ['/pricing','/api/cron/whatsapp-queue','/api/cron/owner-whatsapp-automations',
  '/api/cron/whatsapp-campaigns','/api/webhooks/whatsapp','/api/webhooks/payments/razorpay/org',
  '/api/mobile/auth/login','/auth/callback','/_next/static/chunks/app.js','/_next/image?url=a',
  '/favicon.ico','/robots.txt','/sitemap.xml','/font.woff2','/manifest.webmanifest','/photo.avif']) {
  assert.equal(unstable_doesProxyMatch({config,nextConfig:{},url}),false,url);
}
console.log('Proxy matcher passed: protected/auth/public-landing pages included; API, cron, webhook, unknown public paths and asset requests excluded.');
