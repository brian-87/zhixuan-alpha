'use strict';

const { selectWithIndustryCap, summarizeIndustries } = require('./ml');

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

class ResonanceStrategy {
  constructor(technical, ml, nlp) {
    this.technical = technical;
    this.ml = ml;
    this.nlp = nlp;
  }

  async latest(options = {}) {
    const limit = clamp(Number(options.limit) || 20, 1, 50);
    const maxPerIndustry = options.maxPerIndustry === undefined
      ? 3
      : clamp(Number(options.maxPerIndustry) || 0, 0, 20);
    const vetoNegative = options.vetoNegative !== false;

    const [techRes, mlRes] = await Promise.all([
      this.technical.latest(1000),
      this.ml.latest(1000, { maxPerIndustry: 0 })
    ]);

    const techList = techRes.picks || [];
    const mlList = mlRes.picks || [];
    const techByCode = new Map(techList.map((item) => [item.code, item]));
    const mlByCode = new Map(mlList.map((item) => [item.code, item]));
    const allCodes = new Set([...techByCode.keys(), ...mlByCode.keys()]);

    const techTotal = Math.max(1, techList.length - 1);
    const mlTotal = Math.max(1, mlList.length - 1);
    const now = Date.now();

    let nlpCachedCount = 0;
    const rawCandidates = [];

    for (const code of allCodes) {
      const techItem = techByCode.get(code) || null;
      const mlItem = mlByCode.get(code) || null;
      const base = mlItem || techItem;
      if (!base) continue;

      const nlpItem = this.nlp && typeof this.nlp.analyzeOne === 'function'
        ? this.nlp.analyzeOne({
            code: base.code,
            name: base.name,
            board: base.board,
            industry: base.industry,
            price: base.price,
            pct: base.pct,
            amount: base.amount
          }, now)
        : null;
      if (nlpItem) nlpCachedCount += 1;

      const techPct = techItem ? (1 - (techItem.rank - 1) / techTotal) * 100 : 0;
      const mlPct = mlItem ? (1 - (mlItem.rank - 1) / mlTotal) * 100 : 0;
      const inTechTop = Boolean(techItem && techPct >= 70);
      const inMlTop = Boolean(mlItem && mlPct >= 70);
      const isVetoed = Boolean(nlpItem && nlpItem.riskFlag);
      const nlpPositive = Boolean(nlpItem && nlpItem.sentiment >= 15 && !isVetoed);
      const nlpScoreNorm = nlpItem ? clamp(50 + nlpItem.sentiment * 0.5, 0, 100) : 50;

      let tier = 'single';
      let tierLabel = '单策领先';
      let bonus = 0;
      if (inTechTop && inMlTop && nlpPositive) {
        tier = 'triple';
        tierLabel = '三策共振';
        bonus = 6;
      } else if (inTechTop && inMlTop) {
        tier = 'dual';
        tierLabel = '双策共振';
        bonus = 3.5;
      } else if ((techPct >= 75 || mlPct >= 75) && nlpPositive) {
        tier = 'event_dual';
        tierLabel = mlPct >= techPct ? 'ML+舆情' : '量价+舆情';
        bonus = 2.5;
      }

      const rawScore = 0.46 * mlPct + 0.44 * techPct + 0.10 * nlpScoreNorm + bonus;
      const score = Number(clamp(rawScore, 0, 100).toFixed(1));

      const tags = [tierLabel];
      if (techItem && techItem.rank <= 30) tags.push('量价#' + techItem.rank);
      if (mlItem && mlItem.rank <= 30) tags.push('ML#' + mlItem.rank);
      if (nlpPositive) tags.push('舆情+' + Math.round(nlpItem.sentiment));
      if (isVetoed && nlpItem.vetoReasons && nlpItem.vetoReasons[0]) {
        tags.push('风控:' + (nlpItem.vetoReasons[0].tags[0] || '负面舆情'));
      }

      const reasons = [];
      if (mlItem) reasons.push('ML #' + mlItem.rank + ' (' + mlItem.score.toFixed(0) + ')');
      if (techItem) reasons.push('量价 #' + techItem.rank + ' (' + techItem.score.toFixed(0) + ')');
      if (nlpItem && nlpItem.evidence && nlpItem.evidence[0]) {
        reasons.push('舆情 ' + (nlpItem.sentiment > 0 ? '+' : '') + Math.round(nlpItem.sentiment) + ' · ' + nlpItem.evidence[0].title.slice(0, 22));
      } else if (nlpItem) {
        reasons.push('舆情中性 (' + Math.round(nlpItem.sentiment) + ')');
      }

      rawCandidates.push({
        code: base.code,
        name: base.name,
        board: base.board,
        industry: base.industry,
        date: base.date,
        price: base.price,
        pct: base.pct,
        amount: base.amount,
        turnover: base.turnover,
        score,
        tier,
        tierLabel,
        vetoed: isVetoed,
        vetoReasons: isVetoed && nlpItem ? nlpItem.vetoReasons : [],
        sources: {
          technical: techItem ? { rank: techItem.rank, score: techItem.score, pct: Number(techPct.toFixed(1)) } : null,
          ml: mlItem ? { rank: mlItem.rank, score: mlItem.score, pct: Number(mlPct.toFixed(1)), prediction: mlItem.prediction } : null,
          nlp: nlpItem
            ? {
                sentiment: nlpItem.sentiment,
                materiality: nlpItem.materiality,
                riskFlag: nlpItem.riskFlag,
                categories: nlpItem.categories || [],
                evidence: nlpItem.evidence ? nlpItem.evidence.slice(0, 2) : []
              }
            : null
        },
        tags: tags.slice(0, 4),
        reason: reasons.join(' · ')
      });
    }

    rawCandidates.sort((a, b) => b.score - a.score);

    const vetoedList = [];
    const eligible = [];
    for (let i = 0; i < rawCandidates.length; i += 1) {
      const item = rawCandidates[i];
      if (vetoNegative && item.vetoed) {
        vetoedList.push({
          ...item,
          preVetoRank: i + 1
        });
        continue;
      }
      eligible.push(item);
    }

    const { selected, droppedByCap } = selectWithIndustryCap(eligible, limit, maxPerIndustry, (item) => item.industry);
    const picks = selected.map((item, index) => ({ ...item, rank: index + 1 }));
    const industrySummary = summarizeIndustries(picks, (item) => item.industry);

    const tripleCount = picks.filter((p) => p.tier === 'triple').length;
    const dualCount = picks.filter((p) => p.tier === 'dual' || p.tier === 'event_dual').length;
    const regime = mlRes.riskControl && mlRes.riskControl.regime ? mlRes.riskControl.regime : null;

    return {
      asOf: mlRes.asOf || techRes.asOf,
      universe: Math.max(techRes.universe || 0, mlRes.universe || 0),
      candidateCount: eligible.length,
      picks,
      vetoed: vetoedList.slice(0, 15),
      summary: {
        tripleCount,
        dualCount,
        vetoedCount: vetoedList.length,
        nlpCachedCount,
        maxPerIndustry,
        droppedByCap,
        industrySummary,
        regime
      },
      method: '三策共振合成 · 46% ML + 44% 量价 + 10% NLP（含负面舆情一票否决与行业上限）',
      updatedAt: Date.now()
    };
  }
}

module.exports = { ResonanceStrategy };
