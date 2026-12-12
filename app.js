/* Ziyad Scanner AI v0.4 — closed-candle scanner. Public data only. */
(() => {
  "use strict";
  const API = ["https://api.binance.com", "https://api1.binance.com"];
  const EXCLUDE_BASE = new Set(["USDC","FDUSD","TUSD","USDP","DAI","USDE","BUSD","USTC","EUR","TRY","BRL","GBP","AUD","BIDR","IDRT","UAH","NGN","RUB","ZAR","PLN","RON","ARS","JPY"]);
  const MEME_BASE = new Set(["DOGE","SHIB","PEPE","FLOKI","BONK","WIF","BOME","MEME","TURBO","PONKE","BRETT","MOG","NEIRO","CAT","PEPE2","BABYDOGE","LUNC","1000SATS"]);
  let stopped = false, latest = [], lastScanMeta = null;
  const $ = id => document.getElementById(id);
  const status = s => { if ($("status")) $("status").textContent = s; };
  const minVolume = () => { const n = Number($("minVolume")?.value); return Number.isFinite(n) && n >= 0 ? n : 1_000_000; };
  const fmt = (n,d=6) => Number(n).toLocaleString("en-US", {maximumFractionDigits:d});
  function ema(a,n){ if(a.length<n)return NaN; let k=2/(n+1),v=a.slice(0,n).reduce((x,y)=>x+y,0)/n; for(let i=n;i<a.length;i++)v=a[i]*k+v*(1-k); return v; }
  function sma(a,n){ if(a.length<n)return NaN; return a.slice(-n).reduce((x,y)=>x+y,0)/n; }
  async function get(path){ let last; for(const base of API){ try { const r=await fetch(base+path,{cache:"no-store"}); if(!r.ok)throw new Error(`Binance HTTP ${r.status}`); return await r.json(); } catch(e){last=e;} } throw last||new Error("تعذر الاتصال بـ Binance"); }
  async function mapLimit(items,limit,fn){ let idx=0; const workers=Array.from({length:limit},async()=>{while(idx<items.length&&!stopped){const i=idx++;await fn(items[i],i);}}); await Promise.all(workers); }

  function evaluate(rows,item){
    const c=rows.map(k=>+k[4]),o=rows.map(k=>+k[1]),h=rows.map(k=>+k[2]),l=rows.map(k=>+k[3]),v=rows.map(k=>+k[5]);
    const p=c.length-1; if(p<60)return null;
    const change=(c[p]/o[p]-1)*100;
    const avgVol=sma(v.slice(Math.max(0,p-20),p),20), volMult=avgVol>0?v[p]/avgVol:0;
    const priorHigh=Math.max(...h.slice(p-20,p));
    const breakout=c[p]>priorHigh;
    const range=h[p]-l[p], body=range>0?(c[p]-o[p])/range:0, closePos=range>0?(c[p]-l[p])/range:0;
    const e20=ema(c.slice(0,p+1),20),e50=ema(c.slice(0,p+1),50),trend=c[p]>e20&&c[p]>e50;
    const upperWick=range>0?(h[p]-c[p])/range:1;
    let score=0;
    if(change>=3)score+=25; else if(change>=0.8)score+=Math.round(25*(change-0.8)/(3-0.8));
    if(volMult>=3)score+=25; else if(volMult>=1.5)score+=Math.round(25*(volMult-1.5)/1.5);
    if(breakout)score+=20;
    if(body>=.65&&closePos>=.8&&upperWick<=.2)score+=15; else if(body>=.5&&closePos>=.7)score+=8;
    if(trend)score+=15;
    let phase=null;
    if(change>=3&&volMult>=3&&breakout&&body>=.5&&closePos>=.7&&trend) phase="CONFIRMED EXPLOSION";
    else if(score>=80&&change>=1.2&&volMult>=2&&breakout&&closePos>=.7&&trend) phase="HIGH MOMENTUM";
    else if(score>=55&&change>=.8&&change<3&&volMult>=2.5&&breakout&&closePos>=.7) phase="PRE-EXPLOSION";
    if(!phase)return null;
    return {symbol:item.s.symbol,phase,price:c[p],change,volMult,score,volume:Number(item.t.quoteVolume),invalidation:l[p],time:Number(rows[p][6])};
  }

  function render(){
    const counts={"PRE-EXPLOSION":0,"HIGH MOMENTUM":0,"CONFIRMED EXPLOSION":0};
    latest.forEach(x=>{if(counts[x.phase]!==undefined)counts[x.phase]++;});
    if($("preCount"))$("preCount").textContent=counts["PRE-EXPLOSION"];
    if($("highCount"))$("highCount").textContent=counts["HIGH MOMENTUM"];
    if($("confirmedCount"))$("confirmedCount").textContent=counts["CONFIRMED EXPLOSION"];
    if($("signals"))$("signals").textContent=latest.length;
    const body=$("results"); if(!body)return;
    body.innerHTML=latest.length?latest.map(x=>`<tr><td class="buy">${x.symbol}</td><td><span class="phase ${x.phase==='CONFIRMED EXPLOSION'?'confirmed':x.phase==='HIGH MOMENTUM'?'high':'pre'}">${x.phase}</span></td><td>${fmt(x.price)}</td><td>${x.change.toFixed(2)}%</td><td>${x.volMult.toFixed(2)}x</td><td>${x.score}/100</td><td>${fmt(x.volume,0)}</td><td>${fmt(x.invalidation)}</td><td>${new Date(x.time).toLocaleString()}</td></tr>`).join(""):'<tr><td colspan="9" class="empty">لا توجد إشارات مطابقة حاليًا</td></tr>';
  }

  async function scan(){
    stopped=false; $("scanBtn").disabled=true; $("stopBtn").disabled=false; $("state").textContent="يفحص…"; latest=[]; render();
    $("results").innerHTML='<tr><td colspan="9" class="empty">جارٍ فحص بيانات Binance…</td></tr>';
    const threshold=minVolume();
    try{
      status("تحميل قائمة أزواج Spot…"); const info=await get("/api/v3/exchangeInfo");
      const symbols=info.symbols.filter(x=>x.status==="TRADING"&&x.isSpotTradingAllowed&&x.quoteAsset==="USDT"&&!EXCLUDE_BASE.has(x.baseAsset)&&!MEME_BASE.has(x.baseAsset));
      $("pairs").textContent=symbols.length;
      status("تحميل إحصاءات 24 ساعة وتطبيق حد السيولة…"); const tick=await get("/api/v3/ticker/24hr"); const tmap=new Map(tick.map(x=>[x.symbol,x]));
      const liquid=symbols.map(s=>({s,t:tmap.get(s.symbol)})).filter(x=>x.t&&Number(x.t.quoteVolume)>=threshold).sort((a,b)=>Number(b.t.quoteVolume)-Number(a.t.quoteVolume));
      $("liquid").textContent=liquid.length;
      const interval=$("interval").value,limit=Number($("candleLimit").value),doneRef={n:0};
      status(`فحص ${liquid.length} زوجًا بحد سيولة ${fmt(threshold,0)} USDT…`);
      await mapLimit(liquid,4,async item=>{
        try{const raw=await get(`/api/v3/klines?symbol=${item.s.symbol}&interval=${interval}&limit=${limit}`);const now=Date.now();const rows=raw.filter(k=>Number(k[6])<now);const result=evaluate(rows,item);if(result)latest.push(result);}catch(e){}
        doneRef.n++;if(doneRef.n%10===0||doneRef.n===liquid.length)status(`تم فحص ${doneRef.n}/${liquid.length} زوجًا — الإشارات: ${latest.length}`);
      });
      const priority={"CONFIRMED EXPLOSION":3,"HIGH MOMENTUM":2,"PRE-EXPLOSION":1};
      latest.sort((a,b)=>(priority[b.phase]-priority[a.phase])||b.score-a.score||b.volMult-a.volMult);
      lastScanMeta={threshold,interval,checked:doneRef.n}; render(); $("state").textContent="اكتمل";
      status(`اكتمل الفحص: ${doneRef.n} زوجًا مؤهلًا بحد ${fmt(threshold,0)} USDT/24س. ظهرت ${latest.length} إشارة.`);
    }catch(e){$("state").textContent="خطأ";status("تعذر إكمال الفحص: "+e.message+". تحقق من الاتصال أو حدود Binance API.");}
    finally{$("scanBtn").disabled=false;$("stopBtn").disabled=true;}
  }
  $("scanBtn").addEventListener("click",scan);
  $("stopBtn").addEventListener("click",()=>{stopped=true;status("طلب إيقاف الفحص…");});
  $("exportBtn").addEventListener("click",()=>{if(!latest.length){status("لا توجد نتائج لتصديرها.");return;}const keys=Object.keys(latest[0]);const csv=[keys.join(","),...latest.map(x=>keys.map(k=>JSON.stringify(x[k])).join(","))].join("\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));a.download="ziyad-explosion-v04.csv";a.click();URL.revokeObjectURL(a.href);});
  $("minVolume").addEventListener("change",()=>{const v=minVolume();$("minVolumeLabel").textContent=fmt(v,0)+" USDT";status(`تم ضبط حد السيولة إلى ${fmt(v,0)} USDT خلال 24 ساعة. اضغط ابدأ الفحص لتطبيقه.`);if(window.ZiyadEarlyExplosionEngine?.getState().running)status(`تم تغيير الحد إلى ${fmt(v,0)} USDT. أوقف المحرك الحي ثم أعد تشغيله لتطبيق الحد الجديد.`);});
  window.ZiyadScanner={getMinVolume:minVolume};
})();
