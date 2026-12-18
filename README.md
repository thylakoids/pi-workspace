# pi-workspace

在一个 Pi 工作空间里切换会话、从 Main 分支侧聊、委派子代理和查看工作流。单个工作空间无需 tmux。跨窗口切换和并行恢复会话需要同一个 tmux server。

## 安装与迁移

使用 Node.js 22.19+，确保 `pi` 在 PATH 中（Pi 1.10.0 或兼容版本）。工作流需要 Python 3，模型通过 codemode 调用 `workflow` 工具。

**从旧版迁移**

1. 等所有工作空间空闲，确认子代理和工作流已结束、结果已送达。Side 和草稿只在内存中，退出或 `/reload` 前先保存需要的内容。
2. 用 `pi list` 核对来源，按原来源用 `pi remove <source>` 分别移除已安装的 `pi-session-panel` 和 `pi-interactive-subagents`。项目级安装加 `--local`。清除手动配置的旧扩展路径，避免重复注册。

**安装**

执行以下命令，然后重新启动 Pi。

```bash
pi install git:github.com/thylakoids/pi-workspace
```

本地开发时，先在仓库根目录运行 `npm ci`，再用 `pi install /path/to/pi-workspace` 安装。两种来源选一个即可。配置、注册表和缓存仍在 `~/.pi/agent/session-panel/`，无需搬迁。

## 工作空间

| 操作 | 键位或命令 |
|---|---|
| 打开 Sessions | 空 Main 按 **←** 或 `/sessions` |
| 从 Sessions 回 Main | **→** 保留左栏，`q` 收起左栏 |
| 打开 Side | `/side` 继续原对话，`/side 问题` 直接追问 |
| 从当前 Main 重新分支 | `/side new [问题]` |
| 丢弃 Side | `/side clear`，有内容时先确认 |
| 打开 [Agents](./docs/subagents.md) | `/subagent` 看任务，`/subagent worker 任务` 启动并查看 |
| 查看[工作流](./docs/workflow.md) | `/workflow` 打开任务树，`/workflow <runId>` 查看指定运行 |
| 在 Main 和侧栏间切焦点 | `Ctrl+/`：在 Main 回到最近使用的已展开侧栏，在任一侧栏回 Main；也可点击切换，草稿保留 |
| 隐藏右栏 | 点击右上角 ›，或在空编辑框按 `Ctrl+D`。Agents 列表也能按 `q` |

单击左栏会话立即切换，焦点留在 Sessions。单击筛选标签立即切换筛选。按 `Enter` 打开选中会话并聚焦 Main，按 `→` 直接回到 Main。

从其他栏点击右栏时，第一下聚焦并选中点到的任务，再单击可打开任务、切换标签或隐藏右栏。滚轮和拖动分隔线不改变焦点。

隐藏不打断任务。Side 在后台生成时，底部显示活动提示。Main 的 **→** 保留原生编辑行为。部分终端将 `Ctrl+/` 和撤销键编码为相同字节，有已展开侧栏时优先切焦点。Pi 的确认框和选择器打开时，侧栏不会抢走输入。

- 右栏编辑时，`Ctrl+C` 优先清草稿，`Ctrl+D` 删除光标处的字符。空编辑框按 `Ctrl+D` 收起后会短暂拦截连按，避免意外退出 Main。
- `Esc` 不隐藏侧栏。它取消当前编辑或确认，在 Main 和 Side 生成时只打断聚焦的对话。Side 空编辑框也可按 `Ctrl+C` 停止生成。
- 鼠标滚轮或 PageUp/PageDown 浏览，拖动分隔线调宽。展开侧栏后，在 Main、Side 或 Agents 内拖选文字，松手复制。选区限当前可见区域，不跨栏拼接，无需改 tmux 鼠标设置。
- 宽度不足时先折叠另一侧，再只显示聚焦区域。生成、待交付结果、Side 分支和草稿会阻止原地替换和从 Sessions 退出。仅后台任务在运行时，当前行 `⌫` 打开对应右栏。

### Side

每个工作空间只有一个内存 Side。首次提问从 Main 当前分支取快照，略过未完成的工具批次。之后独立追问，不自动回传 Main。`/side new` 从确认时的 Main 重新分支，即使不带问题也立即固定分支位置，第一次提问才请求模型。替换或清空会停止旧 Side 的生成并丢弃旧草稿。退出或 `/reload` 后 Side 与草稿不保留。

Side 继承首次提问时的工作目录、模型和推理强度。只使用 Main 直接启用的 read、grep、find、ls，不启用 MCP、codemode 或子代理。没有交集时只问答。只支持能从 Pi 配置独立解析的模型，不自动切换 provider。Side 会产生独立请求及用量，不保证共享提示缓存。

### Agents

有子代理运行时，Main 输入框上方显示 Subagents，每个活动任务一行，包含耗时、名称、工具或等待状态。全屏模式下，单击任务行直接进入右栏对应任务的详情，单击标题或底边打开 Agents 列表。需要你回答时显示 `? Waiting for you`，也可用 `/subagent` 查看并回答。高度不足时优先显示等待中的任务，最多显示六行。任务结束后对应行消失，历史保留在 Agents。

每个子代理通过独立的 Pi RPC 进程运行。普通任务完成后，结果自动送回父会话。工作流步骤由调度器收集结果。详见[子代理操作与权限](./docs/subagents.md)和[工作流指南](./docs/workflow.md)。

- 在列表或空编辑框按 Tab 或点击标题切换 Side / Agents。↑↓ 选择任务，Enter 打开详情，Shift+Tab 返回列表。每个任务单独保留草稿，模型委派不抢焦点。切换任务无需等待上一个任务读完历史或发送完消息。
- 运行中发消息可以追加指令，普通任务结束后发送新消息可恢复同一会话。已结束的工作流步骤和旧原生 CLI 历史只读。列表连按 x 或详情空编辑框连按 Ctrl+C 中断选中任务，Esc 取消确认。列表滚动后，选中行在屏外时首次操作只定位。
- 任务显示 ? 时单击任务或按 Enter 打开问题，不会提交。↑↓ 选择，Enter 提交，确认默认选中拒绝。草稿随同一个子代理会话保留，不随名字转给新会话。Esc 暂不处理，Ctrl+C 在无草稿时取消这次请求。Ctrl+D 隐藏时不会代答。

## 配置

`~/.pi/agent/session-panel/config.json`，首次启动自动生成 `{}\n`。

```json
{
  "titleModel": "your-provider/your-model"
}
```

必须写全 `provider/model`。model id 本身可能带斜杠，所以只按第一个斜杠切分 provider。

**留空就不起名** —— 插件不带默认值，用哪个模型由你决定。

起名规则：会话没有名字、且 user 消息累计至少有 3 个信息单位时（每个汉字/假名/谚文音节或每段英文单词/数字算 1 个，标点不算），生成一个短标题写进 `session_info`。有名字就不再改；请求等待期间由其他面板设置的名字也优先保留。修改 `titleModel` 后，自动命名和手动生成都在下次请求读取新配置，无需重启。自动请求返回时也会复查配置；等待期间关闭或更换模型，旧请求的结果不再写入。

手动重新生成：在面板里选中会话，按 `r` 在选中行编辑名字，再按 `Ctrl+G` 调用同一个 `titleModel`、命名提示词和模型接口。它读取选中会话当前分支的全部 user prompt（不含助手和工具输出），拼接后若超过 16,000 字符，保留开头任务与最近内容、省略中间部分并注明省略字数。生成结果只替换这一行的草稿，可以继续修改，按 Enter 才保存；生成期间按 Esc 取消。未配置模型或调用失败时显示错误，不覆盖原名和手动草稿。

自动命名读取分支上每一条真人 user 消息及尚未入分支的当前 prompt，拼接后在 1000 字符内保留开头任务与最近内容（可用正文预算约 40% / 60%），省略中间并标注。手动生成使用同一截断规则和更大的 16,000 字符预算。沿用 Claude Code 2.1.304 的标题规则与 `<session>` 包装，语言指令写在 user turn。细节见 [ADR 0008](./docs/adr/0008-title-context-follows-claude-code.md)。

命名请求在本地最长等待 30 秒，最多生成 512 token；超时、损坏的 JSON、无效标题字段和截断输出都按失败处理，自动命名可在下次用户输入时重试。兼容纯文本标题，保存前移除终端控制序列和方向覆盖字符，并按 Unicode 码点限制到 60 字符。手动生成的失败保留草稿，Esc 可随时取消。

切换、fork、树导航开始时取消旧的自动命名请求，退出或 reload 时也会取消；即使 provider 忽略取消，迟到结果也不会写入或重新登记已关闭的会话。新会话启动、树导航完成后按当前分支重新检查是否需要起名。如果导航被其他扩展取消，下次用户输入仍可重试。

## 三个分区

| 分区 | 来源 | ⌫ 键的含义 |
|---|---|---|
| Working | 注册表里 `state: "working"` 的进程 | 中断 Main；仅后台运行时查看 Side / Agents |
| Idle | 注册表里 `state: "idle"` 的进程 | 目标核对实例凭据、会话和 Idle 状态后自行优雅退出 |
| Closed | `SessionManager.listAll()`，与 `pi -r` 同源 | 删除磁盘上的会话文件（按 y 确认） |

Working 行的 `⌫` 只中断选中的 Main 轮次。跨工作空间时，目标 Pi 通过本地控制通道校验实例、会话和轮次，焦点在 Side 也不会误停 Side。任务已经变化、目标使用旧版或控制通道不可用时会拒绝中断。Main、Side 和 Agents 之间接续工作时，左栏计时保持连续，直到整个工作空间空闲。

Idle 会话成功退出后，有消息的会话立即显示在 Closed 顶部，无需按 R；零消息、仅含初始化元数据的空会话直接删除，不进入 Closed。历史扫描也隐藏已有空会话，判断不依赖 `(new session)` 标题。正在进行的历史扫描不会覆盖这次转移。

Idle 退出支持 macOS 和 Linux：更新后的目标 Pi 登记私有本地 socket 和每次加载独有的凭据，面板发送退出请求，目标在同一次回调中检查当前会话及 Idle 状态，再调用 Pi 的 `shutdown()`。PID 被复用、旧行、已开始 Working、会话变化或通道失联时拒绝；通道失败不会退回按 PID 强制退出。请求最多等 2 秒。

升级后，**面板宿主和每个需要远程中断或退出的目标 Pi 都要在空闲时 `/reload` 或重启**，再重新打开 `/sessions`。仅重载面板宿主不能替旧目标登记通道。旧 Linux 记录仍可使用原有 boot ID + 启动 tick 校验路径；没有可验证登记的旧记录提示重载目标，不能自动补造身份。详见 [ADR 0013](./docs/adr/0013-verify-process-identity-before-exit.md)。

## 并行工作空间

- 每个 Pi 进程运行一个会话。选择已有 Working / Idle 时，仅切换当前 tmux 客户端的视图，不交换 pane 或窗口，不移动 Shell、其他程序或子代理。
- 打开 Closed 时，空闲、无排队消息、无草稿、Side 对话或活动任务的 Pi 原地恢复。否则保留当前 Pi，在独立的后台 tmux session 启动目标，核对进程、会话文件、pane 和本地控制通道后切换。两个会话可同时 Working。新工作空间读取目标项目和 Pi 配置，不复制启动提示词、凭据参数或自动授权。
- 每个 Pi 独立绘制左栏，切入时立即刷新活动时间和排序。更新插件后只重载一个窗口，其他已运行窗口仍会使用各自的旧排序规则。
- 切换携带手动宽度、筛选标签和滚动起点；当前会话优先滚入可见范围。不会把搜索词、草稿或编辑状态发给另一个 Pi。目标窗口按打开方式聚焦 Sessions 或 Main。
- **仅手动回收**：空闲不会自动退出。可从列表按 ⌫ 退出 Idle，或在托管 Pi 正常退出时返回创建它的来源 pane（仍在且未被其他客户端占用时）。来源不存在时不保证返回原窗口。
- 只支持同一个 tmux server。已有 Pi 请分别在空闲时执行 `/reload`。客户端不唯一、目标被其他客户端占用、窗口链接或分组、身份无法验证时拒绝自动跳转。未使用 tmux 时仍可空闲原地恢复。
- 同一 agent 目录中的面板按真实文件路径互斥恢复；不限制手动从命令行重复打开。启动等待 15 秒，超时不终止未知进程，也不切走前台；按提示检查托管 session（可能需要确认项目信任）。异常强杀启动方时，registry 目录可能残留 resume-*.lock，先核实其中的 PID 和目标会话均不再运行再处理。

## 显示名

打开时默认定位到当前会话，当前会话用 `●` 标记；所有 Working 动画都在标题左侧同步播放，当前 Working 会话的 `●` 显示在运行时间旁。`❯` 和整行反色表示键盘选择。会话标题按文件路径映射到主题色，改名、排序、重新打开不改变颜色。

会话没有名字时，回退到 `pi -r` 用的那个名字：有 name 用 name，否则取首条 user 消息。两样都没有（刚开、还没说话）就显示 `(new session)`，不用所在目录的名字冒充。

## 按键

| 键 | 动作 |
|---|---|
| `j` / `k`、`↑` / `↓` | 上下移动。搜索中方向键选结果，`j` / `k` 是输入字符 |
| `Home` / `End`、`gg` / `G` | 跳到第一行 / 最后一行；输入框中 `Home` / `End` 移动文字光标 |
| `Page Up` / `Page Down` | 列表和搜索结果按可见高度翻页 |
| `→`（列表中） | 返回右侧对话，不切换会话 |
| `Enter`（列表中） | Working、Idle：切换客户端到目标 pane（支持跨 tmux session）；Closed：空闲时原地恢复，需并行时切换到独立工作空间 |
| `⌫` | Mac 上直接按 Delete（Backspace），无需 Fn。Closed 首次按下显示红色提示，按 `y` 确认删除。连续退格不会确认删除。Esc、移动选择或其他操作取消确认。搜索和改名时只退格。 |
| `r` | 直接在选中行改名，保留列表和分区。`←` `→` `Home` `End` 移动光标，`Enter` 保存，`Esc` 取消 |
| `Ctrl+G`（行内改名中） | 用自动命名配置的模型生成新草稿；再次按 Enter 才保存 |
| `/` | 搜索（与 `pi -r` 同一套：模糊词、`"短语"`、`re:正则`）。`↑` `↓` 选结果，结果在分区内按相关性排列，`Enter` 直接打开，`Esc` 恢复搜索前的位置；无结果或打开失败时保持可编辑 |
| `?` | 显示当前可用操作；内容过长时 `↑` / `↓`、`j` / `k` 滚动，其他键关闭 |
| `R` | 重新扫描 closed 分区 |
| `q` | 在列表中隐藏 Sessions 并返回 Main；搜索与改名时正常输入 q |
| `Esc` | 取消当前编辑、确认或清空过滤，保留面板 |
| `←`（空输入框） | 打开或重新聚焦左栏。编辑文字时保持光标左移 |

滚轮只滚动列表，不改变键盘选择。鼠标按下和松开之间发生拖动、失焦或窗口尺寸变化时取消点击。选中项滚出屏幕后，首次操作只让它回到视野内，不直接打开、改名、打断、退出或删除。

每次用 `⌫` 操作会话后，整个左栏会锁住该键，防止长按连续中断、退出或误删。收到松键事件后自动解锁。如果底栏显示 `esc unlock ⌫`，按 `Esc` 或用 `j/k`、方向键上下导航即可解锁。自动刷新和切换焦点不会解锁。搜索和改名仍可连续退格。

底部优先显示打开、搜索和帮助等主要操作，并按宽度省略完整提示。`?` 显示全部按键，其中 `⌫` 的说明随选中会话显示打断、退出或删除。

`Tab` / `Shift+Tab` 循环筛选 All、Live、Closed，默认 All。Live 包含 Working 和 Idle，搜索在当前筛选范围内生效。边框保持低调，警告、错误和删除确认保留强调色。左栏不足 57 列时，标题下方显示工作目录和时间；达到 57 列时，标题、目录、时间合并成单行，长目录优先省略中间部分。终端不足 86 列时只显示聚焦的一侧，变宽后恢复分栏和手动宽度。上下还有内容时显示滚动箭头，Working 保持组内顺序。Idle 按最近活动时间从新到旧排列，同一时间保留原顺序。当前会话用 ● 标记，不单独置顶。刷新后选中项和改名草稿跟随原会话。Closed 遵循历史索引顺序，刚退出的会话置顶。

按 `/` 后，搜索框替换筛选标签，右上角显示搜索范围和选中位置，例如 `Live  2/5`。标题和目录中连续匹配的文字带下划线。仅命中历史正文时保留会话标题，正文不会展开。当前范围没有结果时，面板会提示其他范围的命中数。

搜索和行内改名复用 pi-tui 原生输入框，支持粘贴、撤销和按单词编辑。改名只替换选中行的名字，保留状态图标、目录、时间和其他会话；取消后恢复原名。打开时在目标行显示 `Opening…`，其他动作执行期间显示进行状态，避免连续按键重复打开或提交。

按键执行、`?` 帮助和底部提示共用 `extension/panel.ts` 的 `commands()` 注册表。每个操作定义按键、说明和执行函数；新增操作后帮助自动包含它，同一操作的多个按键显示在同一行。

## 它看不见什么

只认注册表，没有任何兜底扫描。装了本包、但**早于安装就开着**的 pi 不会出现，要等它 `/reload` 或重启。这是刻意的，见 ADR 0001。

## 渲染开销

左栏聚焦时每 250ms、后台每秒刷新一次注册表，窄屏隐藏时暂停。动画独立每 50ms 检查一次，退出、改名、删除和扫描完成后立即刷新内存快照。列表移动、搜索输入和绘制只读快照，版本不变时不读取磁盘、不遍历历史列表。Working 行共用两秒一周期的余弦 spinner，仅可见的 Working 行驱动动画；帮助页停止跟随后台时钟重绘；行内改名期间，列表中可见的 Working 行继续刷新。

合并前的面板基准于 2026-11-13 使用同一脚本对比了 `57c9d8c` 与当时的实现。测量只覆盖面板计算和本地注册表路径，不代表终端或模型延迟。完整结果、统计口径和复现方法见 [性能验证](./docs/performance.md)。

历史扫描使用异步目录枚举和文件 stat，增量复用未变化的文件；正文解析仍交给 Pi 的公开 API。扫描期间的退出、改名和删除不会被旧结果覆盖；缓存同步这些修改。自定义 --session-dir 使用独立缓存，退出或 reload 取消未完成的扫描。

## 开发

插件的唯一入口是 [extension/index.ts](./extension/index.ts)。界面在 [extension/](./extension/)，子代理和工作流运行时在 [extension/subagents/](./extension/subagents/)。入口直接把运行时的 `feed` 对象传给界面，Main 状态栏和 Agents 右栏共享任务状态。

[worker 定义](./agents/worker.md)、[工作流示例](./examples/workflows/)和 [workflow-authoring 技能](./skills/workflow-authoring/SKILL.md)随包提供。

在仓库根目录运行 `npm ci` 后，按需选择检查。

| 命令 | 用途 |
|---|---|
| `npm test` | 会话面板、子代理和工作流的默认测试 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run test:acceptance` | 整体验收：单元、RPC、真实 tmux 界面及并行恢复 |
| `npm run benchmark:latency` | 实测按键到终端输出延迟（合成历史，不调用模型） |
| `npm run test:integration` | 真实 Pi RPC 进程和本地模拟模型，使用临时目录 |
| `npm run test:package-install` | 打包、联网安装和离线重装验证 |
| `npm run benchmark` | 会话面板性能基准 |
| `npm run test:coverage` | 生产代码覆盖率 |

[子代理与工作流测试](./docs/workflow-testing.md)还包括变异测试、运行时基准和 Linux 脚本。另见[合并前的面板测试记录](./docs/testing.md)。

### 可选的界面验证

[整体验收矩阵与延迟口径](./docs/workspace-acceptance.md)。

以下脚本使用独立的 tmux 服务和临时 Pi 环境。`check.py` 用本地模拟服务验证 Main、Side 与子代理的并发、交互和结果回传。`live-order.py` 验证跨窗口排序、焦点和 Closed 会话恢复。两者都不调用外部模型。

```bash
uv run --no-project python scripts/workspace/check.py fullscreen
uv run --no-project python scripts/workspace/check.py regular
uv run --no-project python scripts/workspace/live-order.py fullscreen
uv run --no-project python scripts/workspace/live-order.py regular
uv run --no-project python scripts/workspace/check.py fullscreen busy-resume
uv run --no-project python scripts/workspace/check.py fullscreen stale-launcher
```

并行恢复启动失败时，不会切走当前客户端。错误会给出新建的 tmux 会话名；可用 `tmux capture-pane -p -S - -t <会话名>:` 查看退出前的输出。新窗格注册成功后恢复 tmux 的默认退出行为。

真实退出端到端测试（默认跳过，不调用模型）：

```bash
PI_PANEL_EXIT_LIVE=1 node --test --experimental-strip-types test/exit-live.test.ts
```

使用已安装的 Pi 与独立 tmux socket，在临时设置、registry 和会话里验证真实 `/sessions` 的 Idle `⌫`、目标正常退出、真实 `/reload` 和旧凭据拒绝。忙状态由真实运行停在首个 provider 请求前构造，验证退出拒绝后先 abort，再正常退出；不测试模型流式响应中的退出，也不接触现有会话。结果和终端文本保存在输出的 `/tmp/pi-panel-exit-live-*` 目录；可用 `PI_TEST_PI` 指定 Pi 可执行文件。

真实模型检查（会产生一次命名调用，默认测试跳过）：

```bash
PI_PANEL_NAMING_LIVE=1 node --test test/rename-live.test.ts
```

使用官方 Pi 和已配置的 `titleModel`；可用 `PI_TEST_PI` 指定 Pi 路径，`PI_TEST_TITLE_MODEL=provider/model` 显式指定测试模型。测试只创建临时 Pi 会话，验证真实返回值先进入选中行的改名草稿、Enter 后才写入，保留临时目录中的结果供检查。

## 文档

- [GLOSSARY.md](./GLOSSARY.md) — Session、Registry、Working、Idle、Closed、Unregistered
- [docs/adr/0001](./docs/adr/0001-self-reported-registry-only.md) — 只认自报注册表，不做兜底
- [docs/adr/0002](./docs/adr/0002-x-key-is-three-actions.md) — 状态动作键在三个分区里的含义
- [docs/adr/0003](./docs/adr/0003-closed-index-in-memory.md) — closed 索引在内存里
- [docs/adr/0004](./docs/adr/0004-left-arrow-gesture-editor.md) — 左方向键手势与全局编辑器替换
- [docs/adr/0005](./docs/adr/0005-animation-costs-only-when-the-glyph-steps.md) — 动画只在字形真正变化时付出代价
- [docs/adr/0006](./docs/adr/0006-reopen-in-a-fixed-tmux-session.md) — 旧版恢复方式（已被原地切换替代）
- [docs/adr/0007](./docs/adr/0007-session-naming.md) — 自动起名：一个检查，两个触发点
- [docs/adr/0008](./docs/adr/0008-title-context-follows-claude-code.md) — 起名的 context 对齐 Claude Code
- [docs/adr/0009](./docs/adr/0009-one-spinner-clock.md) — 所有 working 行共用一个 spinner 时钟
- [docs/adr/0010](./docs/adr/0010-closed-hides-subagent-sessions.md) — closed 不显示 subagent 会话
- [docs/adr/0011](./docs/adr/0011-closed-index-cached-on-disk.md) — closed 索引缓存到磁盘
- [docs/adr/0012](./docs/adr/0012-frame-key-covers-every-visible-state.md) — 每一帧先算完整再取 key
- [docs/adr/0013](./docs/adr/0013-verify-process-identity-before-exit.md) — 退出前校验进程身份

## 来源与许可

本仓库保留了 [pi-session-panel](https://github.com/thylakoids/pi-session-panel) 和 [pi-interactive-subagents](https://github.com/thylakoids/pi-interactive-subagents) 的 Git 历史。子代理部分沿用 [Amos Blomqvist 的分支](https://github.com/amosblomqvist/pi-interactive-subagents)，上游 [HazAT/pi-interactive-subagents](https://github.com/HazAT/pi-interactive-subagents) 提供了子代理架构、多终端复用器支持和状态组件，任务监管设计受 [RepoPrompt](https://repoprompt.com/) 启发。

[MIT 许可证](./LICENSE) · Copyright (c) 2026 HazAT
