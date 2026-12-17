/* اتجاهات الأسهم المصرية - عرض مقسم حسب الاتجاه */
(function () {
  const $ = id => document.getElementById(id);
  const fmt = n => Number(n).toLocaleString('en-US', {maximumFractionDigits: 3});
  const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  let cachedResults = null;
  let cachedMeta = null;

  function render(filter) {
    const box = $('trendsResult');
    if (!cachedResults) return;
    box.innerHTML = '';
    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin:12px 0';
    const filters = [
      ['all','كل الأسهم ('+cachedResults.length+')'],
      ['صاعد','🟢 صاعد ('+cachedMeta.up+')'],
      ['عرضي / مختلط','🟡 عرضي ('+cachedMeta.side+')'],
      ['هابط','🔴 هابط ('+cachedMeta.down+')']
    ];
    filters.forEach(([key,label]) => {
      const b=document.createElement('button');
      b.type='button'; b.textContent=label;
      b.style.cssText='padding:9px 13px;border-radius:20px;border:1px solid #cbd5df;background:'+(filter===key?'#183b5b':'#f3f6f9')+';color:'+(filter===key?'white':'#183b5b')+';font-weight:600';
      b.onclick=()=>render(key);
      controls.append(b);
    });
    box.append(controls);
    const note=document.createElement('p');
    note.style.cssText='font-size:12px;color:#657789;line-height:1.8';
    note.textContent='آخر تاريخ عام مسجل: '+cachedMeta.latestDate+'. التصنيف فني وصفي وليس توصية شراء أو بيع. قد تختلف أحدث جلسة من سهم لآخر.';
    box.append(note);

    const selected = filter==='all' ? cachedResults : cachedResults.filter(r=>r.state===filter);
    if (!selected.length) {
      const empty=document.createElement('p'); empty.textContent='لا توجد أسهم في هذا التصنيف.'; box.append(empty); return;
    }
    const groups = filter==='all'
      ? [['صاعد','🟢 الأسهم الصاعدة'],['عرضي / مختلط','🟡 الأسهم العرضية / المختلطة'],['هابط','🔴 الأسهم الهابطة']]
      : [[filter, filter==='صاعد'?'🟢 الأسهم الصاعدة':filter==='هابط'?'🔴 الأسهم الهابطة':'🟡 الأسهم العرضية / المختلطة']];
    groups.forEach(([state,title])=>{
      const rows=selected.filter(r=>r.state===state);
      if(!rows.length)return;
      const palette = state==='صاعد'
        ? {main:'#167044',soft:'#eaf7ef',border:'#a8d9ba',name:'#126438'}
        : state==='هابط'
          ? {main:'#b42332',soft:'#fff0f0',border:'#efb5ba',name:'#a51d2b'}
          : {main:'#9a6700',soft:'#fff8df',border:'#ead28a',name:'#805600'};
      const section=document.createElement('section');
      section.style.cssText='margin:16px 0;padding:12px;border:2px solid '+palette.border+';border-radius:12px;background:'+palette.soft;
      const h=document.createElement('h3'); h.textContent=title+' — '+rows.length; h.style.cssText='margin:0 0 10px;font-size:17px;color:'+palette.main; section.append(h);
      rows.forEach(r=>{
        const item=document.createElement('div');
        item.style.cssText='padding:12px;margin:9px 0;background:white;border:1px solid '+palette.border+';border-right:5px solid '+palette.main+';border-radius:10px;line-height:1.8';
        const name=document.createElement('div'); name.style.cssText='font-weight:800;font-size:16px;color:'+palette.name+';background:'+palette.soft+';padding:7px 10px;border-radius:7px'; name.textContent=r.symbol+' — '+(r.name||''); item.append(name);
        const details=document.createElement('div');
        details.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 12px;font-size:13px;color:#34495e;margin-top:6px';
        [['آخر إغلاق',fmt(r.last)],['متوسط 20',fmt(r.ma20)],['متوسط 50',fmt(r.ma50)],['زخم 20 جلسة',(r.momentum>=0?'+':'')+fmt(r.momentum)+'%'],['تاريخ السهم',r.date],['الدرجة الفنية',r.score+'/4']].forEach(([k,v])=>{
          const d=document.createElement('div'); d.textContent=k+': '+v; details.append(d);
        });
        item.append(details);
        if(!r.onLatest){const old=document.createElement('div');old.textContent='تنبيه: بيانات هذا السهم ليست من أحدث تاريخ عام';old.style.cssText='font-size:11px;color:#9a6412;margin-top:5px';item.append(old)}
        section.append(item);
      });
      box.append(section);
    });
  }

  window.showTrends = async function () {
    const box = $('trendsResult');
    const btn = $('trendsBtn');
    if (!box) return;
    if (cachedResults) { render('all'); return; }
    btn.disabled = true;
    btn.textContent = 'جاري التحليل...';
    box.textContent = 'جاري تحميل الأسهم والأسعار التاريخية...';
    box.classList.remove('hidden');
    try {
      if (!window.sb) throw new Error('اتصال قاعدة البيانات غير جاهز. أعد تحميل الصفحة وسجل الدخول.');
      const { data: stocks, error: se } = await window.sb.from('stocks')
        .select('symbol,name').eq('is_active', true).order('symbol').limit(1000);
      if (se) throw se;
      if (!stocks || !stocks.length) throw new Error('لم يتم العثور على أسهم نشطة.');
      const since = new Date(); since.setDate(since.getDate() - 180);
      const dateFrom = since.toISOString().slice(0, 10);
      const prices = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await window.sb.from("adjusted_prices")
          .select('symbol,trade_date,close,volume').gte('trade_date', dateFrom)
          .order('trade_date', { ascending: true }).order('symbol').range(offset, offset + 999);
        if (error) throw error;
        prices.push(...(data || []));
        if (!data || data.length < 1000 || prices.length >= 50000) break;
      }
      const grouped = {};
      prices.forEach(r => {
        const c=Number(r.close);
        if(!r.symbol||!r.trade_date||!Number.isFinite(c)||c<=0)return;
        (grouped[r.symbol] ||= []).push({date:r.trade_date,close:c,volume:Number(r.volume)||0});
      });
      const latestDate=prices.reduce((m,r)=>r.trade_date>m?r.trade_date:m,'');
      const excluded=['EGX30','EGX70','EGX100','SHARIAH33'];
      const results=stocks.filter(s=>!excluded.includes(String(s.symbol).toUpperCase())).map(s=>{
        const a=(grouped[s.symbol]||[]).sort((x,y)=>x.date.localeCompare(y.date));
        if(a.length<50)return null;
        const closes=a.map(x=>x.close), last=closes[closes.length-1];
        const ma20=avg(closes.slice(-20)), ma50=avg(closes.slice(-50));
        const old20=closes.length>20?closes[closes.length-21]:null;
        const momentum=old20?(last/old20-1)*100:null;
        const onLatest=a[a.length-1].date===latestDate;
        let score=0;
        if(last>ma20)score++; if(last>ma50)score++; if(ma20>ma50)score++; if(momentum>0)score++;
        const state=score>=3?'صاعد':score<=1?'هابط':'عرضي / مختلط';
        return {...s,last,date:a[a.length-1].date,ma20,ma50,momentum,score,state,onLatest};
      }).filter(Boolean).sort((a,b)=>b.score-a.score||(b.momentum||-999)-(a.momentum||-999));
      if(!results.length)throw new Error('البيانات التاريخية غير كافية لتحديد الاتجاهات.');
      cachedResults=results;
      cachedMeta={latestDate,up:results.filter(x=>x.state==='صاعد').length,side:results.filter(x=>x.state==='عرضي / مختلط').length,down:results.filter(x=>x.state==='هابط').length};
      render('all');
    } catch(err) {
      box.textContent='تعذر عرض الاتجاهات: '+(err.message||'خطأ غير معروف');
    } finally {
      btn.disabled=false; btn.textContent='عرض الاتجاهات';
    }
  };
})();