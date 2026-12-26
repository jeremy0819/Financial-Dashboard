// ─── calculator.js ───────────────────────────────────────
// 投資計算器
// 依賴：core.js（fmtNum, toast）
// ─────────────────────────────────────────────────────────

let calcChart=null, calcKind='dca';
const CALC={ // [id, 標籤, 預設, step]
  dca:{t:'定期定額',f:[['d_monthly','每月投入，元',10000,1000],['d_rate','年化報酬率，%',7,.5],['d_years','年數',20,1]]},
  lump:{t:'單筆複利',f:[['c_principal','本金，元',100000,10000],['c_rate','年化報酬率，%',7,.5],['c_years','年數',20,1]]},
  td:{t:'定存',f:[['td_amt','存入金額，元',500000,10000],['td_rate','年利率，%',1.7,.05],['td_months','期間，月',12,1]]},
  r72:{t:'72 法則',f:[['r72','年化報酬率，%',7,.5]]}
};
const calcVal={};
function calcGet(id,def,min=0,max=1e12){ const v=parseFloat(calcVal[id]??def); return Number.isFinite(v)?Math.min(max,Math.max(min,v)):def; }
function calcPick(k){ if(CALC[k]){ calcKind=k; renderCalc(); } }
function calcSet(id,v){ calcVal[id]=v; calcRun(); }
function renderCalc(){
  const K=CALC[calcKind];
  document.getElementById('calcPanel').innerHTML=`<div class="fade-in"><div class="seg mb-5" role="tablist">${Object.keys(CALC).map(k=>`<button class="${k===calcKind?'on':''}" role="tab" aria-selected="${k===calcKind}" onclick="calcPick('${k}')">${CALC[k].t}</button>`).join('')}</div>
    <div class="calc">${card(K.f.map(([id,l,d,s])=>`<label class="row-in"><span>${l}</span><input class="fld" type="number" id="${id}" step="${s}" min="0" value="${esc(calcVal[id]??d)}" oninput="calcSet('${id}',this.value)"></label>`).join(''))}<div id="calcOut"></div></div>
    <p class="foot">試算結果假設報酬率每年固定，實際會波動。僅供參考，非投資建議</p></div>`;
  calcRun();
}
function calcRun(){
  const out=document.getElementById('calcOut'), nt=v=>Math.round(v).toLocaleString(); if(!out) return; calcChart=killChart(calcChart);
  const show=(l,main,rows,chart)=>{ out.innerHTML=`<span class="c-flat">${l}</span><p style="font-size:46px;font-weight:500;line-height:1.15">${main}</p><div class="flex gap-8 flex-wrap mt-1 mb-4">${rows.map(([a,b])=>`<div><span class="text-xs c-mute">${a}</span><p class="text-lg font-semibold">${b}</p></div>`).join('')}</div>${chart?chartBox('cvCalc',260):''}`; };
  const line=(lab,base,tot)=>{ calcChart=mkChart('cvCalc',{type:'line',data:{labels:lab,datasets:[{label:'投入本金',data:base,borderColor:cv('ink-3'),backgroundColor:alpha(cv('ink-3'),.18),fill:'origin',pointRadius:0,borderWidth:1.5},{label:'資產總值',data:tot,borderColor:cv('accent'),backgroundColor:alpha(cv('accent'),.12),fill:0,pointRadius:0,borderWidth:2}]},
    options:{interaction:{mode:'index',intersect:false},plugins:{legend:{align:'start'}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:6,maxRotation:0,callback(v){ return this.getLabelForValue(v)+' 年'; }}},y:{position:'right',ticks:{maxTicksLimit:5,callback:v=>(v/10000).toLocaleString()+' 萬'}}}}}); };
  if(calcKind==='dca'){ const m=calcGet('d_monthly',10000), r=calcGet('d_rate',7,0,100)/1200, y=Math.round(calcGet('d_years',20,1,80)), fv=n=>r?m*(Math.pow(1+r,n)-1)/r*(1+r):m*n, yrs=[...Array(y+1).keys()], F=fv(y*12), I=m*12*y;
    show(`${y} 年後`,nt(F),[['累計投入',nt(I)],['增值',nt(F-I)],['是投入的',I?(F/I).toFixed(2)+' 倍':'—']],1); line(yrs,yrs.map(i=>m*12*i),yrs.map(i=>fv(i*12))); }
  else if(calcKind==='lump'){ const P=calcGet('c_principal',100000), r=calcGet('c_rate',7,0,100)/100, y=Math.round(calcGet('c_years',20,1,80)), yrs=[...Array(y+1).keys()], F=P*Math.pow(1+r,y);
    show(`${y} 年後`,nt(F),[['本金',nt(P)],['增值',nt(F-P)],['是本金的',P?(F/P).toFixed(2)+' 倍':'—']],1); line(yrs,yrs.map(()=>P),yrs.map(i=>P*Math.pow(1+r,i))); }
  else if(calcKind==='td'){ const a=calcGet('td_amt',500000), r=calcGet('td_rate',1.7,0,100)/100, m=calcGet('td_months',12,1,600), i=a*r*m/12;
    show('到期本利和',nt(a+i),[['利息',nt(i)],['平均每月',nt(i/m)]]); }
  else { const r=calcGet('r72',7,0.1,100); show('資產翻倍大約要',(72/r).toFixed(1)+' 年',[['精確值',(Math.log(2)/Math.log(1+r/100)).toFixed(1)+' 年']]); }
}
