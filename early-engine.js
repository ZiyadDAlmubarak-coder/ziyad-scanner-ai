/* Ziyad Scanner AI — Early Explosion Engine v0.3
 * Public market data only. No API keys, order endpoints, or trade execution.
 * Runs only while the GitHub Pages tab is active/open.
 */
(() => {
  "use strict";
  const REST = ["https://api.binance.com", "https://api1.binance.com"];
  const WS_BASE = "wss://stream.binance.com:9443/ws";
  const MIN_QUOTE_VOLUME = 5_000_000;
  const MAX_WATCH = 80;
  const EXCLUDED_QUOTES = new Set(["USDC","FDUSD","TUSD","USDP","DAI","USDE","BUSD","USTC","EUR","TRY","BRL","GBP","AUD","BIDR","IDRT","UAH","NGN","RUB","ZAR","PLN","RON","ARS","JPY"]);
  const MEME_BASE = new Set(["DOGE","SHIB","PEPE","FLOKI","BONK","WIF","BOME","MEME","TURBO","PONKE","BRETT","MOG","NEIRO","CAT","PEPE2","BABYDOGE","LUNC","1000SATS"]);
  const $ = id => document.getElementById(id);
  const state = { running:false, ws:null, reconnectTimer:null, reconnects:0, symbols:new Map(), candidates:new Map(), status:"متوقف", lastMessage:0, baseUrl:REST[0], streams:[] };

  function setStatus(message, stateText) {
    const el = $("liveStatus"); if (el) el.textContent = message;
    const badge = $("liveWsState"); if (badge && stateText) badge.textContent = stateText;
  }
  function fmt(n, d=2) { return Number(n).toLocaleString("en-US", {maximumFractionDigits:d}); }
  async function get(path) {
    let last;
    for (const base of REST) {
      try {
        const r = await fetch(base + path, {cache:"no-store"});
        if (!r.ok) throw new Error(`Binance HTTP ${r.status}`);
        state.baseUrl = base;
        return await r.json();
      } catch (e) { last = e; }
    }
    throw last || new Error("تعذر الاتصال ببيانات Binance");
  }
  function updateCounts() {
    if ($("liveMonitored")) $("liveMonitored").textContent = state.symbols.size;
    if ($("liveCandidatesCount")) $("liveCandidatesCount").textContent = [...state.candidates.values()].filter(x => x.phase !== "WATCH").length;
  }
  function addTrade(s, msg) {
    const x = state.symbols.get(s); if (!x) return;
    const p = Number(msg.p), q = Number(msg.q), notional = p*q, t = Number(msg.T || msg.E || Date.now());
    if (!(p>0 && q>0 && Number.isFinite(notional))) return;
    x.trades.push({t,p,notional,buyTaker:msg.m === false});
    const cutoff = t - 180_000;
    while (x.trades.length && x.trades[0].t < cutoff) x.trades.shift();
    x.lastPrice = p; x.lastTradeTime = t;
    evaluate(s, x, t);
  }
  function addBook(s, msg) {
    const x = state.symbols.get(s); if (!x) return;
    const bid=Number(msg.b), ask=Number(msg.a);
    if (bid>0 && ask>=bid) x.spreadPct = ((ask-bid)/((ask+bid)/2))*100;
  }
  function addKline(s, k) {
    const x = state.symbols.get(s); if (!x || !k) return;
    x.liveKline = {open:Number(k.o),high:Number(k.h),low:Number(k.l),close:Number(k.c),quote:Number(k.q),start:Number(k.t),closed:!!k.x};
    if (k.x) {
      const quote = Number(k.q);
      if (quote>0) { x.volumes.push(quote); if (x.volumes.length>25) x.volumes.shift(); }
      const high = Number(k.h); if (high>0) { x.highs.push(high); if (x.highs.length>25) x.highs.shift(); }
    }
  }
  function evaluate(symbol, x, now) {
    const recent = x.trades.filter(t => t.t >= now-60_000);
    if (recent.length < 5) return;
    const first = recent[0], last = recent[recent.length-1];
    const change = (last.p/first.p-1)*100;
    const total = recent.reduce((a,t)=>a+t.notional,0);
    const buys = recent.reduce((a,t)=>a+(t.buyTaker?t.notional:0),0);
    const buyRatio = total ? buys/total : 0;
    const avgVol = x.volumes.length>=10 ? x.volumes.slice(-20).reduce((a,b)=>a+b,0)/Math.min(20,x.volumes.length) : 0;
    const volMult = avgVol>0 ? total/avgVol : 0;
    const priorHighs = x.highs.slice(-20);
    const priorHigh = priorHighs.length ? Math.max(...priorHighs) : 0;
    const breakout = priorHigh>0 && last.p>priorHigh;
    const nearBreakout = priorHigh>0 && last.p>=priorHigh*0.9985;
    const spread = x.spreadPct;
    const rangePct = x.highs.length>=10 ? ((Math.max(...x.highs.slice(-20))-Math.min(...x.highs.slice(-20)))/last.p)*100 : 99;
    const compressed = rangePct>0 && rangePct<=2.2;

    let score=0;
    if (volMult>=4) score+=25; else if (volMult>=1) score+=Math.round(25*(volMult-1)/3);
    if (buyRatio>=0.70) score+=25; else if (buyRatio>=0.50) score+=Math.round(25*(buyRatio-0.50)/0.20);
    if (change>=0.8) score+=15; else if (change>0) score+=Math.round(15*change/0.8);
    if (compressed) score+=10;
    if (breakout) score+=15; else if (nearBreakout) score+=8;
    if (Number.isFinite(spread) && spread<=0.05) score+=10; else if (Number.isFinite(spread) && spread<=0.15) score+=6;

    let phase="WATCH";
    if (change>3.2) phase="LATE";
    else if (score>=80 && change>=0.4 && volMult>=1.8 && buyRatio>=0.60 && (breakout||nearBreakout)) phase="HIGH MOMENTUM";
    else if (score>=65 && change>=0.25 && change<=2.5 && volMult>=1.8 && buyRatio>=0.58 && (breakout||nearBreakout)) phase="PRE-EXPLOSION";
    else if (score<50) return;

    const prior=state.candidates.get(symbol);
    const item={symbol,phase,price:last.p,change,volMult,buyRatio:buyRatio*100,spread,score,quoteVolume:x.quoteVolume,updated:now,priorHigh};
    if (prior && prior.phase===phase && now-prior.updated<8_000) return;
    state.candidates.set(symbol,item);
    // Retain only the most recent 100 observations in memory.
    if (state.candidates.size>100) {
      const oldest=[...state.candidates.entries()].sort((a,b)=>a[1].updated-b[1].updated)[0];
      if (oldest) state.candidates.delete(oldest[0]);
    }
    render();
  }
  function render() {
    const rows=[...state.candidates.values()].filter(x=>x.phase!=="LATE").sort((a,b)=>b.score-a.score||b.volMult-a.volMult).slice(0,40);
    if ($("liveResults")) $("liveResults").innerHTML = rows.length ? rows.map(x=>`<tr><td class="buy">${x.symbol}</td><td>${x.phase}</td><td>${fmt(x.price,8)}</td><td>${x.change.toFixed(2)}%</td><td>${x.volMult.toFixed(2)}x</td><td>${x.buyRatio.toFixed(1)}%</td><td>${Number.isFinite(x.spread)?x.spread.toFixed(3)+"%":"—"}</td><td>${x.score}/100</td><td>${new Date(x.updated).toLocaleTimeString()}</td></tr>`).join("") : '<tr><td colspan="9" class="empty">لا توجد مرشحات حية حتى الآن</td></tr>';
    updateCounts();
  }
  function onMessage(event) {
    state.lastMessage=Date.now();
    let packet; try { packet=JSON.parse(event.data); } catch { return; }
    const d=packet.data || packet;
    if (Array.isArray(d)) { // !miniTicker@arr: broad market heartbeat and live price fallback.
      for (const t of d) { const x=state.symbols.get(t.s); if (x && !x.lastPrice) x.lastPrice=Number(t.c); }
      return;
    }
    if (!d || !d.s) return;
    if (d.e==="aggTrade") addTrade(d.s,d);
    else if (d.e==="kline") addKline(d.s,d.k);
    else if (d.s && d.b!==undefined && d.a!==undefined) addBook(d.s,d);
  }
  function buildStreams(symbols) {
    const streams=["!miniTicker@arr"];
    for (const s of symbols) { const low=s.toLowerCase(); streams.push(`${low}@aggTrade`,`${low}@bookTicker`,`${low}@kline_1m`); }
    return streams;
  }
  async function prepareUniverse() {
    setStatus("تحميل قائمة أزواج Spot وحجم التداول…","تهيئة");
    const [info,tickers]=await Promise.all([get("/api/v3/exchangeInfo"),get("/api/v3/ticker/24hr")]);
    const tmap=new Map(tickers.map(t=>[t.symbol,t]));
    const eligible=info.symbols.filter(s=>s.status==="TRADING"&&s.isSpotTradingAllowed&&s.quoteAsset==="USDT"&&!EXCLUDED_QUOTES.has(s.baseAsset)&&!MEME_BASE.has(s.baseAsset))
      .map(s=>({symbol:s.symbol,quoteVolume:Number((tmap.get(s.symbol)||{}).quoteVolume||0)}))
      .filter(s=>s.quoteVolume>=MIN_QUOTE_VOLUME).sort((a,b)=>b.quoteVolume-a.quoteVolume).slice(0,MAX_WATCH);
    if (!eligible.length) throw new Error("لم نجد أزواجًا تجتاز حد السيولة الحالي");
    state.symbols.clear();
    for (const item of eligible) state.symbols.set(item.symbol,{quoteVolume:item.quoteVolume,trades:[],volumes:[],highs:[],lastPrice:0,spreadPct:NaN});
    updateCounts();
    // Seed 1m baselines and prior highs. Failures for individual pairs do not stop the live feed.
    let i=0, active=0;
    await new Promise(resolve=>{
      const worker=async()=>{while(i<eligible.length){const item=eligible[i++];active++;try{
        const rows=await get(`/api/v3/klines?symbol=${item.symbol}&interval=1m&limit=25`);
        const x=state.symbols.get(item.symbol); if(x){const closed=rows.filter(k=>Number(k[6])<Date.now());x.volumes=closed.slice(-20).map(k=>Number(k[7]));x.highs=closed.slice(-20).map(k=>Number(k[2]));}
      }catch{}finally{active--;if(i>=eligible.length&&active===0)resolve();}}};
      for(let n=0;n<8;n++)worker();
    });
    return eligible.map(x=>x.symbol);
  }
  async function start() {
    if (state.running) return;
    state.running=true; state.reconnects=0; state.candidates.clear();
    if ($("liveStart")) $("liveStart").disabled=true;
    if ($("liveStop")) $("liveStop").disabled=false;
    try {
      const symbols=await prepareUniverse();
      state.streams=buildStreams(symbols);
      connect();
      setStatus(`تم تجهيز ${symbols.length} زوجًا. جارٍ فتح اتصال البيانات الحية…`,"اتصال جارٍ");
    } catch(e) { stop(); setStatus("تعذر بدء المحرك: "+e.message,"خطأ"); }
  }
  function connect() {
    if (!state.running) return;
    try { state.ws=new WebSocket(WS_BASE); }
    catch(e) { scheduleReconnect(); return; }
    state.ws.onopen=()=>{
      state.reconnects=0;
      // Subscribe in chunks to keep each control message compact.
      const chunks=[]; for(let i=0;i<state.streams.length;i+=80) chunks.push(state.streams.slice(i,i+80));
      chunks.forEach((params,index)=>setTimeout(()=>{if(state.ws&&state.ws.readyState===WebSocket.OPEN)state.ws.send(JSON.stringify({method:"SUBSCRIBE",params,id:index+1}));},index*250));
      setStatus(`متصل بـ Binance WebSocket — مراقبة ${state.symbols.size} زوجًا. اترك الصفحة مفتوحة.`,"متصل");
    };
    state.ws.onmessage=onMessage;
    state.ws.onerror=()=>setStatus("حدث خطأ في اتصال WebSocket؛ نحاول الاستعادة…","مشكلة اتصال");
    state.ws.onclose=()=>{if(state.running){setStatus("انقطع الاتصال؛ إعادة الاتصال تلقائيًا…","إعادة اتصال");scheduleReconnect();}else setStatus("تم إيقاف الاتصال","متوقف");};
  }
  function scheduleReconnect() {
    if (!state.running || state.reconnectTimer) return;
    const delay=Math.min(30_000,1_000*Math.pow(2,Math.min(state.reconnects++,5)));
    state.reconnectTimer=setTimeout(()=>{state.reconnectTimer=null;connect();},delay);
  }
  function stop() {
    state.running=false;
    if(state.reconnectTimer){clearTimeout(state.reconnectTimer);state.reconnectTimer=null;}
    if(state.ws){const ws=state.ws;state.ws=null;try{ws.onclose=null;ws.close();}catch{}}
    if ($("liveStart")) $("liveStart").disabled=false;
    if ($("liveStop")) $("liveStop").disabled=true;
    setStatus("تم إيقاف محرك البيانات الحية.","متوقف");
  }
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && state.running) setStatus("Safari في الخلفية؛ قد تتوقف تحديثات البيانات. أعد فتح الصفحة لمتابعة المراقبة.","في الخلفية");
  });
  if ($("liveStart")) $("liveStart").addEventListener("click",start);
  if ($("liveStop")) $("liveStop").addEventListener("click",stop);
  window.addEventListener("beforeunload",stop);
  window.ZiyadEarlyExplosionEngine={start,stop,getState:()=>({running:state.running,monitored:state.symbols.size,candidates:state.candidates.size,lastMessage:state.lastMessage})};
})();
