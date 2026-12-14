# 子代理与工作流测试

在仓库根目录使用 Node.js 22.19+ 和 Python 3。集成测试需要 PATH 中的 Pi CLI（1.10.0 或兼容版本），也可通过 `PI_TEST_PI` 指定可执行文件。TypeScript 开发依赖与测试调用的 CLI 分开安装。

```bash
npm ci
npm test
npm run typecheck
npm run test:integration
```

默认测试覆盖会话面板、任务身份与权限恢复、等待与取消、工作流日志恢复、结构化结果、预算、沙箱、工作树和脚本执行。

集成测试在临时目录中启动真实 Pi RPC 子进程，使用本地回环模拟服务，无需模型凭据。覆盖流式响应、追加指令、排队、恢复、过期 ID、中断、父会话提问、扩展交互、模型错误和只读结构化步骤。请保留模拟服务，避免产生真实模型费用。

## 可选检查

| 命令 | 用途 |
|---|---|
| `npm run test:package-install` | 打包并联网安装生产依赖，再从缓存离线重装并验证运行时 |
| `npm run benchmark` | 会话面板性能基准 |
| `npm run test:coverage` | 统计 `extension/**` 的测试覆盖率 |
| `node test/mutations/workflow.mjs` | 在临时副本中注入故障，检查测试能否发现回归 |
| `node test/benchmarks/runtime.mjs` | 测量会话解析和面板操作 |
| `node test/benchmarks/workflow-cache.mjs` | 测量工作流缓存与重放 |
| `test/linux/run --suite unit` | 在临时 Linux 容器中测试，也可选择 `rpc`、`mutations` 或 `all` |

基准耗时取决于机器和环境。Linux 脚本使用非 root 用户、Python 3、procps 和 bubblewrap，在测试前用生产验证工具检查写入确实被阻止。为创建嵌套沙箱，脚本会放宽部分 Docker 安全选项，只在可信代码上运行。macOS 使用 sandbox-exec。验证沙箱创建失败时拒绝执行命令。

## 工作空间验收

[界面验证脚本](../README.md#可选的界面验证)从统一入口加载插件。确认命令和状态栏只注册一次。让 Main 持续输出，同时运行两个 worker，回答一次确认请求，隐藏再打开 Agents。检查焦点和草稿保留、每份结果只送达一次、主动中断后需要显式恢复、过期对话框无法操作新请求。

另行检查重载、强制退出、子进程阻塞和结构化输出失败。核对实际结果和进程清理情况，单看退出码不足以判断成功。
