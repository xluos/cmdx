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

function formatTags(tags) {
  if (!tags?.length) return '—';
  return tags.join(', ');
}

function formatScope(scope) {
  if (!scope) return 'global';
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

function buildTitleBar({ total, filtered, sortMode }) {
  const counts = `${filtered}/${total}`;
  const sortLabel = sortMode === 'score' ? 'smart' : sortMode;
  return `${THEME.title.bold('cmdx')} ${THEME.dim('command launcher')}  ${THEME.accent(`• ${counts}`)}  ${THEME.dim(`sort: ${sortLabel}`)}`;
}

function buildHintLine() {
  return [
    `${THEME.dim('Enter')}: run`,
    `${THEME.dim('Ctrl+E')}: edit/run`,
    `${THEME.dim('Ctrl+C')}: exit`,
    `${THEME.dim('Ctrl+T')}: sort`,
    `${THEME.dim('Ctrl+N')}: add`,
    `${THEME.dim('Ctrl+D')}: delete`,
    `${THEME.dim('Esc')}: exit`
  ].join(THEME.dim('  |  '));
}

function TuiApp({ commands, topK, onResolve }) {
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
      React.createElement(Text, null, buildTitleBar({ total: commands.length, filtered: filtered.length, sortMode })),
      React.createElement(
        Box,
        { flexDirection: 'row', alignItems: 'center', gap: 1 },
        React.createElement(Text, { color: 'gray' }, 'Search'),
        React.createElement(Text, { color: 'gray' }, '›'),
        React.createElement(TextInput, { value: query, onChange: setQuery, placeholder: 'type to filter commands' })
      ),
      React.createElement(
        Text,
        null,
        buildHintLine()
      )
    ),
    recommended.length > 0
      ? React.createElement(
        Box,
        { flexDirection: 'column' },
        React.createElement(Text, null, THEME.label.bold('Recommended')),
        React.createElement(
          Box,
          { flexDirection: 'column' },
          ...recommended.map((cmd) => React.createElement(
            Text,
            { key: cmd.id },
            `${THEME.accentSoft(cmd.title)} ${THEME.dim(cliTruncate(cmd.command, 80))}${cmd.reasons?.length ? THEME.dim(` (${cmd.reasons.join(', ')})`) : ''}`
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
          ? React.createElement(Text, null, THEME.dim('No matches. Try a different query.'))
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
        React.createElement(Text, null, THEME.label.bold('Preview')),
        selected
          ? React.createElement(
            Box,
            { flexDirection: 'column' },
            React.createElement(Text, null, THEME.title.bold(cliTruncate(selected.title, 60))),
            React.createElement(Text, null, cliTruncate(selected.command, 80)),
            React.createElement(Text, null, THEME.dim(selected.description || 'No description')),
            React.createElement(Text, null, `${THEME.label('Tags')}: ${formatTags(selected.tags)}`),
            React.createElement(Text, null, `${THEME.label('Scope')}: ${formatScope(selected.cwdScope)}`),
            React.createElement(Text, null, `${THEME.label('Runs')}: ${selected.stats?.totalRuns ?? 0}  ${THEME.label('Success')}: ${selected.stats?.successRuns ?? 0}`),
            React.createElement(Text, null, `${THEME.label('Last')}: ${selected.stats?.lastRun ?? '—'}`),
            selected.reasons?.length
              ? React.createElement(Text, null, `${THEME.label('Why')}: ${selected.reasons.join(', ')}`)
              : null
          )
          : React.createElement(Text, null, THEME.dim('No selection'))
      )
    )
  );
}

export function runTui({ commands, topK = 5 }) {
  let actionResolver;
  const actionPromise = new Promise((resolve) => {
    actionResolver = resolve;
  });
  
  const onResolve = (action) => {
    actionResolver(action);
  };
  
  // 使用 exitOnCtrlC: false 防止 Ink 自动退出进程
  const app = render(React.createElement(TuiApp, { commands, topK, onResolve }), {
    exitOnCtrlC: false
  });
  
  // 返回 action promise 和 app 实例
  return { action: actionPromise, app };
}
