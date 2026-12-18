const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function extractRange(source, functionName, nextMarker) {
  const start = source.indexOf('function ' + functionName + '(');
  assert.notEqual(start, -1, 'missing function ' + functionName);
  const end = source.indexOf(nextMarker, start);
  assert.notEqual(end, -1, 'missing end marker for ' + functionName);
  return source.slice(start, end).trim();
}

function evaluate(blocks, names) {
  const code = blocks.join('\n')
    + '\n' + names.map((name) => 'globalThis.' + name + ' = ' + name + ';').join('\n');
  const context = { window: { location: { origin: 'https://dbs.example' } }, URL };
  vm.runInNewContext(code, context);
  return context;
}

const ux = fs.readFileSync('public/dbs-control-ux.js', 'utf8');
const uxImageFunction = extractRange(ux, 'safeImageSrc', 'const money=');
const uxFns = evaluate([uxImageFunction], ['safeImageSrc']);
const imageCases = [
  ['data:image/png;base64,QUJD', 'data:image/png;base64,QUJD'],
  ['data:image/jpeg;base64,QUJD', 'data:image/jpeg;base64,QUJD'],
  ['data:image/webp;base64,QUJD', 'data:image/webp;base64,QUJD'],
  ['data:image/gif;base64,QUJD', 'data:image/gif;base64,QUJD'],
  ['https://cdn.example/image.jpg', 'https://cdn.example/image.jpg'],
  ['/storage/v1/object/public/files/photo.jpg', '/storage/v1/object/public/files/photo.jpg'],
  ['https://dbs.example/storage/v1/object/sign/files/photo.jpg?token=x', 'https://dbs.example/storage/v1/object/sign/files/photo.jpg?token=x'],
  ['javascript:alert(1)', ''],
  ['data:image/svg+xml;base64,PHN2Zz4=', ''],
  ['data:text/html;base64,PHNjcmlwdD4=', ''],
  ['http://remote.example/image.jpg', ''],
  ['//remote.example/image.jpg', ''],
];
for (const [input, expected] of imageCases) assert.equal(uxFns.safeImageSrc(input), expected, input);

const serviceWorker = fs.readFileSync("public/sw.js", "utf8");
assert.match(serviceWorker, /CACHE_NAME = "dbs-air-static-v11-delivery-receipts-20261218"/, "O recibo individual de entrega precisa invalidar o cache PWA anterior.");
assert.doesNotMatch(serviceWorker, /CACHE_NAME = "dbs-air-static-v10-sync-ack-signature-layout-20261218"/, "O service worker não pode manter a geração anterior do cache de OS.");
assert.ok(serviceWorker.includes("/dbs-control-os-viewer.js?v=20261218-delivery-receipts-1"), "O PWA precisa pré-carregar o visualizador com a confirmação individual de entrega.");
assert.ok(serviceWorker.includes('/dbs-control-ux.js?v=20261114-erp-clean-ui-2&rev=20261209-os-filter-combo-ux-1-20261211-safe-media-url-1'));
assert.doesNotMatch(serviceWorker, /dbs-control-ux\.js\?v=20261114-erp-clean-ui-2"/);
const treasury = fs.readFileSync('public/treasury.html', 'utf8');
const treasuryBlocks = [
  extractRange(treasury, 'safeImageSrc', 'function safePdfSrc('),
  extractRange(treasury, 'safePdfSrc', 'function safeDownloadHref('),
  extractRange(treasury, 'safeDownloadHref', 'function escapeHtml('),
  extractRange(treasury, 'escapeHtml', 'let treasuryAdminAuthSequence'),
];
const fns = evaluate(treasuryBlocks, ['safeImageSrc', 'safePdfSrc', 'safeDownloadHref', 'escapeHtml']);
assert.equal(fns.safePdfSrc('data:application/pdf;base64,QUJD'), 'data:application/pdf;base64,QUJD');
assert.equal(fns.safePdfSrc('javascript:alert(1)'), '');
assert.equal(fns.safePdfSrc('//remote.example/file.pdf'), '');
assert.equal(fns.safeDownloadHref('data:image/png;base64,QUJD'), 'data:image/png;base64,QUJD');
assert.equal(fns.safeDownloadHref('data:application/pdf;base64,QUJD'), 'data:application/pdf;base64,QUJD');
assert.equal(fns.safeDownloadHref('data:text/html;base64,PHNjcmlwdD4='), '');
assert.equal(fns.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
assert.ok(ux.includes('safeImageSrc(o.fotoAntes)'));
assert.ok(ux.includes('safeImageSrc(o.fotoDepois)'));
assert.ok(treasury.includes('a.href = safeHref'));
assert.equal(treasury.split('.pdf,image/*').length - 1, 0, 'Proof uploads must not accept active SVG images.');
assert.equal(treasury.split('.pdf,image/png,image/jpeg,image/webp,image/gif').length - 1, 4, 'All proof upload inputs must allow the safe raster formats.');
assert.ok(treasury.includes('const safeAttribute = escapeHtml(safeSrc)'));
assert.equal(treasury.includes('a.href=item.comprovanteData'), false);
assert.equal(treasury.includes('a.href = arq.data'), false);
assert.equal(treasury.includes('<embed src="${arq.data}"'), false);
console.log('Safe media URL validation and HTML attribute escaping: passed.');
