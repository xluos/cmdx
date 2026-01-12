function daysBetween(isoString) {
  if (!isoString) return Infinity;
  const last = new Date(isoString).getTime();
  const now = Date.now();
  return (now - last) / (1000 * 60 * 60 * 24);
}

export function computeScore(stats, contextMatch, config) {
  const totalRuns = stats.totalRuns ?? 0;
  const successRuns = stats.successRuns ?? 0;
  const lastRun = stats.lastRun;
  const halfLife = config.ranking?.halfLifeDays ?? 14;
  const weights = config.ranking?.weights ?? { F: 0.9, R: 1.2, S: 0.8, C: 1.5 };

  const F = Math.log(1 + totalRuns);
  const R = Math.exp(-daysBetween(lastRun) / halfLife);
  const S = (successRuns + 1) / (totalRuns + 2);
  const C = contextMatch;

  const score = weights.F * F + weights.R * R + weights.S * S + weights.C * C;
  return { score, components: { F, R, S, C } };
}

export function computeContextMatch({ command, context, contextStats, lastContext }) {
  let score = 0;
  const reasons = [];
  if (context?.repoId && contextStats?.some((row) => row.repoId === context.repoId)) {
    score += 1.0;
    reasons.push('same repo');
  }

  if (context?.cwdPrefix && contextStats?.some((row) => row.cwdPrefix === context.cwdPrefix)) {
    score += 0.5;
    reasons.push('cwd match');
  }

  if (context?.stackHints?.length && command?.tags?.length) {
    const hit = command.tags.some((tag) => context.stackHints.includes(tag));
    if (hit) {
      score += 0.2;
      reasons.push('stack tag');
    }
  }

  if (context?.raw?.branch && lastContext?.branch && context.raw.branch === lastContext.branch) {
    score += 0.3;
    reasons.push('same branch');
  }

  return { score, reasons };
}

export function filterByScope(command, context) {
  if (!command?.cwdScope || command.cwdScope === 'global') return true;
  if (command.cwdScope === 'repo') return Boolean(context?.repoId);
  if (command.cwdScope.startsWith('path:')) {
    const pathPrefix = command.cwdScope.slice('path:'.length);
    return context?.raw?.repoRelativeCwd?.startsWith(pathPrefix) || false;
  }
  return true;
}

export function scopePenalty(command, context) {
  if (command?.cwdScope === 'repo' && !context?.repoId) return 0.2;
  return 0;
}

export function buildRankedList({ commands, context, config, contextStatsByCommand, lastContextByCommand }) {
  const ranked = [];
  for (const item of commands) {
    if (!filterByScope(item, context)) continue;
    const match = computeContextMatch({
      command: item,
      context,
      contextStats: contextStatsByCommand.get(item.id) || [],
      lastContext: lastContextByCommand.get(item.id) || null
    });
    const scored = computeScore(item.stats ?? {}, match.score, config);
    ranked.push({
      ...item,
      score: scored.score - scopePenalty(item, context),
      scoreComponents: scored.components,
      reasons: match.reasons
    });
  }
  return ranked;
}
