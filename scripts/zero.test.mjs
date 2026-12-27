import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const gmail = readFileSync(new URL('../content/zero-gmail.js', import.meta.url), 'utf8');
function reading({hash = '#inbox', range = '1–50 of 123', empty = '', categories = false, hidden = false, sections = null} = {}) {
  let listener;
  const el = text => ({textContent:text, getClientRects:() => hidden ? [] : [1], getAttribute:() => null});
  const headers = (sections || []).map(({name,range,empty}) => ({...el(''),
    querySelector:() => el(name), querySelectorAll:() => range ? [el(range)] : [],
    parentElement:{querySelectorAll:() => empty ? [el(empty)] : []}}));
  const main = {...el(''), querySelectorAll:selector => selector === '.Wg' ? headers : selector.includes('tab') ? (categories ? [el('Primary')] : []) : [el(empty)]};
  const document = {documentElement: {}, querySelectorAll: selector => selector === '[role="main"]' ? [main] : [el(range)]};
  const context = {document, location:{hash}, getComputedStyle:() => ({visibility:'visible'}), MutationObserver: class { observe() {} },
    window:{addEventListener() {}}, browser:{runtime:{onMessage:{addListener(fn) { listener=fn; }}}}, clearTimeout, setTimeout};
  vm.runInNewContext(gmail, context);
  return listener({type:'supern-zero-read-inbox'});
}
test('Inbox totals include read mail and pagination; never use unread badges', async () => {
  for (const [range,count] of [['1–50 of 123',123],['51–100 of 1,234',1234],['1–1 of 1',1],['1–50 de 1.234',1234],['1 – 50 of 1 234',1234]]) {
    assert.equal((await reading({range})).count,count,range);
  }
});
test('Missing, approximate, invalid, hidden, and other views are unavailable', async () => {
  for (const opts of [{range:''},{range:'Inbox (12)'},{range:'1–50 of about 123'},{range:'1–50 of 20'},{hash:'#sent'},{hash:'#inbox/threadid'},{hidden:true},{categories:true}]) {
    assert.equal((await reading(opts)).available,false,JSON.stringify(opts));
  }
});
test('Only an explicit empty Inbox becomes zero', async () => {
  assert.equal((await reading({range:'',empty:'Your inbox is empty.'})).count,0);
  assert.equal((await reading({range:'',empty:''})).available,false);
  assert.equal((await reading({range:'',empty:'No new mail!'})).count,0);
  assert.equal((await reading({range:'',empty:"Woohoo! You've read all the messages in your inbox."})).available,false);
});
test('Three pinned tabs globally, extra pinned tabs count, private tabs excluded', () => {
  const source = readFileSync(new URL('../background.js', import.meta.url),'utf8');
  const fn = source.slice(source.indexOf('// New-tab pages'), source.indexOf('\nfunction zeroSync('));
  const context = {}; vm.runInNewContext(fn,context);
  assert.equal(context.zeroTabCount([{pinned:true},{pinned:true},{pinned:true},{pinned:true},{pinned:false},{incognito:true}]),2);
  assert.equal(context.zeroTabCount([{pinned:true},{pinned:false}]),1);
  assert.equal(context.zeroTabCount([]),0);
});
test('New-tab pages showing Zero or about:newtab are not counted', () => {
  const source = readFileSync(new URL('../background.js', import.meta.url),'utf8');
  const fn = source.slice(source.indexOf('// New-tab pages'), source.indexOf('\nfunction zeroSync('));
  const context = {}; vm.runInNewContext(fn,context);
  const o = 'https://zero.nh';
  assert.equal(context.zeroTabCount([{pinned:true},{pinned:true},{pinned:true},{url:o+'/'},{url:'about:newtab'},{url:'about:home'},{url:'https://a.test/'}],o),1);
  assert.equal(context.zeroTabCount([{url:'https://zero.nh.evil.test/'}],o),1);
  const n = 'moz-extension://abc/newtab/newtab.html';
  assert.equal(context.zeroTabCount([{pinned:true},{pinned:true},{url:n},{url:n+'#x'}],o,n),0);
});

test('Unread first adds both sections, including explicit empty unread section', async () => {
  assert.equal((await reading({sections:[{name:'Unread',empty:"Woohoo! You've read all the messages in your inbox."},{name:'Everything else',range:'1–3 of 3'}]})).count,3);
  assert.equal((await reading({sections:[{name:'Unread',range:'1–2 of 2'},{name:'Everything else',range:'1–3 of 3'}]})).count,5);
  assert.equal((await reading({sections:[{name:'Unread'},{name:'Everything else',range:'1–3 of 3'}]})).available,false);
  assert.equal((await reading({sections:[{name:'Unread',range:'1–3 of 3'},{name:'Everything else',range:'1–3 of 3'}]})).count,6);
});

test('Reports go out at most once a minute, except when pairing', async () => {
  const source = readFileSync(new URL('../background.js', import.meta.url),'utf8');
  const start = source.indexOf('// Zero: opt-in count reporting'), end = source.indexOf('// Counts go out once a minute');
  const store = {zeroOrigin:'https://zero.test', zeroConnection:{token:'t', origin:'https://zero.test'}};
  let now = 1_000_000, sent = 0;
  const context = {IS_PRIVATE_CONTEXT:false, URL, AbortSignal, Date:{now:() => now}, fetch:async () => { sent++; return {ok:true}; },
    browser:{storage:{local:{get:async () => ({...store}), set:async value => { Object.assign(store, value); }}},
      permissions:{getAll:async () => ({})}, tabs:{query:async () => []}, runtime:{getURL:path => path}}};
  vm.runInNewContext(source.slice(start, end) + '\nglobalThis.sync = zeroSync;', context);
  await Promise.all([context.sync(), context.sync(), context.sync()]);
  assert.equal(sent,1);
  now += 30_000; assert.equal(await context.sync(),true); assert.equal(sent,1);
  await context.sync({force:true}); assert.equal(sent,2);
  now += 60_000; await context.sync(); assert.equal(sent,3);
});
