const API="https://api.binance.com";
const EXCLUDE_BASE=new Set(["USDC","FDUSD","TUSD","USDP","DAI","USDE","BUSD","USTC","EUR","TRY","BRL","GBP","AUD","BIDR","IDRT","UAH","NGN","RUB","ZAR","PLN","RON","ARS","JPY"]);
const MEME_BASE=new Set(["DOGE","SHIB","PEPE","FLOKI","BONK","WIF","BOME","MEME","TURBO","PONKE","BRETT","MOG","NEIRO","CAT","PEPE2","BABYDOGE","LUNC","1000SATS"]);
let stopped=false, latest=[];
const $=id=>document.getElementById(id);
function status(s){$("status").textContent=s}
function ema(a,n){if(a.length<n)return NaN;let k=2/(n+1),v=a.slice(0,n).reduce((x,y)=>x+y,0)/n;for(let i=n;i<a.length;i++)v=a[i]*k+v*(1-k);return v}
function sma(a,n){if(a.length<n)return NaN;return a.slice(-n).reduce((x,y)=>x+y,0)/n}
async function get(path){let r=await fetch(API+path);if(!r.ok)throw new Error("Binance HTTP "+r.status);return r.json()}
async function mapLimit(items,limit,fn){let idx=0;let workers=Array.from({length:limit},async()=>{while(idx<items.length&&!stopped){let i=idx++;await fn(items[i],i);}});await Promise.all(workers)}
function fmt(n,d=6){return Number(n).toLocaleString("en-US",{maximumFractionDigits:d})}
function evaluate(rows,item){
 // Last candle is fully closed (Binance close-time < now).
 const c=rows.map(k=>+k[4]),o=rows.map(k=>+k[1]),h=rows.map(k=>+k[2]),l=rows.map(k=>+k[3]),v=rows.map(k=>+k[5]);
 let p=c.length-1;if(p<60)return null;
 const change=(c[p]/o[p]-1)*100;
 const priorVol=v.slice(Math.max(0,p-20),p),avgVol=sma(priorVol,20),volMult=avgVol?v[p]/avgVol:0;
 const priorHigh=Math.max(...h.slice(p-20,p));
 const breakout=c[p]>priorHigh;
 const range=h[p]-l[p],body=c[p]-o[p],bodyPct=range>0?body/range:0;
 const closePos=range>0?(c[p]-l[p])/range:0;
 const e20=ema(c.slice(0,p+1),20),e50=ema(c.slice(0,p+1),50);
 const trend=c[p]>e20&&c[p]>e50;
 const upperWick=range>0?(h[p]-c[p])/range:1;
 // Scores are transparent heuristic weights, not a probability of success.
 let score=0;
 if(change>=3)score+=25; else if(change>=0.8)score+=Math.round(25*(change-0.8)/(3-0.8));
 if(volMult>=3)score+=25; else if(volMult>=1.5)score+=Math.round(25*(volMult-1.5)/1.5);
 if(breakout)score+=20;
 if(bodyPct>=.65&&closePos>=.8&&upperWick<=.2)score+=15;
 else if(bodyPct>=.5&&closePos>=.7)score+=8;
 if(trend)score+=15;
 let phase=null;
 if(change>=3&&volMult>=3&&breakout&&bodyPct>=.5&&closePos>=.7&&trend)phase="انفجار مؤكد";
 else if(change>=.8&&change<3&&volMult>=2.5&&breakout&&closePos>=.7)phase="مرشح قبل الانفجار";
 if(!phase||score<55)return null;
 // Initial invalidation level: low of signal candle; not a guaranteed stop execution.
 return {symbol:item.s.symbol,phase,price:c[p],change,volMult,score,volume:+item.t.quoteVolume,stop:l[p],time:new Date(+rows[p][6]).toISOString()};
}
async function scan(){
 stopped=false;$("scanBtn").disabled=true;$("stopBtn").disabled=false;$("state").textContent="يفحص…";latest=[];
 $("results").innerHTML='<tr><td colspan="9" class="empty">جارٍ فحص فرص الانفجار…</td></tr>';
 try{
  status("تحميل قائمة أزواج Spot…");let info=await get("/api/v3/exchangeInfo");
  let symbols=info.symbols.filter(x=>x.status==="TRADING"&&x.isSpotTradingAllowed&&x.quoteAsset==="USDT"&&!EXCLUDE_BASE.has(x.baseAsset)&&!MEME_BASE.has(x.baseAsset));
  $("pairs").textContent=symbols.length;
  status("تحميل إحصاءات 24 ساعة وتصفية السيولة…");let tick=await get("/api/v3/ticker/24hr");
  let tmap=new Map(tick.map(x=>[x.symbol,x]));
  let minV=Number($("minVolume").value)||0;
  let liquid=symbols.map(s=>({s,t:tmap.get(s.symbol)})).filter(x=>x.t&&Number(x.t.quoteVolume)>=minV);
  $("liquid").textContent=liquid.length;
  let interval=$("interval").value, limit=Number($("candleLimit").value), done=0, hits=[];
  status(`فحص ${liquid.length} زوجًا — البحث عن مرشحي الانفجار والانفجارات المؤكدة…`);
  await mapLimit(liquid,4,async item=>{
   try{
    let raw=await get(`/api/v3/klines?symbol=${item.s.symbol}&interval=${interval}&limit=${limit}`);
    let now=Date.now(), rows=raw.filter(k=>Number(k[6])<now);
    let result=evaluate(rows,item);if(result)hits.push(result);
   }catch(e){}
   done++;if(done%10===0||done===liquid.length)status(`تم فحص ${done}/${liquid.length} زوجًا — الفرص: ${hits.length}`);
  });
  latest=hits.sort((a,b)=>b.score-a.score||b.volMult-a.volMult);render();
  $("state").textContent="اكتمل";status(`اكتمل الفحص: ${done} زوجًا مؤهلًا، وظهرت ${latest.length} فرصة. آخر تحديث: ${new Date().toLocaleTimeString()}`);
 }catch(e){$("state").textContent="خطأ";status("تعذر إكمال الفحص: "+e.message+". تحقق من الاتصال أو حدود Binance API.");}
 finally{$("scanBtn").disabled=false;$("stopBtn").disabled=true;}
}
function render(){
 $("signals").textContent=latest.length;
 $("results").innerHTML=latest.length?latest.map(x=>`<tr><td class="buy">${x.symbol}</td><td>${x.phase}</td><td>${fmt(x.price)}</td><td>${x.change.toFixed(2)}%</td><td>${x.volMult.toFixed(2)}x</td><td>${x.score}/100</td><td>${fmt(x.volume,0)}</td><td>${fmt(x.stop)}</td><td>${new Date(x.time).toLocaleString()}</td></tr>`).join(""):'<tr><td colspan="9" class="empty">لا توجد فرص مطابقة حاليًا</td></tr>';
}
$("scanBtn").addEventListener("click",scan);$("stopBtn").addEventListener("click",()=>{stopped=true;status("طلب إيقاف الفحص…");});
$("exportBtn").addEventListener("click",()=>{if(!latest.length){status("لا توجد نتائج لتصديرها.");return;}let keys=Object.keys(latest[0]),csv=[keys.join(","),...latest.map(x=>keys.map(k=>JSON.stringify(x[k])).join(","))].join("\n");let a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));a.download="ziyad-explosion-signals.csv";a.click();URL.revokeObjectURL(a.href);});
