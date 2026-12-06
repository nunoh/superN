// Narrow bridge for the user's own Zero dashboard. Registered only while a
// dashboard address is set in SuperN settings, and active only on that exact
// origin. Nothing is enabled until the user clicks Connect SuperN there. The
// token never enters a URL.
(async function () {
  let zeroOrigin;
  try {
    ({ zeroOrigin } = await browser.storage.local.get('zeroOrigin'));
  } catch {
    return;
  }
  if (typeof zeroOrigin !== 'string' || location.origin !== zeroOrigin) return;
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.type === 'zero-supern-hello') {
      window.postMessage({ type: 'supern-zero-ready' }, location.origin);
    }
    if (event.data?.type !== 'zero-supern-pair' || !/^[a-f0-9]{64}$/.test(event.data.token)) return;
    try {
      const result = await browser.runtime.sendMessage({ type: 'supern-zero-pair', token: event.data.token });
      window.postMessage({ type: 'supern-zero-paired', ok: result?.ok === true, needsConsent: result?.needsConsent === true }, location.origin);
    } catch {
      window.postMessage({ type: 'supern-zero-paired', ok: false }, location.origin);
    }
  });
  window.postMessage({ type: 'supern-zero-ready' }, location.origin);
})();
