/**
 * Page code shared by the current-state page and the comparison: sections of bars hanging from a line.
 * A page supplies D (data) and three functions, `parts(bar)`, `rows(bar)` and `total(bar)`.
 */

/** Opening a bar of fewer pixels than this is no use, so every bar is at least this wide. */
export const MIN_BAR_PX = 6;

export const BARS_CSS = `body{margin:0;padding:14px;background:var(--background,#fff);color:var(--foreground,#171717);font:12px/1.45 var(--font-sans,system-ui,sans-serif);--q:var(--muted-foreground,#6b6b6b);--bg:var(--background,#fff);--ln:var(--border,#d4d4d4)}
*{box-sizing:border-box}[hidden]{display:none!important}h1{font-size:17px;line-height:1.3;margin:0 0 2px;overflow-wrap:anywhere}h2{font-size:15px;margin:0}p{margin:0 0 3px;overflow-wrap:anywhere}.q{color:var(--q)}
.leg{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;color:var(--q);margin:8px 0 16px}.leg>span{display:inline-flex;align-items:center;gap:6px}.leg i{display:inline-block;width:8px;height:14px;flex:none}
section{border-top:1px solid var(--ln);padding:14px 0 20px}.hd{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:flex-start;justify-content:space-between;margin-bottom:12px}.hd>div{flex:1 1 260px;color:var(--q)}.hd h2{color:var(--foreground,#171717)}.fl{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;max-width:100%}
select,.pill{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--ln);border-radius:8px;padding:4px 8px;max-width:100%;cursor:pointer}.pill{border-radius:99px;padding:1px 9px}
.sc{display:inline-flex;align-items:center;gap:6px;margin-top:3px}.sc i{width:3px;background:var(--q)}
.w{display:flex;flex-wrap:wrap;gap:22px 28px;align-items:flex-start}figure{margin:0;max-width:100%;min-width:0}figcaption{font-weight:600;overflow-wrap:anywhere}
.bs{display:flex;flex-wrap:wrap;align-items:stretch;row-gap:12px}
.b{font:inherit;color:inherit;background:none;border:0;border-top:2.5px solid currentColor;padding:0 1.5px 6px 0;margin:0;cursor:pointer;display:flex;flex-direction:column;align-items:stretch;min-height:24px;flex:none;border-radius:0}
.b i{display:block;flex:none;border-bottom:1px solid var(--bg);background-clip:padding-box}.b span{writing-mode:vertical-rl;align-self:center;font-size:11px;line-height:1.1;margin-top:4px;white-space:nowrap}.b em{font:600 10px/1 ui-monospace,monospace;font-style:normal;align-self:center;margin-top:2px;color:var(--q)}
.b:hover,.b.sel{background:color-mix(in srgb,var(--q) 20%,transparent)}.b.sel{box-shadow:inset 0 -3px 0 var(--foreground,#171717)}.b.sel span{font-weight:700}
.b i.u{border:1px dashed var(--q);height:20px;background:repeating-linear-gradient(45deg,color-mix(in srgb,var(--q) 30%,transparent) 0 2px,transparent 2px 5px)}
figure>small{display:block;color:var(--q);font-size:11px;margin-top:3px;overflow-wrap:anywhere}.more{align-self:flex-start;margin:5px 0 0 6px}
.d{flex:1 0 100%;border:1px solid var(--ln);border-radius:10px;padding:9px 12px;overflow-wrap:anywhere;background:var(--card,#fff);color:var(--card-foreground,#171717)}.d .t{display:flex;gap:8px;justify-content:space-between;align-items:flex-start}.d .t>div{min-width:0}.d nav{display:flex;gap:4px;flex:none}.d nav button{font:inherit;color:inherit;background:none;border:1px solid var(--ln);border-radius:8px;min-width:28px;min-height:28px;cursor:pointer}
.d ul{list-style:none;margin:5px 0 0;padding:0}.d li{display:flex;justify-content:space-between;gap:12px;padding:2px 0}.d li>span:last-child{flex:none;max-width:55%;text-align:right}.d li i{display:inline-block;width:9px;height:9px;margin-right:7px}.d code{font-size:11px;color:var(--q)}
.hl i.s{opacity:.12}.hl i.s.on{opacity:1}:is(button,select):focus-visible{outline:2px solid var(--ring,#737373);outline-offset:1px;z-index:1}
#tip{position:fixed;z-index:9;pointer-events:none;max-width:min(320px,calc(100vw - 16px));padding:3px 8px;border-radius:6px;background:var(--foreground,#171717);color:var(--bg);font-size:11px;overflow-wrap:anywhere}
footer{border-top:1px solid var(--ln);padding-top:8px;color:var(--q)}`;

/**
 * D.S: sections of {t title, p paragraphs, g groups, h tallest bar in px, n named, f fold at or under, x footer lines}.
 * A group is [label, title, bars]; a bar is [label, path, facts, width, blocks, unknown, notes, tag].
 */
export const BARS_JS = `const E=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),$=s=>document.querySelector(s);
const tip=document.createElement('div');tip.id='tip';tip.hidden=true;document.body.append(tip);
const stepOf=k=>[5,10,20,50,100].filter(p=>p*k<=30).pop()||5;
const all=s=>s.g.flatMap(g=>g[2]),mild=(s,b)=>s.f>0&&!b[5]&&total(b)<=s.f;
const say=b=>b[0]+': '+(b[5]||[...new Set(rows(b).map(r=>r.c))].length+' criteria below their bar')+(b[7]?', '+D.tags[b[7]]:'');
const barHtml=(s,b,n,first)=>'<button class="b'+(b[5]&&!b[4].length?' un':'')+'" data-n="'+n+'" tabindex="'+(first?0:-1)+'" style="width:'+b[3]+'px"'+(mild(s,b)?' hidden':'')+' aria-expanded="false" aria-label="'+E(say(b))+'">'
 +(b[4].length?parts(b).map(p=>'<i class="s '+p.k+'" data-c="'+p.c+'" style="height:'+Math.max(2,p.v*s.k).toFixed(1)+'px'+(p.y?';background:'+p.y:'')+'"></i>').join(''):'<i class="u"></i>')+(b[7]?'<em aria-hidden="true">'+b[7]+'</em>':'')+(s.n?'<span>'+E(b[0])+'</span>':'')+'</button>';
D.S.forEach((s,si)=>{
 s.k=s.h/all(s).reduce((m,b)=>Math.max(m,total(b)),1);
 const sum={},bars={};for(const b of all(s))for(const c of new Set(rows(b).map(r=>{sum[r.c]=(sum[r.c]||0)+r.v;return r.c})))bars[c]=(bars[c]||0)+1;
 const el=document.createElement('section'),keys=Object.keys(sum).sort((a,b)=>sum[b]-sum[a]||a-b),pt=stepOf(s.k);
 el.setAttribute('aria-label',s.t);
 el.innerHTML='<div class="hd"><div><h2>'+E(s.t)+'</h2>'+s.p.map(p=>'<p>'+E(p)+'</p>').join('')+(keys.length?'<span class="sc"><i style="height:'+(pt*s.k).toFixed(1)+'px"></i>'+pt+' points below a bar, in this section</span>':'')+'</div>'
 +(keys.length?'<div class="fl"><select aria-label="Follow one criterion in '+E(s.t)+'"><option value="">Follow one criterion…</option>'+keys.map(k=>'<option value="'+k+'">'+E(D.R[k][0])+'</option>').join('')+'</select><span class="q" role="status"></span></div>':'')+'</div>'
 +'<div class="w">'+s.g.map((g,gi)=>{const show=g[2].filter(b=>!mild(s,b)),hid=g[2].length-show.length;
  return'<figure data-g="'+gi+'"><figcaption title="'+E(g[1])+'">'+E(g[0])+'</figcaption><div class="bs" role="group" aria-label="'+E(g[1])+'">'+g[2].map((b,n)=>barHtml(s,b,n,b==show[0])).join('')+(hid?'<button class="pill more">+'+hid+' mild</button>':'')+'</div>'+(s.n||!g[2].length||g[2][0][5]?'':'<small>'+E(g[2][0][0])+'</small>')+'</figure>'}).join('')+'</div>'
 +s.x.map(p=>'<p class="q" style="margin-top:8px">'+E(p)+'</p>').join('');
 $('#r').append(el);
 const barOf=e=>s.g[e.closest('figure').dataset.g][2][e.dataset.n];
 let open=null,d=null;
 const shut=()=>{d?.remove();d=null;if(open){open.classList.remove('sel');open.setAttribute('aria-expanded','false')}open=null};
 // Directly below the line the bar hangs in: inside its group when that wraps, else below the row of groups.
 const place=()=>{if(!open)return;d.remove();const fig=open.closest('figure'),bs=[...open.parentElement.querySelectorAll('.b:not([hidden])')],y=open.offsetTop;
  if([...open.parentElement.children].some(c=>!c.hidden&&c.offsetTop>y+open.offsetHeight))bs.filter(b=>b.offsetTop==y).pop().after(d);
  else [...el.querySelectorAll('figure')].filter(f=>f.offsetTop==fig.offsetTop).pop().after(d)};
 const show=e=>{const b=barOf(e);shut();open=e;e.classList.add('sel');e.setAttribute('aria-expanded','true');rove(e);
  d=document.createElement('div');d.className='d';d.setAttribute('role','region');d.setAttribute('aria-label',b[0]);
  d.innerHTML='<div class="t"><div><b>'+E(b[1])+'</b><br><span class="q">'+E(b[2])+'</span></div><nav><button data-step="-1" aria-label="Previous bar">‹</button><button data-step="1" aria-label="Next bar">›</button><button data-shut aria-label="Close">×</button></nav></div>'
  +(b[5]?'<p>'+E(b[5][0].toUpperCase()+b[5].slice(1))+'.</p>':'')+b[6].map(n=>'<p class="q">'+E(n)+'</p>').join('')
  +(b[4].length?'<ul>'+rows(b).map(r=>'<li><span><i class="'+r.k+'"'+(r.y?' style="background:'+r.y+'"':'')+'></i>'+E(D.R[r.c][0])+' <code>'+E(D.R[r.c][1])+'</code></span><span>'+r.h+'</span></li>').join('')+'</ul>':'');
  place()};
 const rove=e=>{e.parentElement.querySelectorAll('.b').forEach(b=>b.tabIndex=b==e?0:-1)};
 const step=(e,n)=>{const bs=[...e.parentElement.querySelectorAll('.b:not([hidden])')],i=bs.indexOf(e);return bs[n=='first'?0:n=='last'?bs.length-1:Math.max(0,Math.min(bs.length-1,i+n))]};
 el.addEventListener('click',e=>{const m=e.target.closest('.more'),b=e.target.closest('.b'),t=e.target.closest('[data-step]');
  if(m){const h=[...m.parentElement.querySelectorAll('.b[hidden]')];h.forEach(x=>x.hidden=false);rove(h[0]);h[0].focus();m.remove();place()}
  else if(t){const n=+t.dataset.step;show(step(open,n));d.querySelector('[data-step="'+n+'"]').focus()}
  else if(e.target.closest('[data-shut]')){const o=open;shut();o.focus()}
  else if(b)b==open?shut():show(b)});
 el.addEventListener('keydown',e=>{const b=e.target.closest('.b');
  if(e.key=='Escape'&&open){const o=open;shut();o.focus();return}
  const n={ArrowRight:1,ArrowLeft:-1,Home:'first',End:'last'}[e.key];if(!b||!n)return;e.preventDefault();const to=step(b,n);rove(to);to.focus()});
 const point=e=>{const b=e.target.closest?.('.b');if(!b||e.pointerType=='touch'){tip.hidden=true;return}tip.textContent=say(barOf(b));tip.hidden=false;const r=b.getBoundingClientRect();tip.style.left=Math.max(8,Math.min(r.left,innerWidth-tip.offsetWidth-8))+'px';tip.style.top=(r.top-tip.offsetHeight-4<0?r.top+6:r.top-tip.offsetHeight-4)+'px'};
 el.addEventListener('pointerover',point);el.addEventListener('focusin',e=>e.target.matches(':focus-visible')&&point(e));
 for(const t of['pointerleave','focusout','click'])el.addEventListener(t,()=>tip.hidden=true);
 const sel=el.querySelector('select');if(sel)sel.onchange=()=>{const v=sel.value;el.classList.toggle('hl',v!=='');el.querySelectorAll('i.s').forEach(i=>i.classList.toggle('on',i.dataset.c===v));
  const fold=v===''?0:[...el.querySelectorAll('.b[hidden]')].filter(b=>b.querySelector('i.on')).length;el.querySelector('[role=status]').textContent=v===''?'':'in '+bars[v]+(bars[v]==1?' bar':' bars')+(fold?', '+fold+' of them folded as mild':'')};
 addEventListener('resize',place)});
addEventListener('scroll',()=>tip.hidden=true,{passive:true});`;
