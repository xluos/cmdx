#!/usr/bin/env node
import fs from 'node:fs';
import { Command } from 'commander';
import prompts from 'prompts';
import chalk from 'chalk';
import clipboardy from 'clipboardy';
import { loadConfig, captureContext, extractTemplateVars, applyTemplate } from '@cmdx/core';
import { Storage } from '@cmdx/storage';
import { buildRankedList } from '@cmdx/reco';
import { runCommand } from '@cmdx/shell';
import { runTui } from '@cmdx/tui';


const program = new Command();

function parseTags(input) {
  if (!input) return [];
  return input.split(',').map((t) => t.trim()).filter(Boolean);
}

function detectDangerous(command) {
  const patterns = [
    /rm\s+-rf\s+\//i,
    /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    /\bmkfs\b/i
  ];
  return patterns.some((re) => re.test(command));
}

function preparePromptInput() {
  if (!process.stdin.isTTY) return;
  try {
    if (typeof process.stdin.ref === 'function') {
      // Ink may unref stdin on unmount; ref it so prompts keep the event loop alive.
      process.stdin.ref();
    }
    if (process.stdin.isRaw) {
      process.stdin.setRawMode(false);
    }
    if (process.stdin.isPaused()) {
      process.stdin.resume();
    }
  } catch {}
}

async function runPrompt(questions, options) {
  preparePromptInput();
  try {
    return await prompts(questions, options);
  } finally {
    if (process.stdin.isTTY && typeof process.stdin.unref === 'function') {
      process.stdin.unref();
    }
  }
}

async function promptForTemplateValues(templateVars) {
  const responses = {};
  for (const variable of templateVars) {
    try {
      const answer = await runPrompt({
        type: 'text',
        name: 'value',
        message: `Value for ${variable.name}`,
        initial: variable.defaultValue ?? ''
      });
      if (!answer || answer.value === undefined) {
        // 用户取消，使用默认值
        responses[variable.name] = variable.defaultValue ?? '';
      } else {
        responses[variable.name] = answer.value ?? variable.defaultValue ?? '';
      }
    } catch (error) {
      // 处理 prompts 抛出的错误（包括取消操作），使用默认值
      responses[variable.name] = variable.defaultValue ?? '';
    }
  }
  return responses;
}

async function confirmRun(command, config, stats) {
  const isDangerous = config.safety?.confirmOnDangerousPatterns && detectDangerous(command);
  const hasSudo = config.safety?.confirmOnSudo && /\bsudo\b/.test(command);
  const isFirstRun = !stats || (stats.totalRuns ?? 0) === 0;
  if (!isDangerous && !hasSudo && !isFirstRun) {
    return true;
  }
  const reasons = [];
  if (isDangerous) reasons.push('dangerous pattern');
  if (hasSudo) reasons.push('sudo');
  if (isFirstRun) reasons.push('first run');
  
  // 确保 stdin 可用
  if (!process.stdin.isTTY) {
    return false;
  }
  
  try {
    // 使用 prompts 的第二个参数来传递选项，包括 onCancel
    const response = await runPrompt({
      type: 'confirm',
      name: 'value',
      message: `Confirm run (${reasons.join(', ')}): ${command}`,
      initial: false
    }, {
      onCancel: () => {
        // 返回 false 表示取消，不要退出进程
        return false;
      }
    });
    
    // 检查 response 是否存在，以及 response.value 的值
    if (!response || response.value === undefined) {
      return false;
    }
    
    return Boolean(response.value);
  } catch (error) {
    // 处理 prompts 抛出的错误（包括取消操作）
    return false;
  }
}

async function runCommandWithTracking({ commandRecord, storage, config, dryRun = false, skipConfirm = false }) {
  const context = config.context?.enable ? await captureContext({ config }) : null;
  const contextId = context ? storage.upsertContextSnapshot(context) : null;
  const startedAt = new Date().toISOString();
  let exitCode = 0;
  let success = true;
  let aborted = false;
  const start = Date.now();

  if (dryRun) {
    console.log(commandRecord.command);
    return;
  }

  if (!skipConfirm) {
    const ok = await confirmRun(commandRecord.command, config, commandRecord.stats);
    if (!ok) {
      console.log(chalk.yellow('Cancelled'));
      return;
    }
  }

  try {
    await runCommand(commandRecord.command, { shell: true });
  } catch (error) {
    exitCode = error.exitCode ?? 1;
    success = false;
    if (error.isCanceled) aborted = true;
  } finally {
    try {
      const endedAt = new Date().toISOString();
      storage.addUsageEvent({
        commandId: commandRecord.id,
        contextId,
        startedAt,
        endedAt,
        durationMs: Date.now() - start,
        exitCode,
        success: success ? 1 : 0,
        aborted: aborted ? 1 : 0
      });
    } catch (error) {
      // 不抛出错误，避免影响主流程
    }
  }
}

async function promptAdd(storage) {
  let response;
  try {
    response = await runPrompt([
      { type: 'text', name: 'title', message: 'Title/alias' },
      { type: 'text', name: 'command', message: 'Command' },
      { type: 'text', name: 'description', message: 'Description', initial: '' },
      { type: 'text', name: 'tags', message: 'Tags (comma separated)', initial: '' },
      {
        type: 'select',
        name: 'cwdScope',
        message: 'Scope',
        choices: [
          { title: 'global', value: 'global' },
          { title: 'repo', value: 'repo' },
          { title: 'path prefix', value: 'path:' }
        ]
      },
      { type: (prev) => (prev === 'path:' ? 'text' : null), name: 'pathPrefix', message: 'Path prefix (repo relative)' }
    ]);
  } catch (error) {
    // 处理 prompts 抛出的错误（包括取消操作）
    console.log(chalk.yellow('Cancelled'));
    return;
  }

  if (!response || !response.title || !response.command) {
    console.log(chalk.yellow('Cancelled'));
    return;
  }

  const cwdScope = response.cwdScope === 'path:'
    ? `path:${response.pathPrefix || ''}`
    : response.cwdScope;

  const templateVars = extractTemplateVars(response.command || '');
  const existing = storage.getCommandByIdOrTitle(response.title);
  if (existing) {
    let overwrite;
    try {
      overwrite = await runPrompt({
        type: 'confirm',
        name: 'value',
        message: `Title "${response.title}" exists. Update it?`,
        initial: false
      });
    } catch (error) {
      // 处理 prompts 抛出的错误（包括取消操作）
      console.log(chalk.yellow('Cancelled'));
      return;
    }
    if (!overwrite || !overwrite.value) {
      console.log(chalk.yellow('Cancelled'));
      return;
    }
    storage.updateCommand(existing.id, {
      title: response.title,
      command: response.command,
      description: response.description,
      tags: parseTags(response.tags),
      cwdScope,
      envScope: null,
      templateVars
    });
    return;
  }

  storage.addCommand({
    title: response.title,
    command: response.command,
    description: response.description,
    tags: parseTags(response.tags),
    cwdScope,
    envScope: null,
    templateVars
  });
}

async function promptEdit(storage, input) {
  const command = storage.getCommandByIdOrTitle(input);
  if (!command) {
    console.log(chalk.red('Command not found'));
    return;
  }
  let response;
  try {
    response = await runPrompt([
      { type: 'text', name: 'title', message: 'Title/alias', initial: command.title },
      { type: 'text', name: 'command', message: 'Command', initial: command.command },
      { type: 'text', name: 'description', message: 'Description', initial: command.description ?? '' },
      { type: 'text', name: 'tags', message: 'Tags (comma separated)', initial: command.tags.join(', ') }
    ]);
  } catch (error) {
    // 处理 prompts 抛出的错误（包括取消操作）
    console.log(chalk.yellow('Cancelled'));
    return;
  }

  if (!response) {
    console.log(chalk.yellow('Cancelled'));
    return;
  }

  const templateVars = extractTemplateVars(response.command || '');
  storage.updateCommand(command.id, {
    title: response.title,
    command: response.command,
    description: response.description,
    tags: parseTags(response.tags),
    templateVars
  });
}

async function runTuiFlow({ storage, config }) {
  while (true) {
    const context = config.context?.enable ? await captureContext({ config }) : null;
    const commands = storage.listCommandsWithStats();
    const contextStatsByCommand = new Map();
    const lastContextByCommand = new Map();
    for (const cmd of commands) {
      contextStatsByCommand.set(cmd.id, storage.getCommandContextStats(cmd.id));
      lastContextByCommand.set(cmd.id, storage.getLastContextForCommand(cmd.id));
    }

    const ranked = buildRankedList({
      commands,
      context,
      config,
      contextStatsByCommand,
      lastContextByCommand
    });

    const { action: actionPromise, app } = runTui({ commands: ranked, topK: config.ui?.topK ?? 5 });
    const action = await actionPromise;

    // 组件内部只调用 onResolve，外部调用 app.unmount() 卸载 TUI
    app.unmount();

    if (!action || action.type === 'exit') return;

    if (action.type === 'add') {
      try {
        await promptAdd(storage);
      } catch (error) {
        return;
      }
      return;
    }

    const cmd = action.command;
    if (!cmd) return;

    if (action.type === 'copy') {
      await clipboardy.write(cmd.command);
      console.log(chalk.green('Copied to clipboard'));
      return;
    }

    if (action.type === 'delete') {
      storage.deleteCommand(cmd.id);
      continue;
    }

    if (action.type === 'editRun') {
      let response;
      try {
        response = await runPrompt({
          type: 'text',
          name: 'command',
          message: 'Edit command',
          initial: cmd.command
        });
      } catch (error) {
        // 处理 prompts 抛出的错误（包括取消操作）
        console.log(chalk.yellow('Cancelled'));
        return;
      }
      if (!response || !response.command) {
        console.log(chalk.yellow('Cancelled'));
        return;
      }
      const edited = { ...cmd, command: response.command };
      await runCommandWithTracking({ commandRecord: edited, storage, config });
      return;
    }

    if (action.type === 'run') {
      // TUI 退出后，给一点时间让终端恢复
      await new Promise(resolve => setTimeout(resolve, 100));
      let commandToRun = cmd.command;
      if (cmd.templateVars?.length) {
        const values = await promptForTemplateValues(cmd.templateVars);
        commandToRun = applyTemplate(cmd.command, values);
      }
      await runCommandWithTracking({ commandRecord: { ...cmd, command: commandToRun }, storage, config });
      return;
    }
  }
}

program
  .name('cmdx')
  .description('Command bookmarks with TUI launcher')
  .version('0.1.0');

program.argument('[idOrTitle]');

program
  .command('add')
  .description('Add a command')
  .argument('[title]')
  .option('--cmd <command>', 'Command string')
  .option('--tag <tag>', 'Tag (repeatable)', (value, previous) => {
    if (!previous) return [value];
    return [...previous, value];
  })
  .option('--scope <scope>', 'Scope (global|repo|path:<prefix>)', 'global')
  .action(async (title, options) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    if (title && options.cmd) {
      const templateVars = extractTemplateVars(options.cmd);
      const existing = storage.getCommandByIdOrTitle(title);
      if (existing) {
        storage.updateCommand(existing.id, {
          title,
          command: options.cmd,
          description: '',
          tags: options.tag ?? [],
          cwdScope: options.scope,
          envScope: null,
          templateVars
        });
        return;
      }
      storage.addCommand({
        title,
        command: options.cmd,
        description: '',
        tags: options.tag ?? [],
        cwdScope: options.scope,
        envScope: null,
        templateVars
      });
      return;
    }
    await promptAdd(storage);
  });

program
  .command('edit')
  .argument('<idOrTitle>')
  .description('Edit a command')
  .action(async (input) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    await promptEdit(storage, input);
  });

program
  .command('rm')
  .argument('<idOrTitle>')
  .description('Remove a command')
  .action(async (input) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    const command = storage.getCommandByIdOrTitle(input);
    if (!command) {
      console.log(chalk.red('Command not found'));
      return;
    }
    storage.deleteCommand(command.id);
  });

program
  .command('list')
  .alias('ls')
  .option('--json', 'Output JSON')
  .description('List commands')
  .action(async (options) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    const items = storage.listCommandsWithStats();
    if (options.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    for (const item of items) {
      console.log(`${item.id}\t${item.title}\t${item.command}`);
    }
  });

program
  .command('run')
  .argument('<idOrTitle>')
  .option('--dry-run', 'Print without executing')
  .description('Run a command by id or title')
  .action(async (input, options) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    const cmd = storage.getCommandByIdOrTitle(input);
    if (!cmd) {
      console.log(chalk.red('Command not found'));
      return;
    }
    let commandToRun = cmd.command;
    if (cmd.templateVars?.length) {
      const values = await promptForTemplateValues(cmd.templateVars);
      commandToRun = applyTemplate(cmd.command, values);
    }
    await runCommandWithTracking({ commandRecord: { ...cmd, command: commandToRun }, storage, config, dryRun: options.dryRun });
  });

program
  .command('import')
  .description('Import commands from JSON')
  .argument('<file>')
  .action(async (file) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    const raw = await fs.promises.readFile(file, 'utf-8');
    const data = JSON.parse(raw);
    for (const item of data) {
      const templateVars = extractTemplateVars(item.command || '');
      storage.addCommand({
        title: item.title,
        command: item.command,
        description: item.description,
        tags: item.tags ?? [],
        cwdScope: item.cwdScope ?? 'global',
        envScope: item.envScope ?? null,
        templateVars
      });
    }
  });

program
  .command('export')
  .description('Export commands to JSON')
  .argument('<file>')
  .action(async (file) => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    const items = storage.listCommands();
    await fs.promises.writeFile(file, JSON.stringify(items, null, 2));
  });

program
  .command('doctor')
  .description('Run diagnostics')
  .action(async () => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    console.log(`DB: ${config.dbPath}`);
    console.log(`Commands: ${storage.listCommands().length}`);
  });

program
  .command('completion')
  .description('Shell completion helpers')
  .argument('action')
  .action((action) => {
    if (action === 'install') {
      console.log('Completion install is not implemented yet.');
      return;
    }
    console.log('Unknown completion action.');
  });

program
  .command('privacy')
  .description('Show data collection settings')
  .action(async () => {
    const config = await loadConfig();
    console.log(JSON.stringify({
      contextEnabled: config.context?.enable,
      storeAbsolutePaths: config.context?.storeAbsolutePaths,
      embeddingProvider: config.embedding?.provider
    }, null, 2));
  });

program
  .command('purge')
  .description('Clear usage and context data')
  .action(async () => {
    const config = await loadConfig();
    const storage = new Storage(config.dbPath);
    storage.purgeUsageAndContext();
    console.log(chalk.yellow('Usage and context data cleared.'));
  });

program
  .action(async (idOrTitle) => {
    try {
      const config = await loadConfig();
      const storage = new Storage(config.dbPath);
      const input = idOrTitle;
      if (input) {
        const cmd = storage.getCommandByIdOrTitle(input);
        if (!cmd) {
          console.log(chalk.red('Command not found'));
          return;
        }
        let commandToRun = cmd.command;
        if (cmd.templateVars?.length) {
          const values = await promptForTemplateValues(cmd.templateVars);
          commandToRun = applyTemplate(cmd.command, values);
        }
        await runCommandWithTracking({
          commandRecord: { ...cmd, command: commandToRun },
          storage,
          config,
          skipConfirm: true
        });
        return;
      }
      await runTuiFlow({ storage, config });
    } catch (error) {
      console.error('Error:', error);
      process.exit(1);
    }
  });

program.parseAsync(process.argv).catch((error) => {
  console.error('Parse error:', error);
  process.exit(1);
});
