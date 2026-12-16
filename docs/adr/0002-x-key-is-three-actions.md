# Sessions 的状态动作键

左栏使用 `⌫`（Mac 的 Delete，终端的 Backspace）。搜索和改名时该键只编辑文字。右栏 Agents 的 `x` 保持独立。

| 分区 | 动作 | 机制 | 确认 |
|---|---|---|---|
| Working | 中断指定 Main 轮次 | 目标 Pi 核对会话和轮次后调用 abort | 否 |
| Idle | 退出会话 | 目标 Pi 核对空闲状态后自行退出 | 否 |
| Closed | 删除磁盘文件 | 再次核对文件及运行状态后删除 JSONL | 再按一次 ⌫ |

## Considered Options

保留分区语义，取消左栏的字母快捷键。跨窗口使用目标 Pi 的控制通道，避免模拟 Esc 误停 Side 或关闭对话框。

## Consequences

仅后台任务在运行时，当前行打开对应右栏。关闭空闲会话的兼容路径见 [ADR 0013](./0013-verify-process-identity-before-exit.md)。
