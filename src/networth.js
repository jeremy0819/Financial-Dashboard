// ─── networth.js ─────────────────────────────────────────
// 淨資產追蹤
// 依賴：core.js（pad, toast）
// ─────────────────────────────────────────────────────────

const NW_KEY='kaku_networth_v1';
function getNWData(){ return lsGet(NW_KEY,[]).filter(r=>r&&typeof r==='object'&&/^\d{4}-\d{2}$/.test(r.ym||'')); }
function saveNWData(d){ try{ localStorage.setItem(NW_KEY,JSON.stringify(d)); }catch(e){} }
const NW_FIELDS=[['cash','現金'],['bank','銀行存款'],['twStock','台股'],['usStock','美股'],['crypto','加密貨幣'],['realEstate','不動產'],['other','其他投資']];
let nwChart=null;
const nwN=v=>Number(v)||0;
function nwAssets(s){ return NW_FIELDS.reduce((t,[k])=>t+nwN(s[k]),0); }
function nwNetWorth(s){ return nwAssets(s)-nwN(s.debt); }
function nwYm(d=new Date()){ return `${d.getFullYear()}-${pad(d.getMonth()+1)}`; }
const nwSort=d=>d.slice().sort((a,b)=>a.ym<b.ym?-1:1);

function nwSaveField(ym,field,val){
  if(field!=='debt'&&!NW_FIELDS.some(([k])=>k===field)) return;
  const data=getNWData(); let s=data.find(x=>x.ym===ym); if(!s){ s={ym}; data.push(s); }
  s[field]=Number(val)||0; saveNWData(nwSort(data)); nwRefresh();
}
// 沿用上個月的數字當起點，只改有變動的欄位
function nwCopyPrev(){ const data=nwSort(getNWData()), ym=nwYm(), prev=data.filter(s=>s.ym<ym).pop(); if(!prev) return;
  saveNWData(nwSort([...data.filter(s=>s.ym!==ym),{...prev,ym}])); renderNetworth(); }
// 用「我的持股」目前市值帶入台股 / 美股
function nwFromPf(){ const c=pfCompute(), tw=c.rows.reduce((s,r)=>s+(isTWt(r.t)?r.value||0:0),0), us=c.rows.reduce((s,r)=>s+(!isTWt(r.t)?r.value||0:0),0);
  if(!tw&&!us){ toast('持股還沒有市值，請先填股數','warn'); return; } nwSaveField(nwYm(),'twStock',Math.round(tw)); nwSaveField(nwYm(),'usStock',Math.round(us)); renderNetworth(); }

function nwHeadHTML(){
  const data=nwSort(getNWData()), ym=nwYm(), s=data.find(x=>x.ym===ym)||{ym}, prev=data.filter(x=>x.ym<ym).pop(), ly=data.find(x=>x.ym===nwYm(new Date(new Date().getFullYear()-1,new Date().getMonth(),1))), nw=nwNetWorth(s), filled=nwAssets(s)>0||nwN(s.debt)>0;
  const st=(l,v,sub,c)=>`<div><span>${l}</span><b class="${c||''}">${v}</b><span>${sub||'&nbsp;'}</span></div>`, dif=p=>p&&filled?nw-nwNetWorth(p):null;
  return `<div class="stats" style="margin:0 0 20px;border-top:0">${st(ym+' 淨資產',filled?Math.round(nw).toLocaleString():'還沒填')}${st('較上次紀錄',sgn(dif(prev),0),prev?prev.ym:'沒有前期資料',upCls(dif(prev)))}${st('較去年同月',sgn(dif(ly),0),ly?ly.ym:'沒有去年資料',upCls(dif(ly)))}${st('總負債',Math.round(nwN(s.debt)).toLocaleString(),nwAssets(s)?'占資產 '+(nwN(s.debt)/nwAssets(s)*100).toFixed(0)+'%':'')}</div>${filled?`<div class="mb-4">${goalLine(nw)}</div>`:''}`;
}
function nwMixHTML(s){
  const t=nwAssets(s); if(!t) return NO('填入資產後顯示配置。');
  return NW_FIELDS.filter(([k])=>nwN(s[k])>0).sort((a,b)=>s[b[0]]-s[a[0]]).map(([k,l])=>{ const p=s[k]/t*100; return `<div class="grid items-center gap-3 py-1.5" style="grid-template-columns:76px 1fr 52px"><span>${l}</span><div style="height:10px;background:var(--line-2)"><i style="display:block;height:10px;width:${p}%;background:var(--accent)"></i></div><b class="text-right">${p.toFixed(1)}%</b></div>`; }).join('');
}
function nwChecksHTML(s){
  const t=nwAssets(s), p=k=>t?nwN(s[k])/t*100:0, liq=nwN(s.cash)+nwN(s.bank); if(!t) return NO('填入資產後開始檢核。');
  const rs=planGet().reserve, st=nwN(s.twStock)+nwN(s.usStock), us=st?nwN(s.usStock)/st*100:0, tar=tarGet().overseas;   // 預備金與海外目標跟持股頁用同一份設定
  return `<table class="w-full"><tbody>${[rs!=null?[`現金與存款不低於預備金 ${rs.toLocaleString()}`,liq>=rs,liq.toLocaleString()]:[`現金與存款 ${RESERVE_DEF}% 以上，還沒填預備金`,liq/t*100>=RESERVE_DEF,(liq/t*100).toFixed(1)+'%'],...(st?[[`美股占股票 ${tar}% 以上`,us>=tar-.05,us.toFixed(1)+'%']]:[]),['加密資產不超過 7%',p('crypto')<=7,p('crypto').toFixed(1)+'%']].map(([l,ok,v])=>`<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot(ok?'good':'bad')}<span class="ml-2">${l}</span></td><td class="py-2 text-right font-semibold ${ok?'':'c-bad'}">${v}</td></tr>`).join('')}</tbody></table>`;
}
// 走勢圖與歷史表格：改數字時跟上面的總額一起更新
function nwHistHTML(data){
  const hist=data.filter(x=>nwAssets(x)>0||nwN(x.debt)>0); if(!hist.length) return '';
  return `${hist.length>=2?card(H('淨資產走勢')+chartBox('cvNWLine',210),'mt-4'):''}
    <div class="sheet mt-4 overflow-x-auto" style="padding:4px 16px"><table class="tbl"><thead><tr><th>月份</th><th class="n">淨資產</th><th class="n">投資</th><th class="n">現金與存款</th><th class="n">負債</th></tr></thead><tbody>${hist.slice(-12).reverse().map(x=>`<tr><td>${esc(x.ym)}</td><td class="n font-semibold">${Math.round(nwNetWorth(x)).toLocaleString()}</td><td class="n">${Math.round(nwN(x.twStock)+nwN(x.usStock)+nwN(x.crypto)+nwN(x.other)).toLocaleString()}</td><td class="n">${Math.round(nwN(x.cash)+nwN(x.bank)).toLocaleString()}</td><td class="n">${Math.round(nwN(x.debt)).toLocaleString()}</td></tr>`).join('')}</tbody></table></div>`;
}
function nwDrawLine(sorted){
  nwChart=killChart(nwChart); const pts=sorted.filter(s=>nwAssets(s)>0).slice(-24); if(pts.length<2) return;
  nwChart=mkChart('cvNWLine',{type:'line',data:{labels:pts.map(s=>s.ym),datasets:[{label:'淨資產',data:pts.map(nwNetWorth),borderColor:cv('accent'),backgroundColor:alpha(cv('accent'),.1),fill:true,pointRadius:3,borderWidth:2}]},
    options:{plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>Math.round(c.parsed.y).toLocaleString()}}},scales:{x:{grid:{display:false}},y:{position:'right',ticks:{maxTicksLimit:5,callback:v=>(v/10000).toLocaleString()+' 萬'}}}}});
}
function nwRefresh(){ const data=nwSort(getNWData()), s=data.find(x=>x.ym===nwYm())||{}, set=(id,h)=>{ const e=document.getElementById(id); if(e) e.innerHTML=h; };
  set('nwHead',nwHeadHTML()); set('nwMix',nwMixHTML(s)); set('nwChecks',nwChecksHTML(s)); nwChart=killChart(nwChart); set('nwHist',nwHistHTML(data)); nwDrawLine(data); }

function renderNetworth(){
  const data=nwSort(getNWData()), ym=nwYm(), s=data.find(x=>x.ym===ym)||{ym}, prev=data.some(x=>x.ym<ym&&nwAssets(x)>0);
  const f=(k,l)=>numField('nw_'+k,l,s[k],`nwSaveField('${ym}','${k}',this.value)`);
  document.getElementById('networthPanel').innerHTML=`<div class="fade-in"><div id="nwHead">${nwHeadHTML()}</div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      ${card(H(ym+' 快照','<span class="src">新台幣，每月填一次</span>')+`<div class="flex gap-2 flex-wrap mb-2">${prev?'<button class="btn" onclick="nwCopyPrev()">沿用上次數字</button>':''}${PF.holdings.some(h=>h.shares>0)?'<button class="btn" onclick="nwFromPf()">帶入持股市值</button>':''}</div>${NW_FIELDS.map(([k,l])=>f(k,l)).join('')}${f('debt','總負債')}`)}
      <div class="space-y-4">${card(H('資產配置')+`<div id="nwMix">${nwMixHTML(s)}</div>`)}${card(H('配置檢核',srcBadge('framework'))+`<div id="nwChecks">${nwChecksHTML(s)}</div>`)}</div></div>
    <div id="nwHist">${nwHistHTML(data)}</div>
    <p class="foot">資料只存在這台裝置，不會上傳。僅供個人記錄，非投資建議</p></div>`;
  nwDrawLine(data);
}
