import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function avg(a: number[]) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
}
function sma(a: number[], n: number) {
  return a.length >= n ? avg(a.slice(-n)) : null;
}
function rsi(a: number[], n = 14) {
  if (a.length <= n) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= n; i++) {
    const d = a[i] - a[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  let ag = gains / n, al = losses / n;
  for (let i = n + 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
  }
  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}
function round(v: number | null, d = 2) {
  return v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d));
}
function atr(highs: number[], lows: number[], closes: number[], period = 14) {
  if (closes.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    trs.push(Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    ));
  }
  let value = avg(trs.slice(0, period));
  if (value == null) return null;
  for (let i = period; i < trs.length; i++) value = (value * (period - 1) + trs[i]) / period;
  return value;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) {
      return json({ error: "يلزم تسجيل الدخول أولاً." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_ANON_KEY") || (() => {
      try {
        return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}").default || "";
      } catch {
        return "";
      }
    })();

    if (!url || !key) {
      return json({ error: "إعداد قاعدة البيانات غير مكتمل." }, 500);
    }

    const db = createClient(url, key, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await db.auth.getUser();
    if (userError || !userData.user) {
      return json({ error: "جلسة الدخول غير صالحة." }, 401);
    }

    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("status")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError || profile?.status !== "approved") {
      return json({ error: "الحساب غير معتمد لاستخدام التحليل." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const requested = String(body?.symbol || "").trim().toUpperCase();

    if (requested && !/^[A-Z0-9._-]{1,20}$/.test(requested)) {
      return json({ error: "رمز السهم غير صحيح." }, 400);
    }

    let stockQuery = db
      .from("stocks")
      .select("symbol,name,is_active")
      .eq("is_active", true);

    if (requested) stockQuery = stockQuery.eq("symbol", requested);

    const { data: stocks, error: stocksError } = await stockQuery.order("symbol");

    if (stocksError) return json({ error: "تعذر قراءة قائمة الأسهم." }, 400);
    if (!stocks?.length) {
      return json({
        error: requested ? "السهم غير موجود أو غير نشط." : "لا توجد أسهم نشطة.",
      }, 404);
    }

    const { data: health, error: healthError } = await db
      .from("market_data_health")
      .select("*")
      .maybeSingle();

    const todayIso = new Date().toISOString().slice(0, 10);
    const healthPriceDate = String(health?.latest_price_date || "").slice(0, 10);
    const healthIndexDate = String(health?.latest_common_index_date || "").slice(0, 10);
    const healthIndexCount = Number(health?.index_count ?? 0);
    const healthCoverage = health?.latest_price_coverage == null
      ? null
      : Number(health.latest_price_coverage);
    const healthAllowed = !healthError && !!health && health.recommendations_allowed === true;

    const sessionWarnings: string[] = [];
    const sessionCandidates = [healthPriceDate, healthIndexDate]
      .filter((d: string) => !!d && d <= todayIso)
      .sort();
    const sessionCandidate = sessionCandidates.length ? sessionCandidates[0] : "";

    const { data: lastRow, error: lastError } = await db
      .from("adjusted_prices")
      .select("trade_date")
      .lte("trade_date", sessionCandidate || todayIso)
      .order("trade_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastError) {
      return json({
        error: "تعذر قراءة الأسعار من قاعدة البيانات. تأكد إنك داخل بحسابك على الموقع.",
      }, 403);
    }
    if (!lastRow?.trade_date) {
      return json({ error: "لا توجد أسعار مسجلة في قاعدة البيانات." }, 422);
    }

    const latestSession = String(lastRow.trade_date).slice(0, 10);

    if (healthError || !health) {
      sessionWarnings.push(
        "تعذر قراءة حالة بيانات السوق" +
          (healthError?.message ? " (" + healthError.message + ")" : "") +
          "، والتحليل معمول على آخر جلسة أسعار متاحة: " + latestSession + ".",
      );
    } else {
      if (healthPriceDate && healthIndexDate && healthPriceDate !== healthIndexDate) {
        sessionWarnings.push(
          "آخر جلسة أسعار (" + healthPriceDate + ") مش مطابقة لآخر جلسة مؤشرات (" +
            healthIndexDate + ")، والتحليل معمول على " + latestSession + ".",
        );
      }
      if (healthIndexCount !== 3) {
        sessionWarnings.push("المؤشرات المتاحة " + healthIndexCount + " من 3.");
      }
    }

    if (sessionCandidate && latestSession < sessionCandidate) {
      sessionWarnings.push(
        "آخر تاريخ أسعار فعلي (" + latestSession +
          ") أقدم من التاريخ المرجعي المتاح (" + sessionCandidate +
          ")؛ تم اعتماد آخر جلسة أسعار موجودة فعليًا.",
      );
    }

    const sessionDaysOld = Math.round(
      (Date.parse(todayIso + "T00:00:00Z") -
        Date.parse(latestSession + "T00:00:00Z")) / 86400000,
    );

    if (sessionDaysOld > 3) {
      sessionWarnings.push(
        "آخر جلسة بقالها " + sessionDaysOld + " يوم، والبيانات محتاجة تحديث.",
      );
    }

    const newsCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: newsRows, error: newsError } = await db
      .from("market_news")
      .select("symbol,title,link,source,topic,published_at,sentiment,impact_score,is_material")
      .not("symbol", "is", null)
      .gte("published_at", newsCutoff)
      .order("published_at", { ascending: false })
      .limit(500);

    if (newsError) console.error("news enrichment read failed", newsError.message);

    const newsBySymbol = new Map<string, any[]>();
    for (const item of (newsRows || [])) {
      const key = String(item.symbol || "").toUpperCase();
      if (!key) continue;
      const arr = newsBySymbol.get(key) || [];
      if (arr.length < 10) arr.push(item);
      newsBySymbol.set(key, arr);
    }

    const results: any[] = [];
    const excluded: any[] = [];
    let stale = 0, noData = 0, insufficient = 0;
    let sessionPriceCount = 0;
    const batchSize = 8;

    for (let i = 0; i < stocks.length; i += batchSize) {
      const batch = stocks.slice(i, i + batchSize);

      const computed = await Promise.all(batch.map(async (stock: any) => {
        // قيد التاريخ قبل limit حتى لا تستهلك السجلات الأحدث من جلسة التحليل
        // أماكن السجلات الأقدم المطلوبة للتحليل الفني.
        const { data: rows, error } = await db
          .from("adjusted_prices")
          .select("trade_date,open,high,low,close,volume")
          .eq("symbol", stock.symbol)
          .lte("trade_date", latestSession)
          .order("trade_date", { ascending: false })
          .limit(300);

        if (error || !rows?.length) {
          return {
            kind: "none",
            symbol: stock.symbol,
            name: stock.name,
            last_date: null,
            sessions_count: 0,
            has_session_price: false,
          };
        }

        const ordered = rows
          .slice()
          .reverse()
          .filter((r: any) =>
            Number(r.close) > 0 &&
            String(r.trade_date).slice(0, 10) <= latestSession
          );

        const last = ordered[ordered.length - 1];

        if (!last) {
          return {
            kind: "none",
            symbol: stock.symbol,
            name: stock.name,
            last_date: null,
            sessions_count: 0,
            has_session_price: false,
          };
        }

        const lastDate = String(last.trade_date).slice(0, 10);
        const hasSessionPrice = lastDate === latestSession;

        if (!hasSessionPrice) {
          return {
            kind: "stale",
            symbol: stock.symbol,
            name: stock.name,
            last_date: lastDate,
            sessions_count: ordered.length,
            has_session_price: false,
          };
        }

        if (ordered.length < 260) {
          return {
            kind: "short",
            symbol: stock.symbol,
            name: stock.name,
            last_date: lastDate,
            sessions_count: ordered.length,
            has_session_price: true,
          };
        }

        const closes = ordered.map((r: any) => Number(r.close));
        const highs = ordered.map((r: any) => Number(r.high ?? r.close));
        const lows = ordered.map((r: any) => Number(r.low ?? r.close));
        const volumes = ordered.map((r: any) => Number(r.volume || 0));

        const n = closes.length, close = closes[n - 1], prev = closes[n - 2];
        const ma20 = sma(closes, 20), ma50 = sma(closes, 50), r = rsi(closes);
        const ma20Prev5 = sma(closes.slice(0, -5), 20);
        const ma50Prev10 = sma(closes.slice(0, -10), 50);
        const atr14 = atr(highs, lows, closes, 14);
        const avgVol = avg(volumes.slice(Math.max(0, n - 21), n - 1));
        const volRatio = avgVol && avgVol > 0 ? volumes[n - 1] / avgVol : null;
        const lastTurnover = close * volumes[n - 1];
        const priorTurnovers = closes
          .slice(Math.max(0, n - 21), n - 1)
          .map((v, j) => v * volumes[Math.max(0, n - 21) + j]);
        const avgTurnover = avg(priorTurnovers);
        const turnoverRatio = avgTurnover && avgTurnover > 0 ? lastTurnover / avgTurnover : null;

        const symbolNews = newsBySymbol.get(String(stock.symbol).toUpperCase()) || [];
        const latestNews = symbolNews[0] || null;
        const latestMaterialNews = symbolNews.find((item: any) =>
          item.is_material === true &&
          (item.sentiment === "positive" || item.sentiment === "negative")
        ) || null;
        const impact = Math.max(0, Math.min(100, Number(latestMaterialNews?.impact_score ?? 100)));
        const newsScore = latestMaterialNews
          ? (latestMaterialNews.sentiment === "positive" ? 1 : -1) * Math.max(1, Math.round(impact / 10))
          : 0;
        const liquidityScore = turnoverRatio === null ? 0
          : turnoverRatio >= 2 ? 15 : turnoverRatio >= 1.5 ? 12
          : turnoverRatio >= 1.2 ? 8 : turnoverRatio >= 1 ? 4 : 0;

        const support = Math.min(...lows.slice(-20));
        const resistance = Math.max(...highs.slice(-20, -1));
        const yearHigh = Math.max(...highs.slice(-252));
        const change = prev ? ((close - prev) / prev) * 100 : 0;
        const relativeStrength60 = n > 60 && closes[n - 61] > 0
          ? close / closes[n - 61] - 1 : null;
        const closeToYearHighPct = yearHigh > 0 ? ((yearHigh - close) / yearHigh) * 100 : null;
        const lowPriceLiquidityPass = close >= 5 || (avgTurnover !== null && avgTurnover >= 1000000);
        const trendPass = ma20 !== null && ma50 !== null && ma20Prev5 !== null &&
          close > ma50 && ma20 > ma50 && ma20 > ma20Prev5 && ma50 > ma50Prev10;
        const pullbackPass = trendPass && atr14 !== null &&
          lows[n - 1] <= ma20 + 0.35 * atr14 &&
          close >= ma20 && close <= ma20 + 0.75 * atr14 &&
          close > prev;
        const breakoutPass = trendPass && atr14 !== null &&
          closeToYearHighPct !== null && closeToYearHighPct <= 5 &&
          close > resistance && volRatio !== null && volRatio >= 1.2;

        const entry = close;
        const swingLow = Math.min(...lows.slice(-6));
        const atrStop = entry - 2.25 * (atr14 || 0);
        const stop = Math.min(atrStop, swingLow);
        const risk = entry - stop;
        const riskPct = entry > 0 ? risk / entry * 100 : null;
        const target1 = entry + 2 * risk;
        const target2 = null; // النصف المتبقي يدار بوقف متحرك 1.5 ATR أو كسر متوسط 20.
        const rr = risk > 0 ? (target1 - entry) / risk : null;
        const severeNegativeNews = latestMaterialNews?.sentiment === "negative" && impact >= 70;
        const technicalScore =
          (trendPass ? 30 : 0) +
          (pullbackPass ? 25 : 0) +
          (breakoutPass ? 20 : 0) +
          (volRatio !== null && volRatio >= 1.2 ? 10 : 0) +
          (r !== null && r >= 40 && r <= 68 ? 10 : 0) +
          (closeToYearHighPct !== null && closeToYearHighPct <= 10 ? 5 : 0);
        const finalScore = Math.max(0, Math.min(100, technicalScore * 0.85 + liquidityScore + newsScore));
        const entryType = pullbackPass ? "ارتداد متوسط 20" : breakoutPass ? "اختراق قرب قمة 52 أسبوع" : "مراقبة";
        const setupPass = pullbackPass || breakoutPass;
        const riskPass = risk > 0 && riskPct !== null && riskPct <= 8 && rr !== null && rr >= 2;
        const eligible = setupPass && riskPass && lowPriceLiquidityPass &&
          technicalScore >= 55 && !severeNegativeNews;

        const reasons: string[] = [];
        if (trendPass) reasons.push("اتجاه صاعد: السعر فوق متوسط 50 ومتوسط 20 أعلى متوسط 50 وكلاهما يتحسن.");
        if (pullbackPass) reasons.push("ارتداد مؤكد من متوسط 20 داخل اتجاه صاعد.");
        if (breakoutPass) reasons.push("اختراق مقاومة مع وجود السهم في حدود 5% من أعلى قمة خلال 52 أسبوعًا.");
        if (closeToYearHighPct !== null) reasons.push("البعد عن قمة 52 أسبوع: " + round(closeToYearHighPct, 2) + "%.");
        if (riskPct !== null) reasons.push("مخاطرة سعرية: " + round(riskPct, 2) + "%؛ العائد/المخاطرة للهدف الأول: " + round(rr, 2) + ".");
        if (!riskPass) reasons.push("مرفوض: يجب أن تكون المخاطرة ≤ 8% والعائد/المخاطرة المتوقع ≥ 2.");
        if (!lowPriceLiquidityPass) reasons.push("مرفوض: متوسط قيمة التداول لسهم أقل من 5 جنيهات دون مليون جنيه يوميًا.");
        if (latestNews) reasons.push("آخر خبر مرتبط: " + latestNews.title);
        if (latestMaterialNews) reasons.push("خبر جوهري " + (latestMaterialNews.sentiment === "positive" ? "إيجابي" : "سلبي") + ": " + latestMaterialNews.title);
        if (severeNegativeNews) reasons.push("تحذير: خبر سلبي جوهري يمنع الترشيح.");

        return {
          kind: "ok",
          has_session_price: true,
          symbol: stock.symbol,
          name: stock.name,
          close: round(close, 3),
          lastPrice: round(close, 3),
          change_percent: round(change),
          changePct: round(change),
          relative_strength_60: round(relativeStrength60 === null ? null : relativeStrength60 * 100, 2),
          rsi14: round(r),
          rsi: round(r),
          ma20: round(ma20, 3),
          ma50: round(ma50, 3),
          atr14: round(atr14, 4),
          volume_ratio: round(volRatio),
          turnover_egp: round(lastTurnover, 0),
          avg_turnover_20: round(avgTurnover, 0),
          turnover_ratio: round(turnoverRatio),
          close_to_year_high_pct: round(closeToYearHighPct, 2),
          year_high: round(yearHigh, 3),
          setup: entryType,
          trend_pass: trendPass,
          pullback_pass: pullbackPass,
          breakout_pass: breakoutPass,
          low_price_liquidity_pass: lowPriceLiquidityPass,
          liquidity_score: liquidityScore,
          news_score: newsScore,
          news_count: symbolNews.length,
          latest_news: latestNews ? {
            title: latestNews.title, source: latestNews.source,
            published_at: latestNews.published_at, link: latestNews.link,
            sentiment: latestNews.sentiment, is_material: latestNews.is_material,
          } : null,
          latest_material_news: latestMaterialNews ? {
            title: latestMaterialNews.title, source: latestMaterialNews.source,
            published_at: latestMaterialNews.published_at, link: latestMaterialNews.link,
            sentiment: latestMaterialNews.sentiment, impact_score: latestMaterialNews.impact_score,
          } : null,
          technical_score: technicalScore,
          score: round(finalScore, 1),
          support: round(support, 3),
          resistance: round(resistance, 3),
          breakout: breakoutPass,
          eligible,
          entry_low: round(entry, 3),
          entry_high: round(entry, 3),
          target1: round(target1, 3),
          target2: null,
          stop_loss: round(stop, 3),
          risk_pct: round(riskPct, 2),
          reward_risk: round(rr, 2),
          trailing_stop_atr: 1.5,
          trailing_exit_ma20: true,
          position_risk_pct: 1,
          max_open_positions: 5,
          sessions: ordered.length,
          reasons,
          why: reasons,
          recommendation: eligible ? "مرشح دخول" : "متابعة دون دخول",
        };
      }));

      for (const x of computed) {
        if (x.has_session_price) sessionPriceCount++;
        if (x.kind === "none") noData++;
        else if (x.kind === "stale") stale++;
        else if (x.kind === "short") insufficient++;

        if (x.kind !== "ok") {
          excluded.push({
            symbol: x.symbol,
            name: x.name,
            reason: x.kind === "none"
              ? "no_data"
              : x.kind === "stale"
              ? "stale"
              : "insufficient_history",
            last_date: x.last_date ?? null,
            sessions_count: x.sessions_count ?? 0,
            latest_session: latestSession,
          });
        } else {
          results.push(x);
        }
      }
    }

    // تغطية الأسعار هنا محسوبة على جلسة التحليل نفسها، لا من قيمة health القديمة.
    // في وضع تحليل سهم واحد تكون التغطية خاصة بالسهم المطلوب فقط.
    const actualCoverage = stocks.length ? sessionPriceCount / stocks.length : 0;
    const coveragePercent = round(actualCoverage * 100, 1);
    const coverageScope = requested
      ? "السهم المطلوب فقط"
      : "جميع الأسهم النشطة";

    if (actualCoverage < 0.89) {
      sessionWarnings.push(
        "تغطية الأسعار الفعلية في جلسة " + latestSession + " بلغت " +
          coveragePercent + "% (" + sessionPriceCount + " من " + stocks.length +
          " سهم ضمن نطاق التحليل). الأسهم التي لا تملك سعرًا صحيحًا في الجلسة مستبعدة.",
      );
    }

    // قياس اتساع السوق من نفس مجموعة الأسهم التي اجتازت فحص جودة البيانات.
    const breadthBase = results.filter((x) => x.ma20 !== null && x.ma50 !== null);
    const above20 = breadthBase.filter((x) => x.close > x.ma20).length;
    const above50 = breadthBase.filter((x) => x.close > x.ma50).length;
    const breadth20 = breadthBase.length ? above20 / breadthBase.length : 0;
    const breadth50 = breadthBase.length ? above50 / breadthBase.length : 0;

    const marketRegime = breadthBase.length < 30
      ? "غير كافٍ للتصنيف"
      : (breadth50 >= 0.45 && breadth20 >= 0.40)
      ? "إيجابي"
      : (breadth50 < 0.30 || breadth20 < 0.25)
      ? "ضعيف"
      : "مختلط";

    const regimePenalty = marketRegime === "مختلط" ? 5 : 0;
    for (const x of results) {
      x.market_regime = marketRegime;
      x.market_regime_penalty = regimePenalty;
      x.score = round(Math.max(0, Number(x.score || 0) - regimePenalty), 1);
      if (regimePenalty > 0) x.reasons.push("خصم " + regimePenalty + " نقاط بسبب حالة السوق المختلط.");
    }
    const strongMarket = marketRegime === "إيجابي" && breadth50 > 0.50;
    if (marketRegime === "ضعيف") {
      for (const x of results) {
        x.eligible = false;
        x.recommendation = "مراقبة فقط - السوق ضعيف";
        x.reasons.push("السوق ضعيف: لا توجد إشارات دخول مسموحة، والسهم ضمن قائمة القوة النسبية للمراقبة فقط.");
      }
    } else if (!strongMarket) {
      for (const x of results) {
        x.eligible = false;
        x.recommendation = "متابعة دون دخول - شرط اتساع السوق غير مكتمل";
      }
    }
    results.sort((a, b) => b.score - a.score);
    const picks = results.filter((x) => x.eligible).slice(0, 5);
    const watchlist = marketRegime === "ضعيف"
      ? results.filter((x) => x.trend_pass && x.lowPriceLiquidityPass !== false).slice(0, 5)
      : results.filter((x) => !x.eligible).slice(0, 5);
    for (const x of watchlist) x.monitor_only = marketRegime === "ضعيف";

    return json({
      mode: requested ? "single" : "market",
      latest_session: latestSession,
      session: {
        used: latestSession,
        latest_price_date: healthPriceDate || null,
        latest_common_index_date: healthIndexDate || null,
        index_count: health ? healthIndexCount : null,
        price_coverage: actualCoverage,
        price_coverage_percent: coveragePercent,
        coverage_scope: coverageScope,
        health_price_coverage: healthCoverage,
        recommendations_allowed: health?.recommendations_allowed ?? null,
        gate_relaxed: !healthAllowed,
        days_old: sessionDaysOld,
        warnings: sessionWarnings,
      },
      session_warning: sessionWarnings.length ? sessionWarnings.join(" ") : null,
      market_data_health: health || null,
      generated_at: new Date().toISOString(),
      active_stocks: stocks.length,
      analyzed: results.length,
      analyzed_total: results.length + excluded.length,
      excluded_total: excluded.length,
      recommended_count: picks.length,
      watchlist_count: watchlist.length,
      market_regime: {
        label: marketRegime,
        breadth20: round(breadth20 * 100, 1),
        breadth50: round(breadth50 * 100, 1),
        sample_size: breadthBase.length,
        penalty: regimePenalty,
      },
      data_quality: { stale, no_data: noData, insufficient_history: insufficient },
      data_quality_details: excluded,
      risk_management: {
        risk_per_trade_pct: 1,
        max_open_positions: 5,
        max_portfolio_open_risk_pct: 5,
        stop_method: "الأبعد بين 2.25 ATR وآخر قاع، مع رفض الصفقة إذا تجاوز الوقف 8%.",
        first_target: "2R؛ بيع نصف المركز.",
        remainder_exit: "وقف متحرك 1.5 ATR أو إغلاق أسفل متوسط 20.",
      },
      backtest: {
        minimum_trades_required: 100,
        status: "لم يُحتسب اختبار تاريخي جديد بعد؛ لا تُعرض نتائج نجاح قبل توفر 100 صفقة مكتملة على الأقل.",
        profit_factor: null,
        win_rate_pct: null,
      },
      methodology: "الاستراتيجية: ارتداد متوسط 20 داخل اتجاه صاعد كأولوية، والاختراق فقط قرب قمة 52 أسبوعًا وباتساع سوق أعلى من 50%. السوق الضعيف يعرض أقوى خمسة أسهم للمراقبة فقط دون دخول. الوقف الأبعد بين 2.25 ATR وآخر قاع، مع حد أقصى 8%. الهدف الأول 2R وبيع نصف المركز، والباقي بوقف متحرك 1.5 ATR أو إغلاق أسفل متوسط 20. يشترط عائد/مخاطرة لا يقل عن 2 ومخاطرة 1% من رأس المال للصفقة، وبحد أقصى خمسة مراكز. لا تُعرض نتائج باكتيست قبل 100 صفقة مكتملة. الأخبار عامل مساعد وليست تحققًا آليًا من صحتها.",
      recommendations: picks,
      watchlist,
    });
  } catch (e) {
    console.error("local-market-analysis error", e);
    return json({ error: "حدث خطأ أثناء التحليل الفني المحلي." }, 500);
  }
})        return {
          kind: "ok",
          has_session_price: true,
          symbol: stock.symbol,
          name: stock.name,
          close: round(close, 3),
          lastPrice: round(close, 3),
          change_percent: round(change),
          changePct: round(change),
          rsi14: round(r),
          rsi: round(r),
          ma20: round(ma20, 3),
          ma50: round(ma50, 3),
          atr14: round(atr14, 4),
          volume_ratio: round(volRatio),
          turnover_egp: round(lastTurnover, 0),
          avg_turnover_20: round(avgTurnover, 0),
          turnover_ratio: round(turnoverRatio),
          close_to_year_high_pct: round(closeToYearHighPct, 2),
          year_high: round(yearHigh, 3),
          setup: entryType,
          pullback_pass: pullbackPass,
          breakout_pass: breakoutPass,
          trend_pass: trendPass,
          liquidity_score: liquidityScore,
          news_score: newsScore,
          news_count: symbolNews.length,
          latest_news: latestNews ? {
            title: latestNews.title, source: latestNews.source,
            published_at: latestNews.published_at, link: latestNews.link,
            sentiment: latestNews.sentiment, is_material: latestNews.is_material,
          } : null,
          latest_material_news: latestMaterialNews ? {
            title: latestMaterialNews.title, source: latestMaterialNews.source,
            published_at: latestMaterialNews.published_at, link: latestMaterialNews.link,
            sentiment: latestMaterialNews.sentiment, impact_score: latestMaterialNews.impact_score,
          } : null,
          technical_score: technicalScore,
          score: round(finalScore, 1),
          support: round(support, 3),
          resistance: round(resistance, 3),
          breakout: breakoutPass,
          eligible,
          entry_low: round(entry, 3),
          entry_high: round(entry, 3),
          target1: round(target1, 3),
          target2: null,
          stop_loss: round(stop, 3),
          risk_pct: round(riskPct, 2),
          reward_risk: round(rr, 2),
          trailing_stop_atr: 1.5,
          trailing_exit_ma20: true,
          position_risk_pct: 1,
          max_open_positions: 5,
          sessions: ordered.length,
          reasons,
          why: reasons,
          recommendation: eligible ? "مرشح دخول" : "متابعة دون دخول",
        };Client } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function avg(a: number[]) {
  return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
}
function sma(a: number[], n: number) {
  return a.length >= n ? avg(a.slice(-n)) : null;
}
function rsi(a: number[], n = 14) {
  if (a.length <= n) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= n; i++) {
    const d = a[i] - a[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  let ag = gains / n, al = losses / n;
  for (let i = n + 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
  }
  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}
function round(v: number | null, d = 2) {
  return v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d));
}
function atr(highs: number[], lows: number[], closes: number[], period = 14) {
  if (closes.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    trs.push(Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    ));
  }
  let value = avg(trs.slice(0, period));
  if (value == null) return null;
  for (let i = period; i < trs.length; i++) value = (value * (period - 1) + trs[i]) / period;
  return value;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) {
      return json({ error: "يلزم تسجيل الدخول أولاً." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_ANON_KEY") || (() => {
      try {
        return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}").default || "";
      } catch {
        return "";
      }
    })();

    if (!url || !key) {
      return json({ error: "إعداد قاعدة البيانات غير مكتمل." }, 500);
    }

    const db = createClient(url, key, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await db.auth.getUser();
    if (userError || !userData.user) {
      return json({ error: "جلسة الدخول غير صالحة." }, 401);
    }

    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("status")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError || profile?.status !== "approved") {
      return json({ error: "الحساب غير معتمد لاستخدام التحليل." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const requested = String(body?.symbol || "").trim().toUpperCase();

    if (requested && !/^[A-Z0-9._-]{1,20}$/.test(requested)) {
      return json({ error: "رمز السهم غير صحيح." }, 400);
    }

    let stockQuery = db
      .from("stocks")
      .select("symbol,name,is_active")
      .eq("is_active", true);

    if (requested) stockQuery = stockQuery.eq("symbol", requested);

    const { data: stocks, error: stocksError } = await stockQuery.order("symbol");

    if (stocksError) return json({ error: "تعذر قراءة قائمة الأسهم." }, 400);
    if (!stocks?.length) {
      return json({
        error: requested ? "السهم غير موجود أو غير نشط." : "لا توجد أسهم نشطة.",
      }, 404);
    }

    const { data: health, error: healthError } = await db
      .from("market_data_health")
      .select("*")
      .maybeSingle();

    const todayIso = new Date().toISOString().slice(0, 10);
    const healthPriceDate = String(health?.latest_price_date || "").slice(0, 10);
    const healthIndexDate = String(health?.latest_common_index_date || "").slice(0, 10);
    const healthIndexCount = Number(health?.index_count ?? 0);
    const healthCoverage = health?.latest_price_coverage == null
      ? null
      : Number(health.latest_price_coverage);
    const healthAllowed = !healthError && !!health && health.recommendations_allowed === true;

    const sessionWarnings: string[] = [];
    const sessionCandidates = [healthPriceDate, healthIndexDate]
      .filter((d: string) => !!d && d <= todayIso)
      .sort();
    const sessionCandidate = sessionCandidates.length ? sessionCandidates[0] : "";

    const { data: lastRow, error: lastError } = await db
      .from("adjusted_prices")
      .select("trade_date")
      .lte("trade_date", sessionCandidate || todayIso)
      .order("trade_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastError) {
      return json({
        error: "تعذر قراءة الأسعار من قاعدة البيانات. تأكد إنك داخل بحسابك على الموقع.",
      }, 403);
    }
    if (!lastRow?.trade_date) {
      return json({ error: "لا توجد أسعار مسجلة في قاعدة البيانات." }, 422);
    }

    const latestSession = String(lastRow.trade_date).slice(0, 10);

    if (healthError || !health) {
      sessionWarnings.push(
        "تعذر قراءة حالة بيانات السوق" +
          (healthError?.message ? " (" + healthError.message + ")" : "") +
          "، والتحليل معمول على آخر جلسة أسعار متاحة: " + latestSession + ".",
      );
    } else {
      if (healthPriceDate && healthIndexDate && healthPriceDate !== healthIndexDate) {
        sessionWarnings.push(
          "آخر جلسة أسعار (" + healthPriceDate + ") مش مطابقة لآخر جلسة مؤشرات (" +
            healthIndexDate + ")، والتحليل معمول على " + latestSession + ".",
        );
      }
      if (healthIndexCount !== 3) {
        sessionWarnings.push("المؤشرات المتاحة " + healthIndexCount + " من 3.");
      }
    }

    if (sessionCandidate && latestSession < sessionCandidate) {
      sessionWarnings.push(
        "آخر تاريخ أسعار فعلي (" + latestSession +
          ") أقدم من التاريخ المرجعي المتاح (" + sessionCandidate +
          ")؛ تم اعتماد آخر جلسة أسعار موجودة فعليًا.",
      );
    }

    const sessionDaysOld = Math.round(
      (Date.parse(todayIso + "T00:00:00Z") -
        Date.parse(latestSession + "T00:00:00Z")) / 86400000,
    );

    if (sessionDaysOld > 3) {
      sessionWarnings.push(
        "آخر جلسة بقالها " + sessionDaysOld + " يوم، والبيانات محتاجة تحديث.",
      );
    }

    const newsCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data: newsRows, error: newsError } = await db
      .from("market_news")
      .select("symbol,title,link,source,topic,published_at,sentiment,impact_score,is_material")
      .not("symbol", "is", null)
      .gte("published_at", newsCutoff)
      .order("published_at", { ascending: false })
      .limit(500);

    if (newsError) console.error("news enrichment read failed", newsError.message);

    const newsBySymbol = new Map<string, any[]>();
    for (const item of (newsRows || [])) {
      const key = String(item.symbol || "").toUpperCase();
      if (!key) continue;
      const arr = newsBySymbol.get(key) || [];
      if (arr.length < 10) arr.push(item);
      newsBySymbol.set(key, arr);
    }

    const results: any[] = [];
    const excluded: any[] = [];
    let stale = 0, noData = 0, insufficient = 0;
    let sessionPriceCount = 0;
    const batchSize = 8;

    for (let i = 0; i < stocks.length; i += batchSize) {
      const batch = stocks.slice(i, i + batchSize);

      const computed = await Promise.all(batch.map(async (stock: any) => {
        // قيد التاريخ قبل limit حتى لا تستهلك السجلات الأحدث من جلسة التحليل
        // أماكن السجلات الأقدم المطلوبة للتحليل الفني.
        const { data: rows, error } = await db
          .from("adjusted_prices")
          .select("trade_date,open,high,low,close,volume")
          .eq("symbol", stock.symbol)
          .lte("trade_date", latestSession)
          .order("trade_date", { ascending: false })
          .limit(300);

        if (error || !rows?.length) {
          return {
            kind: "none",
            symbol: stock.symbol,
            name: stock.name,
            last_date: null,
            sessions_count: 0,
            has_session_price: false,
          };
        }

        const ordered = rows
          .slice()
          .reverse()
          .filter((r: any) =>
            Number(r.close) > 0 &&
            String(r.trade_date).slice(0, 10) <= latestSession
          );

        const last = ordered[ordered.length - 1];

        if (!last) {
          return {
            kind: "none",
            symbol: stock.symbol,
            name: stock.name,
            last_date: null,
            sessions_count: 0,
            has_session_price: false,
          };
        }

        const lastDate = String(last.trade_date).slice(0, 10);
        const hasSessionPrice = lastDate === latestSession;

        if (!hasSessionPrice) {
          return {
            kind: "stale",
            symbol: stock.symbol,
            name: stock.name,
            last_date: lastDate,
            sessions_count: ordered.length,
            has_session_price: false,
          };
        }

        if (ordered.length < 260) {
          return {
            kind: "short",
            symbol: stock.symbol,
            name: stock.name,
            last_date: lastDate,
            sessions_count: ordered.length,
            has_session_price: true,
          };
        }

        const closes = ordered.map((r: any) => Number(r.close));
        const highs = ordered.map((r: any) => Number(r.high ?? r.close));
        const lows = ordered.map((r: any) => Number(r.low ?? r.close));
        const volumes = ordered.map((r: any) => Number(r.volume || 0));

        const n = closes.length, close = closes[n - 1], prev = closes[n - 2];
        const ma20 = sma(closes, 20), ma50 = sma(closes, 50), r = rsi(closes);
        const ma20Prev5 = sma(closes.slice(0, -5), 20);
        const ma50Prev10 = sma(closes.slice(0, -10), 50);
        const atr14 = atr(highs, lows, closes, 14);
        const avgVol = avg(volumes.slice(Math.max(0, n - 21), n - 1));
        const volRatio = avgVol && avgVol > 0 ? volumes[n - 1] / avgVol : null;
        const lastTurnover = close * volumes[n - 1];
        const priorTurnovers = closes
          .slice(Math.max(0, n - 21), n - 1)
          .map((v, j) => v * volumes[Math.max(0, n - 21) + j]);
        const avgTurnover = avg(priorTurnovers);
        const turnoverRatio = avgTurnover && avgTurnover > 0 ? lastTurnover / avgTurnover : null;

        const symbolNews = newsBySymbol.get(String(stock.symbol).toUpperCase()) || [];
        const latestNews = symbolNews[0] || null;
        const latestMaterialNews = symbolNews.find((item: any) =>
          item.is_material === true &&
          (item.sentiment === "positive" || item.sentiment === "negative")
        ) || null;
        const impact = Math.max(0, Math.min(100, Number(latestMaterialNews?.impact_score ?? 100)));
        const newsScore = latestMaterialNews
          ? (latestMaterialNews.sentiment === "positive" ? 1 : -1) * Math.max(1, Math.round(impact / 10))
          : 0;
        const liquidityScore = turnoverRatio === null ? 0
          : turnoverRatio >= 2 ? 15 : turnoverRatio >= 1.5 ? 12
          : turnoverRatio >= 1.2 ? 8 : turnoverRatio >= 1 ? 4 : 0;

        const support = Math.min(...lows.slice(-20));
        const resistance = Math.max(...highs.slice(-20, -1));
        const yearHigh = Math.max(...highs.slice(-252));
        const change = prev ? ((close - prev) / prev) * 100 : 0;
        const closeToYearHighPct = yearHigh > 0 ? ((yearHigh - close) / yearHigh) * 100 : null;
        const lowPriceLiquidityPass = close >= 5 || (avgTurnover !== null && avgTurnover >= 1000000);
        const trendPass = ma20 !== null && ma50 !== null && ma20Prev5 !== null &&
          close > ma50 && ma20 > ma50 && ma20 > ma20Prev5 && ma50 > ma50Prev10;
        const pullbackPass = trendPass && atr14 !== null &&
          lows[n - 1] <= ma20 + 0.35 * atr14 &&
          close >= ma20 && close <= ma20 + 0.75 * atr14 &&
          close > prev;
        const breakoutPass = trendPass && atr14 !== null &&
          closeToYearHighPct !== null && closeToYearHighPct <= 5 &&
          close > resistance && volRatio !== null && volRatio >= 1.2;

        const entry = close;
        const swingLow = Math.min(...lows.slice(-6));
        const atrStop = entry - 2.25 * (atr14 || 0);
        const stop = Math.min(atrStop, swingLow);
        const risk = entry - stop;
        const riskPct = entry > 0 ? risk / entry * 100 : null;
        const target1 = entry + 2 * risk;
        const target2 = null; // النصف المتبقي يدار بوقف متحرك 1.5 ATR أو كسر متوسط 20.
        const rr = risk > 0 ? (target1 - entry) / risk : null;
        const severeNegativeNews = latestMaterialNews?.sentiment === "negative" && impact >= 70;
        const technicalScore =
          (trendPass ? 30 : 0) +
          (pullbackPass ? 25 : 0) +
          (breakoutPass ? 20 : 0) +
          (volRatio !== null && volRatio >= 1.2 ? 10 : 0) +
          (r !== null && r >= 40 && r <= 68 ? 10 : 0) +
          (closeToYearHighPct !== null && closeToYearHighPct <= 10 ? 5 : 0);
        const finalScore = Math.max(0, Math.min(100, technicalScore * 0.85 + liquidityScore + newsScore));
        const entryType = pullbackPass ? "ارتداد متوسط 20" : breakoutPass ? "اختراق قرب قمة 52 أسبوع" : "مراقبة";
        const setupPass = pullbackPass || breakoutPass;
        const riskPass = risk > 0 && riskPct !== null && riskPct <= 8 && rr !== null && rr >= 2;
        const eligible = setupPass && riskPass && lowPriceLiquidityPass &&
          technicalScore >= 55 && !severeNegativeNews;

        const reasons: string[] = [];
        if (trendPass) reasons.push("اتجاه صاعد: السعر فوق متوسط 50 ومتوسط 20 أعلى متوسط 50 وكلاهما يتحسن.");
        if (pullbackPass) reasons.push("ارتداد مؤكد من متوسط 20 داخل اتجاه صاعد.");
        if (breakoutPass) reasons.push("اختراق مقاومة مع وجود السهم في حدود 5% من أعلى قمة خلال 52 أسبوعًا.");
        if (closeToYearHighPct !== null) reasons.push("البعد عن قمة 52 أسبوع: " + round(closeToYearHighPct, 2) + "%.");
        if (riskPct !== null) reasons.push("مخاطرة سعرية: " + round(riskPct, 2) + "%؛ العائد/المخاطرة للهدف الأول: " + round(rr, 2) + ".");
        if (!riskPass) reasons.push("مرفوض: يجب أن تكون المخاطرة ≤ 8% والعائد/المخاطرة المتوقع ≥ 2.");
        if (!lowPriceLiquidityPass) reasons.push("مرفوض: متوسط قيمة التداول لسهم أقل من 5 جنيهات دون مليون جنيه يوميًا.");
        if (latestNews) reasons.push("آخر خبر مرتبط: " + latestNews.title);
        if (latestMaterialNews) reasons.push("خبر جوهري " + (latestMaterialNews.sentiment === "positive" ? "إيجابي" : "سلبي") + ": " + latestMaterialNews.title);
        if (severeNegativeNews) reasons.push("تحذير: خبر سلبي جوهري يمنع الترشيح.");


      }));

      for (const x of computed) {
        if (x.has_session_price) sessionPriceCount++;
        if (x.kind === "none") noData++;
        else if (x.kind === "stale") stale++;
        else if (x.kind === "short") insufficient++;

        if (x.kind !== "ok") {
          excluded.push({
            symbol: x.symbol,
            name: x.name,
            reason: x.kind === "none"
              ? "no_data"
              : x.kind === "stale"
              ? "stale"
              : "insufficient_history",
            last_date: x.last_date ?? null,
            sessions_count: x.sessions_count ?? 0,
            latest_session: latestSession,
          });
        } else {
          results.push(x);
        }
      }
    }

    // تغطية الأسعار هنا محسوبة على جلسة التحليل نفسها، لا من قيمة health القديمة.
    // في وضع تحليل سهم واحد تكون التغطية خاصة بالسهم المطلوب فقط.
    const actualCoverage = stocks.length ? sessionPriceCount / stocks.length : 0;
    const coveragePercent = round(actualCoverage * 100, 1);
    const coverageScope = requested
      ? "السهم المطلوب فقط"
      : "جميع الأسهم النشطة";

    if (actualCoverage < 0.89) {
      sessionWarnings.push(
        "تغطية الأسعار الفعلية في جلسة " + latestSession + " بلغت " +
          coveragePercent + "% (" + sessionPriceCount + " من " + stocks.length +
          " سهم ضمن نطاق التحليل). الأسهم التي لا تملك سعرًا صحيحًا في الجلسة مستبعدة.",
      );
    }

    // قياس اتساع السوق من نفس مجموعة الأسهم التي اجتازت فحص جودة البيانات.
    const breadthBase = results.filter((x) => x.ma20 !== null && x.ma50 !== null);
    const above20 = breadthBase.filter((x) => x.close > x.ma20).length;
    const above50 = breadthBase.filter((x) => x.close > x.ma50).length;
    const breadth20 = breadthBase.length ? above20 / breadthBase.length : 0;
    const breadth50 = breadthBase.length ? above50 / breadthBase.length : 0;

    const marketRegime = breadthBase.length < 30
      ? "غير كافٍ للتصنيف"
      : (breadth50 >= 0.45 && breadth20 >= 0.40)
      ? "إيجابي"
      : (breadth50 < 0.30 || breadth20 < 0.25)
      ? "ضعيف"
      : "مختلط";

    const regimePenalty = marketRegime === "مختلط" ? 5 : 0;
    for (const x of results) {
      x.market_regime = marketRegime;
      x.market_regime_penalty = regimePenalty;
      x.score = round(Math.max(0, Number(x.score || 0) - regimePenalty), 1);
      if (regimePenalty > 0) x.reasons.push("خصم 5 نقاط بسبب حالة السوق المختلط.");
    }
    if (marketRegime === "ضعيف") {
      for (const x of results) {
        x.eligible = false;
        x.recommendation = "مراقبة فقط - السوق ضعيف";
        x.reasons.push("السوق ضعيف: لا توجد إشارات دخول مسموحة.");
      }
    } else {
      for (const x of results) {
        if (x.breakout_pass && breadth50 <= 0.50) {
          x.eligible = false;
          x.recommendation = "مراقبة - الاختراق يتطلب اتساعًا أعلى من 50%.";
          x.reasons.push("الاختراق مرفوض حتى يتجاوز اتساع السوق 50%.");
        }
      }
    }
    results.sort((a, b) => b.score - a.score);
    const picks = results.filter((x) => x.eligible).slice(0, 5);
    const watchlist = marketRegime === "ضعيف"
      ? results.filter((x) => x.trend_pass && x.low_price_liquidity_pass)
          .sort((a, b) => Number(b.relative_strength_60 || -999) - Number(a.relative_strength_60 || -999))
          .slice(0, 5)
      : results.filter((x) => !x.eligible).slice(0, 5);
    for (const x of watchlist) x.monitor_only = marketRegime === "ضعيف";

    return json({
      mode: requested ? "single" : "market",
      latest_session: latestSession,
      session: {
        used: latestSession,
        latest_price_date: healthPriceDate || null,
        latest_common_index_date: healthIndexDate || null,
        index_count: health ? healthIndexCount : null,
        price_coverage: actualCoverage,
        price_coverage_percent: coveragePercent,
        coverage_scope: coverageScope,
        health_price_coverage: healthCoverage,
        recommendations_allowed: health?.recommendations_allowed ?? null,
        gate_relaxed: !healthAllowed,
        days_old: sessionDaysOld,
        warnings: sessionWarnings,
      },
      session_warning: sessionWarnings.length ? sessionWarnings.join(" ") : null,
      market_data_health: health || null,
      generated_at: new Date().toISOString(),
      active_stocks: stocks.length,
      analyzed: results.length,
      analyzed_total: results.length + excluded.length,
      excluded_total: excluded.length,
      recommended_count: picks.length,
      watchlist_count: watchlist.length,
      market_regime: {
        label: marketRegime,
        breadth20: round(breadth20 * 100, 1),
        breadth50: round(breadth50 * 100, 1),
        sample_size: breadthBase.length,
        penalty: regimePenalty,
      },
      data_quality: { stale, no_data: noData, insufficient_history: insufficient },
      data_quality_details: excluded,
      risk_management: {
        risk_per_trade_pct: 1,
        max_open_positions: 5,
        max_portfolio_open_risk_pct: 5,
        stop_method: "الأبعد بين 2.25 ATR وآخر قاع، مع رفض الصفقة إذا تجاوز الوقف 8%.",
        first_target: "2R؛ بيع نصف المركز.",
        remainder_exit: "وقف متحرك 1.5 ATR أو إغلاق أسفل متوسط 20.",
      },
      backtest: {
        minimum_trades_required: 100,
        status: "لا توجد نتائج موثوقة معروضة حتى اكتمال 100 صفقة تاريخية على الأقل.",
        profit_factor: null,
        win_rate_pct: null,
      },
      methodology: "الارتداد من متوسط 20 داخل اتجاه صاعد هو الإعداد الأساسي، والاختراق ثانوي بشرط قرب 5% من قمة 52 أسبوعًا واتساع السوق فوق 50%. السوق الضعيف: أقوى خمسة أسهم للمراقبة فقط دون دخول. الوقف الأبعد بين 2.25 ATR وآخر قاع، والصفقة مرفوضة إذا تجاوز الوقف 8%. الهدف الأول 2R وبيع نصف المركز، والباقي بوقف متحرك 1.5 ATR أو إغلاق أسفل متوسط 20. يشترط عائد/مخاطرة 2 على الأقل ومخاطرة 1% من رأس المال للصفقة وبحد أقصى خمسة مراكز. لا تُعرض إحصاءات اختبار تاريخي قبل 100 صفقة مكتملة على الأقل.",
      recommendations: picks,
      watchlist,
    });
  } catch (e) {
    console.error("local-market-analysis error", e);
    return json({ error: "حدث خطأ أثناء التحليل الفني المحلي." }, 500);
  }
});