import React, { useMemo, useState } from 'react';
import { render, Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import SelectInput from 'ink-select-input';
import chalk from 'chalk';
import cliTruncate from 'cli-truncate';
import Fuse from 'fuse.js';

const THEME = {
  accent: chalk.hex('#2B8CBE'),
  accentSoft: chalk.hex('#7FCDBB'),
  warning: chalk.hex('#E6AB02'),
  dim: chalk.hex('#6B7280'),
  label: chalk.hex('#374151'),
  border: chalk.hex('#E0E7FF'),
  title: chalk.hex('#111827')
};

const DEFAULT_I18N = {
  appName: 'cmdx',
  appSubtitle: 'command launcher',
  searchLabel: 'Search',
  searchPlaceholder: 'type to filter commands',
  recommended: 'Recommended',
  preview: 'Preview',
  noMatches: 'No matches. Try a different query.',
  noSelection: 'No selection',
  noDescription: 'No description',
  labels: {
    tags: 'Tags',
    scope: 'Scope',
    runs: 'Runs',
    success: 'Success',
    last: 'Last',
    why: 'Why'
  },
  scope: {
    global: 'global',
    repo: 'repo'
  },
  sort: {
    prefix: 'sort',
    smart: 'smart',
    score: 'score',
    frequency: 'frequency',
    recency: 'recency',
    context: 'context'
  },
  hints: {
    run: 'run',
    editRun: 'edit/run',
    exit: 'exit',
    sort: 'sort',
    add: 'add',
    delete: 'delete'
  },
  reasons: {
    same_repo: 'same repo',
    cwd_match: 'cwd match',
    stack_tag: 'stack tag',
    same_branch: 'same branch'
  },
  emptyText: '—'
};

function resolveI18n(i18n) {
  return { ...DEFAULT_I18N, ...(i18n ?? {}) };
}

function formatTags(tags, i18n) {
  if (!tags?.length) return i18n.emptyText;
  return tags.join(', ');
}

function formatScope(scope, i18n) {
  if (!scope) return i18n.scope.global;
  if (scope === 'global') return i18n.scope.global;
  if (scope === 'repo') return i18n.scope.repo;
  return scope;
}

function sortCommands(commands, mode) {
  const copy = [...commands];
  switch (mode) {
    case 'frequency':
      return copy.sort((a, b) => (b.stats?.totalRuns ?? 0) - (a.stats?.totalRuns ?? 0));
    case 'recency':
      return copy.sort((a, b) => new Date(b.stats?.lastRun ?? 0) - new Date(a.stats?.lastRun ?? 0));
    case 'context':
      return copy.sort((a, b) => (b.scoreComponents?.C ?? 0) - (a.scoreComponents?.C ?? 0));
    case 'score':
    default:
      return copy.sort((a, b) => b.score - a.score);
  }
}

function buildItems(commands) {
  return commands.map((cmd) => ({
    key: String(cmd.id),
    label: THEME.accent(cmd.title),
    value: cmd
  }));
}

function buildTitleBar({ total, filtered, sortMode, i18n }) {
  const counts = `${filtered}/${total}`;
  const sortLabel = sortMode === 'score' ? i18n.sort.smart : i18n.sort[sortMode] ?? sortMode;
  return `${THEME.title.bold(i18n.appName)} ${THEME.dim(i18n.appSubtitle)}  ${THEME.accent(`• ${counts}`)}  ${THEME.dim(`${i18n.sort.prefix}: ${sortLabel}`)}`;
}

function buildHintLine(i18n) {
  return [
    `${THEME.dim('Enter')}: ${i18n.hints.run}`,
    `${THEME.dim('Ctrl+E')}: ${i18n.hints.editRun}`,
    `${THEME.dim('Ctrl+C')}: ${i18n.hints.exit}`,
    `${THEME.dim('Ctrl+T')}: ${i18n.hints.sort}`,
    `${THEME.dim('Ctrl+N')}: ${i18n.hints.add}`,
    `${THEME.dim('Ctrl+D')}: ${i18n.hints.delete}`,
    `${THEME.dim('Esc')}: ${i18n.hints.exit}`
  ].join(THEME.dim('  |  '));
}

function TuiApp({ commands, topK, onResolve, i18n }) {
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState('score');
  const [selected, setSelected] = useState(commands[0] ?? null);

  const fuse = useMemo(() => new Fuse(commands, {
    keys: ['title', 'description', 'command', 'tags'],
    threshold: 0.3
  }), [commands]);

  const filtered = useMemo(() => {
    if (!query) return sortCommands(commands, sortMode);
    const result = fuse.search(query).map((res) => res.item);
    return sortCommands(result, sortMode);
  }, [query, commands, fuse, sortMode]);

  const items = useMemo(() => buildItems(filtered), [filtered]);

  const recommended = useMemo(() => {
    const sorted = sortCommands(commands, 'score');
    return sorted.slice(0, topK);
  }, [commands, topK]);

  useInput((input, key) => {
    if (key.escape) {
      onResolve({ type: 'exit' });
    }
    if (key.ctrl && input === 't') {
      const modes = ['score', 'frequency', 'recency', 'context'];
      const index = modes.indexOf(sortMode);
      setSortMode(modes[(index + 1) % modes.length]);
    }
    if (key.ctrl && input === 'c') {
      onResolve({ type: 'exit' });
    }
    if (key.ctrl && input === 'e' && selected) {
      onResolve({ type: 'editRun', command: selected });
    }
    if (key.ctrl && input === 'd' && selected) {
      onResolve({ type: 'delete', command: selected });
    }
    if (key.ctrl && input === 'n') {
      onResolve({ type: 'add' });
    }
  });

  return React.createElement(
    Box,
    { flexDirection: 'column', gap: 1, padding: 1 },
    React.createElement(
      Box,
      { flexDirection: 'column' },
      React.createElement(Text, null, buildTitleBar({ total: commands.length, filtered: filtered.length, sortMode, i18n })),
      React.createElement(
        Box,
        { flexDirection: 'row', alignItems: 'center', gap: 1 },
        React.createElement(Text, { color: 'gray' }, i18n.searchLabel),
        React.createElement(Text, { color: 'gray' }, '›'),
        React.createElement(TextInput, { value: query, onChange: setQuery, placeholder: i18n.searchPlaceholder })
      ),
      React.createElement(
        Text,
        null,
        buildHintLine(i18n)
      )
    ),
    recommended.length > 0
      ? React.createElement(
        Box,
        { flexDirection: 'column' },
        React.createElement(Text, null, THEME.label.bold(i18n.recommended)),
        React.createElement(
          Box,
          { flexDirection: 'column' },
          ...recommended.map((cmd) => React.createElement(
            Text,
            { key: cmd.id },
            `${THEME.accentSoft(cmd.title)} ${THEME.dim(cliTruncate(cmd.command, 80))}${cmd.reasons?.length ? THEME.dim(` (${cmd.reasons.map((reason) => i18n.reasons[reason] ?? reason).join(', ')})`) : ''}`
          ))
        )
      )
      : null,
    React.createElement(
      Box,
      { flexDirection: 'row', gap: 3 },
      React.createElement(
        Box,
        { flexDirection: 'column', width: 60 },
        items.length === 0
          ? React.createElement(Text, null, THEME.dim(i18n.noMatches))
          : React.createElement(SelectInput, {
            items,
            onSelect: (item) => {
              // 只调用 onResolve，外部会调用 app.unmount()
              onResolve({ type: 'run', command: item.value });
            },
            onHighlight: (item) => setSelected(item.value)
          })
      ),
      React.createElement(
        Box,
        { flexDirection: 'column', flexGrow: 1, borderStyle: 'round', borderColor: 'gray', paddingX: 1 },
        React.createElement(Text, null, THEME.label.bold(i18n.preview)),
        selected
          ? React.createElement(
            Box,
            { flexDirection: 'column' },
            React.createElement(Text, null, THEME.title.bold(cliTruncate(selected.title, 60))),
            React.createElement(Text, null, cliTruncate(selected.command, 80)),
            React.createElement(Text, null, THEME.dim(selected.description || i18n.noDescription)),
            React.createElement(Text, null, `${THEME.label(i18n.labels.tags)}: ${formatTags(selected.tags, i18n)}`),
            React.createElement(Text, null, `${THEME.label(i18n.labels.scope)}: ${formatScope(selected.cwdScope, i18n)}`),
            React.createElement(Text, null, `${THEME.label(i18n.labels.runs)}: ${selected.stats?.totalRuns ?? 0}  ${THEME.label(i18n.labels.success)}: ${selected.stats?.successRuns ?? 0}`),
            React.createElement(Text, null, `${THEME.label(i18n.labels.last)}: ${selected.stats?.lastRun ?? i18n.emptyText}`),
            selected.reasons?.length
              ? React.createElement(Text, null, `${THEME.label(i18n.labels.why)}: ${selected.reasons.map((reason) => i18n.reasons[reason] ?? reason).join(', ')}`)
              : null
          )
          : React.createElement(Text, null, THEME.dim(i18n.noSelection))
      )
    )
  );
}

export function runTui({ commands, topK = 5, i18n }) {
  const resolvedI18n = resolveI18n(i18n);
  let actionResolver;
  const actionPromise = new Promise((resolve) => {
    actionResolver = resolve;
  });
  
  const onResolve = (action) => {
    actionResolver(action);
  };
  
  // 使用 exitOnCtrlC: false 防止 Ink 自动退出进程
  const app = render(React.createElement(TuiApp, { commands, topK, onResolve, i18n: resolvedI18n }), {
    exitOnCtrlC: false
  });
  
  // 返回 action promise 和 app 实例
  return { action: actionPromise, app };
}
