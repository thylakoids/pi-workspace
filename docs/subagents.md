# 子代理

[安装 pi-workspace](../README.md#安装与迁移) 后，在有持久化记录的 Main 会话中使用子代理。每次启动都会创建一个独立的 `pi --mode rpc` 子进程，无需另装插件或启动 tmux。

## 启动和查看

| 操作 | 做法 |
|---|---|
| 委派任务 | 在 Main 输入 `/subagent worker 检查当前改动是否遗漏测试` |
| 查看任务 | 输入 `/subagent` 打开 Agents，选中任务按 `Enter`。只查看历史不会调用模型 |
| 补充指令 | 在任务详情中发送消息。普通任务已完成时会继续原会话 |
| 回答请求 | 在标有 `?` 的任务上按 `Enter` 查看问题。确认默认选中拒绝 |
| 中断任务 | 在列表连按两次 `x`，或在详情空编辑框连按两次 `Ctrl+C` |
| 查看工作流 | 输入 `/workflow`，展开步骤后用 Focus 跳到 Agents |

隐藏右栏后任务继续运行。更多按键见 [Agents](../README.md#agents)。

## 父会话如何收取结果

`subagent` 工具立即返回启动回执。普通任务结束后，结果以 `steer` 消息自动送回父会话，无需轮询。子代理用 `ask_question` 向直接父会话提问。需要用户处理的选择、确认、输入和编辑请求会显示在 Agents。Pi RPC 不支持自定义 TUI 组件。

- 用 `subagents_list` 查看可用定义。任务名称在父会话内唯一。送达状态不明时，用 `subagent_inspect` 按名称查询一次。
- `subagent_message` 默认向当前任务追加指令。传入 `deliverAs: "followUp"` 可排到本轮结束后。已完成的普通任务沿用原 JSONL 和保存的权限，启动 ID 会更新。
- `subagent_interrupt` 可附带预期启动 `id`，避免误停同名的新任务。主动中断后，等旧任务结束，再用 `subagent_message` 显式传入 `resume: true` 恢复。
- [工作流](./workflow.md)的步骤结果只交给调度器，整次运行结束后再通知 Main。已结束的步骤只读。要恢复失败或中止的运行，打开 `/workflow <runId>`，选择 Resume workflow。

## 定义与权限

随包的 [worker](../agents/worker.md) 继承父会话的模型和推理强度。调用时指定的模型优先于定义中的设置。同名定义按项目 `.pi/agents/`、全局 `~/.pi/agent/agents/`、随包 `agents/` 的顺序选用。

普通 worker 使用 Pi 的扩展和 MCP 配置，没有操作系统沙箱。仅在可信项目中运行可信扩展。显式声明 `tools` 会关闭自动加载扩展和 MCP，仅加载所需的工具扩展。继续委派须在定义中声明 `subagent_agents`。worker 不能启动工作流。工作流的只读验证步骤使用独立沙箱，沙箱不可用时会拒绝执行。

## 运行与恢复

[唯一入口](../extension/index.ts)将[运行时](../extension/subagents/)的 `feed` 对象直接传给[界面](../extension/)。运行时管理 RPC 进程、任务登记和结果投递，界面负责订阅状态、展示和交互。

任务名册位于父会话的 `artifacts` 目录。正常完成后保留会话 JSONL 和对应的 `.loadout.json`。旧终端任务、原生 CLI 历史和无法确认启动身份的记录只读。通过 Pi provider 使用模型不受影响。

正常退出时，父进程会中断自己启动的任务并关闭标准输入。父进程意外退出后，worker 通常会在输入结束时退出。独立工具进程、临时目录或未送达的结果仍可能残留。恢复前先核对实际执行结果，避免重复写入。仅凭旧 PID 无法确认进程归属。

开发验证见[子代理与工作流测试](./workflow-testing.md)。
