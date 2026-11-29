JavaScript

/* محرك الاختراق بعد الضغط - نسخة مصححة */
(function () {
  'use strict';

  if (window.__breakoutLoaded) return;
  window.__breakoutLoaded = true;

  var CFG = {
    volMult: 2.0,
    volSessions: 5,
    squeezeSessions: 10,
    squeezeMax: 0.12,
    proxSessions: 20,
    proxMax: 0.03,
    techMin: 45,
    minTurnover: 500000,
    minSessions: 26,
    maxNormal: 8,
    maxFast: 4,
    fastPriceMax: 5,
    fastAtrMin: 0.07,
    historySessions: 45,
    stopCapPct: 0.08,
    r1: 1.5,
    r2: 2.5
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c];
    });
  }

  function num(v, d) {
    var n = Number(v);
    if (v == null || v === '' || !isFinite(n)) return 'غير متاح';
    return n.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: d == null ? 2 : d
    });
  }

  function pct(v) {
    var n = Number(v);
    if (!isFinite(n)) return '';
    return (n > 0 ? '+' : '') + num(n, 2) + '%';
  }

  function mean(a) {
    if (!a.length) return NaN;
    var s = 0;
    for (var i = 0; i < a.length; i++) s += a[i];
    return s / a.length;
  }

  function sma(a, k) {
    if (a.length < k) return null;
    return mean(a.slice(-k));
  }

  function rsi14(closes) {
    if (closes.length < 15) return null;

    var gains = 0, losses = 0;

    for (var i = closes.length - 14; i < closes.length; i++) {
      var d = closes[i] - closes[i - 1];
      if (d >= 0) gains += d;
      else losses -= d;
    }

    if (gains + losses === 0) return 50;

    var rs = losses === 0 ? 100 : gains / losses;
    return 100 - 100 / (1 + rs);
  }

  function techScore(closes, vols) {
    var c = closes[closes.length - 1];

    var s10 = sma(closes, 10);
    var s20 = sma(closes, 20);
    var s50 = sma(closes, 50);
    var r = rsi14(closes);

    var win20 = closes.slice(-20);
    var hi = Math.max.apply(null, win20);
    var lo = Math.min.apply(null, win20);

    var ret20 = closes.length > 20
      ? c / closes[closes.length - 21] - 1
      : null;

    var a5 = vols.length >= 5
      ? mean(vols.slice(-5))
      : null;

    var a20 = vols.length >= 20
      ? mean(vols.slice(-20))
      : null;

    var checks = [];

    if (s10 != null) checks.push(c > s10);
    if (s20 != null) checks.push(c > s20);
    if (s50 != null) checks.push(c > s50);

    if (s20 != null && s50 != null) {
      checks.push(s20 > s50);
    }

    if (r != null) checks.push(r >= 50);
    if (ret20 != null) checks.push(ret20 > 0);

    if (hi > lo) {
      checks.push(c >= lo + (hi - lo) * 0.5);
    }

    if (a5 != null && a20 != null) {
      checks.push(a5 >= a20 * 0.8);
    }

    if (!checks.length) return null;

    var passed = checks.filter(Boolean).length;
    return 100 * passed / checks.length;
  }

  function compute(rows, stocks) {
    var bySym = {};
    var latest = '';

    (rows || []).forEach(function (r) {
      if (!(Number(r.close) > 0)) return;

      if (!r.symbol || !r.trade_date) return;

      (bySym[r.symbol] = bySym[r.symbol] || []).push(r);

      /* تحديد أحدث تاريخ من جميع السجلات */
      if (r.trade_date > latest) {
        latest = r.trade_date;
      }
    });

    var names = {};

    (stocks || []).forEach(function (s) {
      names[s.symbol] = s.name;
    });

    var funnel = {
      analyzed: 0,
      volume: 0,
      turnover: 0,
      squeeze: 0,
      proximity: 0,
      tech: 0
    };

    var normal = [];
    var fast = [];

    Object.keys(bySym).forEach(function (sym) {
      var a = bySym[sym].slice().sort(function (x, y) {
        return x.trade_date < y.trade_date ? -1 :
          x.trade_date > y.trade_date ? 1 : 0;
      });

      if (a.length < CFG.minSessions) return;

      var last = a[a.length - 1];

      /* لا نقبل سهمًا بياناته لا تصل إلى أحدث جلسة */
      if (last.trade_date !== latest) return;

      funnel.analyzed++;

      var close = Number(last.close);
      var vol = Number(last.volume) || 0;

      if (!(close > 0) || !(vol > 0)) return;

      var prev = a.slice(0, -1);

      /* 1- حجم التداول مقارنة بالجلسات الخمس السابقة */
      if (prev.length < CFG.volSessions) return;

      var avg5 = mean(
        prev.slice(-CFG.volSessions).map(function (r) {
          return Number(r.volume) || 0;
        })
      );

      if (!(avg5 > 0) || vol < CFG.volMult * avg5) return;

      funnel.volume++;

      /* 2- قيمة التداول */
      if (vol * close < CFG.minTurnover) return;

      funnel.turnover++;

      /* 3- ضغط آخر 10 جلسات قبل جلسة اليوم */
      var sq = prev.slice(-CFG.squeezeSessions);

      if (sq.length < CFG.squeezeSessions) return;

      var sqHigh = Math.max.apply(null, sq.map(function (r) {
        return Number(r.high) || Number(r.close);
      }));

      var sqLow = Math.min.apply(null, sq.map(function (r) {
        return Number(r.low) || Number(r.close);
      }));

      var squeeze = (sqHigh - sqLow) / close;

      if (!(squeeze <= CFG.squeezeMax) || squeeze < 0) return;

      funnel.squeeze++;

      /* 4- أعلى 20 جلسة سابقة، دون جلسة اليوم */
      var w20 = prev.slice(-CFG.proxSessions);

      if (w20.length < CFG.proxSessions) return;

      var high20 = Math.max.apply(null, w20.map(function (r) {
        return Number(r.high) || Number(r.close);
      }));

      if (!(high20 > 0) || close < high20 * (1 - CFG.proxMax)) {
        return;
      }

      funnel.proximity++;

      /* 5- التقييم الفني */
      var closes = a.map(function (r) {
        return Number(r.close);
      });

      var vols = a.map(function (r) {
        return Number(r.volume) || 0;
      });

      var score = techScore(closes, vols);

      if (score == null || score < CFG.techMin) return;

      funnel.tech++;

      /* متوسط مدى الحركة اليومية لآخر 14 جلسة */
      var atr = mean(a.slice(-14).map(function (r) {
        var h = Number(r.high) || Number(r.close);
        var l = Number(r.low) || Number(r.close);
        return (h - l) / (Number(r.close) || 1);
      }));

      /* الدخول بعد اختراق قمة الجلسات العشرين السابقة */
      var entry = high20 * 1.002;

      /* وقف الخسارة: قاع الضغط مع حد أقصى للمخاطرة */
      var stop = Math.max(
        sqLow,
        entry * (1 - CFG.stopCapPct)
      );

      if (!(entry > stop)) {
        stop = entry * 0.95;
      }

      var risk = entry - stop;

      var item = {
        symbol: sym,
        name: names[sym] || sym,
        close: close,

        change: prev.length
          ? (close / Number(prev[prev.length - 1].close) - 1) * 100
          : null,

        volume: vol,
        avg5: avg5,
        volume_ratio: vol / avg5,
        turnover: vol * close,

        squeeze: squeeze,
        squeeze_low: sqLow,
        high20: high20,

        to_trigger: (entry / close - 1) * 100,

        entry: entry,
        stop: stop,
        target1: entry + CFG.r1 * risk,
        target2: entry + CFG.r2 * risk,

        risk_pct: risk / entry * 100,
        tech: score,
        atr: atr,

        is_fast: close < CFG.fastPriceMax ||
          atr >= CFG.fastAtrMin,

        sessions: a.length
      };

      (item.is_fast ? fast : normal).push(item);
    });

    normal.sort(function (x, y) {
      return y.volume_ratio - x.volume_ratio;
    });

    fast.sort(function (x, y) {
      return y.volume_ratio - x.volume_ratio;
    });

    return {
      latest: latest,
      funnel: funnel,
      normal: normal.slice(0, CFG.maxNormal),
      fast: fast.slice(0, CFG.maxFast)
    };
  }

  window.__breakoutCompute = compute;

  function cardHtml(x, i) {
    return '<article class="rc-card">' +
      '<div class="rc-bar"><span>' + esc(x.symbol) + '</span>' +
      '<b>' + (i + 1) + '</b>' +
      '<span>' + (x.is_fast ? 'سريعة' : 'قفزة') + '</span></div>' +

      '<div class="rc-name"><span>' + esc(x.name) +
      '</span><small>اسم الشركة</small></div>' +

      '<div class="rc-row"><span class="rc-l">شراء بعد اختراق</span>' +
      '<strong>' + esc(num(x.entry, 3)) + '</strong>' +
      '<em class="up">' + esc(pct(x.to_trigger)) + '</em></div>' +

      '<div class="rc-row"><span class="rc-l">المستهدف الأول</span>' +
      '<strong>' + esc(num(x.target1, 3)) + '</strong>' +
      '<em class="up">' +
      esc(pct((x.target1 / x.entry - 1) * 100)) +
      '</em></div>' +

      '<div class="rc-row"><span class="rc-l">المستهدف الثاني</span>' +
      '<strong>' + esc(num(x.target2, 3)) + '</strong>' +
      '<em class="up">' +
      esc(pct((x.target2 / x.entry - 1) * 100)) +
      '</em></div>' +

      '<div class="rc-row"><span class="rc-l">وقف خسارة</span>' +
      '<strong>' + esc(num(x.stop, 3)) + '</strong>' +
      '<em class="dn">-' + esc(num(x.risk_pct, 1)) +
      '%</em></div>' +

      '<details class="rc-details">' +
      '<summary>لماذا؟ والمخاطر</summary>' +

      '<p class="rc-muted">الإغلاق ' +
      esc(num(x.close, 3)) + ' (' + esc(pct(x.change)) +
      ') · حجم اليوم / متوسط 5 جلسات: ' +
      esc(num(x.volume_ratio, 2)) + ' مرة · مدى الضغط 10 جلسات: ' +
      esc(num(x.squeeze * 100, 1)) + '%</p>' +

      '<p class="rc-muted">أعلى 20 جلسة سابقة: ' +
      esc(num(x.high20, 3)) + ' · قاع الضغط: ' +
      esc(num(x.squeeze_low, 3)) + ' · قيمة التداول: ' +
      esc(num(x.turnover, 0)) + ' جنيه</p>' +

      '<p class="rc-muted">التقييم الفني التقريبي: ' +
      esc(num(x.tech, 0)) + '/100 · تذبذب يومي: ' +
      esc(num(x.atr * 100, 2)) + '% · عدد الجلسات: ' +
      esc(x.sessions) + '</p>' +

      '<p class="rc-muted">الشراء مشروط باختراق ' +
      esc(num(x.high20, 3)) +
      ' بحجم تداول. لو السهم فتح فوق المستوى وتراجع تحته، لا تدخل.</p>' +

      '</details></article>';
  }

  async function fetchRows(db) {
    var rows = [];
    var from = 0;
    var page = 1000;
    var guard = 0;
    var dates = {};

    while (guard++ < 25) {
      var res = await db.from('prices')
        .select('symbol,trade_date,close,high,low,volume')
        .order('trade_date', {ascending: false})
        .order('symbol', {ascending: true})
        .range(from, from + page - 1);

      if (res.error) throw res.error;

      var batch = res.data || [];

      for (var i = 0; i < batch.length; i++) {
        rows.push(batch[i]);
        dates[batch[i].trade_date] = 1;
      }

      if (batch.length < page) break;

      if (Object.keys(dates).length >= CFG.historySessions) break;

      from += page;
    }

    return rows;
  }

  var LAST = null;

  function renderPicks(picksEl, sortKey) {
    if (!LAST) return;

    var list = LAST.normal.concat(LAST.fast).slice();

    if (sortKey === 'liquidity') {
      list.sort(function (a, b) {
        return b.turnover - a.turnover;
      });
    } else if (sortKey === 'volume') {
      list.sort(function (a, b) {
        return b.volume_ratio - a.volume_ratio;
      });
    } else {
      list.sort(function (a, b) {
        return b.tech - a.tech;
      });
    }

    if (!list.length) {
      picksEl.innerHTML =
        '<div class="rc-empty">لا توجد أسهم استوفت شروط الاختراق في آخر جلسة. لم يتم إدراج أسهم غير مطابقة.</div>';
      return;
    }

    picksEl.innerHTML = list.map(cardHtml).join('');
  }

  function setCount(el, n) {
    if (!el) return;

    var t = el.textContent || '';

    if (/\(\s*[0-9٠-٩]+\s*\)\s*$/.test(t)) {
      el.textContent = t.replace(
        /\(\s*[0-9٠-٩]+\s*\)\s*$/,
        '(' + n + ')'
      );
    } else {
      el.textContent = t + ' (' + n + ')';
    }
  }

  async function apply() {
    var root = document.getElementById('aiResult');

    if (!root) return;

    /* لا نستبدل تقرير سهم واحد بقائمة السوق */
    var symbolInput = document.getElementById('aiSymbol');

    if (symbolInput && symbolInput.value.trim()) return;

    var picksEl = root.querySelector('#rcPicks');

    if (!picksEl) return;

    var db = window.sb;

    if (!db) return;

    var stocksRes = await db.from('stocks')
      .select('symbol,name')
      .eq('is_active', true);

    var rows = await fetchRows(db);

    var res = compute(
      rows,
      stocksRes.error ? [] : (stocksRes.data || [])
    );

    LAST = res;

    var list = res.normal.concat(res.fast);
    var f = res.funnel;

    var oldNote = document.getElementById('boNote');

    if (oldNote && oldNote.parentNode) {
      oldNote.parentNode.removeChild(oldNote);
    }

    var h3 = picksEl.previousElementSibling;

    if (h3 && /أفكار|المرشح|الأسهم/.test(h3.textContent || '')) {
      h3.textContent = 'أسهم اختراق بعد ضغط (' + list.length + ')';
    }

    var note = document.createElement('div');

    note.id = 'boNote';
    note.className = 'rc-muted';

    note.style.cssText =
      'background:#f4faf1;border:1px solid #d5e6c8;border-radius:10px;' +
      'padding:8px 12px;margin:6px 0 10px;font-size:13px;' +
      'color:#2b4a2f;line-height:1.8';

    note.innerHTML =
      'شروط القسم: حجم اليوم ≥ ' + CFG.volMult +
      '× متوسط آخر ' + CFG.volSessions +
      ' جلسات · ضغط ' + CFG.squeezeSessions +
      ' جلسات بمدى ≤ ' + Math.round(CFG.squeezeMax * 100) +
      '% · الإغلاق في حدود ' + Math.round(CFG.proxMax * 100) +
      '% من أعلى ' + CFG.proxSessions +
      ' جلسة سابقة · تقييم فني ≥ ' + CFG.techMin +
      '/100 · قيمة تداول ≥ ' + num(CFG.minTurnover, 0) +
      ' جنيه.<br>' +

      'الدخول بعد اختراق القمة السابقة، والوقف تحت قاع الضغط بحد أقصى ' +
      Math.round(CFG.stopCapPct * 100) + '%.<br>' +

      'آخر جلسة: ' + esc(res.latest || 'غير متاح') +
      '<br>الفحص: ' + esc(f.analyzed) +
      ' سهم · عدّوا الحجم ' + esc(f.volume) +
      ' · السيولة ' + esc(f.turnover) +
      ' · الضغط ' + esc(f.squeeze) +
      ' · القرب من القمة ' + esc(f.proximity) +
      ' · التقييم الفني ' + esc(f.tech) + '.';

    picksEl.parentNode.insertBefore(note, picksEl);

    renderPicks(
      picksEl,
      document.getElementById('rcSort')
        ? document.getElementById('rcSort').value
        : 'score'
    );

    var summary = root.querySelector('.rc-summary summary');

    if (summary) {
      summary.innerHTML = String(summary.innerHTML).replace(
        /المرشحة\s+[0-9٠-٩]+/,
        'المرشحة ' + list.length
      );
    }

    var statusEl = document.getElementById('aiStatus');

    if (statusEl) {
      statusEl.textContent =
        'اكتمل التحليل. آخر جلسة: ' +
        (res.latest || 'غير متاح') +
        ' · الأسهم المستوفية لشروط الاختراق: ' +
        list.length +
        ' · ' + res.normal.length +
        ' عادية و' + res.fast.length +
        ' سريعة الحركة.';
    }

    var sortEl = document.getElementById('rcSort');

    if (sortEl && sortEl.parentNode) {
      var fresh = sortEl.cloneNode(true);

      sortEl.parentNode.replaceChild(fresh, sortEl);

      fresh.addEventListener('change', function () {
        renderPicks(picksEl, fresh.value);
      });
    }
  }

  var original = window.runAIAnalysis;

  if (typeof original === 'function') {
    window.runAIAnalysis = async function () {
      var out = await original.apply(this, arguments);

      try {
        await apply();
      } catch (e) {
        console.warn('breakout:', e);
      }

      return out;
    };
  }

})();
