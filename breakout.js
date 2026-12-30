/* مساعد البورصة: محرك الترشيحات القوي v3 (فلتر السوق + القوة النسبية) قواعد معلنة وقابلة للمراجعة: بوابات إلزامية + تقييم قوة من 100 + وقف وأهداف من ATR + اختبار تاريخي على بياناتك. لا يوجد ضمان ربح. هذه أداة مساعدة للقرار وليست توصية شراء أو بيع. */
(function () {
  "use strict";
  if (window.__breakoutLoaded) return;
  window.__breakoutLoaded = true;

  /* ===== الإعدادات: عدّل الأرقام من هنا فقط ===== */
  var CFG = {
    historySessions: 130 /* عدد الجلسات المحمّلة لكل سهم */,
    minSessions: 50 /* أقل عدد جلسات مكتملة للسهم؛ شرط إلزامي للترشيح */,
    minTurnover: 500000 /* أقل وسيط لقيمة التداول اليومية (جنيه) */,
    minScore: 60 /* أقل تقييم قوة من 100 */,
    maxRsi: 75 /* لا شراء فوق هذا RSI (تشبع) */,
    maxExtendAtr: 2.5 /* لا شراء لو الإغلاق أعلى من متوسط 20 بأكثر من 2.5 ATR */,
    breakoutNear: 0.04 /* الاختراق: الإغلاق في حدود 4% من أعلى 20 جلسة */,
    breakVolMult: 1.3 /* حجم يوم الاختراق >= 1.3 × متوسط 20 جلسة */,
    stopMinAtr: 1.2 /* أقل مسافة للوقف = 1.2 ATR */,
    stopMaxAtr: 2.5 /* أقصى مسافة للوقف = 2.5 ATR */,
    stopCapPct: 0.08 /* أقصى مسافة وقف 8% */,
    r1: 1.5 /* الهدف الأول = 1.5 × المخاطرة */,
    r2: 2.5 /* الهدف الثاني = 2.5 × المخاطرة */,
    t1CapPct: 0.1 /* سقف الهدف الأول +10% */,
    t2CapPct: 0.15 /* سقف الهدف الثاني +15% (حد الجلسة في البورصة 20%) */,
    maxNormal: 3,
    maxFast: 2,
    fastPriceMax: 5 /* سهم رخيص = أقل من 5 جنيه */,
    fastAtrMin: 0.06 /* أو تذبذب يومي (ATR) >= 6% */,
    btEntryDays: 3 /* الاختبار التاريخي: صلاحية الدخول 3 جلسات */,
    btHoldDays: 10 /* وأقصى مدة احتفاظ 10 جلسات */,
    regimeOn: 1 /* فلتر حالة السوق */,
    minBreadth50: 0.45 /* نسبة الأسهم فوق متوسط 50 لا تقل عن هذا */,
    minBreadth20: 0.4,
    useMktTrend: 1 /* مؤشر السوق المحسوب فوق متوسط 20 */,
    rsOn: 1 /* القوة النسبية */,
    minRs: 0.6 /* ترتيب عائد 60 جلسة بين الأسهم (0-1) */,
    rs20Min: 0.5,
    costPct: 0.004 /* عمولة ورسوم ذهاب وإياب تقديرية قابلة للضبط */,
    slippagePct: 0.002 /* انزلاق إجمالي ذهاب وإياب: 0.1% لكل جانب */,
    minTurnoverFast: 1000000 /* حد سيولة أعلى للأسهم الأقل من 5 جنيهات */,
  };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[c];
    });
  }
  function num(v, d) {
    var n = Number(v);
    if (v == null || v === "" || !isFinite(n)) return "غير متاح";
    return n.toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: d == null ? 2 : d,
    });
  }
  function pct(v) {
    var n = Number(v);
    if (!isFinite(n)) return "";
    return (n > 0 ? "+" : "") + num(n, 2) + "%";
  }

  /* ===== المؤشرات (سلاسل كاملة تُحسب مرة واحدة لكل سهم) ===== */
  function smaS(a, k) {
    var out = new Array(a.length),
      s = 0;
    for (var i = 0; i < a.length; i++) {
      s += a[i];
      if (i >= k) s -= a[i - k];
      out[i] = i >= k - 1 ? s / k : null;
    }
    return out;
  }
  function emaS(a, k) {
    var out = new Array(a.length),
      m = 2 / (k + 1),
      e = null;
    for (var i = 0; i < a.length; i++) {
      e = e == null ? a[i] : a[i] * m + e * (1 - m);
      out[i] = e;
    }
    return out;
  }
  function rsiS(c, k) {
    var out = new Array(c.length),
      ag = 0,
      al = 0;
    for (var i = 0; i < c.length; i++) {
      if (i === 0) {
        out[i] = null;
        continue;
      }
      var d = c[i] - c[i - 1],
        g = d > 0 ? d : 0,
        l = d < 0 ? -d : 0;
      if (i <= k) {
        ag += g / k;
        al += l / k;
        out[i] = i === k ? (al === 0 ? 100 : 100 - 100 / (1 + ag / al)) : null;
      } else {
        ag = (ag * (k - 1) + g) / k;
        al = (al * (k - 1) + l) / k;
        out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
      }
    }
    return out;
  }
  function atrS(h, l, c, k) {
    var out = new Array(c.length),
      tr = [],
      a = null;
    for (var i = 0; i < c.length; i++) {
      var t =
        i === 0
          ? h[i] - l[i]
          : Math.max(
              h[i] - l[i],
              Math.abs(h[i] - c[i - 1]),
              Math.abs(l[i] - c[i - 1])
            );
      tr.push(t);
      if (i === k - 1) {
        var s = 0;
        for (var j = 0; j < k; j++) s += tr[j];
        a = s / k;
      } else if (i >= k) a = (a * (k - 1) + t) / k;
      out[i] = i >= k - 1 ? a : null;
    }
    return out;
  }
  function maxR(a, from, to) {
    var m = -Infinity;
    for (var i = Math.max(0, from); i <= to; i++) if (a[i] > m) m = a[i];
    return m;
  }
  function minR(a, from, to) {
    var m = Infinity;
    for (var i = Math.max(0, from); i <= to; i++) if (a[i] < m) m = a[i];
    return m;
  }
  function avgR(a, from, to) {
    var s = 0,
      n = 0;
    for (var i = Math.max(0, from); i <= to; i++) {
      s += a[i];
      n++;
    }
    return n ? s / n : 0;
  }
  function median(a) {
    var b = a.slice().sort(function (x, y) {
      return x - y;
    });
    var m = b.length >> 1;
    return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : 0;
  }

  /* تجهيز سهم: rows مرتبة تصاعديًا بالتاريخ */
  function prep(rows) {
    var c = [],
      h = [],
      l = [],
      v = [],
      d = [];
    rows.forEach(function (r) {
      var cl = Number(r.close);
      var hi = Number(r.high) > 0 ? Number(r.high) : cl;
      var lo = Number(r.low) > 0 ? Number(r.low) : cl;
      if (hi < cl) hi = cl;
      if (lo > cl) lo = cl;
      c.push(cl);
      h.push(hi);
      l.push(lo);
      v.push(Number(r.volume) || 0);
      d.push(String(r.trade_date));
    });
    var e12 = emaS(c, 12),
      e26 = emaS(c, 26),
      macd = [],
      i;
    for (i = 0; i < c.length; i++) macd.push(e12[i] - e26[i]);
    var sig = emaS(macd, 9),
      hist = [];
    for (i = 0; i < c.length; i++) hist.push(macd[i] - sig[i]);
    var obv = [0];
    for (i = 1; i < c.length; i++)
      obv.push(
        obv[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0)
      );
    var to = [];
    for (i = 0; i < c.length; i++) to.push(c[i] * v[i]);
    return {
      n: c.length,
      c: c,
      h: h,
      l: l,
      v: v,
      d: d,
      to: to,
      obv: obv,
      hist: hist,
      s20: smaS(c, 20),
      s50: smaS(c, 50),
      rsi: rsiS(c, 14),
      atr: atrS(h, l, c, 14),
    };
  }

  /* ===== سياق السوق: اتساع السوق + مؤشر محسوب + القوة النسبية ===== */
  function buildCtx(sets) {
    var byD = {};
    sets.forEach(function (S) {
      for (var i = 0; i < S.n; i++) {
        var d = S.d[i];
        var o =
          byD[d] ||
          (byD[d] = { n: 0, a20: 0, a50: 0, r: 0, rn: 0, r60: [], r20: [] });
        if (S.s20[i] != null) {
          o.n++;
          if (S.c[i] > S.s20[i]) o.a20++;
        }
        if (S.s50[i] != null && S.c[i] > S.s50[i]) o.a50++;
        if (S.s50[i] != null) o.n50 = (o.n50 || 0) + 1;
        if (i > 0 && S.c[i - 1] > 0) {
          var rr = S.c[i] / S.c[i - 1] - 1;
          if (Math.abs(rr) < 0.25) {
            o.r += rr;
            o.rn++;
          }
        }
        if (i >= 60) o.r60.push(S.c[i] / S.c[i - 60] - 1);
        if (i >= 20) o.r20.push(S.c[i] / S.c[i - 20] - 1);
      }
    });
    var ds = Object.keys(byD).sort(),
      idx = [],
      lvl = 100,
      reg = {};
    ds.forEach(function (d) {
      var o = byD[d];
      lvl *= 1 + (o.rn ? o.r / o.rn : 0);
      idx.push(lvl);
      o.r60.sort(function (a, b) {
        return a - b;
      });
      o.r20.sort(function (a, b) {
        return a - b;
      });
    });
    var m20 = smaS(idx, 20),
      m50 = smaS(idx, 50);
    ds.forEach(function (d, q) {
      var o = byD[d];
      reg[d] = {
        b20: o.n ? o.a20 / o.n : 0.5,
        b50: o.n50 ? o.a50 / o.n50 : 0.5,
        up20: m20[q] != null ? idx[q] > m20[q] : true,
        up50: m50[q] != null ? idx[q] > m50[q] : true,
        r60: o.r60,
        r20: o.r20,
        n: o.n,
      };
    });
    return reg;
  }
  function rankIn(arr, v) {
    if (!arr || !arr.length) return 0.5;
    var lo = 0,
      hi = arr.length;
    while (lo < hi) {
      var m = (lo + hi) >> 1;
      if (arr[m] < v) lo = m + 1;
      else hi = m;
    }
    return lo / arr.length;
  }

  /* ===== التقييم عند الجلسة i: بوابات + قوة + خطة ===== */
  function evaluate(S, i, ctx) {
    var R = { ok: false, fails: [], reasons: [], parts: {} };
    if (
      i < CFG.minSessions - 1 ||
      S.s50[i] == null ||
      S.atr[i] == null ||
      S.rsi[i] == null
    ) {
      R.fails.push("بيانات غير كافية");
      return R;
    }
    var c = S.c[i],
      h = S.h[i],
      l = S.l[i],
      atr = S.atr[i],
      s20 = S.s20[i],
      s50 = S.s50[i],
      rsi = S.rsi[i];
    if (!(c > 0) || !(atr > 0)) {
      R.fails.push("بيانات غير صالحة");
      return R;
    }

    /* بوابة 1: السيولة */
    var turn = median(S.to.slice(Math.max(0, i - 19), i + 1));
    R.turnover = turn;
    if (turn < CFG.minTurnover) R.fails.push("سيولة ضعيفة");
    if (c < CFG.fastPriceMax && turn < CFG.minTurnoverFast) R.fails.push("سيولة غير كافية للأسهم الأقل من 5 جنيهات");

    /* بوابة 2: الاتجاه الصاعد */
    var slope50 = S.s50[i - 10] != null ? s50 / S.s50[i - 10] - 1 : 0;
    var slope20 = S.s20[i - 5] != null ? s20 / S.s20[i - 5] - 1 : 0;
    var trendOk = c > s50 && s20 >= s50 && slope50 > 0;
    if (!trendOk) R.fails.push("الاتجاه غير صاعد");

    /* بوابة السوق والقوة النسبية */
    var rg = ctx && ctx[S.d[i]];
    if (rg && CFG.regimeOn) {
      R.regime = rg;
      if (
        rg.b50 < CFG.minBreadth50 ||
        rg.b20 < CFG.minBreadth20 ||
        (CFG.useMktTrend && !rg.up20)
      )
        R.fails.push("السوق العام ضعيف");
    }
    if (rg && CFG.rsOn && i >= 60) {
      var rs60 = rankIn(rg.r60, c / S.c[i - 60] - 1);
      var rs20 = rankIn(rg.r20, c / S.c[i - 20] - 1);
      R.rs = rs60;
      if (rs60 < CFG.minRs || rs20 < CFG.rs20Min)
        R.fails.push("قوة نسبية ضعيفة");
    }

    /* بوابة 3: عدم المطاردة */
    if (rsi > CFG.maxRsi || c > s20 + CFG.maxExtendAtr * atr)
      R.fails.push("السهم مرتفع جدًا (تشبع)");

    /* نوع الفرصة */
    var level = maxR(S.h, i - 20, i - 1);
    var high60 = maxR(S.h, i - 59, i);
    var avgV20 = avgR(S.v, i - 20, i - 1);
    var volRatio = avgV20 > 0 ? S.v[i] / avgV20 : 0;
    var clv = h > l ? (c - l) / (h - l) : 0.5;
    var setup = null,
      entry = null,
      levelUsed = null;
    if (c >= level * (1 - CFG.breakoutNear) && c > s20) {
      setup = "اختراق";
      var brokeToday = c > level;
      if (brokeToday) {
        if (volRatio < CFG.breakVolMult) R.fails.push("اختراق بدون حجم كافٍ");
        entry = Math.max(h, level) * 1.002;
      } else {
        entry = level * 1.002;
      }
      levelUsed = level;
      R.brokeToday = brokeToday;
    } else if (
      c >= s20 - 0.5 * atr &&
      c <= s20 + 1.0 * atr &&
      rsi >= 38 &&
      rsi <= 58 &&
      clv >= 0.5
    ) {
      setup = "ارتداد";
      entry = h * 1.002;
      levelUsed = s20;
      if (S.v[i] > 1.3 * avgV20 && c < S.c[i - 1])
        R.fails.push("هبوط بحجم مرتفع");
    } else {
      R.fails.push("لا يوجد اختراق ولا ارتداد من متوسط 20");
    }
    R.setup = setup;
    if (!setup) return R;

    /* الخطة: وقف وأهداف من ATR والقاع القريب */
    var swing = minR(S.l, i - 4, i) - 0.1 * atr;
    var stop = Math.max(swing, entry - CFG.stopMaxAtr * atr);
    stop = Math.min(stop, entry - CFG.stopMinAtr * atr);
    stop = Math.max(stop, entry * (1 - CFG.stopCapPct));
    var risk = entry - stop;
    if (!(risk > 0)) {
      R.fails.push("خطة غير صالحة");
      return R;
    }
    var t1 = Math.min(entry + CFG.r1 * risk, entry * (1 + CFG.t1CapPct));
    var t2 = Math.min(entry + CFG.r2 * risk, entry * (1 + CFG.t2CapPct));
    if (t2 <= t1) t2 = t1 * 1.02;
    var rr1 = (t1 - entry) / risk,
      rr2 = (t2 - entry) / risk;
    if (rr1 < 1.2) R.fails.push("العائد أقل من المخاطرة المطلوبة");
    if (setup === "ارتداد" && high60 < entry + risk)
      R.fails.push("مقاومة قريبة فوق الدخول");
    if (entry / c - 1 > CFG.breakoutNear + 0.02)
      R.fails.push("الدخول بعيد عن السعر");

    /* التقييم من 100 */
    var P = { trend: 0, momentum: 0, volume: 0, structure: 0, risk: 0 };
    var why = [];
    if (c > s20) P.trend += 5;
    if (c > s50) P.trend += 5;
    if (s20 > s50) P.trend += 5;
    if (slope50 > 0) P.trend += 5;
    if (slope20 > 0) P.trend += 5;
    if (P.trend >= 20)
      why.push("اتجاه صاعد قوي: السعر فوق متوسطي 20 و50 والمتوسطان صاعدان");
    var hs = S.hist[i],
      hp = S.hist[i - 1];
    if (rsi >= 50 && rsi <= 70) P.momentum += 8;
    else if ((rsi >= 45 && rsi < 50) || (rsi > 70 && rsi <= CFG.maxRsi))
      P.momentum += 4;
    if (hs > 0) P.momentum += 6;
    if (hs > hp) P.momentum += 3;
    var roc20 = S.c[i - 20] > 0 ? c / S.c[i - 20] - 1 : 0;
    if (roc20 > 0) P.momentum += 3;
    if (P.momentum >= 14)
      why.push(
        "زخم إيجابي: RSI " +
          num(rsi, 0) +
          " و MACD " +
          (hs > hp ? "يتحسن" : "موجب")
      );
    if (volRatio >= 1.5) P.volume += 8;
    else if (volRatio >= 1.0) P.volume += 4;
    var up = 0,
      dn = 0,
      k;
    for (k = i - 9; k <= i; k++) {
      if (S.c[k] > S.c[k - 1]) up += S.v[k];
      else if (S.c[k] < S.c[k - 1]) dn += S.v[k];
    }
    var udr = dn > 0 ? up / dn : up > 0 ? 3 : 1;
    if (udr >= 1.3) P.volume += 6;
    else if (udr >= 1.0) P.volume += 3;
    if (S.obv[i] > S.obv[i - 10]) P.volume += 6;
    if (P.volume >= 10)
      why.push(
        (volRatio >= 1.0
          ? "حجم اليوم " + num(volRatio, 1) + "× متوسط 20 جلسة · "
          : "") +
          "حجم جلسات الصعود " +
          num(udr, 1) +
          "× حجم الهبوط (تجميع)"
      );
    if (clv >= 0.7) P.structure += 5;
    else if (clv >= 0.5) P.structure += 3;
    var rng10 = (maxR(S.h, i - 9, i) - minR(S.l, i - 9, i)) / c;
    if (rng10 <= 0.12) P.structure += 5;
    if (setup === "اختراق" ? c >= level * 0.97 : Math.abs(c - s20) <= 0.5 * atr)
      P.structure += 5;
    if (c >= high60 * 0.85) P.structure += 5;
    if (P.structure >= 10)
      why.push(
        setup === "اختراق"
          ? "قرب/اختراق أعلى 20 جلسة (" +
              num(level, 3) +
              ")" +
              (rng10 <= 0.12 ? " بعد ضغط سعري" : "")
          : "ارتداد من متوسط 20 داخل اتجاه صاعد"
      );
    var riskPct = (risk / entry) * 100;
    if (riskPct <= 4) P.risk += 8;
    else if (riskPct <= 6) P.risk += 5;
    else if (riskPct <= 8) P.risk += 2;
    if (setup === "اختراق" || high60 >= t1) P.risk += 7;
    else P.risk += 2;
    if (P.risk >= 10)
      why.push(
        "مخاطرة محدودة: وقف " +
          num(riskPct, 1) +
          "% وعائد/مخاطرة " +
          num(rr1, 1) +
          " ثم " +
          num(rr2, 1)
      );
    var score = P.trend + P.momentum + P.volume + P.structure + P.risk;
    if (score < CFG.minScore) R.fails.push("التقييم أقل من " + CFG.minScore);

    R.parts = P;
    R.score = score;
    R.reasons = why;
    R.ok = R.fails.length === 0;
    R.plan = {
      entry: entry,
      stop: stop,
      t1: t1,
      t2: t2,
      riskPct: riskPct,
      rr1: rr1,
      rr2: rr2,
      level: levelUsed,
    };
    R.stats = {
      close: c,
      rsi: rsi,
      atrPct: atr / c,
      volRatio: volRatio,
      clv: clv,
      s20: s20,
      s50: s50,
      high60: high60,
      udr: udr,
    };
    return R;
  }

  /* ===== اختبار تاريخي: نفس القواعد على كل الجلسات السابقة ===== */
  function backtest(sets, ctx) {
    var T = {
      signals: 0,
      filled: 0,
      stop: 0,
      t1: 0,
      t2: 0,
      timeout: 0,
      sumR: 0,
      wins: 0,
    };
    sets.forEach(function (S) {
      var i = CFG.minSessions - 1;
      while (i < S.n - 2) {
        var e = evaluate(S, i, ctx);
        if (!e.ok) {
          i++;
          continue;
        }
        T.signals++;
        var p = e.plan,
          j = -1;
        for (var q = i + 1; q <= Math.min(S.n - 1, i + CFG.btEntryDays); q++) {
          if (S.l[q] <= p.stop && S.h[q] < p.entry) break;
          if (S.h[q] >= p.entry) {
            j = q;
            break;
          }
        }
        if (j < 0) {
          i++;
          continue;
        }
        T.filled++;
        var risk = p.entry - p.stop,
          end = Math.min(S.n - 1, j + CFG.btHoldDays),
          res = null,
          k,
          r = 0,
          hit1 = -1;
        for (k = j; k <= end; k++) {
          if (hit1 < 0) {
            if (S.l[k] <= p.stop) {
              res = "stop";
              r = -1;
              break;
            }
            if (S.h[k] >= p.t1) {
              hit1 = k;
              if (S.h[k] >= p.t2 && k > j) {
                res = "t2";
                r =
                  (0.5 * (p.t1 - p.entry)) / risk +
                  (0.5 * (p.t2 - p.entry)) / risk;
                break;
              }
            }
          } else {
            if (S.l[k] <= p.entry) {
              res = "t1";
              r = (0.5 * (p.t1 - p.entry)) / risk;
              break;
            }
            if (S.h[k] >= p.t2) {
              res = "t2";
              r =
                (0.5 * (p.t1 - p.entry)) / risk +
                (0.5 * (p.t2 - p.entry)) / risk;
              break;
            }
          }
        }
        if (!res) {
          var cr = (S.c[end] - p.entry) / risk;
          if (hit1 >= 0) {
            res = "t1";
            r = (0.5 * (p.t1 - p.entry)) / risk + 0.5 * cr;
          } else {
            res = "timeout";
            r = cr;
          }
        }
        r -= (p.entry * (CFG.costPct + CFG.slippagePct)) / risk;
        T[res]++;
        T.sumR += r;
        if (r > 0) T.wins++;
        i = Math.max(i + 1, k > end ? end : k);
      }
    });
    T.avgR = T.filled ? T.sumR / T.filled : 0;
    T.winRate = T.filled ? (T.wins / T.filled) * 100 : 0;
    T.hit1Rate = T.filled ? ((T.t1 + T.t2) / T.filled) * 100 : 0;
    T.stopRate = T.filled ? (T.stop / T.filled) * 100 : 0;
    return T;
  }

  /* ===== حساب الترشيحات لكل الأسهم ===== */
  function compute(rows, stocks) {
    var activeSymbols = {};
    (stocks || []).forEach(function (s) { if (s && s.symbol) activeSymbols[s.symbol] = true; });
    var bySym = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.symbol) return;
      if (Object.keys(activeSymbols).length && !activeSymbols[r.symbol]) return;
      if (!(Number(r.close) > 0)) return;
      (bySym[r.symbol] = bySym[r.symbol] || []).push(r);
    });
    var syms = Object.keys(bySym),
      dates = {},
      latest = "";
    syms.forEach(function (s) {
      var seen = {};
      bySym[s] = bySym[s].filter(function (r) {
        var d = String(r.trade_date);
        if (seen[d]) return false;
        seen[d] = 1;
        return true;
      });
      bySym[s].sort(function (x, y) {
        return String(x.trade_date) < String(y.trade_date)
          ? -1
          : String(x.trade_date) > String(y.trade_date)
          ? 1
          : 0;
      });
      bySym[s].forEach(function (r) {
        dates[r.trade_date] = 1;
      });
      var d = String(bySym[s][bySym[s].length - 1].trade_date);
      if (d > latest) latest = d;
    });
    var names = {};
    (stocks || []).forEach(function (s) {
      names[s.symbol] = s.name;
    });

    var diag = {
      rows: (rows || []).length,
      symbols: syms.length,
      dates: Object.keys(dates).length,
      latest: latest,
      enoughSessions: 0,
      onLatest: 0,
      limitedHistory: 0,
    };
    var quality = {
      active: (stocks || []).length,
      eligible: 0,
      stale: 0,
      noData: 0,
      insufficient: 0,
      currentPriceCount: 0,
      currentCoverage: 0,
      historyCoverage: 0,
      coverage: 0,
      latest: latest,
    };
    (stocks || []).forEach(function (stock) {
      var a = bySym[stock.symbol] || [];
      if (!a.length) {
        quality.noData++;
        return;
      }
      var lastDate = String(a[a.length - 1].trade_date);
      if (lastDate !== latest) {
        quality.stale++;
        return;
      }
      if (lastDate !== latest) {
        quality.stale++;
        return;
      }
      quality.currentPriceCount++;
      if (a.length < CFG.minSessions) {
        quality.insufficient++;
        return;
      }
      quality.eligible++;
    });
    quality.currentCoverage = quality.active ? quality.currentPriceCount / quality.active * 100 : 0;
    quality.historyCoverage = quality.active ? quality.eligible / quality.active * 100 : 0;
    quality.coverage = quality.historyCoverage;

    var funnel = {
      analyzed: 0,
      trend: 0,
      notExtended: 0,
      setup: 0,
      liquid: 0,
      weakMarket: 0,
      weakRs: 0,
      ok: 0,
    };
    var normal = [],
      fast = [],
      candidates = [],
      limitedHistory = [],
      sets = [];

    var all = [];
    syms.forEach(function (sym) {
      var a = bySym[sym];
      if (a.length && String(a[a.length - 1].trade_date) === latest && a.length < CFG.minSessions) {
        var last = a[a.length - 1];
        var previous = a.length > 1 ? Number(a[a.length - 2].close) : null;
        var close = Number(last.close);
        limitedHistory.push({
          symbol: sym,
          name: names[sym] || sym,
          sessions: a.length,
          last_date: String(last.trade_date),
          close: close,
          change: previous > 0 ? (close / previous - 1) * 100 : null
        });
        diag.limitedHistory++;
      }
      if (a.length < CFG.minSessions) return;
      diag.enoughSessions++;
      var S = prep(a);
      S.sym = sym;
      sets.push(S);
      all.push(S);
    });
    var ctx = null;
    try {
      ctx = buildCtx(sets);
    } catch (e0) {
      ctx = null;
    }
    var rgNow = ctx && ctx[latest] ? ctx[latest] : null;
    all.forEach(function (S) {
      var sym = S.sym;
      if (S.d[S.n - 1] !== latest) return;
      diag.onLatest++;
      funnel.analyzed++;
      var i = S.n - 1,
        e = evaluate(S, i, ctx);
      var f = e.fails.join("|");
      if (f.indexOf("الاتجاه") < 0) funnel.trend++;
      if (f.indexOf("مرتفع جدًا") < 0 && f.indexOf("الاتجاه") < 0)
        funnel.notExtended++;
      if (e.setup) funnel.setup++;
      if (f.indexOf("السوق العام") >= 0) funnel.weakMarket++;
      if (f.indexOf("قوة نسبية") >= 0) funnel.weakRs++;
      if (e.setup && f.indexOf("سيولة") < 0) funnel.liquid++;
      var p = e.plan,
        st = e.stats;
      if (!p || !st || !e.setup || !Number.isFinite(Number(e.score))) return;
      var item = {
        symbol: sym,
        name: names[sym] || sym,
        setup: e.setup,
        score: e.score,
        parts: e.parts,
        reasons: e.reasons,
        close: st.close,
        change: S.n > 1 ? (st.close / S.c[i - 1] - 1) * 100 : null,
        entry: p.entry,
        stop: p.stop,
        target1: p.t1,
        target2: p.t2,
        risk_pct: p.riskPct,
        rr1: p.rr1,
        rr2: p.rr2,
        to_entry: (p.entry / st.close - 1) * 100,
        level: p.level,
        volume_ratio: st.volRatio,
        turnover: e.turnover,
        rsi: st.rsi,
        atr: st.atrPct,
        udr: st.udr,
        is_fast: st.close < CFG.fastPriceMax || st.atrPct >= CFG.fastAtrMin,
        sessions: S.n,
        rs: e.rs,
        fails: e.fails.slice(),
        qualified: e.ok,
      };
      var hardReject = [
        "بيانات غير كافية", "بيانات غير صالحة", "سيولة ضعيفة", "سيولة غير كافية للأسهم الأقل من 5 جنيهات", "الاتجاه غير صاعد",
        "السهم مرتفع جدًا (تشبع)", "لا يوجد اختراق ولا ارتداد من متوسط 20",
        "خطة غير صالحة", "العائد أقل من المخاطرة المطلوبة",
        "الدخول بعيد عن السعر", "اختراق بدون حجم كافٍ",
        "هبوط بحجم مرتفع", "مقاومة قريبة فوق الدخول"
      ];
      var unsafe = item.fails.some(function (reason) {
        return hardReject.indexOf(reason) >= 0;
      });
      if (!unsafe) candidates.push(item);
      if (!e.ok) return;
      funnel.ok++;
      (item.is_fast ? fast : normal).push(item);
    });
    function byScore(x, y) {
      return y.score - x.score || y.volume_ratio - x.volume_ratio;
    }
    normal.sort(byScore);
    fast.sort(byScore);
    candidates.sort(byScore);
    var bt = null;
    try {
      bt = backtest(sets, ctx);
    } catch (err) {
      bt = null;
    }
    limitedHistory.sort(function (a, b) {
      return a.symbol.localeCompare(b.symbol);
    });
    return {
      latest: latest,
      diag: diag,
      quality: quality,
      funnel: funnel,
      regime: rgNow,
      normal: normal.slice(0, CFG.maxNormal),
      fast: fast.slice(0, CFG.maxFast),
      leaders: candidates.slice(0, 3),
      limitedHistory: limitedHistory,
      backtest: bt,
    };
  }

  window.__breakoutCompute = compute;
  window.__buildCtx = buildCtx;
  window.__strongEval = function (rows) {
    /* لصفحة تحليل السهم: rows مرتبة تصاعديًا وفيها close/high/low/volume */
    var S = prep(
      rows.map(function (r) {
        return {
          close: r.close,
          high: r.high,
          low: r.low,
          volume: r.volume,
          trade_date: r.trade_date,
        };
      })
    );
    var e = evaluate(S, S.n - 1);
    e.cfg = CFG;
    return e;
  };

  /* ===== العرض ===== */
  function cardHtml(x, i) {
    var P = x.parts;
    var tag =
      (x.setup === "اختراق" ? "اختراق" : "ارتداد") +
      (x.is_fast ? " · سريعة" : "");
    return (
      '<article class="rc-card">' +
      '<div class="rc-bar"><span>' +
      esc(x.symbol) +
      "</span><b>" +
      esc(num(x.score, 0)) +
      "/100</b><span>" +
      esc(x.qualified ? "اجتاز الشروط" : "تحت المراقبة") +
      "</span></div>" +
      (x.fails && x.fails.length ? '<p class="rc-muted" style="padding:4px 10px;color:#8a4b16">ملاحظات: ' + esc(x.fails.join(" · ")) + '</p>' : '') +
      '<div class="rc-name"><span>' +
      esc(x.name) +
      "</span><small>اسم الشركة</small></div>" +
      '<div class="rc-row"><span class="rc-l">شراء فوق</span><strong>' +
      esc(num(x.entry, 3)) +
      '</strong><em class="up">' +
      esc(pct(x.to_entry)) +
      "</em></div>" +
      '<div class="rc-row"><span class="rc-l">المستهدف الأول</span><strong>' +
      esc(num(x.target1, 3)) +
      '</strong><em class="up">' +
      esc(pct((x.target1 / x.entry - 1) * 100)) +
      "</em></div>" +
      '<div class="rc-row"><span class="rc-l">المستهدف الثاني</span><strong>' +
      esc(num(x.target2, 3)) +
      '</strong><em class="up">' +
      esc(pct((x.target2 / x.entry - 1) * 100)) +
      "</em></div>" +
      '<div class="rc-row"><span class="rc-l">وقف خسارة</span><strong>' +
      esc(num(x.stop, 3)) +
      '</strong><em class="dn">-' +
      esc(num(x.risk_pct, 1)) +
      "%</em></div>" +
      '<details class="rc-details"><summary>لماذا؟ والمخاطر</summary>' +
      '<ul class="rc-reasons">' +
      x.reasons
        .map(function (t) {
          return "<li>" + esc(t) + "</li>";
        })
        .join("") +
      "</ul>" +
      '<p class="rc-muted">القوة: اتجاه ' +
      P.trend +
      "/25 · زخم " +
      P.momentum +
      "/20 · حجم " +
      P.volume +
      "/20 · شكل السعر " +
      P.structure +
      "/20 · مخاطرة " +
      P.risk +
      "/15</p>" +
      '<p class="rc-muted">الإغلاق ' +
      esc(num(x.close, 3)) +
      " (" +
      esc(pct(x.change)) +
      ") · RSI " +
      esc(num(x.rsi, 0)) +
      " · ATR " +
      esc(num(x.atr * 100, 1)) +
      "% · قيمة تداول (وسيط 20 جلسة) " +
      esc(num(x.turnover, 0)) +
      " جنيه</p>" +
      '<p class="rc-muted">عائد/مخاطرة: ' +
      esc(num(x.rr1, 1)) +
      " للهدف الأول و" +
      esc(num(x.rr2, 1)) +
      " للثاني.</p>" +
      '<ul class="rc-risks"><li>' +
      (x.setup === "اختراق"
        ? "الشراء مشروط بتخطي " +
          esc(num(x.entry, 3)) +
          " أثناء الجلسة. لو فتح السهم فوقه بفجوة كبيرة أو رجع تحته، لا تدخل."
        : "الشراء مشروط بتخطي أعلى سعر اليوم " +
          esc(num(x.entry, 3)) +
          ". لو لم يتخطه خلال 3 جلسات، تسقط الفرصة.") +
      "</li>" +
      "<li>لو أغلق السهم تحت الوقف اخرج بدون تردد. بعد الهدف الأول انقل الوقف لسعر الدخول.</li>" +
      "<li>أخبار السهم وحالة السوق العامة لا يراها المحرك. حجم الصفقة لا يزيد عن خسارة تتحملها.</li></ul>" +
      "</details></article>"
    );
  }

  async function loadRows(db, diag) {
    var rows = [],
      page = 1000,
      guard = 0,
      batchN = 4;
    try {
      var from = 0,
        done = false;
      while (!done && guard++ < 14) {
        var ps = [];
        for (var b = 0; b < batchN; b++) {
          (function (f) {
            ps.push(
              db
                .from("adjusted_prices")
                .select("symbol,trade_date,close,high,low,volume")
                .order("trade_date", { ascending: false })
                .order("symbol", { ascending: true })
                .range(f, f + page - 1)
            );
          })(from + b * page);
        }
        var rs = await Promise.all(ps);
        for (var k = 0; k < rs.length; k++) {
          if (rs[k].error) throw rs[k].error;
          var batch = rs[k].data || [];
          for (var i = 0; i < batch.length; i++) rows.push(batch[i]);
          if (batch.length < page) {
            done = true;
            break;
          }
        }
        from += batchN * page;
        var seen = {};
        for (var q = 0; q < rows.length; q++) seen[rows[q].trade_date] = 1;
        if (Object.keys(seen).length >= CFG.historySessions) break;
      }
      diag.push("صفوف أسعار معدلة محمّلة: " + rows.length);
    } catch (e) {
      diag.push("خطأ تحميل: " + (e && e.message ? e.message : e));
    }
    if (rows.length >= 30) return rows;
    try {
      var since = new Date(Date.now() - 200 * 86400000)
        .toISOString()
        .slice(0, 10);
      var r2 = await db
        .from("prices")
        .select("symbol,trade_date,close,high,low,volume")
        .gte("trade_date", since)
        .order("trade_date", { ascending: false })
        .limit(1000);
      if (r2.error) throw r2.error;
      if ((r2.data || []).length > rows.length) rows = r2.data;
    } catch (e2) {
      diag.push("خطأ نافذة: " + (e2 && e2.message ? e2.message : e2));
    }
    return rows;
  }

  var LAST = null;
  function renderPicks(picksEl, sortKey) {
    if (!LAST) return;
    var list = LAST.normal.concat(LAST.fast).slice();
    if (sortKey === "liquidity")
      list.sort(function (a, b) {
        return b.turnover - a.turnover;
      });
    else if (sortKey === "volume")
      list.sort(function (a, b) {
        return b.volume_ratio - a.volume_ratio;
      });
    else
      list.sort(function (a, b) {
        return b.score - a.score;
      });
    picksEl.innerHTML = list.map(cardHtml).join("");
  }
  function setCount(el, n) {
    if (!el) return;
    var t = el.textContent || "";
    if (/\(\s*[0-9٠-٩]+\s*\)\s*$/.test(t))
      el.textContent = t.replace(/\(\s*[0-9٠-٩]+\s*\)\s*$/, "(" + n + ")");
    else el.textContent = t + " (" + n + ")";
  }

  function noteHtml(res, notes) {
    var f = res.funnel,
      d = res.diag,
      b = res.backtest;
    var h =
      "<b>طريقة التحليل (قواعد معلنة):</b><br>" +
      "1) بوابات إلزامية: سيولة (وسيط تداول لا يقل عن " +
      num(CFG.minTurnover, 0) +
      " جنيه) · اتجاه صاعد (فوق متوسط 50 ومتوسط 20 فوق متوسط 50 والمتوسط صاعد) · غير مشبع (RSI لا يزيد عن " +
      CFG.maxRsi +
      " وليس بعيدًا عن متوسط 20).<br>" +
      "2) نوع الفرصة: اختراق أعلى 20 جلسة بحجم لا يقل عن " +
      CFG.breakVolMult +
      " ضعف المتوسط، أو ارتداد من متوسط 20 داخل اتجاه صاعد.<br>" +
      "3) تقييم القوة من 100 (اتجاه 25 · زخم 20 · حجم 20 · شكل السعر 20 · مخاطرة 15) والحد الأدنى " +
      CFG.minScore +
      ".<br>" +
      "4) الوقف من ATR وأقرب قاع (من " +
      CFG.stopMinAtr +
      " إلى " +
      CFG.stopMaxAtr +
      " ATR وبحد أقصى " +
      Math.round(CFG.stopCapPct * 100) +
      "%) · الهدفان " +
      CFG.r1 +
      " و" +
      CFG.r2 +
      " ضعف المخاطرة بسقف +" +
      Math.round(CFG.t1CapPct * 100) +
      "% و+" +
      Math.round(CFG.t2CapPct * 100) +
      "%.<br>" +
      "5) فلتر السوق: لا ترشيحات لو أقل من " +
      Math.round(CFG.minBreadth50 * 100) +
      "% من الأسهم فوق متوسط 50 أو أقل من " +
      Math.round(CFG.minBreadth20 * 100) +
      "% فوق متوسط 20 أو مؤشر السوق المحسوب تحت متوسط 20. وقوة نسبية: عائد 60 جلسة ضمن أقوى " +
      Math.round((1 - CFG.minRs) * 100) +
      "% من الأسهم وعائد 20 جلسة فوق الوسيط.<br>" +
      (res.regime
        ? "حالة السوق الآن: أسهم فوق متوسط 50 = " +
          Math.round(res.regime.b50 * 100) +
          "% · فوق متوسط 20 = " +
          Math.round(res.regime.b20 * 100) +
          "% · المؤشر المحسوب " +
          (res.regime.up20 ? "فوق" : "تحت") +
          " متوسط 20.<br>"
        : "") +
      "الفحص: " +
      esc(f.analyzed) +
      " سهم · اتجاه صاعد " +
      esc(f.trend) +
      " · غير مشبع " +
      esc(f.notExtended) +
      " · له فرصة " +
      esc(f.setup) +
      " · سيولة كافية " +
      esc(f.liquid) +
      " · رفضها فلتر السوق " +
      esc(f.weakMarket) +
      " · رفضتها القوة النسبية " +
      esc(f.weakRs) +
      " · اجتاز كل الشروط " +
      esc(f.ok) +
      ".";
    if (b && b.filled > 0) {
      h +=
        "<br><b>اختبار القواعد على تاريخ بياناتك (" +
        esc(d.dates) +
        " جلسة):</b> " +
        esc(b.signals) +
        " إشارة، تفعّل منها " +
        esc(b.filled) +
        " · وصل الهدف الأول " +
        esc(num(b.hit1Rate, 0)) +
        "% · ضرب الوقف " +
        esc(num(b.stopRate, 0)) +
        "% · متوسط النتيجة " +
        esc(num(b.avgR, 2)) +
        " مرة المخاطرة." +
        (b.filled < 30
          ? " <b>العينة صغيرة (أقل من 30 صفقة)، لا تعتمد على النسبة.</b>"
          : "") +
        '<br><span style="color:#6b7f70">النتائج صافية بعد تكلفة ذهاب وإياب ' + Math.round(CFG.costPct * 10000) + ' نقطة أساس وانزلاق إجمالي ' + Math.round(CFG.slippagePct * 10000) + ' نقطة أساس (قابلان للضبط). يُفترض لمس الوقف قبل الهدف عند اجتماعهما في الجلسة نفسها. الماضي لا يضمن المستقبل.</span>';
    } else {
      h +=
        '<br><span style="color:#6b7f70">الاختبار التاريخي: لا توجد إشارات كافية في البيانات المحمّلة.</span>';
    }
    h +=
      '<br><span style="color:#6b7f70">تشخيص: ' +
      esc(d.rows) +
      " صف سعر · " +
      esc(d.symbols) +
      " سهم · " +
      esc(d.dates) +
      " تاريخ · آخر جلسة " +
      esc(d.latest || "غير متاح") +
      " · جلسات كافية " +
      esc(d.enoughSessions) +
      (notes && notes.length ? " · " + esc(notes.join(" | ")) : "") +
      "</span>" +
      '<br><span style="color:#8a4b16">تنبيه: هذه ليست توصية شراء أو بيع ولا تضمن ربحًا. أي صفقة قد تخسر. الالتزام بالوقف أهم من اختيار السهم.</span>';
    return h;
  }

  async function apply() {
    var root = document.getElementById("aiResult");
    if (!root) return;
    var picksEl = root.querySelector("#rcPicks");
    if (!picksEl) return;
    var db = window.sb;
    if (!db) return;
    var notes = [],
      stocksRes = { data: [] };
    try {
      stocksRes = await db
        .from("stocks")
        .select("symbol,name")
        .eq("is_active", true)
        .limit(1000);
      if (stocksRes.error) notes.push("خطأ أسهم: " + stocksRes.error.message);
    } catch (e) {
      notes.push("خطأ أسهم: " + (e && e.message ? e.message : e));
    }

    var rows = await loadRows(db, notes);
    var res = compute(rows, stocksRes.data || []);
    var list = res.normal.concat(res.fast);

    var oldQuality = document.getElementById("boDataQuality");
    if (oldQuality && oldQuality.parentNode) oldQuality.parentNode.removeChild(oldQuality);
    var qualityBox = document.createElement("div");
    qualityBox.id = "boDataQuality";
    qualityBox.className = "rc-muted";
    qualityBox.style.cssText = "margin:8px 0;padding:10px 12px;border:1px solid #d9e3ec;border-radius:10px;background:#f7fafc;line-height:1.8";
    qualityBox.innerHTML =
      "<b>جلسة التحليل وجودة البيانات</b><br>" +
      "تاريخ الجلسة: " + esc(res.latest || "غير متاح") +
      " · سعر موجود في آخر جلسة: " + esc(num(res.quality.currentCoverage, 1)) + "%" +
      " (" + esc(res.quality.currentPriceCount) + " من " + esc(res.quality.active) + ")" +
      " · تاريخ مكتمل 50 جلسة: " + esc(num(res.quality.historyCoverage, 1)) + "%" +
      " (" + esc(res.quality.eligible) + " من " + esc(res.quality.active) + ")" +
      "<br>بيانات قديمة " + esc(res.quality.stale) +
      " · بلا أسعار " + esc(res.quality.noData) +
      " · تاريخ أقل من 50 جلسة " + esc(res.quality.insufficient) +
      "<br><span>كل سهم له سعر في آخر جلسة يدخل الفحص الأولي. الأسهم الأقل من 50 جلسة لا تدخل حساب المؤشرات الكاملة ولا الترشيحات.</span>";
    picksEl.parentNode.insertBefore(qualityBox, picksEl);
    var limitedBox = document.getElementById("boLimitedHistory");
    if (limitedBox && limitedBox.parentNode) limitedBox.parentNode.removeChild(limitedBox);
    if (res.limitedHistory && res.limitedHistory.length) {
      limitedBox = document.createElement("details");
      limitedBox.id = "boLimitedHistory";
      limitedBox.className = "rc-muted";
      limitedBox.style.cssText = "margin:8px 0;padding:10px 12px;border:1px solid #e4d8bd;border-radius:10px;background:#fffaf0;line-height:1.8";
      limitedBox.innerHTML =
        '<summary style="cursor:pointer;font-weight:bold">أسهم تم فحص بياناتها مبدئيًا لعدم اكتمال 50 جلسة (' + res.limitedHistory.length + ')</summary>' +
        '<p>هذه الأسهم ظهرت في الفحص الأولي، لكن لا يمكن حساب متوسط 50 أو اعتمادها للترشيح قبل استكمال 50 جلسة.</p>' +
        '<div style="overflow-x:auto"><table><thead><tr><th>السهم</th><th>عدد الجلسات</th><th>آخر تاريخ</th><th>الإغلاق</th></tr></thead><tbody>' +
        res.limitedHistory.map(function (x) {
          return '<tr><td>' + esc(x.name) + ' (' + esc(x.symbol) + ')</td><td>' + esc(x.sessions) + '</td><td>' + esc(x.last_date) + '</td><td>' + esc(num(x.close, 3)) + '</td></tr>';
        }).join("") +
        '</tbody></table></div>';
      picksEl.parentNode.insertBefore(limitedBox, picksEl);
    }
    var leaders = res.leaders || [];

    var oldLeaders = document.getElementById("boLeaders");
    if (oldLeaders && oldLeaders.parentNode) oldLeaders.parentNode.removeChild(oldLeaders);

    var oldNote = document.getElementById("boNote");
    if (oldNote && oldNote.parentNode) oldNote.parentNode.removeChild(oldNote);
    var h3 = picksEl.previousElementSibling;
    if (h3 && /أفكار|المرشح|الأسهم/.test(h3.textContent || ""))
      setCount(h3, list.length);

    var note = document.createElement("details");
    note.id = "boNote";
    note.className = "rc-muted";
    note.style.cssText =
      "background:#f4faf1;border:1px solid #d5e6c8;border-radius:10px;padding:8px 12px;margin:6px 0 10px;font-size:13px;color:#2b4a2f;line-height:1.8";
    note.innerHTML =
      '<summary style="cursor:pointer;font-weight:bold">طريقة التحليل ونتيجة الاختبار التاريخي (اضغط)</summary>' +
      noteHtml(res, notes);
    picksEl.parentNode.insertBefore(note, picksEl);

    var leadersBox = document.createElement("section");
    leadersBox.id = "boLeaders";
    leadersBox.style.cssText = "margin:12px 0;padding:10px;background:#fff;border:1px solid #d9e3ec;border-radius:10px";
    leadersBox.innerHTML =
      '<h3 style="margin:4px 0 8px">أقوى 3 مرشحين فنيًا (' + leaders.length + ')</h3>' +
      '<p class="rc-muted">ترتيب للمراقبة حسب القوة الفنية. أي سهم لم يجتز الشروط الكاملة يظل تحت المراقبة وليس توصية شراء.</p>' +
      (leaders.length ? '<div class="rc-grid">' + leaders.map(cardHtml).join("") + '</div>' :
        '<div class="rc-empty">لا توجد فرص فنية مكتملة تسمح بإعداد خطة آمنة حاليًا.</div>');
    picksEl.parentNode.insertBefore(leadersBox, picksEl);

    var statusEl = document.getElementById("aiStatus");
    // Keep the summary count aligned with the actual breakout engine result.
    window.__breakoutPicks = [];
    var summary = root.querySelector(".rc-summary summary");
    if (summary)
      summary.innerHTML = String(summary.innerHTML).replace(
        /المرشحة\s+[0-9٠-٩]+/,
        "المرشحة " + list.length
      );
    if (!list.length) {
      if (statusEl)
        statusEl.textContent =
          "اكتمل التحليل. آخر جلسة: " +
          (res.latest || "غير متاح") +
          " · مفيش أسهم اجتازت كل الشروط النهاردة. الأفضل الانتظار بدل الدخول بقوة.";
      picksEl.innerHTML =
        '<div class="rc-empty">لا توجد فرصة تجتاز شروط القوة والمخاطرة في آخر جلسة. راجع قسم أقوى 3 مرشحين للمراقبة فقط.' +
        (res.regime &&
        (res.regime.b50 < CFG.minBreadth50 ||
          res.regime.b20 < CFG.minBreadth20 ||
          !res.regime.up20)
          ? " السوق العام ضعيف الآن (أقل من " +
            Math.round(CFG.minBreadth50 * 100) +
            "% من الأسهم فوق متوسط 50) فالمحرك لا يرشح شراء. الانتظار قرار سليم."
          : " عدم الدخول قرار سليم.") +
        "</div>";
      return;
    }
    LAST = res;
    window.__breakoutPicks = list.map(function (x) {
      return {
        symbol: x.symbol,
        name: x.name,
        score: x.score,
        entry_high: x.entry,
        target1: x.target1,
        target2: x.target2,
        stop_loss: x.stop,
        volume_ratio: x.volume_ratio,
        turnover_ratio: x.turnover,
      };
    });
    renderPicks(picksEl, "score");

    if (statusEl)
      statusEl.textContent =
        "اكتمل التحليل. آخر جلسة: " +
        (res.latest || "غير متاح") +
        " · الأسهم المرشحة: " +
        list.length +
        " · " +
        res.normal.length +
        " عادية و" +
        res.fast.length +
        " سريعة الحركة.";

    var sortEl = document.getElementById("rcSort");
    if (sortEl && sortEl.parentNode) {
      var fresh = sortEl.cloneNode(true);
      sortEl.parentNode.replaceChild(fresh, sortEl);
      if (fresh.addEventListener)
        fresh.addEventListener("change", function () {
          renderPicks(picksEl, fresh.value);
        });
    }
  }

  var original = window.runAIAnalysis;
  if (typeof original === "function") {
    window.runAIAnalysis = async function () {
      var out = await original.apply(this, arguments);
      try {
        await apply();
      } catch (e) {
        console.warn("breakout:", e);
      }
      return out;
    };
  }
})();