// ─── compare.js ──────────────────────────────────────────
// 比較分析面板
// 依賴：core.js（toast）, analysis.js（fetchReal, buildView）
// ─────────────────────────────────────────────────────────

let cmpChart1=null;
function renderComparePanel(){
  const u=lsGet(UI_KEY,{}), A=pfNorm(u.cmpA)||'2330.TW', B=pfNorm(u.cmpB)||'2454.TW', f=(id,v,l)=>`<input id="${id}" class="fld" style="flex:1;min-width:0" value="${esc(v)}" aria-label="${l}" onkeydown="if(event.key==='Enter')runCompare()">`;
  document.getElementById('comparePanel').innerHTML=`<div class="flex gap-2 items-center mb-5" style="max-width:560px">${f('cmpA',A,'標的一')}<span class="c-mute">對</span>${f('cmpB',B,'標的二')}<button onclick="runCompare()" id="cmpRunBtn" class="btn pri">比較</button></div><div id="cmpResult"></div>`;
}
async function runCompare(){
  const A=pfNorm(document.getElementById('cmpA').value), B=pfNorm(document.getElementById('cmpB').value), btn=document.getElementById('cmpRunBtn');
  if(!A||!B||A===B){ toast('請填兩個不同的代號','warn'); return; }
  uiSave({cmpA:A,cmpB:B}); btn.disabled=true; document.getElementById('cmpResult').innerHTML=NO('同時讀取兩檔數據');
  const [a,b]=await Promise.all([cmpFetch(A),cmpFetch(B)]); btn.disabled=false; displayCompare(A,a,B,b);
}
async function cmpFetch(t){ const real=await fetchReal(t).catch(()=>null); return {co:(real&&real.name)||symName(t)||t,real,view:buildView(real)}; }
function displayCompare(tA,a,tB,b){
  const el=document.getElementById('cmpResult'); if(!el) return; const rA=a.real||{}, rB=b.real||{}, nA=esc(a.co), nB=esc(b.co), F=(v,d,u)=>v==null?'—':v.toFixed(d)+u;
  // dir：1 越高越好、-1 越低越好、0 不比
  const row=(l,x,y,fmt,dir)=>{ const w=dir&&x!=null&&y!=null&&x!==y?((x>y)===(dir>0)?'a':'b'):''; return `<tr><td>${l}</td><td class="n ${w==='a'?'font-bold':'c-flat'}">${fmt(x)}${w==='a'?' ◂':''}</td><td class="n ${w==='b'?'font-bold':'c-flat'}">${w==='b'?'▸ ':''}${fmt(y)}</td></tr>`; };
  const yA=rA.cashYield??rA.divYield, yB=rB.cashYield??rB.divYield, idx=DIMS.map((_,i)=>i).filter(i=>a.view.dims[i]!=null&&b.view.dims[i]!=null);
  const head=(n,t,d,c)=>`<div class="sheet"><p style="border-left:4px solid var(--${c});padding-left:10px"><b class="text-lg">${n}</b> <span class="src">${esc(t)}</span></p><p style="font-size:34px;font-weight:500;line-height:1.3">${d.real?d.real.price.toLocaleString():'—'}</p><p class="${upCls((d.real||{}).changePct)}">${sgn((d.real||{}).changePct,2,'%')}</p><p class="mt-1">規則推算 <b style="color:${actColor(d.view.act)}">${d.view.actz}${d.view.score!=null?' '+d.view.score:''}</b></p></div>`;
  el.innerHTML=`<div class="fade-in"><div class="grid grid-cols-2 gap-4">${head(nA,tA,a,'accent')}${head(nB,tB,b,'warn')}</div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">${idx.length>=3?card(H('面向評分',srcBadge('framework'))+chartBox('cvCmp',290)):card(NO('兩檔共同有資料的面向太少，無法畫雷達圖。'))}
    ${card(H('關鍵指標',srcBadge('data',rA.asOf))+`<table class="tbl"><thead><tr><th></th><th class="n">${nA}</th><th class="n">${nB}</th></tr></thead><tbody>
      ${row('本益比',rA.per,rB.per,v=>F(v,1,' 倍'),-1)}${row('本益比，近一年位置',rA.perPctile,rB.perPctile,v=>F(v,0,'%'),-1)}${row('股價淨值比',rA.pbr,rB.pbr,v=>F(v,2,' 倍'),-1)}${row('現金殖利率',yA,yB,v=>F(v,2,'%'),1)}${row('月營收年增',rA.revYoY,rB.revYoY,v=>sgn(v,1,'%'),1)}${row('近三月營收年增',rA.revYoY3,rB.revYoY3,v=>sgn(v,1,'%'),1)}${row('毛利率',rA.grossM,rB.grossM,v=>F(v,1,'%'),1)}${row('稅後淨利率',rA.netM,rB.netM,v=>F(v,1,'%'),1)}${row('距月線',rA.maDist,rB.maDist,v=>sgn(v,1,'%'),0)}
      </tbody></table><p class="text-xs c-mute mt-2">箭頭指向數字較有利的一方。</p>`)}</div><p class="foot">僅供參考，非投資建議</p></div>`;
  cmpChart1=killChart(cmpChart1); if(idx.length>=3) cmpChart1=mkChart('cvCmp',radarCfg(idx.map(i=>DIMS[i]),[[a.co,idx.map(i=>a.view.dims[i]),'accent'],[b.co,idx.map(i=>b.view.dims[i]),'warn']]));
}
