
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

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= n; i++) {
    const d = a[i] - a[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }

  let ag = gains / n;
  let al = losses / n;

  for (let i = n + 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    ag = (ag * (n - 1) + Math.max(d, 0)) / n;
    al = (al * (n - 1) + Math.max(-d, 0)) / n;
  }

  return al === 0 ? 100 : 100 - 100 / (1 + ag / al);
}

function round(v: number | null, d = 2) {
  return v == null || !Number.isFinite(v)
    ? null
    : Number(v.toFixed(d));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const auth = req.headers.get("Authorization");

    if (!auth?.startsWith("Bearer ")) {
      return json({ error: "يلزم تسجيل الدخول أولاً." }, 401);
    }

    const url = Deno.env.get("SUPABASE_URL");

    const key = Deno.env.get("SUPABASE_ANON_KEY") || (() => {
      try {
        return JSON.parse(
          Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}",
        ).default || "";
      } catch {
        return "";
      }
    })();

    if (!url || !key) {
      return json({ error: "إعداد قاعدة البيانات غير مكتمل." }, 500);
    }

    const db = createClient(url, key, {
      global: { headers: { Authorization: auth } },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: userData, error: userError } =
      await db.auth.getUser();

    if (userError || !userData.user) {
      return json({ error: "جلسة الدخول غير صالحة." }, 401);
    }

    const { data: profile, error: profileError } = await db
      .from("profiles")
      .select("status")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profileError || profile?.status !== "approved") {
      return json({
        error: "الحساب غير معتمد لاستخدام التحليل.",
      }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const requested = String(body?.symbol || "")
      .trim()
      .toUpperCase();

    if (requested && !/^[A-Z0-9._-]{1,20}$/.test(requested)) {
      return json({ error: "رمز السهم غير صحيح." }, 400);
    }

    let stockQuery = db
      .from("stocks")
      .select("symbol,name,is_active")
      .eq("is_active", true);

    if (requested) {
      stockQuery = stockQuery.eq("symbol", requested);
    }

    const { data: stocks, error: stocksError } =
      await stockQuery.order("symbol");

    if (stocksError) {
      return json({ error: "تعذر قراءة قائمة الأسهم." }, 400);
    }

    if (!stocks?.length) {
      return json({
        error: requested
          ? "السهم غير موجود أو غير نشط."
          : "لا توجد أسهم نشطة.",
      }, 404);
    }

    const { data: health, error: healthError } = await db
      .from("market_data_health")
      .select("*")
      .maybeSingle();

    const todayIso = new Date().toISOString().slice(0, 10);

    const healthPriceDate =
      String(health?.latest_price_date || "").slice(0, 10);

    const healthIndexDate =
      String(health?.latest_common_index_date || "").slice(0, 10);

    const healthIndexCount = Number(health?.index_count ?? 0);

    const healthCoverage = health?.latest_price_coverage == null
      ? null
      : Number(health.latest_price_coverage);

    const healthAllowed =
      !healthError &&
      !!health &&
      health.recommendations_allowed === true;

    const sessionWarnings: string[] = [];

    const sessionCandidates = [
      healthPriceDate,
      healthIndexDate,
    ]
      .filter((d: string) => !!d && d <= todayIso)
      .sort();

    const sessionCandidate = sessionCandidates.length
      ? sessionCandidates[0]
      : "";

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
      return json({
        error: "لا توجد أسعار مسجلة في قاعدة البيانات.",
      }, 422);
    }

    const latestSession =
      String(lastRow.trade_date).slice(0, 10);

    if (healthError || !health) {
      sessionWarnings.push(
        "تعذر قراءة حالة بيانات السوق" +
          (healthError?.message
            ? " (" + healthError.message + ")"
            : "") +
          "، والتحليل معمول على آخر جلسة أسعار متاحة: " +
          latestSession + ".",
      );
    } else {
      if (
        healthPriceDate &&
        healthIndexDate &&
        healthPriceDate !== healthIndexDate
      ) {
        sessionWarnings.push(
          "آخر جلسة أسعار (" + healthPriceDate +
            ") مش مطابقة لآخر جلسة مؤشرات (" +
            healthIndexDate +
            ")، والتحليل معمول على " +
            latestSession + ".",
        );
      }

      if (healthIndexCount !== 3) {
        sessionWarnings.push(
          "المؤشرات المتاحة " + healthIndexCount + " من 3.",
        );
      }
    }

    if (sessionCandidate && latestSession < sessionCandidate) {
      sessionWarnings.push(
        "آخر تاريخ أسعار فعلي (" + latestSession +
          ") أقدم من التاريخ المرجعي المتاح (" +
          sessionCandidate +
          ")؛ تم اعتماد آخر جلسة أسعار موجودة فعليًا.",
      );
    }

    const sessionDaysOld = Math.round(
      (
        Date.parse(todayIso + "T00:00:00Z") -
        Date.parse(latestSession + "T00:00:00Z")
      ) / 86400000,
    );

    if (sessionDaysOld > 3) {
      sessionWarnings.push(
        "آخر جلسة بقالها " + sessionDaysOld +
          " يوم، والبيانات محتاجة تحديث.",
      );
    }

    const newsCutoff = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const { data: newsRows, error: newsError } = await db
      .from("market_news")
      .select(
        "symbol,title,link,source,topic,published_at,sentiment,impact_score,is_material",
      )
      .not("symbol", "is", null)
      .gte("published_at", newsCutoff)
      .order("published_at", { ascending: false })
      .limit(500);

    if (newsError) {
      console.error(
        "news enrichment read failed",
        newsError.message,
      );
    }

    const newsBySymbol = new Map<string, any[]>();

    for (const item of (newsRows || [])) {
      const symbol = String(item.symbol || "").toUpperCase();

      if (!symbol) continue;

      const arr = newsBySymbol.get(symbol) || [];

      if (arr.length < 10) {
        arr.push(item);
      }

      newsBySymbol.set(symbol, arr);
    }

    const results: any[] = [];
    const excluded: any[] = [];

    let stale = 0;
    let noData = 0;
    let insufficient = 0;
    let sessionPriceCount = 0;

    const batchSize = 8;

    for (let i = 0; i < stocks.length; i += batchSize) {
      const batch = stocks.slice(i, i + batchSize);

      const computed = await Promise.all(
        batch.map(async (stock: any) => {
          const { data: rows, error } = await db
            .from("adjusted_prices")
            .select("trade_date,open,high,low,close,volume")
            .eq("symbol", stock.symbol)
            .lte("trade_date", latestSession)
            .order("trade_date", { ascending: false })
            .limit(60);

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

          const stockDateAge = Math.round(
            (
              Date.parse(latestSession + "T00:00:00Z") -
              Date.parse(lastDate + "T00:00:00Z")
            ) / 86400000,
          );

          if (
            !hasSessionPrice &&
            (
              !Number.isFinite(stockDateAge) ||
              stockDateAge > 5 ||
              stockDateAge < 0
            )
          ) {
            return {
              kind: "stale",
              symbol: stock.symbol,
              name: stock.name,
              last_date: lastDate,
              sessions_count: ordered.length,
              has_session_price: false,
            };
          }

          const n = ordered.length;
          const insufficientHistory = n < 50;
          const enoughFor20 = n >= 20;
          const enoughFor20Prior = n >= 21;

          const closes = ordered.map((r: any) => Number(r.close));
          const highs = ordered.map((r: any) => Number(r.high ?? r.close));
          const lows = ordered.map((r: any) => Number(r.low ?? r.close));
          const volumes = ordered.map((r: any) => Number(r.volume || 0));

          const close = closes[n - 1];
          const prev = n >= 2 ? closes[n - 2] : null;

          const ma20 = sma(closes, 20);
          const ma50 = sma(closes, 50);
          const r = rsi(closes);

          // متوسط التداول يحتاج 20 جلسة سابقة بالإضافة إلى جلسة اليوم.
          const priorVolumes = enoughFor20Prior
            ? volumes.slice(-21, -1)
            : [];

          const priorTurnovers = enoughFor20Prior
            ? closes.slice(-21, -1).map(
              (v, j) => v * volumes[n - 21 + j],
            )
            : [];

          const avgVol = priorVolumes.length === 20
            ? avg(priorVolumes)
            : null;

          const volRatio =
            avgVol !== null && avgVol > 0
              ? volumes[n - 1] / avgVol
              : null;

          const lastTurnover = close * volumes[n - 1];

          const avgTurnover = priorTurnovers.length === 20
            ? avg(priorTurnovers)
            : null;

          const turnoverRatio =
            avgTurnover !== null && avgTurnover > 0
              ? lastTurnover / avgTurnover
              : null;

          const symbolNews =
            newsBySymbol.get(String(stock.symbol).toUpperCase()) || [];

          const latestNews = symbolNews[0] || null;

          const latestMaterialNews = symbolNews.find((item: any) =>
            item.is_material === true &&
            (
              item.sentiment === "positive" ||
              item.sentiment === "negative"
            )
          ) || null;

          const impact = Math.max(
            0,
            Math.min(100, Number(latestMaterialNews?.impact_score ?? 100)),
          );

          const newsScore = latestMaterialNews
            ? (latestMaterialNews.sentiment === "positive" ? 1 : -1) *
              Math.max(1, Math.round(impact / 10))
            : 0;

          const liquidityScore = turnoverRatio === null
            ? 0
            : turnoverRatio >= 2
            ? 15
            : turnoverRatio >= 1.5
            ? 12
            : turnoverRatio >= 1.2
            ? 8
            : turnoverRatio >= 1
            ? 4
            : 0;

          // الدعم والمقاومة لا يظهران إلا بعد توافر 20 جلسة.
          const support = enoughFor20
            ? Math.min(...lows.slice(-20))
            : null;

          const priorHighs = enoughFor20
            ? highs.slice(-20, -1)
            : [];

          const resistance = priorHighs.length
            ? Math.max(...priorHighs)
            : null;

          const change = prev !== null && prev > 0
            ? ((close - prev) / prev) * 100
            : null;

          const closeToHighRatio =
            Number(last.high) > 0
              ? close / Number(last.high)
              : null;

          const nextSessionVolumePass =
            volRatio !== null && volRatio > 1.5;

          const nextSessionClosePass =
            closeToHighRatio !== null && closeToHighRatio >= 0.95;

          const nextSessionTrendPass =
            ma50 !== null && close > ma50;

          const nextSessionPass =
            nextSessionVolumePass &&
            nextSessionClosePass &&
            nextSessionTrendPass;

          const breakout =
            resistance !== null &&
            close > resistance &&
            volRatio !== null &&
            volRatio >= 1.2;

          let score = 0;

          if (ma20 !== null && close > ma20) score += 20;
          if (ma50 !== null && close > ma50) score += 15;
          if (ma20 !== null && ma50 !== null && ma20 > ma50) score += 15;
          if (r !== null && r >= 50 && r <= 68) score += 15;
          if (volRatio !== null && volRatio >= 1.2) score += 15;
          if (breakout) score += 20;
          if (change !== null && change > 5) score -= 15;
          if (r !== null && r > 72) score -= 15;

          const levelsAvailable =
            enoughFor20 && support !== null;

          const entryLow = levelsAvailable ? close * 0.99 : null;
          const entryHigh = levelsAvailable ? close * 1.01 : null;

          const stop = levelsAvailable
            ? Math.min(support!, close * 0.97)
            : null;

          const risk = stop !== null
            ? Math.max(close - stop, close * 0.01)
            : null;

          const target1 = risk !== null
            ? close + risk * 1.5
            : null;

          const target2 = risk !== null
            ? close + risk * 2.5
            : null;

          const technicalScore = score;

          const finalScore = Math.max(
            0,
            Math.min(100, technicalScore * 0.75 + liquidityScore + newsScore),
          );

          const severeNegativeNews =
            latestMaterialNews?.sentiment === "negative" &&
            impact >= 70;

          const lowPriceLiquidityPass =
            close >= 5 ||
            (avgTurnover !== null && avgTurnover >= 1000000);

          const eligible =
            nextSessionPass &&
            lowPriceLiquidityPass &&
            technicalScore >= 55 &&
            change !== null &&
            change <= 5 &&
            (r === null || r <= 72) &&
            !severeNegativeNews;

          const reasons: string[] = [];

          if (n < 20) {
            reasons.push(
              "تاريخ الأسعار قصير (" + n +
              " جلسة)؛ تم تحليل السعر والتغير المتاحين، ولا تتوفر بيانات كافية لحساب المتوسطات ومستويات الدعم والمقاومة والأهداف.",
            );
          } else if (n < 50) {
            reasons.push(
              "تاريخ الأسعار أقل من 50 جلسة (" + n +
              " جلسة)؛ تم التحليل بالمؤشرات المتاحة، ومتوسط 50 غير متاح.",
            );
          }

          if (!hasSessionPrice) {
            reasons.push(
              "آخر تداول مسجل بتاريخ " + lastDate +
              "؛ السعر مقبول للتحليل ضمن مهلة 5 أيام، لكنه ليس سعر جلسة السوق المرجعية.",
            );
          }

          if (ma50 === null) {
            reasons.push(
              "لا يتوفر 50 جلسة لحساب متوسط 50؛ لذلك لا يجتاز السهم شرط الاتجاه المطلوب للترشيح.",
            );
          }

          if (ma20 !== null && close > ma20) {
            reasons.push("الإغلاق أعلى متوسط 20 جلسة");
          }

          if (ma20 !== null && ma50 !== null && ma20 > ma50) {
            reasons.push("متوسط 20 جلسة أعلى متوسط 50 جلسة");
          }

          if (r !== null) {
            reasons.push("قيمة RSI: " + round(r));
          }

          if (breakout) {
            reasons.push("اختراق مقاومة آخر 20 جلسة بحجم تداول مرتفع");
          }

          if (volRatio !== null && volRatio >= 1.2) {
            reasons.push("حجم التداول أعلى من متوسطه");
          }

          if (turnoverRatio !== null) {
            reasons.push(
              "قيمة التداول مقارنة بمتوسطها: " +
              round(turnoverRatio) + " مرة",
            );
          } else if (!enoughFor20Prior) {
            reasons.push(
              "متوسط حجم وقيمة التداول لـ20 جلسة سابقة غير متاح؛ لم يتم تقديره.",
            );
          }

          if (close < 5) {
            reasons.push(
              lowPriceLiquidityPass
                ? "اجتاز شرط سيولة السهم الأقل من 5 جنيهات (متوسط مليون جنيه يوميًا)"
                : "مرفوض: متوسط السيولة أقل من مليون جنيه يوميًا لسهم أقل من 5 جنيهات",
            );
          }

          if (latestNews) {
            reasons.push("آخر خبر مرتبط: " + latestNews.title);
          }

          if (latestMaterialNews) {
            reasons.push(
              "خبر جوهري " +
              (latestMaterialNews.sentiment === "positive" ? "إيجابي" : "سلبي") +
              ": " + latestMaterialNews.title,
            );
          }

          if (severeNegativeNews) {
            reasons.push(
              "تحذير: خبر سلبي جوهري يمنع ترشيح السهم حتى مراجعة الخبر",
            );
          }

          return {
            kind: "ok",
            insufficient_history: insufficientHistory,
            has_session_price: hasSessionPrice,
            last_date: lastDate,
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
            volume_ratio: round(volRatio),
            turnover_egp: round(lastTurnover, 0),
            avg_turnover_20: round(avgTurnover, 0),
            turnover_ratio: round(turnoverRatio),
            close_to_high_pct: round(
              closeToHighRatio === null
                ? null
                : closeToHighRatio * 100,
            ),
            next_session_volume_pass: nextSessionVolumePass,
            next_session_close_pass: nextSessionClosePass,
            next_session_trend_pass: nextSessionTrendPass,
            next_session_pass: nextSessionPass,
            liquidity_score: liquidityScore,
            news_score: newsScore,
            news_count: symbolNews.length,
            latest_news: latestNews
              ? {
                title: latestNews.title,
                source: latestNews.source,
                published_at: latestNews.published_at,
                link: latestNews.link,
                sentiment: latestNews.sentiment,
                is_material: latestNews.is_material,
              }
              : null,
            latest_material_news: latestMaterialNews
              ? {
                title: latestMaterialNews.title,
                source: latestMaterialNews.source,
                published_at: latestMaterialNews.published_at,
                link: latestMaterialNews.link,
                sentiment: latestMaterialNews.sentiment,
                impact_score: latestMaterialNews.impact_score,
              }
              : null,
            technical_score: technicalScore,
            score: round(finalScore, 1),
            support: round(support, 3),
            resistance: round(resistance, 3),
            breakout,
            eligible,
            entry_low: round(entryLow, 3),
            entry_high: round(entryHigh, 3),
            target1: round(target1, 3),
            target2: round(target2, 3),
            stop_loss: round(stop, 3),
            sessions: n,
            reasons,
            why: reasons,
            recommendation: eligible
              ? "مرشح فني مبدئي"
              : "متابعة دون ترشيح",
          };
        }),
      );

      for (const x of computed) {
        if (x.has_session_price) {
          sessionPriceCount++;
        }

        if (x.kind === "none") {
          noData++;
        } else if (x.kind === "stale") {
          stale++;
        } else if (x.kind === "ok" && x.insufficient_history) {
          insufficient++;
        }

        if (x.kind !== "ok") {
          excluded.push({
            symbol: x.symbol,
            name: x.name,
            reason: x.kind === "none" ? "no_data" : "stale",
            last_date: x.last_date ?? null,
            sessions_count: x.sessions_count ?? 0,
            latest_session: latestSession,
          });
        } else {
          results.push(x);
        }
      }
    }

    const actualCoverage = stocks.length
      ? sessionPriceCount / stocks.length
      : 0;

    const coveragePercent = round(actualCoverage * 100, 1);

    const coverageScope = requested
      ? "السهم المطلوب فقط"
      : "جميع الأسهم النشطة";

    if (actualCoverage < 0.89) {
      sessionWarnings.push(
        "تغطية الأسعار الفعلية في جلسة " + latestSession +
        " بلغت " + coveragePercent + "% (" +
        sessionPriceCount + " من " + stocks.length +
        " سهم ضمن نطاق التحليل). الأسهم التي لا تملك سعرًا صالحًا ضمن المهلة المحددة مستبعدة.",
      );
    }

    const breadthBase = results.filter(
      (x) => x.ma20 !== null && x.ma50 !== null,
    );

    const above20 = breadthBase.filter(
      (x) => x.close > x.ma20,
    ).length;

    const above50 = breadthBase.filter(
      (x) => x.close > x.ma50,
    ).length;

    const breadth20 = breadthBase.length
      ? above20 / breadthBase.length
      : 0;

    const breadth50 = breadthBase.length
      ? above50 / breadthBase.length
      : 0;

    const marketRegime = breadthBase.length < 30
      ? "غير كافٍ للتصنيف"
      : (breadth50 >= 0.45 && breadth20 >= 0.40)
      ? "إيجابي"
      : (breadth50 < 0.30 || breadth20 < 0.25)
      ? "ضعيف"
      : "مختلط";

    const regimePenalty = marketRegime === "ضعيف"
      ? 12
      : marketRegime === "مختلط"
      ? 5
      : 0;

    for (const x of results) {
      x.market_regime = marketRegime;
      x.market_regime_penalty = regimePenalty;

      x.score = round(
        Math.max(0, Number(x.score || 0) - regimePenalty),
        1,
      );

      if (regimePenalty > 0) {
        x.reasons.push(
          "خصم " + regimePenalty +
          " نقاط بسبب حالة السوق " + marketRegime,
        );
      }
    }

    results.sort((a, b) => b.score - a.score);

    const picks = results
      .filter((x) => x.eligible)
      .slice(0, 5);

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

      session_warning: sessionWarnings.length
        ? sessionWarnings.join(" ")
        : null,

      market_data_health: health || null,
      generated_at: new Date().toISOString(),
      active_stocks: stocks.length,
      analyzed: results.length,
      analyzed_total: results.length + excluded.length,
      excluded_total: excluded.length,
      recommended_count: picks.length,

      market_regime: {
        label: marketRegime,
        breadth20: round(breadth20 * 100, 1),
        breadth50: round(breadth50 * 100, 1),
        sample_size: breadthBase.length,
        penalty: regimePenalty,
      },

      data_quality: {
        stale,
        no_data: noData,
        insufficient_history: insufficient,
      },

      data_quality_details: excluded,

      methodology:
        "الترشيحات الفنية للجلسة القادمة: حجم آخر جلسة أكبر من 1.5 مرة متوسط 20 جلسة، ومتوسط قيمة تداول مليون جنيه على الأقل للأسهم الأقل من 5 جنيهات، والإغلاق عند 95% على الأقل من أعلى اليوم وفوق متوسط 50 جلسة، ودرجة فنية 55 على الأقل، مع استبعاد الخبر السلبي الجوهري الشديد. تُخصم 12 نقطة في السوق الضعيف و5 في المختلط. الأسهم ذات التاريخ القصير تدخل التحليل، لكن المؤشرات والمستويات غير المتاحة لا تُخمّن. الأخبار المرتبطة عامل مساعد وليست تحققًا آليًا من صحة الخبر. الدرجة ليست احتمال نجاح إحصائي.",

      recommendations: picks,
    });
  } catch (e) {
    console.error("local-market-analysis error", e);

    return json({
      error: "حدث خطأ أثناء التحليل الفني المحلي.",
    }, 500);
  }
});
