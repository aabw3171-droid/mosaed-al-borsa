
/* أدوات التحليل الفني - بيانات الأسعار الموحدة من EGX MCP عبر Supabase */

window.sma = (a, n) => a.map((_, i) =>
  i < n - 1
    ? null
    : a.slice(i - n + 1, i + 1)
        .reduce((x, y) => x + y, 0) / n
);

window.ema = (a, n) => {
  const k = 2 / (n + 1);
  const out = [];
  a.forEach((v, i) =>
    out.push(i ? v * k + out[i - 1] * (1 - k) : v)
  );
  return out;
};

window.rsi = (closes, n = 14) => {
  if (!Array.isArray(closes) || closes.length <= n) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }

  gains /= n;
  losses /= n;

  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gains = (gains * (n - 1) + Math.max(d, 0)) / n;
    losses = (losses * (n - 1) + Math.max(-d, 0)) / n;
  }

  if (losses === 0) return gains === 0 ? 50 : 100;
  return 100 - 100 / (1 + gains / losses);
};

window.macd = closes => {
  if (!Array.isArray(closes) || closes.length < 35) return null;

  const fast = window.ema(closes, 12);
  const slow = window.ema(closes, 26);
  const line = closes.map((_, i) => fast[i] - slow[i]);
  const signal = window.ema(line, 9);
  const i = closes.length - 1;

  return {
    m: line[i],
    signal: signal[i],
    h: line[i] - signal[i],
    hp: i > 0 ? line[i - 1] - signal[i - 1] : null
  };
};

window.chartSVG = (dates, close, s20, s50) => {
  if (!close || close.length < 2) {
    return '<p>لا توجد بيانات كافية للرسم</p>';
  }

  const W = 600, H = 220, P = 12;
  const all = close.concat(
    s20.filter(x => Number.isFinite(x)),
    s50.filter(x => Number.isFinite(x))
  );

  const mn = Math.min(...all);
  const mx = Math.max(...all);

  const X = i => P + i * (W - 2 * P) / (close.length - 1);
  const Y = v => H - P - (v - mn) / (mx - mn || 1) * (H - 2 * P);

  const path = a => {
    let s = '', on = false;
    a.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      s += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1) + ' ';
      on = true;
    });
    return s;
  };

  const line = (a, color, width) =>
    '<path d="' + path(a) + '" fill="none" stroke="' +
    color + '" stroke-width="' + width + '"/>';

  return '<svg viewBox="0 0 ' + W + ' ' + H +
    '" style="width:100%;background:#f8fafc;border-radius:10px">' +
    line(close, '#10243a', 2) +
    line(s20, '#e08a00', 1.5) +
    line(s50, '#3b6fd4', 1.5) +
    '</svg>' +
    '<p style="font-size:12px;color:#718092">السعر: أسود | متوسط 20: برتقالي | متوسط 50: أزرق (' +
    dates[0] + ' إلى ' + dates[dates.length - 1] + ')</p>';
};

/* قائمة المؤشرات */
window.EGX_INDICES = [
  { symbol: 'EGX30', name: 'EGX30', title: 'مؤشر EGX30', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=CASE30' },
  { symbol: 'SHARIAH33', name: 'SHARIAH33', title: 'مؤشر الشريعة 33', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=EGX_SHARIAH' },
  { symbol: 'EGX70EWI', name: 'EGX70EWI', title: 'مؤشر EGX70 EWI', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=EGX70_EWI' },
  { symbol: 'EGX100EWI', name: 'EGX100EWI', title: 'مؤشر EGX100 EWI', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=EGX100_EWI' },
  { symbol: 'EGX35LV', name: 'EGX35LV', title: 'مؤشر EGX35-LV', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=EGX35_LV' },
  { symbol: 'NILE_LIST', name: 'NILE_LIST', title: 'قائمة النيل (شركات سوق SMEs)', componentsUrl: 'https://beta.egx.com.eg/ar/market/segments', segmentList: true },
  { symbol: 'TAMAYUZ', name: 'TAMAYUZ', title: 'مؤشر تميز All-Share EWI', componentsUrl: 'https://beta.egx.com.eg/ar/market/indices/constituents?index=Tamayuz_All_Share_EWI' }
];


/* مكونات موثقة من مراجعة سبتمبر 2026 وقائمة النيل اعتبارًا من 1 ديسمبر 2026.
   قوائم المراجعة أدناه تعرض الإضافات فقط وليست ادعاءً بأنها كامل مكونات المؤشر. */
window.EGX_INDEX_COMPONENTS = {
  EGX30: {
    heading: 'المكونات الحالية — 31 سهمًا وفق قائمة 2026-10-13',
    complete: true,
    items: [
      ['COMI','البنك التجاري الدولي - مصر (CIB)'],
      ['TMGH','مجموعة طلعت مصطفى القابضة'],
      ['ETEL','المصرية للاتصالات'],
      ['FWRY','فوري لتكنولوجيا البنوك والمدفوعات الإلكترونية'],
      ['EFIH','إي فاينانس للاستثمارات المالية والرقمية'],
      ['EAST','الشرقية - إيسترن كومباني'],
      ['ABUK','أبوقير للأسمدة والصناعات الكيماوية'],
      ['HRHO','مجموعة إي إف جي القابضة'],
      ['ORAS','أوراسكوم كونستراكشون'],
      ['ADIB','مصرف أبوظبي الإسلامي - مصر'],
      ['CCAP','القلعة للاستثمارات المالية'],
      ['MFPC','مصر لإنتاج الأسمدة - موبكو'],
      ['EFID','إيديتا للصناعات الغذائية'],
      ['VLMR','فالمور القابضة للاستثمار'],
      ['ALCN','الإسكندرية لتداول الحاويات والبضائع'],
      ['PHDC','بالم هيلز للتعمير'],
      ['GBCO','جي بي كوربوريشن'],
      ['AMOC','الإسكندرية للزيوت المعدنية'],
      ['BTFH','بلتون القابضة'],
      ['EGAL','مصر للألومنيوم'],
      ['ORHD','أوراسكوم للتنمية مصر'],
      ['SKPC','سيدي كرير للبتروكيماويات - سيدبك'],
      ['ISPH','ابن سينا فارما'],
      ['HELI','مصر الجديدة للإسكان والتعمير'],
      ['CLHO','مستشفى كليوباترا'],
      ['MCQE','مصر للأسمنت - قنا'],
      ['JUFO','جهينة للصناعات الغذائية'],
      ['EMFD','إعمار مصر للتنمية'],
      ['RAYA','راية القابضة للاستثمارات المالية'],
      ['RMDA','العاشر من رمضان للصناعات الدوائية - راميدا'],
      ['VLMRA','فالمور القابضة للاستثمار بالجنيه']
    ]
  },
  EGX35LV: {
    heading: 'الأسهم المضافة في مراجعة سبتمبر 2026 (13 سهمًا)',
    complete: false,
    items: [
      ['CSAG','القناة للتوكيلات الملاحية'],['BTFH','بلتون القابضة'],
      ['GDWA','جدوى للتنمية الصناعية'],['COSG','القاهرة للزيوت والصابون'],
      ['IEEC','المشروعات الصناعية والهندسية'],['DSCW','دايس للملابس الجاهزة'],
      ['ATQA','مصر الوطنية للصلب - عتاقة'],['ZMID','زهراء المعادي للاستثمار والتعمير'],
      ['MTIE','إم إم جروب للصناعة والتجارة العالمية'],['ELEC','الكابلات الكهربائية المصرية'],
      ['SWDY','السويدي إليكتريك'],['KABO','النصر للملابس والمنسوجات - كابو'],
      ['ELKA','القاهرة للإسكان والتعمير']
    ]
  },
  SHARIAH33: {
    heading: 'مكونات EGX33 الشريعة المنشورة بعد مراجعة سبتمبر 2026 (34 ورقة مالية)',
    complete: true,
    items: [
      ['FAIT','بنك فيصل الإسلامي المصري - بالجنيه المصري'],
      ['FAITA','بنك فيصل الإسلامي المصري - بالدولار الأمريكي'],
      ['SAUD','بنك البركة مصر'],
      ['ADIB','مصرف أبوظبي الإسلامي - مصر'],
      ['ETEL','المصرية للاتصالات'],
      ['EFIH','إي فاينانس للاستثمارات المالية والرقمية'],
      ['RACC','راية لخدمات مراكز الاتصالات'],
      ['ORAS','أوراسكوم كونستراكشون'],
      ['ORHD','أوراسكوم للتنمية مصر'],
      ['TMGH','مجموعة طلعت مصطفى القابضة'],
      ['MASR','مدينة مصر للإسكان والتعمير'],
      ['PHDC','بالم هيلز للتعمير'],
      ['OCDI','السادس من أكتوبر للتنمية والاستثمار - سوديك'],
      ['ETRS','المصرية لخدمات النقل والتجارة - إيجيترانس'],
      ['ACGC','العربية لحليج الأقطان'],
      ['ORWE','النساجون الشرقيون للسجاد'],
      ['IFAP','الدولية للمحاصيل الزراعية'],
      ['ICFC','الدولية للأسمدة والكيماويات'],
      ['SKPC','سيدي كرير للبتروكيماويات - سيدبك'],
      ['ATQA','مصر الوطنية للصلب - عتاقة'],
      ['EGAL','مصر للألومنيوم'],
      ['ARCC','العربية للأسمنت'],
      ['LCSW','ليسيكو مصر'],
      ['MCQE','مصر للأسمنت - قنا'],
      ['AMOC','الإسكندرية للزيوت المعدنية'],
      ['MPCO','المنصورة للدواجن'],
      ['EFID','إيديتا للصناعات الغذائية'],
      ['JUFO','جهينة للصناعات الغذائية'],
      ['RMDA','العاشر من رمضان للصناعات الدوائية - راميدا'],
      ['ISPH','ابن سينا فارما'],
      ['CLHO','مستشفى كليوباترا'],
      ['GOUR','جورميه إيجيبت دوت كوم للأغذية'],
      ['EGAS','غاز مصر'],
      ['MTIE','إم إم جروب للصناعة والتجارة العالمية']
    ]
  },
  TAMAYUZ: {
    heading: 'المكونات المعلنة اعتبارًا من 1 ديسمبر 2026 (6 شركات)',
    complete: true,
    items: [
      ['ARAB','أراب للتنمية والاستثمار العقاري'],
      [null,'المجموعة المتكاملة للأعمال الهندسية'],
      ['UPMS','الاتحاد الصيدلي للخدمات الطبية والاستثمار'],
      ['IBCT','إنترناشيونال بيزنس كوربوريشن للتجارة والتوكيلات التجارية'],
      ['FNAR','الفنار للمقاولات العمومية والإنشاءات والتجارة والاستيراد'],
      [null,'ركاز القابضة للاستثمارات المالية']
    ]
  },
  NILE_LIST: {
    heading: 'قائمة النيل اعتبارًا من 1 ديسمبر 2026 (8 شركات)',
    complete: true,
    items: [
      [null,'بي آي جي للتجارة والاستثمار'],
      ['UPMS','الاتحاد الصيدلي للخدمات الطبية والاستثمار'],
      [null,'ركاز القابضة للاستثمارات المالية'],
      ['FNAR','الفنار للمقاولات العمومية والإنشاءات والتجارة والاستيراد'],
      ['VERT','فرتيكا للصناعة والتجارة'],
      ['UTOP','يوتوبيا للاستثمار العقاري والسياحي'],
      [null,'هيبكو للاستثمارات التجارية والتنمية العقارية'],
      [null,'إنترناشيونال بيزنيس كوربوريشن للتجارة والتوكيلات التجارية']
    ]
  }
};

window.showIndexComponents = function(symbol) {
  const box = document.getElementById('indexDetails');
  if (!box) return;
  const index = window.EGX_INDICES.find(x => x.symbol === symbol);
  if (!index) return;
  let section = document.getElementById('indexComponents');
  if (section) section.remove();
  section = document.createElement('section');
  section.id = 'indexComponents';
  section.style.cssText = 'margin:12px 0;padding:12px;border:1px solid #d7dee8;border-radius:10px';
  const title = document.createElement('h4');
  title.textContent = 'مكونات ' + index.title;
  section.append(title);
  if (index.segmentList) {
    const note = document.createElement('p');
    note.style.cssText = 'font-size:13px;line-height:1.9';
    note.textContent = 'قائمة النيل تصنيف لأسهم سوق الشركات الصغيرة والمتوسطة وليست مؤشرًا سعريًا مستقلًا؛ لذلك لا توجد لها قيمة إغلاق أو تحليل فني للمؤشر.';
    section.append(note);
  }
  const data = window.EGX_INDEX_COMPONENTS[symbol];
  if (data) {
    const note = document.createElement('p');
    note.style.cssText = 'font-size:12px;line-height:1.8;color:#667085';
    note.textContent = data.heading + (data.complete ? ' — قائمة الشركات المنشورة.' : ' — هذه الإضافات فقط وليست القائمة الكاملة للمؤشر.');
    section.append(note);
    const table = document.createElement('div');
    table.style.cssText = 'display:grid;gap:6px';
    data.items.forEach(([code,name],i) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px;border-radius:7px;background:rgba(120,140,160,.10)';
      const label = document.createElement('span');
      label.textContent = (i+1)+'. '+name+(code ? ' ('+code+')' : '');
      row.append(label);
      if (code) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'sec'; btn.textContent = 'تحليل السهم';
        btn.style.cssText = 'white-space:nowrap;padding:7px 10px';
        btn.onclick = () => {
          if (typeof window.showStock === 'function') window.showStock(code,name);
          else alert('صفحة تحليل السهم غير متاحة حاليًا.');
        };
        row.append(btn);
      } else {
        const unavailable = document.createElement('small');
        unavailable.textContent = 'لم يتم مطابقة الرمز في قاعدة الأسهم';
        row.append(unavailable);
      }
      table.append(row);
    });
    section.append(table);
  } else if (!index.segmentList) {
    const note = document.createElement('p');
    note.style.cssText = 'font-size:13px;line-height:1.8';
    note.textContent = 'قائمة مكونات هذا المؤشر غير مدمجة محليًا بعد. يمكنك فتح قائمة المكونات الحالية من الموقع الرسمي للبورصة المصرية من الرابط أدناه.';
    section.append(note);
  }
  if (index.componentsUrl) {
    const officialTitle = document.createElement('p');
    officialTitle.style.cssText = 'margin:14px 0 6px;font-weight:700';
    officialTitle.textContent = 'القائمة الرسمية الكاملة من البورصة المصرية';
    section.append(officialTitle);
    const frameWrap = document.createElement('div');
    frameWrap.style.cssText = 'width:100%;height:520px;overflow:auto;border:1px solid #d7dee8;border-radius:8px;background:#fff';
    const frame = document.createElement('iframe');
    frame.src = index.componentsUrl;
    frame.title = 'مكونات ' + index.title + ' من البورصة المصرية';
    frame.loading = 'lazy';
    frame.style.cssText = 'width:100%;height:100%;border:0';
    frameWrap.append(frame);
    section.append(frameWrap);
    const source = document.createElement('a');
    source.href = index.componentsUrl;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = 'فتح القائمة الرسمية في صفحة مستقلة';
    source.style.cssText = 'display:inline-block;margin-top:10px;padding:10px;border-radius:8px;background:#e8eef6;color:#17406b;text-decoration:none';
    section.append(source);
  }
  box.prepend(section);
};

/* فتح صفحة المؤشرات */
window.showIndicators = async function () {
  try {
    // استخدم دالة التنقل العامة صراحةً، مع بديل آمن إذا لم تُحمّل ui.js.
    if (typeof window.panel === 'function') {
      window.panel('indicatorsPanel');
    } else {
      const approved = document.getElementById('approvedView');
      const target = document.getElementById('indicatorsPanel');
      if (approved && target) {
        Array.from(approved.children).forEach(el => {
          el.classList.toggle('hidden', el.id !== 'indicatorsPanel');
        });
      } else {
        throw new Error('شاشة المؤشرات غير موجودة في الصفحة');
      }
    }

    const box = document.getElementById('indicatorsBox');
    if (!box) throw new Error('حاوية المؤشرات غير موجودة'); 

    box.innerHTML = '';

  const title = document.createElement('h3');
  title.textContent = 'اختر المؤشر المطلوب';
  box.append(title);

  const list = document.createElement('div');
  list.style.cssText =
    'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px';

  window.EGX_INDICES.forEach(index => {
    const b = document.createElement('button');
    b.className = 'sec';
    b.style.cssText = 'padding:18px;min-height:75px';
    b.textContent = index.title;
    b.onclick = () => window.showIndexDetails(index.symbol);
    list.append(b);
  });

  box.append(list);

  const details = document.createElement('div');
  details.id = 'indexDetails';
  details.style.marginTop = '18px';
  box.append(details);
  } catch (error) {
    console.error('Open indicators error:', error);
    const box = document.getElementById('indicatorsBox');
    if (box) {
      box.innerHTML = '';
      const message = document.createElement('p');
      message.style.cssText = 'padding:12px;background:#fff2f0;border-radius:8px;line-height:1.8';
      message.textContent = 'تعذر فتح المؤشرات: ' + (error.message || 'خطأ غير معروف');
      box.append(message);
    }
  }
};

/* تحليل مؤشر */
window.showIndexDetails = async function (symbol) {
  const box = document.getElementById('indexDetails');
  if (!box) return;

  const index = window.EGX_INDICES.find(x => x.symbol === symbol);

  if (index && index.segmentList) {
    box.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = index.title; box.append(h);
    const p = document.createElement('p'); p.textContent = 'قائمة النيل هي قائمة شركات ضمن سوق الشركات الصغيرة والمتوسطة، وليست مؤشرًا سعريًا مستقلًا. اضغط لعرض الشركات المدرجة.'; box.append(p);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'sec'; b.textContent = 'مكونات المؤشر بأسهمه'; b.onclick = () => window.showIndexComponents(symbol); box.append(b);
    return;
  }

  if (!index) {
    box.textContent = 'المؤشر غير معروف';
    return;
  }

  box.innerHTML = '<p>جاري تحميل بيانات ' + index.title + '...</p>';

  const result = await sb.from('index_prices')
    .select('trade_date,close,source')
    .eq('index_code', symbol)
    .order('trade_date', { ascending: false })
    .limit(120);

  if (result.error) {
    box.textContent = 'تعذر تحميل البيانات: ' + result.error.message;
    return;
  }

  const data = (result.data || []).slice().reverse();

  const valid = data
    .map(x => ({
      ...x,
      close: Number(x.close),
      low: Number(x.close),
      high: Number(x.close)
    }))
    .filter(x =>
      Number.isFinite(x.close) &&
      x.close > 0 &&
      x.trade_date
    );

  if (!valid.length) {
    box.innerHTML =
      '<h3>' + index.title + '</h3>' +
      '<p>لا توجد أسعار إغلاق صالحة لهذا المؤشر في قاعدة البيانات.</p>';
    return;
  }

  const last = valid[valid.length - 1];
  const prev = valid.length > 1 ? valid[valid.length - 2] : null;

  const close = last.close;
  const previous = prev ? prev.close : null;

  const change = previous > 0
    ? (close - previous) / previous * 100
    : null;

  const closes = valid.map(x => x.close);
  const dates = valid.map(x => x.trade_date);

  const s20 = window.sma(closes, 20);
  const s50 = window.sma(closes, 50);
  const rv = window.rsi(closes, 14);
  const mc = window.macd(closes);

  /* الدعم والمقاومة: تجاهل الصفر والقيم غير الصالحة */
  const recent = valid.slice(-20);

  const lows = recent
    .map(x => x.low)
    .filter(x => Number.isFinite(x) && x > 0);

  const highs = recent
    .map(x => x.high)
    .filter(x => Number.isFinite(x) && x > 0);

  const supportValues = lows.length
    ? lows
    : recent.map(x => x.close).filter(x => x > 0);

  const resistanceValues = highs.length
    ? highs
    : recent.map(x => x.close).filter(x => x > 0);

  const support = supportValues.length
    ? Math.min(...supportValues)
    : null;

  const resistance = resistanceValues.length
    ? Math.max(...resistanceValues)
    : null;

  const fmt = value =>
    Number.isFinite(value)
      ? value.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        })
      : 'غير متاح';

  /* الاتجاه */
  let trend = 'بيانات غير كافية لتحديد الاتجاه';

  if (closes.length >= 50) {
    const ma20 = s20[s20.length - 1];
    const ma50 = s50[s50.length - 1];

    if (close > ma20 && ma20 > ma50) trend = 'اتجاه صاعد';
    else if (close < ma20 && ma20 < ma50) trend = 'اتجاه هابط';
    else trend = 'اتجاه عرضي أو مختلط';
  } else if (closes.length >= 20) {
    trend = close > s20[s20.length - 1]
      ? 'السعر أعلى متوسط 20 جلسة'
      : 'السعر أسفل متوسط 20 جلسة';
  }

  let rsiText = 'غير متاح';

  if (rv !== null) {
    rsiText = rv >= 70
      ? 'تشبع شرائي'
      : rv <= 30
        ? 'تشبع بيعي'
        : 'منطقة محايدة';
  }

  /* التوصية لا تظهر قبل اكتمال البيانات */
  let recommendation = 'لا توجد توصية؛ البيانات غير كافية';
  let confidence = 'غير متاحة';
  let risk = 'مرتفع بسبب نقص البيانات';

  if (closes.length >= 50 && rv !== null && mc) {
    const ma20 = s20[s20.length - 1];
    const ma50 = s50[s50.length - 1];

    if (close > ma20 && ma20 > ma50 && mc.h > 0 && rv < 70) {
      recommendation = 'إشارة إيجابية مبدئية';
      confidence = 'متوسطة';
      risk = 'متوسط؛ يلزم تأكيد الاتجاه';
    } else if (close < ma20 && ma20 < ma50 && mc.h < 0) {
      recommendation = 'إشارة سلبية';
      confidence = 'متوسطة';
      risk = 'مرتفع';
    } else {
      recommendation = 'انتظار تأكيد الاتجاه';
      confidence = 'منخفضة';
      risk = 'متوسط إلى مرتفع';
    }
  }

  box.innerHTML = '';

  const h = document.createElement('h3');
  h.textContent = index.title;
  box.append(h);

  // زر مكونات المؤشر: يفتح صفحة المكونات لدى مصدر بيانات خارجي معروف.
  const componentBar = document.createElement('div');
  componentBar.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 16px';
  const componentsButton = document.createElement('button');
  componentsButton.type = 'button';
  componentsButton.className = 'sec';
  componentsButton.textContent = '📋 مكونات المؤشر بأسهمه';
  componentsButton.onclick = () => window.showIndexComponents(symbol);
  componentBar.append(componentsButton);
  box.append(componentBar);
  const info = document.createElement('div');
  info.className = 'kv';

  const items = [
    ['آخر إغلاق', fmt(close)],
    ['تاريخ السعر', last.trade_date],
    ['التغير', change === null ? 'غير متاح' : (change > 0 ? '+' : '') + fmt(change) + '%'],
    ['عدد الجلسات', valid.length],
    ['الاتجاه', trend],
    ['RSI 14', rv === null ? 'غير متاح' : fmt(rv)],
    ['حالة RSI', rsiText],
    ['MACD Histogram', mc ? fmt(mc.h) : 'غير متاح'],
    ['الدعم التقريبي', fmt(support)],
    ['المقاومة التقريبية', fmt(resistance)]
  ];

  items.forEach(([k, v]) => {
    const d = document.createElement('div');
    const small = document.createElement('small');
    small.textContent = k;

    const strong = document.createElement('strong');
    strong.textContent = v;

    d.append(small, strong);
    info.append(d);
  });

  box.append(info);

  const chart = document.createElement('div');
  chart.innerHTML = window.chartSVG(dates, closes, s20, s50);
  box.append(chart);

  const rec = document.createElement('div');
  rec.style.cssText =
    'padding:14px;margin-top:14px;border-radius:10px;background:#f2f5f8;line-height:2';

  const recTitle = document.createElement('h3');
  recTitle.textContent = 'التحليل والتوصية';
  rec.append(recTitle);

  [
    ['التقييم', recommendation],
    ['درجة الثقة', confidence],
    ['مستوى المخاطر', risk]
  ].forEach(([k, v]) => {
    const p = document.createElement('p');
    p.textContent = k + ': ' + v;
    rec.append(p);
  });

  const note = document.createElement('p');
  note.style.fontSize = '12px';
  note.textContent =
    'المصدر: EGX MCP عبر Supabase (بيانات إغلاق يومية متأخرة). المؤشرات الفنية محسوبة من الإغلاقات المسجلة. لا تتوفر بيانات أعلى/أدنى مستقلة للمؤشر، لذلك الدعم والمقاومة تقريبيان من الإغلاقات فقط. لا تظهر القيم غير المتاحة على أنها أرقام مؤكدة. التحليل آلي ولا يمثل توصية استثمارية مؤكدة.';
  rec.append(note);

  box.append(rec);
};
