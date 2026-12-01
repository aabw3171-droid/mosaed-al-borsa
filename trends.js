/* اتجاهات الأسهم المصرية - يعتمد على جدول prices وأسهم stocks */
(function () {
  const $ = id => document.getElementById(id);
  const fmt = n => Number(n).toLocaleString('en-US', {maximumFractionDigits: 3});
  const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;

  window.showTrends = async function () {
    const box = $('trendsResult');
    const btn = $('trendsBtn');
    if (!box) return;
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

      const since = new Date();
      since.setDate(since.getDate() - 180);
      const dateFrom = since.toISOString().slice(0, 10);
      const prices = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await window.sb.from('prices')
          .select('symbol,trade_date,close,volume')
          .gte('trade_date', dateFrom)
          .order('trade_date', { ascending: true })
          .order('symbol')
          .range(offset, offset + 999);
        if (error) throw error;
        prices.push(...(data || []));
        if (!data || data.length < 1000) break;
        if (prices.length >= 50000) break;
      }

      const grouped = {};
      prices.forEach(r => {
        const c = Number(r.close);
        if (!r.symbol || !r.trade_date || !Number.isFinite(c) || c <= 0) return;
        (grouped[r.symbol] ||= []).push({ date: r.trade_date, close: c, volume: Number(r.volume) || 0 });
      });

      const latestDate = prices.reduce((m, r) => r.trade_date > m ? r.trade_date : m, '');
      const excluded = ['EGX30','EGX70','EGX100','SHARIAH33'];
      const results = stocks.filter(s => !excluded.includes(String(s.symbol).toUpperCase())).map(s => {
        const a = (grouped[s.symbol] || []).sort((x,y) => x.date.localeCompare(y.date));
        if (a.length < 50) return null;
        const closes = a.map(x => x.close);
        const last = closes[closes.length - 1];
        const ma20 = avg(closes.slice(-20));
        const ma50 = avg(closes.slice(-50));
        const old20 = closes.length > 20 ? closes[closes.length - 21] : null;
        const momentum = old20 ? (last / old20 - 1) * 100 : null;
        const onLatest = a[a.length - 1].date === latestDate;
        let score = 0;
        if (last > ma20) score++;
        if (last > ma50) score++;
        if (ma20 > ma50) score++;
        if (momentum > 0) score++;
        const state = score >= 3 ? 'صاعد' : score <= 1 ? 'هابط' : 'عرضي / مختلط';
        return { ...s, last, date: a[a.length - 1].date, ma20, ma50, momentum, score, state, onLatest };
      }).filter(Boolean).sort((a,b) => b.score-a.score || (b.momentum||-999)-(a.momentum||-999));

      if (!results.length) throw new Error('البيانات التاريخية غير كافية لتحديد الاتجاهات.');
      const counts = { up: results.filter(x=>x.state==='صاعد').length, side: results.filter(x=>x.state==='عرضي / مختلط').length, down: results.filter(x=>x.state==='هابط').length };
      box.innerHTML = '';
      const summary = document.createElement('p');
      summary.textContent = 'أحدث تاريخ مسجل: ' + (latestDate || 'غير متاح') +
        ' | صاعد: ' + counts.up + ' | عرضي/مختلط: ' + counts.side + ' | هابط: ' + counts.down +
        ' | أسهم ببيانات كافية: ' + results.length;
      box.append(summary);
      const note = document.createElement('p');
      note.style.cssText = 'font-size:12px;color:#657789;line-height:1.8';
      note.textContent = 'التصنيف مبني على الإغلاق مقارنة بمتوسطي 20 و50 جلسة وزخم 20 جلسة. هذه قراءة فنية وصفية وليست توصية شراء أو بيع. راجع تاريخ كل سهم؛ قد تكون بعض الأسعار أقدم من أحدث تاريخ عام.';
      box.append(note);
      const table = document.createElement('table');
      table.style.cssText = 'width:100%;border-collapse:collapse;font-size:13px;min-width:620px';
      const head = document.createElement('tr');
      ['السهم','الاتجاه','آخر إغلاق','متوسط 20','متوسط 50','زخم 20 جلسة','التاريخ'].forEach(v=>{
        const th=document.createElement('th'); th.textContent=v; th.style.cssText='padding:9px;border-bottom:2px solid #dce4eb;text-align:right'; head.append(th);
      });
      table.append(head);
      results.forEach(r=>{
        const tr=document.createElement('tr');
        [r.symbol+' - '+(r.name||''),r.state,fmt(r.last),fmt(r.ma20),fmt(r.ma50),(r.momentum>=0?'+':'')+fmt(r.momentum)+'%',r.date].forEach((v,i)=>{
          const td=document.createElement('td'); td.textContent=v; td.style.cssText='padding:9px;border-bottom:1px solid #e5ebf0;white-space:nowrap'; tr.append(td);
        });
        if (!r.onLatest) tr.style.opacity='.65';
        table.append(tr);
      });
      const wrap=document.createElement('div'); wrap.style.cssText='overflow-x:auto'; wrap.append(table); box.append(wrap);
    } catch (err) {
      box.textContent = 'تعذر عرض الاتجاهات: ' + (err.message || 'خطأ غير معروف');
    } finally {
      btn.disabled = false;
      btn.textContent = 'عرض الاتجاهات';
    }
  };
})();