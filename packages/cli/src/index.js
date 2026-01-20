#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import prompts from 'prompts';
import chalk from 'chalk';
import Table from 'cli-table3';
import clipboardy from 'clipboardy';
import { loadConfig, loadConfigWithPath, ensureDirForFile, captureContext, extractTemplateVars, applyTemplate } from '@cmdx/core';
import { Storage } from '@cmdx/storage';
import { buildRankedList } from '@cmdx/reco';
import { runCommand } from '@cmdx/shell';
import { runTui } from '@cmdx/tui';

const program = new Command();
const DEFAULT_CONFIG_PATH = path.join(os.homedir(), '.cmdxrc.json');
const SUPPORTED_LANGUAGES = new Set(['en', 'zh']);

const I18N = {
  en: {
    cli: {
      appDescription: 'Command bookmarks with TUI launcher',
      prompts: {
        title: 'Title/alias',
        command: 'Command',
        description: 'Description',
        tags: 'Tags (comma separated)',
        scope: 'Scope',
        pathPrefix: 'Path prefix (repo relative)'
      },
      scopeChoices: {
        global: 'global',
        repo: 'repo',
        path: 'path prefix'
      },
      messages: {
        cancelled: 'Cancelled',
        commandNotFound: 'Command not found',
        copied: 'Copied to clipboard',
        completionInstallMissing: 'Completion install is not implemented yet.',
        completionUnknown: 'Unknown completion action.',
        usageCleared: 'Usage and context data cleared.',
        doctorDb: (dbPath) => `DB: ${dbPath}`,
        doctorCommands: (count) => `Commands: ${count}`,
        error: 'Error',
        parseError: 'Parse error',
        languageCurrent: (lang) => `Current language: ${lang}`,
        languageSet: (lang, filepath) => `Language set to ${lang} (config: ${filepath})`,
        languageInvalid: (lang) => `Unsupported language: ${lang}. Use en or zh.`,
        languageWriteFailed: (filepath) => `Failed to update config: ${filepath}`
      },
      confirmReasons: {
        dangerous: 'dangerous pattern',
        sudo: 'sudo',
        firstRun: 'first run'
      },
      confirmRun: (reasons, command) => `Confirm run (${reasons.join(', ')}): ${command}`,
      valueFor: (name) => `Value for ${name}`,
      titleExists: (title) => `Title "${title}" exists. Update it?`,
      editCommand: 'Edit command',
      commands: {
        add: 'Add a command',
        edit: 'Edit a command',
        rm: 'Remove a command',
        list: 'List commands',
        run: 'Run a command by id or title',
        import: 'Import commands from JSON',
        export: 'Export commands to JSON',
        doctor: 'Run diagnostics',
        completion: 'Shell completion helpers',
        privacy: 'Show data collection settings',
        purge: 'Clear usage and context data',
        lang: 'Set interface language'
      },
      options: {
        cmd: 'Command string',
        tag: 'Tag (repeatable)',
        scope: 'Scope (global|repo|path:<prefix>)',
        json: 'Output JSON',
        dryRun: 'Print without executing'
      }
    },
    tui: {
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
    }
  },
  zh: {
    cli: {
      appDescription: '带有 TUI 启动器的命令书签工具',
      prompts: {
        title: '标题/别名',
        command: '命令',
        description: '说明',
        tags: '标签（逗号分隔）',
        scope: '作用域',
        pathPrefix: '路径前缀（仓库相对路径）'
      },
      scopeChoices: {
        global: '全局',
        repo: '仓库',
        path: '路径前缀'
      },
      messages: {
        cancelled: '已取消',
        commandNotFound: '未找到命令',
        copied: '已复制到剪贴板',
        completionInstallMissing: '补全安装尚未实现。',
        completionUnknown: '未知的补全操作。',
        usageCleared: '使用记录和上下文数据已清空。',
        doctorDb: (dbPath) => `数据库：${dbPath}`,
        doctorCommands: (count) => `命令数：${count}`,
        error: '错误',
        parseError: '解析错误',
        languageCurrent: (lang) => `当前语言：${lang}`,
        languageSet: (lang, filepath) => `语言已设置为 ${lang}（配置：${filepath}）`,
        languageInvalid: (lang) => `不支持的语言：${lang}。可选：en 或 zh。`,
        languageWriteFailed: (filepath) => `写入配置失败：${filepath}`
      },
      confirmReasons: {
        dangerous: '危险模式',
        sudo: 'sudo',
        firstRun: '首次运行'
      },
      confirmRun: (reasons, command) => `确认执行（${reasons.join(', ')}）：${command}`,
      valueFor: (name) => `变量 ${name} 的值`,
      titleExists: (title) => `标题 "${title}" 已存在，是否更新？`,
      editCommand: '编辑命令',
      commands: {
        add: '添加命令',
        edit: '编辑命令',
        rm: '删除命令',
        list: '列出命令',
        run: '通过 id 或标题运行命令',
        import: '从 JSON 导入命令',
        export: '导出命令到 JSON',
        doctor: '运行诊断',
        completion: 'Shell 补全相关',
        privacy: '显示数据采集设置',
        purge: '清理使用记录和上下文数据',
        lang: '设置界面语言'
      },
      options: {
        cmd: '命令内容',
        tag: '标签（可重复）',
        scope: '作用域（global|repo|path:<prefix>）',
        json: '输出 JSON',
        dryRun: '仅输出不执行'
      }
    },
    tui: {
      appName: 'cmdx',
      appSubtitle: '命令启动器',
      searchLabel: '搜索',
      searchPlaceholder: '输入关键词过滤命令',
      recommended: '推荐',
      preview: '预览',
      noMatches: '没有匹配结果，试试其他关键词。',
      noSelection: '无选择',
      noDescription: '暂无说明',
      labels: {
        tags: '标签',
        scope: '作用域',
        runs: '运行',
        success: '成功',
        last: '最近',
        why: '原因'
      },
      scope: {
        global: '全局',
        repo: '仓库'
      },
      sort: {
        prefix: '排序',
        smart: '智能',
        score: '得分',
        frequency: '频率',
        recency: '最近',
        context: '上下文'
      },
      hints: {
        run: '运行',
        editRun: '编辑后运行',
        exit: '退出',
        sort: '排序',
        add: '新增',
        delete: '删除'
      },
      reasons: {
        same_repo: '同仓库',
        cwd_match: '路径匹配',
        stack_tag: '技术栈标签',
        same_branch: '同分支'
      },
      emptyText: '—'
    }
  }
};

function resolveI18n(config) {
  const lang = config?.ui?.language ?? 'en';
  return I18N[lang] ?? I18N.en;
}

function normalizeLanguage(input) {
  if (!input) return null;
  return input.toLowerCase();
}

function resolveConfigWriteTarget(foundPath) {
  if (!foundPath) return DEFAULT_CONFIG_PATH;
  if (path.basename(foundPath) === 'package.json') return foundPath;
  const ext = path.extname(foundPath);
  if (ext === '.json' || path.basename(foundPath) === '.cmdxrc') return foundPath;
  return DEFAULT_CONFIG_PATH;
}

async function readConfigContainer(filepath) {
  try {
    await fs.promises.access(filepath);
  } catch {
    return { type: 'json', data: {}, config: {} };
  }
  const raw = await fs.promises.readFile(filepath, 'utf-8');
  const data = JSON.parse(raw);
  if (path.basename(filepath) === 'package.json') {
    return { type: 'package', data, config: data.cmdx ?? {} };
  }
  return { type: 'json', data, config: data };
}

async function writeConfigContainer(container, filepath) {
  ensureDirForFile(filepath);
  if (container.type === 'package') {
    await fs.promises.writeFile(filepath, JSON.stringify(container.data, null, 2));
    return;
  }
  await fs.promises.writeFile(filepath, JSON.stringify(container.data, null, 2));
}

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

async function safePrompt(questions, options) {
  try {
    return await runPrompt(questions, options);
  } catch {
    return null;
  }
}

async function withStorage(run) {
  const config = await loadConfig();
  const i18n = resolveI18n(config);
  const storage = new Storage(config.dbPath);
  try {
    return await run({ config, storage, i18n });
  } finally {
    storage.close();
  }
}

async function promptForTemplateValues(templateVars, i18n) {
  const responses = {};
  for (const variable of templateVars) {
    const answer = await safePrompt({
      type: 'text',
      name: 'value',
      message: i18n.cli.valueFor(variable.name),
      initial: variable.defaultValue ?? ''
    });
    if (!answer || answer.value === undefined) {
      // 用户取消，使用默认值
      responses[variable.name] = variable.defaultValue ?? '';
    } else {
      responses[variable.name] = answer.value ?? variable.defaultValue ?? '';
    }
  }
  return responses;
}

async function confirmRun(command, config, stats, i18n) {
  const isDangerous = config.safety?.confirmOnDangerousPatterns && detectDangerous(command);
  const hasSudo = config.safety?.confirmOnSudo && /\bsudo\b/.test(command);
  const isFirstRun = !stats || (stats.totalRuns ?? 0) === 0;
  if (!isDangerous && !hasSudo && !isFirstRun) {
    return true;
  }
  const reasons = [];
  if (isDangerous) reasons.push('dangerous');
  if (hasSudo) reasons.push('sudo');
  if (isFirstRun) reasons.push('firstRun');
  
  // 确保 stdin 可用
  if (!process.stdin.isTTY) {
    return false;
  }

  // 使用 prompts 的第二个参数来传递选项，包括 onCancel
  const reasonLabels = reasons.map((reason) => i18n.cli.confirmReasons[reason] ?? reason);
  const response = await safePrompt({
    type: 'confirm',
    name: 'value',
    message: i18n.cli.confirmRun(reasonLabels, command),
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
}

async function runCommandWithTracking({ commandRecord, storage, config, i18n, dryRun = false, skipConfirm = false }) {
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
    const ok = await confirmRun(commandRecord.command, config, commandRecord.stats, i18n);
    if (!ok) {
      console.log(chalk.yellow(i18n.cli.messages.cancelled));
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

async function promptAdd(storage, i18n) {
  const response = await safePrompt([
    { type: 'text', name: 'title', message: i18n.cli.prompts.title },
    { type: 'text', name: 'command', message: i18n.cli.prompts.command },
    { type: 'text', name: 'description', message: i18n.cli.prompts.description, initial: '' },
    { type: 'text', name: 'tags', message: i18n.cli.prompts.tags, initial: '' },
    {
      type: 'select',
      name: 'cwdScope',
      message: i18n.cli.prompts.scope,
      choices: [
        { title: i18n.cli.scopeChoices.global, value: 'global' },
        { title: i18n.cli.scopeChoices.repo, value: 'repo' },
        { title: i18n.cli.scopeChoices.path, value: 'path:' }
      ]
    },
    { type: (prev) => (prev === 'path:' ? 'text' : null), name: 'pathPrefix', message: i18n.cli.prompts.pathPrefix }
  ]);
  if (!response) {
    console.log(chalk.yellow(i18n.cli.messages.cancelled));
    return;
  }

  if (!response || !response.title || !response.command) {
    console.log(chalk.yellow(i18n.cli.messages.cancelled));
    return;
  }

  const cwdScope = response.cwdScope === 'path:'
    ? `path:${response.pathPrefix || ''}`
    : response.cwdScope;

  const templateVars = extractTemplateVars(response.command || '');
  const existing = storage.getCommandByIdOrTitle(response.title);
  if (existing) {
    const overwrite = await safePrompt({
      type: 'confirm',
      name: 'value',
      message: i18n.cli.titleExists(response.title),
      initial: false
    });
    if (!overwrite || !overwrite.value) {
      console.log(chalk.yellow(i18n.cli.messages.cancelled));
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

async function promptEdit(storage, input, i18n) {
  const command = storage.getCommandByIdOrTitle(input);
  if (!command) {
    console.log(chalk.red(i18n.cli.messages.commandNotFound));
    return;
  }
  const response = await safePrompt([
    { type: 'text', name: 'title', message: i18n.cli.prompts.title, initial: command.title },
    { type: 'text', name: 'command', message: i18n.cli.prompts.command, initial: command.command },
    { type: 'text', name: 'description', message: i18n.cli.prompts.description, initial: command.description ?? '' },
    { type: 'text', name: 'tags', message: i18n.cli.prompts.tags, initial: command.tags.join(', ') }
  ]);

  if (!response) {
    console.log(chalk.yellow(i18n.cli.messages.cancelled));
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

async function resolveCommandToRun(cmd, i18n) {
  if (cmd.templateVars?.length) {
    const values = await promptForTemplateValues(cmd.templateVars, i18n);
    return applyTemplate(cmd.command, values);
  }
  return cmd.command;
}

async function runTuiFlow({ storage, config, i18n }) {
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

    const { action: actionPromise, app } = runTui({
      commands: ranked,
      topK: config.ui?.topK ?? 5,
      i18n: i18n.tui
    });
    const action = await actionPromise;

    // 组件内部只调用 onResolve，外部调用 app.unmount() 卸载 TUI
    app.unmount();

    if (!action || action.type === 'exit') return;

    if (action.type === 'add') {
      await promptAdd(storage, i18n);
      continue;
    }

    const cmd = action.command;
    if (!cmd) return;

    if (action.type === 'copy') {
      await clipboardy.write(cmd.command);
      console.log(chalk.green(i18n.cli.messages.copied));
      return;
    }

    if (action.type === 'delete') {
      storage.deleteCommand(cmd.id);
      continue;
    }

    if (action.type === 'editRun') {
      const response = await safePrompt({
        type: 'text',
        name: 'command',
        message: i18n.cli.editCommand,
        initial: cmd.command
      });
      if (!response || !response.command) {
        console.log(chalk.yellow(i18n.cli.messages.cancelled));
        return;
      }
      const edited = { ...cmd, command: response.command };
      await runCommandWithTracking({ commandRecord: edited, storage, config, i18n });
      return;
    }

    if (action.type === 'run') {
      // TUI 退出后，给一点时间让终端恢复
      await new Promise(resolve => setTimeout(resolve, 100));
      const commandToRun = await resolveCommandToRun(cmd, i18n);
      await runCommandWithTracking({ commandRecord: { ...cmd, command: commandToRun }, storage, config, i18n });
      return;
    }
  }
}

async function main() {
  const startupConfig = await loadConfig();
  const startupI18n = resolveI18n(startupConfig);

  program
    .name('cmdx')
    .description(startupI18n.cli.appDescription)
    .version('0.1.0');

  program.argument('[idOrTitle]');

  program
    .command('add')
    .description(startupI18n.cli.commands.add)
    .argument('[title]')
    .option('--cmd <command>', startupI18n.cli.options.cmd)
    .option('--tag <tag>', startupI18n.cli.options.tag, (value, previous) => {
      if (!previous) return [value];
      return [...previous, value];
    })
    .option('--scope <scope>', startupI18n.cli.options.scope, 'global')
    .action(async (title, options) => {
      await withStorage(async ({ storage, i18n }) => {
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
        await promptAdd(storage, i18n);
      });
    });

  program
    .command('edit')
    .argument('<idOrTitle>')
    .description(startupI18n.cli.commands.edit)
    .action(async (input) => {
      await withStorage(async ({ storage, i18n }) => {
        await promptEdit(storage, input, i18n);
      });
    });

  program
    .command('rm')
    .argument('<idOrTitle>')
    .description(startupI18n.cli.commands.rm)
    .action(async (input) => {
      await withStorage(async ({ storage, i18n }) => {
        const command = storage.getCommandByIdOrTitle(input);
        if (!command) {
          console.log(chalk.red(i18n.cli.messages.commandNotFound));
          return;
        }
        storage.deleteCommand(command.id);
      });
    });

  program
    .command('list')
    .alias('ls')
    .option('--json', startupI18n.cli.options.json)
    .description(startupI18n.cli.commands.list)
    .action(async (options) => {
      await withStorage(async ({ storage, i18n }) => {
        const items = storage.listCommandsWithStats();
        if (options.json) {
          console.log(JSON.stringify(items, null, 2));
          return;
        }
        const table = new Table({
          head: ['ID', i18n.cli.prompts.title, i18n.cli.prompts.command],
          wordWrap: true,
          colWidths: [6, 28, 80]
        });
        items.forEach((item) => {
          table.push([String(item.id), item.title, item.command]);
        });
        console.log(table.toString());
      });
    });

  program
    .command('run')
    .argument('<idOrTitle>')
    .option('--dry-run', startupI18n.cli.options.dryRun)
    .description(startupI18n.cli.commands.run)
    .action(async (input, options) => {
      await withStorage(async ({ storage, config, i18n }) => {
        const cmd = storage.getCommandWithStatsByIdOrTitle(input);
        if (!cmd) {
          console.log(chalk.red(i18n.cli.messages.commandNotFound));
          return;
        }
        const commandToRun = await resolveCommandToRun(cmd, i18n);
        await runCommandWithTracking({
          commandRecord: { ...cmd, command: commandToRun },
          storage,
          config,
          i18n,
          dryRun: options.dryRun
        });
      });
    });

  program
    .command('import')
    .description(startupI18n.cli.commands.import)
    .argument('<file>')
    .action(async (file) => {
      await withStorage(async ({ storage }) => {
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
    });

  program
    .command('export')
    .description(startupI18n.cli.commands.export)
    .argument('<file>')
    .action(async (file) => {
      await withStorage(async ({ storage }) => {
        const items = storage.listCommands();
        await fs.promises.writeFile(file, JSON.stringify(items, null, 2));
      });
    });

  program
    .command('doctor')
    .description(startupI18n.cli.commands.doctor)
    .action(async () => {
      await withStorage(async ({ storage, config, i18n }) => {
        console.log(i18n.cli.messages.doctorDb(config.dbPath));
        console.log(i18n.cli.messages.doctorCommands(storage.listCommands().length));
      });
    });

  program
    .command('completion')
    .description(startupI18n.cli.commands.completion)
    .argument('action')
    .action((action) => {
      if (action === 'install') {
        console.log(startupI18n.cli.messages.completionInstallMissing);
        return;
      }
      console.log(startupI18n.cli.messages.completionUnknown);
    });

  program
    .command('privacy')
    .description(startupI18n.cli.commands.privacy)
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
    .description(startupI18n.cli.commands.purge)
    .action(async () => {
      await withStorage(async ({ storage, i18n }) => {
        storage.purgeUsageAndContext();
        console.log(chalk.yellow(i18n.cli.messages.usageCleared));
      });
    });

  program
    .command('lang')
    .description(startupI18n.cli.commands.lang)
    .argument('[lang]')
    .action(async (lang) => {
      const { config, filepath } = await loadConfigWithPath();
      const i18n = resolveI18n(config);
      const currentLang = config.ui?.language ?? 'en';
      if (!lang) {
        console.log(i18n.cli.messages.languageCurrent(currentLang));
        return;
      }
      const normalized = normalizeLanguage(lang);
      if (!normalized || !SUPPORTED_LANGUAGES.has(normalized)) {
        console.log(chalk.red(i18n.cli.messages.languageInvalid(lang)));
        return;
      }
      const targetPath = resolveConfigWriteTarget(filepath);
      let container;
      try {
        container = await readConfigContainer(targetPath);
      } catch {
        console.log(chalk.red(i18n.cli.messages.languageWriteFailed(targetPath)));
        return;
      }
      const nextConfig = {
        ...container.config,
        ui: { ...(container.config?.ui ?? {}), language: normalized }
      };
      if (container.type === 'package') {
        container.data.cmdx = nextConfig;
      } else {
        container.data = nextConfig;
      }
      try {
        await writeConfigContainer(container, targetPath);
      } catch {
        console.log(chalk.red(i18n.cli.messages.languageWriteFailed(targetPath)));
        return;
      }
      console.log(chalk.green(i18n.cli.messages.languageSet(normalized, targetPath)));
    });

  program
    .action(async (idOrTitle) => {
      try {
        await withStorage(async ({ storage, config, i18n }) => {
          const input = idOrTitle;
          if (input) {
            const cmd = storage.getCommandWithStatsByIdOrTitle(input);
            if (!cmd) {
              console.log(chalk.red(i18n.cli.messages.commandNotFound));
              return;
            }
            const commandToRun = await resolveCommandToRun(cmd, i18n);
            await runCommandWithTracking({
              commandRecord: { ...cmd, command: commandToRun },
              storage,
              config,
              i18n
            });
            return;
          }
          await runTuiFlow({ storage, config, i18n });
        });
      } catch (error) {
        console.error(`${startupI18n.cli.messages.error}:`, error);
        process.exit(1);
      }
    });

  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    console.error(`${startupI18n.cli.messages.parseError}:`, error);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`${I18N.en.cli.messages.error}:`, error);
  process.exit(1);
});
