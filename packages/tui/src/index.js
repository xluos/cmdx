import React, { useMemo, useState } from 'react';
import { render, Box, Text, useApp, useInput } from 'ink';
import TextInput from 'ink-text-input';
import SelectInput from 'ink-select-input';
import chalk from 'chalk';
import cliTruncate from 'cli-truncate';
import Fuse from 'fuse.js';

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
    label: `${cmd.title}  ${chalk.dim(cmd.command)}`,
    value: cmd
  }));
}

function TuiApp({ commands, topK, onResolve }) {
  const { exit, unmount } = useApp();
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
      unmount();
    }
    if (key.ctrl && input === 't') {
      const modes = ['score', 'frequency', 'recency', 'context'];
      const index = modes.indexOf(sortMode);
      setSortMode(modes[(index + 1) % modes.length]);
    }
    if (key.ctrl && input === 'c' && selected) {
      onResolve({ type: 'copy', command: selected });
      unmount();
    }
    if (key.ctrl && input === 'e' && selected) {
      onResolve({ type: 'editRun', command: selected });
      unmount();
    }
    if (key.ctrl && input === 'd' && selected) {
      onResolve({ type: 'delete', command: selected });
      unmount();
    }
    if (key.ctrl && input === 'n') {
      onResolve({ type: 'add' });
      unmount();
    }
  });

  return React.createElement(
    Box,
    { flexDirection: 'column', gap: 1 },
    React.createElement(
      Box,
      { flexDirection: 'column' },
      React.createElement(Text, null, `${chalk.bold('cmdx')} ${chalk.dim('search & run')}`),
      React.createElement(
        Text,
        null,
        'Search: ',
        React.createElement(TextInput, { value: query, onChange: setQuery })
      ),
      React.createElement(
        Text,
        null,
        chalk.dim(`Sort: ${sortMode}  |  Enter run  Ctrl+E edit/run  Ctrl+C copy  Ctrl+T sort  Ctrl+N add  Ctrl+D delete`)
      )
    ),
    recommended.length > 0
      ? React.createElement(
        Box,
        { flexDirection: 'column' },
        React.createElement(Text, null, chalk.bold('Recommended')),
        React.createElement(
          Box,
          { flexDirection: 'column' },
          ...recommended.map((cmd) => React.createElement(
            Text,
            { key: cmd.id },
            `${chalk.green(cmd.title)} ${chalk.dim(cmd.command)} ${cmd.reasons?.length ? chalk.dim(`(${cmd.reasons.join(', ')})`) : ''}`
          ))
        )
      )
      : null,
    React.createElement(
      Box,
      { flexDirection: 'row', gap: 4 },
      React.createElement(
        Box,
        { flexDirection: 'column', width: 60 },
        items.length === 0
          ? React.createElement(Text, null, chalk.dim('No matches'))
          : React.createElement(SelectInput, {
            items,
            onSelect: (item) => {
              onResolve({ type: 'run', command: item.value });
              // 使用 unmount 而不是 exit，避免进程退出
              unmount();
            },
            onHighlight: (item) => setSelected(item.value)
          })
      ),
      React.createElement(
        Box,
        { flexDirection: 'column', flexGrow: 1 },
        React.createElement(Text, null, chalk.bold('Preview')),
        selected
          ? React.createElement(
            Box,
            { flexDirection: 'column' },
            React.createElement(Text, null, chalk.bold(selected.title)),
            React.createElement(Text, null, cliTruncate(selected.command, 80)),
            React.createElement(Text, null, chalk.dim(selected.description || 'No description')),
            React.createElement(Text, null, `Tags: ${formatTags(selected.tags)}`),
            React.createElement(Text, null, `Scope: ${formatScope(selected.cwdScope)}`),
            React.createElement(Text, null, `Runs: ${selected.stats?.totalRuns ?? 0}  Success: ${selected.stats?.successRuns ?? 0}`),
            React.createElement(Text, null, `Last: ${selected.stats?.lastRun ?? '—'}`),
            selected.reasons?.length
              ? React.createElement(Text, null, `Why: ${selected.reasons.join(', ')}`)
              : null
          )
          : React.createElement(Text, null, chalk.dim('No selection'))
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
