// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// ui.js auto-inits a toast container on load; a tiny document stub lets it run under Node.
const src = readFileSync(new URL('../src/js/ui.js', import.meta.url), 'utf8');
const ctx = {
  document: { readyState: 'complete', querySelector: () => null, createElement: () => ({ className: '', appendChild() {}, setAttribute() {} }), body: { appendChild() {} } },
};
vm.runInNewContext(`${src}\nthis.UI = UI;`, ctx);
const { UI } = ctx;

test('formatBytes picks the right unit', () => {
  assert.equal(UI.formatBytes(0), '0 Bytes');
  assert.equal(UI.formatBytes(512), '512 Bytes');
  assert.equal(UI.formatBytes(1024), '1 KB');
  assert.equal(UI.formatBytes(1536), '1.5 KB');
  assert.equal(UI.formatBytes(5 * 1024 * 1024), '5 MB');
});

test('formatBytes never shows an undefined unit past terabytes', () => {
  // A size beyond 1 TB used to overflow the unit table and print "... undefined".
  assert.equal(UI.formatBytes(5 * 1024 ** 4), '5 TB');
  assert.equal(UI.formatBytes(3 * 1024 ** 5), '3072 TB');
  assert.ok(!/undefined/.test(UI.formatBytes(1024 ** 6)));
});

test('the drop zone keeps its highlight while dragging over its own children', () => {
  const handlers = {};
  const classes = new Set();
  const child = {};
  const zone = {
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    contains: (node) => node === zone || node === child,
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  const input = { addEventListener() {} };
  const dctx = {
    document: {
      readyState: 'complete', querySelector: () => ({}), body: { appendChild() {} },
      getElementById: (id) => (id === 'zone' ? zone : input),
    },
  };
  vm.runInNewContext(`${src}\nthis.UI = UI;`, dctx);
  dctx.UI.setupDragDrop('zone', 'input', () => {});
  const ev = (relatedTarget) => ({ preventDefault() {}, relatedTarget });

  handlers.dragover(ev(null));
  assert.ok(classes.has('dragover'));
  handlers.dragleave(ev(child));   // onto the icon inside the zone: still over it
  assert.ok(classes.has('dragover'));
  handlers.dragleave(ev({}));      // onto something outside the zone
  assert.ok(!classes.has('dragover'));
  handlers.dragover(ev(null));
  handlers.dragleave(ev(null));    // out of the window
  assert.ok(!classes.has('dragover'));
});

test('toasts are announced to screen readers, errors at once', () => {
  const made = [];
  const el = () => {
    const node = { attrs: {}, children: [], style: {}, setAttribute(k, v) { this.attrs[k] = v; },
                   appendChild(c) { this.children.push(c); }, remove() {} };
    made.push(node);
    return node;
  };
  let container = null;
  const tctx = {
    setTimeout: () => {},
    document: {
      readyState: 'complete', createElement: el,
      querySelector: () => container,
      body: { appendChild(n) { container = n; } },
    },
  };
  vm.runInNewContext(`${src}\nthis.UI = UI;`, tctx);
  assert.equal(container.attrs.role, 'status');
  assert.equal(container.attrs['aria-live'], 'polite');
  tctx.UI.showToast('Saved', 'success');
  tctx.UI.showToast('Decryption failed', 'error');
  const [ok, err] = container.children;
  assert.equal(ok.attrs.role, undefined);
  assert.equal(err.attrs.role, 'alert');
  assert.equal(err.textContent, 'Decryption failed');
});

// A key display: a Copy button followed by the key text. textContent of the clone is whatever is
// left once the buttons are removed.
function keyDisplay(buttonText, keyText) {
  const make = () => {
    const parts = [{ isButton: true, text: buttonText }, { isButton: false, text: keyText }];
    return {
      cloneNode: () => make(),
      querySelectorAll: () => parts.filter((p) => p.isButton).map((p) => ({ remove: () => parts.splice(parts.indexOf(p), 1) })),
      get textContent() { return parts.map((p) => p.text).join(''); },
    };
  };
  return make();
}

function withClipboard(clipboard, fn) {
  const toasts = [];
  const c = {
    navigator: clipboard === undefined ? {} : { clipboard },
    document: {
      readyState: 'complete',
      querySelector: () => ({ appendChild: (t) => toasts.push(t) }),
      createElement: () => ({ className: '', style: {}, appendChild() {}, setAttribute() {}, remove() {} }),
      body: { appendChild() {} },
    },
    setTimeout: () => {},
  };
  vm.runInNewContext(`${src}\nthis.UI = UI;`, c);
  return fn(c.UI, toasts);
}

test('copyText copies the key without its button, even right after a copy', async () => {
  const written = [];
  await withClipboard({ writeText: async (t) => { written.push(t); } }, async (ui) => {
    // rsa.html relabels the button "✓ Copied" for 2 s; the old replace('Copy', '') left that in.
    assert.equal(await ui.copyText(keyDisplay('✓ Copied', '\n-----BEGIN KEY-----\nCopyAB==\n')), true);
    assert.equal(await ui.copyText(keyDisplay('Copy', 'abc')), true);
  });
  assert.deepEqual(written, ['-----BEGIN KEY-----\nCopyAB==', 'abc']);
});

test('copyText says so when the browser blocks the clipboard', async () => {
  for (const clip of [undefined, { writeText: () => Promise.reject(new Error('NotAllowedError')) }]) {
    await withClipboard(clip, async (ui, toasts) => {
      assert.equal(await ui.copyText(keyDisplay('Copy', 'abc')), false);
      assert.equal(toasts.length, 1);
      assert.match(toasts[0].className, /error/);
      assert.match(toasts[0].textContent, /Could not copy/);
    });
  }
});
