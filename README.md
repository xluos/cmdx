# cmdx

一个带有 TUI 启动器的命令书签工具。它会记录常用命令，并结合使用频率、最近使用时间、成功率以及当前上下文进行排序和推荐。

## 主要功能
- 以 TUI 方式搜索、预览并运行命令
- 支持命令模板（如 `{branch=main}`），运行时交互填参
- 根据上下文（仓库、路径、技术栈）智能排序推荐
- 使用记录与执行结果统计，支持一键清理
- 提供安全确认（首次运行、sudo、危险命令模式）

## 快速开始

```bash
pnpm -C packages/cli dev
# 或者（如果已全局安装）
cmdx
```

默认运行 `cmdx` 会进入 TUI 界面：
- 输入关键词过滤命令
- `Enter` 运行、`Ctrl+E` 编辑后运行、`Ctrl+N` 新增、`Ctrl+D` 删除
- `Ctrl+T` 切换排序（score / frequency / recency / context）

## 命令行用法

```bash
cmdx add
cmdx add "ls" --cmd "ls -la" --tag files --scope repo
cmdx edit <idOrTitle>
cmdx rm <idOrTitle>
cmdx list
cmdx list --json
cmdx run <idOrTitle>
cmdx run <idOrTitle> --dry-run
cmdx import <file>
cmdx export <file>
cmdx doctor
cmdx privacy
cmdx purge
cmdx lang [en|zh]
```

## 模板变量

命令中支持模板变量：

```bash
cmdx add "checkout" --cmd "git checkout {branch=main}"
```

运行时会提示输入 `branch`，未输入则使用默认值。

## 配置

使用 `cosmiconfig` 加载 `cmdx` 配置，可放在：
- `package.json` 的 `cmdx` 字段
- `.cmdxrc` / `.cmdxrc.json`
- `cmdx.config.js`

示例（JSON）：

```json
{
  "dbPath": "~/.local/share/cmdx/cmdx.sqlite",
  "ui": { "preview": true, "topK": 5, "language": "en" },
  "ranking": {
    "halfLifeDays": 14,
    "weights": { "F": 0.9, "R": 1.2, "S": 0.8, "C": 1.5 }
  },
  "safety": { "confirmOnSudo": true, "confirmOnDangerousPatterns": true },
  "context": { "enable": true, "storeAbsolutePaths": false },
  "embedding": { "provider": "none" }
}
```

## 多语言

支持 `en` 与 `zh`，可以通过命令设置：

```bash
cmdx lang zh
cmdx lang en
cmdx lang
```

也可在配置中设置：

```json
{
  "ui": { "language": "zh" }
}
```

## 数据存储与隐私

默认数据存储在 `~/.local/share/cmdx/cmdx.sqlite`。  
`cmdx privacy` 可查看上下文采集开关；`cmdx purge` 可清空使用记录和上下文数据。

## 包结构

- `packages/cli`：CLI 与交互逻辑（入口）
- `packages/tui`：Ink TUI 组件
- `packages/core`：配置、上下文采集、模板解析
- `packages/storage`：SQLite 存储与统计
- `packages/reco`：排序打分与推荐
- `packages/shell`：命令执行封装
