const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'missing function ' + name);
  const open = source.indexOf('{', start);
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') { depth -= 1; if (depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error('unclosed function ' + name);
}

function evaluate(source, names) {
  const code = names.map((name) => extractFunction(source, name)).join('\n')
    + '\n' + names.map((name) => 'globalThis.' + name + ' = ' + name + ';').join('\n');
  const context = { window: { location: { origin: 'https://dbs.example' } }, URL };
  vm.runInNewContext(code, context);
  return context;
}

const ux = fs.readFileSync('public/dbs-control-ux.js', 'utf8');
const uxFns = evaluate(ux, ['safeImageSrc']);
const imageCases = [
  ['data:image/png;base64,QUJD', 'data:image/png;base64,QUJD'],
  ['data:image/jpeg;base64,QUJD', 'data:image/jpeg;base64,QUJD'],
  ['data:image/webp;base64,QUJD', 'data:image/webp;base64,QUJD'],
  ['data:image/gif;base64,QUJD', 'data:image/gif;base64,QUJD'],
  ['https://cdn.example/image.jpg', 'https://cdn.example/image.jpg'],
  ['/storage/v1/object/public/files/photo.jpg', 'https://dbs.example/storage/v1/object/public/files/photo.jpg'],
  ['https://dbs.example/storage/v1/object/sign/files/photo.jpg?token=x', 'https://dbs.example/storage/v1/object/sign/files/photo.jpg?token=x'],
  ['javascript:alert(1)', ''],
  ['data:image/svg+xml;base64,PHN2Zz4=', ''],
  ['data:text/html;base64,PHNjcmlwdD4=', ''],
  ['http://remote.example/image.jpg', ''],
  ['//remote.example/image.jpg', ''],
];
for (const [input, expected] of imageCases) assert.equal(uxFns.safeImageSrc(input), expected, input);

const treasury = fs.readFileSync('public/treasury.html', 'utf8');
const fns = evaluate(treasury, ['safeImageSrc', 'safePdfSrc', 'safeDownloadHref', 'escapeHtml']);
assert.equal(fns.safePdfSrc('data:application/pdf;base64,QUJD'), 'data:application/pdf;base64,QUJD');
assert.equal(fns.safePdfSrc('javascript:alert(1)'), '');
assert.equal(fns.safeDownloadHref('data:image/png;base64,QUJD'), 'data:image/png;base64,QUJD');
assert.equal(fns.safeDownloadHref('data:application/pdf;base64,QUJD'), 'data:application/pdf;base64,QUJD');
assert.equal(fns.safeDownloadHref('data:text/html;base64,PHNjcmlwdD4='), '');
assert.equal(fns.escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
assert.ok(ux.includes('safeImageSrc(o.fotoAntes)'));
assert.ok(ux.includes('safeImageSrc(o.fotoDepois)'));
assert.ok(treasury.includes('a.href = safeHref'));
assert.ok(treasury.includes('const safeAttribute = escapeHtml(safeSrc)'));
assert.equal(treasury.includes('a.href=item.comprovanteData'), false);
assert.equal(treasury.includes('a.href = arq.data'), false);
assert.equal(treasury.includes('<embed src="${arq.data}"'), false);
console.log('Safe media URL validation and HTML attribute escaping: passed.');
