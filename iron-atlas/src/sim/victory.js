/* Iron Atlas · B9 胜负结算（纯函数，无 DOM/存储/系统时钟）
 * 即时判定：本国投降 → 败北（capitulated）；其余国家全部投降 → 征服胜利（conquest）；
 * 本国控制世界胜利点比例 ≥ vpShareWin → 霸权胜利（vp_hegemony）。
 * 到期判定：第 warDeadlineDays 日仍未分出胜负时，按胜利点/存活师人力/工业能力加权分数（rules.victory.scoreWeights）
 * 比较各国得分：最高者胜，最高分并列则平局。结算写入 S.result 并将 S.status 置为 'finished'，发出 game.finished。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.victory || !IA.sim.politics) return;
  const rules = IA.data.rules;
  const V = rules.victory;
  const politics = IA.sim.politics;
  const roundTo = politics.roundTo || ((v, d) => Math.round(v * Math.pow(10, d || 0)) / Math.pow(10, d || 0));

  function pushLog(S, entry) {
    if (!Array.isArray(S.log)) return;
    S.log.push(entry);
    const max = (rules.combat && rules.combat.maxLogEntries) || 200;
    if (S.log.length > max) S.log.splice(0, S.log.length - max);
  }
  function rawScore(S, country) {
    let vp = 0;
    for (const p of S.provinces) if (p.controller === country.id) vp += (Number(p.vp) || 0);
    let manpower = 0, divisions = 0;
    for (const d of country.divisions || []) {
      manpower += Math.max(0, Number(d.manpower) || 0);
      divisions++;
    }
    let industry = 0;
    for (const r of S.regions || []) {
      if (r.owner !== country.id) continue;
      industry += (Number(r.civilianFactories) || 0) + (Number(r.militaryFactories) || 0);
    }
    return { vp, manpower, divisions, industry };
  }
  function scoreTable(S) {
    const raws = S.countries.map(c => ({ country: c, raw: rawScore(S, c) }));
    let maxVp = 0, maxMan = 0, maxInd = 0;
    for (const r of raws) {
      maxVp = Math.max(maxVp, r.raw.vp);
      maxMan = Math.max(maxMan, r.raw.manpower);
      maxInd = Math.max(maxInd, r.raw.industry);
    }
    const w = V.scoreWeights;
    const rows = raws.map(r => {
      const vpShare = maxVp > 0 ? r.raw.vp / maxVp : 0;
      const manShare = maxMan > 0 ? r.raw.manpower / maxMan : 0;
      const indShare = maxInd > 0 ? r.raw.industry / maxInd : 0;
      const score = roundTo(vpShare * w.vp + manShare * w.manpower + indShare * w.industry, V.scoreDigits || 4);
      return {
        countryId: r.country.id, countryName: r.country.name, short: r.country.short,
        vp: r.raw.vp, manpower: r.raw.manpower, divisions: r.raw.divisions, industry: r.raw.industry,
        vpShare: roundTo(vpShare, 4), manpowerShare: roundTo(manShare, 4), industryShare: roundTo(indShare, 4),
        score: score, capitulated: !!r.country.capitulated
      };
    });
    rows.sort((a, b) => (b.score - a.score) || String(a.countryId).localeCompare(String(b.countryId), 'en'));
    return rows;
  }
  function score(S, countryId) {
    const rows = scoreTable(S);
    return rows.find(r => r.countryId === countryId) || null;
  }
  function finish(S, outcome, route, winnerId, scores, extra, events) {
    const day = politics.dayNumber(S.clock);
    const player = S.countries.find(c => c.id === S.playerId) || null;
    const winner = winnerId ? S.countries.find(c => c.id === winnerId) : null;
    const result = {
      outcome: outcome, route: route, day: day, clock: S.clock,
      playerId: S.playerId, playerName: player ? player.name : S.playerId,
      winnerId: winner ? winner.id : null, winnerName: winner ? winner.name : null,
      scores: scores.map(r => ({ ...r })),
      scoreWeights: { ...V.scoreWeights },
      worldConfig: S.worldConfig ? { ...S.worldConfig } : null,
      stats: S.stats ? { ...S.stats } : {},
      reason: extra && extra.reason ? extra.reason : ''
    };
    S.status = 'finished';
    S.result = result;
    pushLog(S, { clock: S.clock, day, type: 'game.finished', outcome: outcome, route: route, winnerId: result.winnerId });
    if (events) events.push({ type: 'game.finished', clock: S.clock, day, ...result });
    return result;
  }
  function tickHour(S) {
    const events = [];
    if (!S || S.status !== 'playing' || !Array.isArray(S.countries)) return events;
    const player = S.countries.find(c => c.id === S.playerId);
    if (!player) return events;
    const day = politics.dayNumber(S.clock);
    const others = S.countries.filter(c => c.id !== S.playerId);
    if (player.capitulated) {
      finish(S, 'defeat', 'capitulated', null, scoreTable(S), { reason: '本国已投降' }, events);
      return events;
    }
    if (others.length && others.every(c => c.capitulated)) {
      finish(S, 'victory', 'conquest', S.playerId, scoreTable(S), { reason: '其余势力全部投降' }, events);
      return events;
    }
    let totalVp = 0, playerVp = 0;
    for (const p of S.provinces) {
      totalVp += Number(p.vp) || 0;
      if (p.controller === S.playerId) playerVp += Number(p.vp) || 0;
    }
    const share = totalVp > 0 ? playerVp / totalVp : 0;
    if (others.length && share >= V.vpShareWin - 1e-9) {
      finish(S, 'victory', 'vp_hegemony', S.playerId, scoreTable(S), { reason: `控制世界胜利点 ${Math.round(share * 100)}%（门槛 ${Math.round(V.vpShareWin * 100)}%）`, vpShare: roundTo(share, 4) }, events);
      return events;
    }
    if (day >= V.warDeadlineDays) {
      const rows = scoreTable(S);
      let winnerId = null, outcome = 'draw', topCount = 0;
      if (rows.length) {
        const top = rows[0].score;
        topCount = rows.filter(r => Math.abs(r.score - top) < 1e-9).length;
        if (topCount === 1) {
          winnerId = rows[0].countryId;
          outcome = winnerId === S.playerId ? 'victory' : 'defeat';
        } else {
          winnerId = null; outcome = 'draw';
        }
      }
      finish(S, outcome, 'deadline_score', winnerId, rows, { reason: `到达战争期限第 ${V.warDeadlineDays} 日，按胜利点 ${Math.round(V.scoreWeights.vp * 100)}% / 人力 ${Math.round(V.scoreWeights.manpower * 100)}% / 工业 ${Math.round(V.scoreWeights.industry * 100)}% 加权判定`, topTie: topCount > 1 }, events);
    }
    return events;
  }

  IA.sim.victory = Object.freeze({ rawScore, scoreTable, score, tickHour, finish });
})(typeof window !== 'undefined' ? window : globalThis);
