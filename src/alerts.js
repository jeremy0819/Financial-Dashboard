// ─── alerts.js ───────────────────────────────────────────
// 瀏覽器價格警報系統
// 依賴：core.js（toast）
// ─────────────────────────────────────────────────────────

const ALERT_KEY='kaku_alerts_v1';
function getAlerts(){ return lsGet(ALERT_KEY,[]).filter(a=>a&&typeof a==='object'&&a.ticker&&Number.isFinite(+a.targetPrice))
  .map(a=>({...a,ticker:pfNorm(a.ticker),type:a.type==='below'?'below':'above',targetPrice:+a.targetPrice})); }
function saveAlerts(a){ try{ localStorage.setItem(ALERT_KEY,JSON.stringify(a)); }catch(e){} }

function alertRequestPermission(){
  if(!('Notification' in window)){ toast('此瀏覽器不支援通知','warn'); return; }
  Notification.requestPermission().then(p=>{ toast(p==='granted'?'通知已開啟':'瀏覽器沒有允許通知',p==='granted'?'info':'warn'); if(appMode==='portfolio') renderPortfolio(); });
}

function alertFire(ticker, name, type, targetPrice, currentPrice){
  const title=`${name||ticker} 價格警報`;
  const body=`${type==='above'?'突破':'跌破'}目標價 ${targetPrice}（現價 ${currentPrice.toFixed(2)}）`;
  if('Notification' in window&&Notification.permission==='granted'){ try{ new Notification(title,{body}); }catch(e){} }
  toast(`${title}：${body}`,'warn');
}

function alertHit(a){ const q=pfPrices[a.ticker]; return !!(a.enabled&&q&&q.price!=null&&(a.type==='above'?q.price>=a.targetPrice:q.price<=a.targetPrice)); }
function checkAlerts(){
  const alerts=getAlerts().filter(a=>a.enabled);
  alerts.forEach(a=>{
    const pr=pfPrices[a.ticker];
    if(!pr||pr.price==null) return;
    const price=pr.price;
    const hit=(a.type==='above'&&price>=a.targetPrice)||(a.type==='below'&&price<=a.targetPrice);
    if(hit){
      const last=a.lastFired; const now=Date.now();
      if(!last||now-last>3600000){ // 1h 間隔防重複
        alertFire(a.ticker,a.name||a.ticker,a.type,a.targetPrice,price);
        const all=getAlerts(); const idx=all.findIndex(x=>x.id===a.id);
        if(idx>=0){ all[idx].lastFired=now; saveAlerts(all); }
      }
    }
  });
}

function renderAlerts(){
  const list=getAlerts(), perm=('Notification' in window)?Notification.permission:'denied';
  return H('價格警報')+(list.length?`<div class="mb-3">${list.map((a,i)=>`<div class="flex items-center gap-3 py-2 border-b border-slate-100"><input type="checkbox" ${a.enabled?'checked':''} onchange="alertToggle(${i},this.checked)" aria-label="啟用"><b>${esc(symName(a.ticker)||a.ticker)}</b><span>${a.type==='above'?'漲到':'跌到'} ${esc(a.targetPrice.toLocaleString())}</span>${alertHit(a)?'<span class="c-warn font-semibold">已觸及</span>':''}<button class="ml-auto c-mute" style="background:none;border:0;font-size:18px" onclick="alertDel(${i})" aria-label="刪除警報">×</button></div>`).join('')}</div>`:'')
    +`<div class="flex gap-2 flex-wrap"><input id="alertTicker" class="fld" style="width:96px" placeholder="代號" aria-label="警報代號"><select id="alertType" class="fld" style="width:84px" aria-label="警報方向"><option value="above">漲到</option><option value="below">跌到</option></select><input id="alertPrice" class="fld" style="width:104px" type="number" placeholder="價格" aria-label="警報價格"><button onclick="alertAdd()" class="btn">新增</button></div>
    <p class="text-xs c-mute mt-2">每次更新報價時檢查；接上盤中報價後會用即時價判斷。${perm==='default'?'<button class="link" onclick="alertRequestPermission()">開啟瀏覽器通知</button>':''}</p>`;
}

function alertAdd(){
  const ticker=pfNorm(document.getElementById('alertTicker').value);
  const type=document.getElementById('alertType').value==='below'?'below':'above';
  const price=parseFloat(document.getElementById('alertPrice').value);
  if(!ticker||!Number.isFinite(price)||price<=0){ toast('請填入代號與目標價','warn'); return; }
  const all=getAlerts();
  all.push({id:Date.now(),ticker,type,targetPrice:price,enabled:true,lastFired:null});
  saveAlerts(all);
  renderPortfolio();
  pfQuote(ticker).then(()=>{ if(appMode==='portfolio') renderPortfolio(); checkAlerts(); });
}
function alertDel(i){ const a=getAlerts(); a.splice(i,1); saveAlerts(a); renderPortfolio(); }
function alertToggle(i,v){ const a=getAlerts(); if(a[i]) a[i].enabled=v; saveAlerts(a); }
