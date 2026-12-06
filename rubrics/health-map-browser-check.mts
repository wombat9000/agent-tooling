#!/usr/bin/env node
/**
 * Open finished health-map pages in headless Chrome and check what only a browser can tell
 * (`pnpm rubrics:health-map-check`). No dependencies; not part of `pnpm test`, as it needs Chrome.
 * Reads the pages' own script state (D, total, parts, rows, all).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE = `Usage: node rubrics/health-map-browser-check.mts --chrome PATH PAGE.html [PAGE.html ...]

  --chrome PATH    Chrome or chrome-headless-shell executable (or set CHROME_PATH)
  --shots PREFIX   Also save screenshots (one page only)
`;

/** Stand-in values for a host page's dark theme, which a page opened on its own does not have. */
const DARK = '--background:#0a0a0a;--foreground:#fafafa;--muted-foreground:#a1a1a1;--border:#262626;--ring:#737373;--card:#171717;--card-foreground:#fafafa';

/** Shared by the expressions below. */
const HELP = `const R=e=>e.getBoundingClientRect(),secs=[...document.querySelectorAll('section')],barsIn=e=>[...e.querySelectorAll('.b:not([hidden])')],data=e=>D.S[secs.indexOf(e.closest('section'))].g[e.closest('figure').dataset.g][2][e.dataset.n];`;

/** Everything as drawn: lengths, the line, names, and nothing over the edge or over anything else. */
const GEOMETRY = `(()=>{${HELP}const bad=[];let bars=0,stubs=0,blocks=0;
for(const h of document.querySelectorAll('.b[hidden]'))h.hidden=false;
if(document.documentElement.scrollWidth>innerWidth)bad.push('sideways scroll');
secs.forEach((sec,i)=>{const s=D.S[i],want=s.g.reduce((n,g)=>n+g[2].length,0);if(sec.querySelectorAll('.b').length!=want)bad.push(s.t+': bars missing');
 for(const f of sec.querySelectorAll('figure')){const box=R(f);if(box.left<0||box.right>innerWidth+.5)bad.push('group over the edge '+f.textContent.slice(0,20));
  const bs=barsIn(f);bs.forEach((b,n)=>{const d=data(b),r=R(b);
   if(Math.abs(r.width-d[3])>.6)bad.push('width of '+d[1]);
   if(r.left<box.left-.5||r.right>box.right+1)bad.push('bar outside its group '+d[1]);
   if(getComputedStyle(b).borderTopWidth=='0px')bad.push('no line above '+d[1]);
   const o=R(bs[n+1]||document.body);if(bs[n+1]&&Math.abs(o.top-r.top)<1&&o.left<r.right-.5)bad.push('bars overlap '+d[1]);
   const name=b.querySelector('span');if(s.n&&(!name||R(name).bottom>R(f).bottom+.5||R(name).width>r.width+1))bad.push('name not under its bar '+d[1]);
   const I=[...b.querySelectorAll('i')];if(!I.length)bad.push('nothing drawn for '+d[1]);
   if(!d[4].length){stubs++;if(!I[0].matches('.u')||R(I[0]).height>24)bad.push('stub drawn as scored '+d[1]);return}
   bars++;blocks+=I.length;let y=R(b).top+parseFloat(getComputedStyle(b).borderTopWidth);
   parts(d).forEach((p,k)=>{const q=R(I[k]),h=Math.max(2,p.v*s.k);if(Math.abs(q.top-y)>.6)bad.push('gap before a block in '+d[1]);if(Math.abs(q.height-h)>.6)bad.push('length of a block in '+d[1]);y=q.bottom;
    const c=getComputedStyle(I[k]);if(c.backgroundColor=='rgba(0, 0, 0, 0)'&&c.backgroundImage=='none'&&c.boxShadow=='none')bad.push('invisible block in '+d[1])})})}
 const top=all(s).reduce((m,b)=>Math.max(m,total(b)),0);if(top&&Math.abs(top*s.k-s.h)>1&&top>1)bad.push('scale of '+s.t)});
return{bad,bars,stubs,blocks,height:document.documentElement.scrollHeight}})()`;

/** With hue taken away, improved still stands out from still there, which still stands out from the page. */
const GREYS = `(()=>{const im=document.querySelector('.b i.im'),st=document.querySelector('.b i.st'),bad=[];if(!im||!st)return bad;
const c=document.createElement('canvas').getContext('2d'),grey=e=>{c.filter='grayscale(1)';c.fillStyle=getComputedStyle(e).backgroundColor;c.fillRect(0,0,1,1);const v=c.getImageData(0,0,1,1).data[0]/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4},apart=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
const [i,s,p]=[im,st,document.body].map(grey);if(apart(i,s)<1.8)bad.push('improved and still there look alike in greyscale '+apart(i,s).toFixed(2));if(apart(s,p)<1.6)bad.push('still there fades into the page '+apart(s,p).toFixed(2));
if([...document.querySelectorAll('.b i.im')].some(e=>Math.abs(e.offsetWidth-(e.parentElement.clientWidth-1.5))>1))bad.push('improved is not full width');return bad})()`;

/** Open and close every bar: its own row, its own facts, and no other bar between the two. */
const DETAILS = `(()=>{${HELP}const bad=[];let slow=0;
for(const sec of secs)for(const b of barsIn(sec)){const d=data(b),t=performance.now();b.click();const p=sec.querySelector('.d');slow=Math.max(slow,performance.now()-t);
 if(!p){bad.push('no detail for '+d[1]);continue}
 if(sec.querySelectorAll('.d').length!=1||b.getAttribute('aria-expanded')!='true')bad.push('detail state '+d[1]);
 if(!p.textContent.includes(d[1])||!p.textContent.includes(d[2]))bad.push('detail facts '+d[1]);
 const crit=new Set(rows(d).map(r=>r.c));if(d[4].length&&p.querySelectorAll('li').length!=crit.size)bad.push('detail criteria '+d[1]);
 const a=R(b),q=R(p);if(q.top<a.bottom-1)bad.push('detail covers its bar '+d[1]);if(q.right>innerWidth||p.scrollWidth>p.clientWidth+1)bad.push('detail too wide '+d[1]);
 for(const o of barsIn(sec)){const r=R(o);if(r.top>a.top+1&&r.top<q.top-1&&Math.abs(R(o.closest('figure')).top-R(b.closest('figure')).top)<1&&o.closest('figure')==b.closest('figure'))bad.push('another row before the detail of '+d[1])}
 const fig=R(b.closest('figure'));for(const f of sec.querySelectorAll('figure')){const r=R(f);if(r.top>fig.top+1&&r.top<q.top-1&&!b.closest('figure').contains(p))bad.push('another group before the detail of '+d[1])}
 b.click();if(sec.querySelector('.d')||b.getAttribute('aria-expanded')!='false')bad.push('a second click does not close '+d[1])}
return{bad,slow}})()`;

/** Following a criterion fades every other block in that section and nothing anywhere else. */
const FOLLOW = `(()=>{${HELP}const bad=[];for(const sec of secs){const sel=sec.querySelector('select');if(!sel)continue;
 for(const o of[...sel.options].slice(1)){sel.value=o.value;sel.dispatchEvent(new Event('change'));
  const lit=[...sec.querySelectorAll('i.s')].filter(i=>getComputedStyle(i).opacity=='1');if(!lit.length||lit.some(i=>i.dataset.c!=o.value))bad.push('follow '+o.textContent);
  if([...document.querySelectorAll('i.s')].some(i=>i.closest('section')!=sec&&getComputedStyle(i).opacity!='1'))bad.push('follow reaches another section')}
 sel.value='';sel.dispatchEvent(new Event('change'));if([...sec.querySelectorAll('i.s')].some(i=>getComputedStyle(i).opacity!='1'))bad.push('follow does not clear')}
return bad})()`;

async function openPage(chrome: string, file: string) {
  const profile = mkdtempSync(join(tmpdir(), 'health-map-check-'));
  const proc = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank']);
  const endpoint = await new Promise<string>((done, fail) => {
    let text = '';
    proc.on('error', fail);
    proc.stderr.on('data', (chunk) => {
      text += chunk;
      const found = /ws:\/\/\S+/.exec(text);
      if (found) done(found[0]);
    });
  });
  const targets = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json`)).json() as Array<{ type: string; webSocketDebuggerUrl: string }>;
  const socket = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  const waiting = new Map<number | string, (value: any) => void>();
  const events: any[] = [];
  let id = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (!message.id) events.push(message);
    waiting.get(message.id ?? message.method)?.(message.result ?? message);
  };
  const send = (method: string, params: object = {}): Promise<any> => new Promise((done) => {
    id += 1;
    waiting.set(id, done);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const js = async (expression: string): Promise<any> => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 600));
    return result.result.value;
  };
  for (const domain of ['Page', 'Runtime', 'Network']) await send(`${domain}.enable`);
  return {
    send, js, events,
    wait: (ms: number) => new Promise((done) => setTimeout(done, ms)),
    size: (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }),
    media: (theme: string, motion = 'no-preference') => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: motion }] }),
    async load(theme: string) {
      const loaded = new Promise((done) => { waiting.set('Page.loadEventFired', done); });
      await send('Page.navigate', { url: pathToFileURL(file).href });
      await loaded;
      await js(`document.documentElement.style.cssText=${JSON.stringify(theme === 'dark' ? `color-scheme:dark;${DARK}` : 'color-scheme:light')}`);
    },
    async key(name: string) {
      const code = { Escape: 27, Enter: 13, ArrowLeft: 37, ArrowRight: 39, Tab: 9, Home: 36, End: 35 }[name];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    },
    async close() {
      socket.close();
      proc.kill();
      await new Promise((done) => proc.once('exit', done));
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

async function checkKeys(page: Page, bad: string[]): Promise<void> {
  const { js, key } = page;
  const expect = async (what: string, expression: string): Promise<void> => { if (!await js(expression)) bad.push(what); };
  await expect('a group has more or less than one tab stop', `[...document.querySelectorAll('.bs')].every(g=>{const b=[...g.querySelectorAll('.b:not([hidden])')];return !b.length||b.filter(x=>x.tabIndex==0).length==1})`);
  await js(`globalThis.first=[...document.querySelectorAll('.bs')].map(g=>[...g.querySelectorAll('.b:not([hidden])')]).sort((a,b)=>b.length-a.length)[0];first[0].focus()`);
  if (await js('first.length') > 1) {
    await key('ArrowRight');
    await expect('→ does not move to the next bar', `document.activeElement==first[1]&&first[1].tabIndex==0&&first[0].tabIndex==-1`);
    await expect('focus does not name the bar', `(()=>{const t=document.querySelector('#tip'),r=t.getBoundingClientRect();return !t.hidden&&t.textContent.length>3&&r.left>=0&&r.right<=innerWidth})()`);
    await key('End');
    await expect('End does not reach the last bar', `document.activeElement==first[first.length-1]`);
    await key('Home');
  }
  await key('Enter');
  await expect('Enter does not open', `!!document.querySelector('.d')&&first[0].getAttribute('aria-expanded')=='true'`);
  if (await js('first.length') > 1) {
    await js(`document.querySelector('[data-step="1"]').click()`);
    await expect('the next button does not step', `first[1].getAttribute('aria-expanded')=='true'&&document.activeElement.matches('[data-step="1"]')`);
  }
  await key('Escape');
  await expect('Escape does not close and return', `!document.querySelector('.d')&&document.activeElement.matches('.b')`);
  await js(`document.activeElement.blur()`);
  const more = await js(`(()=>{const m=document.querySelector('.more');if(!m)return -1;const n=+m.textContent.match(/\\d+/)[0],g=m.parentElement,h=g.querySelectorAll('.b[hidden]').length;m.click();return n==h&&!g.querySelector('.b[hidden]')&&g.contains(document.activeElement)?1:0})()`);
  if (more === 0) bad.push('the mild modules do not unfold');
}

async function checkPage(chrome: string, file: string): Promise<boolean> {
  const page = await openPage(chrome, file);
  const bad: string[] = [];
  try {
    for (const width of [720, 390]) {
      for (const theme of ['light', 'dark']) {
        await page.size(width, 900);
        await page.media(theme);
        await page.load(theme);
        const folded = await page.js('document.documentElement.scrollHeight');
        await checkKeys(page, bad);
        const drawn = await page.js(GEOMETRY);
        const details = await page.js(DETAILS);
        const follow = await page.js(FOLLOW);
        const grey = await page.js(GREYS);
        bad.push(...[...grey, ...drawn.bad, ...details.bad, ...follow].map((b: string) => `${width} ${theme}: ${b}`));
        process.stdout.write(`${width} ${theme}: ${drawn.bars} bars, ${drawn.blocks} blocks, ${drawn.stubs} stubs, ${folded} px tall, slowest detail ${Math.round(details.slow)} ms, ${grey.length + drawn.bad.length + details.bad.length + follow.length} problems\n`);
      }
    }
    await page.media('light', 'reduce');
    if (await page.js(`document.getAnimations().length||[...document.querySelectorAll('.b,.b i')].some(e=>getComputedStyle(e).transitionDuration!='0s')`)) bad.push('something moves under reduced motion');
    await page.load('light');
    const at = await page.js(`(()=>{const b=document.querySelector('.b');if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return[r.left+r.width/2,r.top+8]})()`);
    if (at) {
      await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await page.send('Input.synthesizeTapGesture', { x: at[0], y: at[1] });
      await page.wait(300);
      if (!await page.js(`!!document.querySelector('.d')`)) bad.push('a tap does not open a bar');
    }
    if (page.events.some((e) => e.method === 'Runtime.exceptionThrown')) bad.push('script error');
    if (page.events.some((e) => e.method === 'Network.requestWillBeSent' && !/^(file|data):/.test(e.params.request.url))) bad.push('network request');
  } finally {
    await page.close();
  }
  process.stdout.write(bad.length === 0 ? `ok ${file}\n` : `${file}\n${bad.slice(0, 20).map((b) => `  ${b}`).join('\n')}\n`);
  return bad.length === 0;
}

async function takeShots(chrome: string, file: string, prefix: string): Promise<void> {
  const page = await openPage(chrome, file);
  for (const width of [720, 390]) {
    for (const theme of ['light', 'dark']) {
      await page.size(width, 900);
      await page.media(theme);
      await page.load(theme);
      const shot = async (name: string): Promise<void> => {
        await page.js('scrollTo(0,0);document.activeElement.blur()');
        await page.size(width, await page.js('document.documentElement.scrollHeight'));
        await page.wait(100);
        const image = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(`${prefix}-${name}-${width}-${theme}.png`, Buffer.from(image.data, 'base64'));
        await page.size(width, 900);
      };
      await shot('closed');
      // The worst bar of each section open, and the criterion that weighs most followed in the first.
      await page.js(`document.querySelectorAll('section').forEach((s,i)=>{s.querySelector('.b')?.click();const f=s.querySelector('select');if(!i&&f){f.selectedIndex=1;f.dispatchEvent(new Event('change'))}})`);
      await shot('open');
    }
  }
  await page.close();
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { chrome: { type: 'string', default: process.env.CHROME_PATH }, shots: { type: 'string' } },
});
if (!values.chrome || positionals.length === 0 || (values.shots && positionals.length > 1)) {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else if (values.shots) {
  await takeShots(values.chrome, realpathSync(positionals[0]), resolve(values.shots));
} else {
  for (const file of positionals) if (!await checkPage(values.chrome, realpathSync(file))) process.exitCode = 1;
}
