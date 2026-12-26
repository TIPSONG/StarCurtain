<h1 align="center">
  <img src="docs/starcurtain.svg" width="100%" alt="星幕 StarCurtain · 一列晚班车穿过第七次日落">
</h1>

<p align="center">
  <strong>把中文对白排成一场戏。</strong><br>
  用自己的 AI 助手排演，在本机预览和导出。
</p>

<p align="center">
  <a href="#快速体验"><strong>快速体验</strong></a> &nbsp;·&nbsp; <a href="#工作流示意图">工作流</a> &nbsp;·&nbsp; <a href="#导演-skill">AI 导演</a> &nbsp;·&nbsp; <a href="#接入助手">接入助手</a>
</p>

> [!CAUTION]
> **创作许可限制**　以下两项独立适用，命中任一项均不授权，无论是否商用。
>
> 1. **百合题材作品**　描写女性角色之间恋爱或浪漫关系的作品，即使用户参与对话也不授权。
> 2. **用户未参与直接对话的作品**　用户本人或指代用户的角色须与另一角色有面向彼此的台词，一方发言，另一方直接回应。只有第一人称旁白不算。
>
> [![查看《星幕》源码可用许可证 1.1 全文](docs/license-link.svg)](LICENSE)

<details>
<summary><strong>怎样才算用户参与了直接对话？</strong></summary>

示例《第七次日落》中，「你」指代用户。小满向你提问，你直接回答，符合对话要求。

> **小满**　你的表几点了？<br>
> **你**　十八点零三。和六次以前一样。

如果改成「我和小满在车站等车。我看了一眼表，十八点零三。」，这段就只有第一人称叙述。内心独白、无言出场、单方面喊话或他人转述也不算直接对话。

普通友情本身不属于第一项，仍需满足第二项。详见[许可证第二条](LICENSE#L9-L19)。

</details>

![星幕工作台正在播放《第七次日落》，左侧选择台词，中间预览舞台和时间轴，右侧调整演出](docs/preview.png)

<p align="center"><sub>《第七次日落》 · 两场戏，七句台词，约 21 秒</sub></p>

## 快速体验

准备好 **Node.js 24 或更高版本** 和现代浏览器。下载并解压[仓库源码](https://github.com/TIPSONG/StarCurtain/archive/refs/heads/main.zip)，在 `server.mjs` 所在目录运行以下命令。

```sh
node server.mjs
```

打开 [127.0.0.1:3326](http://127.0.0.1:3326)，按 <kbd>空格</kbd> 播放。Windows 也可以直接双击 [Start.bat](Start.bat)。首次启动会载入[《第七次日落》](example.txt)，车站由 Canvas 绘制，示例没有配音。

**编辑、预览和导出 SRT 都可以离线完成。** 想用现有 AI 助手时，打开「AI 创作 → 连接 AI 助手 · CLI / MCP → 复制任务」。星幕无需另填模型地址或 API Key，登录和额度由助手平台管理。

### 做一段对白

点「导入剧本」，粘贴这段剧本，或打开 UTF-8 编码的 TXT 文件。

```text
# 车站
旁白：最后一班车进站了。
你（思考）：要是坐过了站怎么办？
小满（开心）：那就多陪你坐一站。
```

1. **导入后会新建工程。** 用 `#` 划分场次，用括号标明情绪。没有角色名的句子按旁白处理。
2. **选中第二句。** 在「演出设置」里把镜头留长一点，再播放一次，看小满会晚多久接话。手调时长、景别、表情、动作或听者反应都会锁定该句。
3. **点「导出 → SRT 字幕」。** 打开字幕文件，看第三句的时间码如何随停顿变化。[查看这三句的实际计时](#跟着一句台词看时间轴)

<details>
<summary><strong>添加立绘、换背景与常用快捷键</strong></summary>

在「角色」里填写人设，为平静、开心、生气、难过、惊讶、害羞、思考绑定立绘。建议使用同尺寸、同锚点的透明 PNG。缺少对应表情时，舞台会用平静表情或第一张可用立绘。每名角色都能单独调高度倍数和位置。

点场名更换背景。舞台用静态立绘差分和基础移动表现动作，同屏最多两人。有发言者立绘的特写会隐藏听者，想让观众同时看见对方的反应，可用中景或全景。

| 操作 | 快捷方式 |
| --- | --- |
| 播放或暂停 | <kbd>空格</kbd> |
| 切换台词 | <kbd>←</kbd> / <kbd>→</kbd> |
| 定位镜头 | 拖动时间轴 |
| 撤销或重做 | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> |
| 切换工程或另存副本 | 点左上角工程名 |

</details>

## 工作流示意图

![故事点子或现成剧本进入分镜，审片后可选句重排，配音后导出或直接导出](docs/workflow.svg)

从[现成剧本](#做一段对白)、[外部工程](#导入其他工作台的数据)或[故事点子](#从点子到分镜)开始。分镜通过后，可以[批量配音](#角色配音)、导入已有录音，或[直接导出](#导出与可选依赖)视频、字幕或 AnimaVN 工程包。舞台预览和 MP4 使用[同一套绘制代码](#实现逻辑)，无需生成式视频服务。

## AI 编剧与 MCP

### 导演 Skill

[story-director](plugins/starcurtain/skills/story-director/SKILL.md) 随插件提供。只想评稿时，可以直接把剧本贴给助手。要在工作台里预览分镜，先[接入助手](#接入助手)，再试试这条指令。

> 用星幕的 story-director 读《第七次日落》。小满已经听懂了广播，先装作没事。保留所有台词，挑出观众最早能察觉异样的那一句，给我看前后两句的镜头、听者反应和停顿。先预览，不保存，不配音。

**为什么要看听者？** 有个人一直在找眼镜，直到你说「你镜片上有根睫毛」。如果刚开口对方就脸红，包袱就露了。可以先让两人同框，说完停 0.65 秒，下一句再切到对方若无其事的脸。[对照两种排法和完整 JSON](plugins/starcurtain/skills/story-director/references/blocking.md)

### 从点子到分镜

- **点子编剧**　填写故事点子、代表用户的角色名，选择 1 到 4 幕。助手先列大纲，再逐幕写对白和演出，每幕带上大纲和前文最后 12 句。确认后新建工程。程序会检查用户角色与另一角色是否在同一幕相邻发言，双方是否在相互回应、题材是否符合许可仍需作者核对。
- **演出导演**　选当前场次或全片。全片按场次处理，参考相邻场次各最多三句台词和上一场末镜，跳过空场与全锁定场次，一次最多排 20 场。保留原词、录音和明确指定的情绪。
- **只排选句**　在「演出导演」中勾选要改的句子，其他同场台词供助手理解上下文。对照新旧分镜，逐句勾选采纳。应用后可撤销。
- **审片**　先做本地检查，也可请助手读分镜。已保存的工程可点「重排这句」，未应用的草稿可点「定位分镜」回到对比页。审片不写入工程。助手依据分镜和人设给建议，不观看视频或收听录音。

<details>
<summary><strong>舞台可见性、自动分镜和草稿恢复</strong></summary>

**舞台信息**　导演请求会附上本场有立绘的角色和表情代码。超过两名有图角色时，还会给出每句切特写前的同屏组合。提示不含素材文件名。接近上下文上限时，优先保留原稿，省略舞台提示。演出备注供人阅读，不会自动改变配音语气。

**自动分镜**　使用本地规则，无需模型。重排时跳过锁定句，清除未锁定句的导演备注和停顿。括号指定的情绪和手选表情优先。要保留满意的镜头，先锁定它。

**恢复草稿**　手动粘贴或用工作台模型生成时，每个工程可在当前浏览器保留一份创作参数、已校验回复和采纳选择。刷新后打开「AI 创作 → 恢复草稿」，不会再次调用模型。未提交的文字、在途请求和独立 CLI 或 MCP 任务不自动存档。

其他页面提交了新进度时，可下载本页备份核对尚未提交的回复。工程版本改变后只能下载或放弃旧稿。备份 JSON 暂不支持从文件恢复。草稿可能含有剧情内容，共用电脑时请留意清理。

</details>

## 角色配音

**已有录音**可以直接在「演出设置 → 导入音频」里逐句绑定。支持 WAV、MP3、M4A、OGG 和 FLAC，具体解码能力取决于浏览器。缺少录音的句子保留静音。

**批量合成**需要先在本机 AnimaVN 配好音色和语音服务。星幕通过 `127.0.0.1:3314` 读取音色。

1. 点顶部「配音」，给角色和旁白选音色，选择「整个工程」或「当前场次」。点「保存音色」只保存分配关系，范围仅影响本次合成。
2. 点「配音预检」，查看预计新生成、缓存命中、重复、可恢复、不可用和未确认的句数。情绪回退单独统计。预检不合成、不保存临时选择，结果仅供估算。
3. 确认后逐句合成并保存。只想重录一句时，选中它，在「演出设置」里点「AnimaVN」。默认使用已分配的音色，成功后替换这句录音。

> [!IMPORTANT]
> 开始合成前，请确认下游服务的隐私、计费及音色授权。AnimaVN 可能把台词交给远程引擎。停止任务会阻止后续台词提交，已经发出的请求仍可能产生费用。

<details>
<summary><strong>跳过规则、改词重录、冲突恢复与配音后导出</strong></summary>

已有录音、未分配音色、没有可读文字或超过 500 字的台词都会跳过。预检服务不支持查询或超时时，结果标记为「未确认」。中断后再次选择同一范围，只补缺失项。

**改词与重试**　网页或助手保存时，改词或更换说话人会解除该句沿用的旧录音，原文件仍在素材库。若批量配音已合成一句，却因工程版本冲突未能写入，重新读取最新工程再试。服务会核对工程、台词 ID、说话人、文本、情绪、音色和文件是否仍在。仅在同一服务进程保留恢复索引，最多 32 条，30 分钟后过期。

选择「整个工程」时可以勾选「配音完成后导出 MP4」。核对静音句数、分辨率和帧率后再启动。两阶段共用一个任务，配音失败不会进入导出。若只剩导出，可直接从「导出」生成 MP4。

</details>

## 导出与可选依赖

导出前会检查空台词与音频是否超出镜头时长。导出期间请保持本机服务运行。

| 格式 | 所需环境 | 输出内容 |
| --- | --- | --- |
| **SRT** | 无额外依赖 | UTF-8 字幕，含说话人和逐句时间码 |
| **MP4** | FFmpeg、Playwright、浏览器 | 720p 或 1080p，24 或 30 fps，H.264 + AAC，含字幕、镜头与已绑定语音 |
| **ZIP** | 本机 Windows 版 AnimaVN 及其 Python 3.11 环境 | `story.animavn`、`story.jsonl` 和使用说明 |

<details>
<summary><strong>配置视频导出与 AnimaVN 打包</strong></summary>

**MP4**　安装带有 libx264 和 AAC 编码器的 FFmpeg，加入 PATH。在项目目录安装 Playwright。

```sh
npm install --no-save playwright
```

已安装 Edge 或 Chrome 时优先使用它们，否则可运行 `npx playwright install chromium`。

**ZIP**　按句显示背景和单人立绘，点击翻页。无图时用空镜，程序绘制的背景回退为深色底。包内不含视频动画和音轨。

复制 [.env.example](.env.example) 为 `.env` 可选配端口、FFmpeg、浏览器和 AnimaVN 安装路径。AnimaVN 默认取本仓库的父目录。ZIP 导出调用本机安装的后端模块，在临时数据库中构建角色包，不写入现有角色库。该适配依赖 AnimaVN 内部接口，版本差异可能影响兼容性。

</details>

## 导入其他工作台的数据

星幕在本机直接读取文件，无需运行上游服务。Kaibun 和 283 Studio 的剧本会先预览，确认后新建工程。Eidolon 的记忆合入当前工程。外部媒体路径、网址、音色 ID 和 Spine 骨骼不会被加载。

<details>
<summary><strong>Kaibun-SC 与 283 Studio · 导入剧本</strong></summary>

在「导入剧本 → Kaibun / 283 JSON」选择文件。

- **[Kaibun-SC](https://github.com/qwq13243/Kaibun-SC/blob/61412ed9c1598c39edced411a8101d84c95bbc25/backend/script_import.py#L159-L211)**　支持 `kaibun-script-v1`、完整故事响应和 `kaibun_get_scene_script` 单幕对象。[转换器](public/kaibun.mjs)读取中日双语行、情绪、部分特写、听者反应与停顿。显示中文，保留日文原文。齐声只留主说话人，淡入淡出改为直切。
- **[283 Studio](https://github.com/youjiwu123/shinycolors-story-player-and-studio/blob/f32932d5ca3150c9709a18ee740f4bccc4b65dd0/schema/scproj.schema.json)**　支持 v2 `.scproj.json` 和带 283 标记的行数组。整包先解压，选 `stories/` 下的工程。[转换器](public/studio283.mjs)读取分幕、优先中文的台词、演员、时长与停顿。部分动作和景别会映射到静态立绘舞台。分支按文件顺序展开，需手动筛选路线。

沿用角色时，按姓名匹配当前工程内的立绘和音色，并复制本地记忆。请在预览中核对转换提示，检查用户角色与另一角色是否直接对话。

</details>

<details>
<summary><strong>Eidolon-SC · 导入剧情记忆</strong></summary>

在「AI 创作 → 剧情记忆」选择 [Eidolon-SC](https://github.com/Sallyn0225/eidolon-sc/blob/4f43b059e9ebd12560f4ec9475b768ff7d9496d1/docs/data-package-format.md) 解压后的 `data.json`，核对后保存。只取有效记忆和告知对象，跳过被替换的记录及重复文本。不导入聊天、照片或个人档案。也可手写，每行一条，每工程最多 500 条。

</details>

外部 JSON 文件上限 20 MB，单个媒体文件上传上限 40 MB，工程保存请求上限 5 MB，每个工程最多 5000 句。

## 接入助手

选一种用法即可。保持工作台运行，外部助手可以读取和修改本机工程，**应用前请先核对分镜**。

| 你在用什么 | 从哪里开始 |
| --- | --- |
| 只支持文字对话的助手 | 在「AI 创作」点「手动粘贴回复」，复制每一步的提示词，把助手返回的 JSON 粘贴回来 |
| Codex | 安装[本地插件](#codex-插件)，一起载入导演 Skill 和 MCP 工具 |
| 能运行本机命令的助手 | 用[命令行 CLI](#命令行-cli)读取工程、提交分镜和导出作品 |
| 支持工具调用的客户端 | 通过 [MCP](#mcp-接入) 连接本机 HTTP 或 stdio |

使用插件、CLI 或 MCP 时，把「复制任务」得到的内容交给助手。它用当前模型生成回复，先预览，再按授权写入。回到工作台，从工程菜单打开最新结果。工具调用顺序见[助手指南](tools/SKILL.md)。没有安装 Skill 时，`studio_author` 也会给出每一步的提示和回复格式。

<details>
<summary><strong>可选配置 · 从工作台直接请求模型</strong></summary>

按 [.env.example](.env.example) 在本机 `.env` 设置兼容 Chat Completions 的完整地址和模型 ID，服务需要鉴权时再填 `STUDIO_AI_KEY`，重启星幕。下面是本机服务的示例。

```dotenv
STUDIO_AI_URL=http://127.0.0.1:1234/v1/chat/completions
STUDIO_AI_MODEL=your-model-id
```

> [!IMPORTANT]
> 远程地址须使用 HTTPS。点击「生成草稿」会发送角色名、人设、创作内容和勾选的相关记忆，可能产生费用。正常编剧请求次数为幕数加一，导演每个待排场次一次，模型审片一次。中止后已发出的请求仍可能计费。生成不触发配音。

</details>

### Codex 插件

在本机克隆的仓库目录内执行以下命令。需要支持本地插件的 Codex CLI。安装会把本仓库加入当前用户的本地插件源。参见 [Codex 插件打包与本地市场](https://developers.openai.com/codex/plugins/build/)。

```sh
codex plugin marketplace add .
codex plugin add starcurtain@starcurtain-local
codex plugin list --marketplace starcurtain-local
```

保持星幕工作台运行，打开新的 Codex 会话。可以直接说“用星幕读取示例《第七次日落》，保留台词，给整片重排表演。先让我看预览。” [插件](plugins/starcurtain/plugin.json)附带[操作技能](plugins/starcurtain/skills/story-director/SKILL.md)，通过默认端口访问工作台。自定义端口可用下方通用 MCP 配置。避免重复注册同一服务。

### 命令行 CLI

适合能运行本机命令的助手。在仓库目录启动工作台后，另开一个终端，在同一目录运行。无需全局安装。

```sh
node cli.mjs list
node cli.mjs read --id example
node cli.mjs schema author
node cli.mjs audit --id example
node cli.mjs audit --id example --performance true
node cli.mjs export --id example --format srt
```

命令名对应 MCP 工具，省略 `studio_` 前缀即可。用 `node cli.mjs tools` 查看全部定义，`node cli.mjs status --id 任务ID` 查询进度和下载链接。参数可用命名选项、单个 JSON 对象、`--file 文件名` 或 `--stdin`。输入使用 UTF-8。成功向标准输出写 JSON，失败向标准错误写 JSON 并以非零状态退出。

<details>
<summary><strong>CLI / MCP 示例 · 编剧、选句导演、部分采纳与只读审片</strong></summary>

**一次编剧示例**　助手读取模板的最新版本后，把下列对象中的 revision 替换为实际值，提交给 `node cli.mjs author --stdin`。

```json
{
  "id": "example",
  "revision": "替换为读取到的版本",
  "mode": "write",
  "count": 1,
  "idea": "你和小满发现站台时钟慢了十分钟。",
  "standIn": "你",
  "replies": []
}
```

助手根据 `messages` 写出大纲对象，追加到 `replies` 后再次提交，接着逐幕追加台词和表演对象。收到 `project` 时先审阅。确认后带完整回复和 `apply: true` 重新提交，使用返回的新工程 ID。导演原稿时，`direct` 配合 `sceneId` 可指定单场，`directAll` 按每步返回的 `sceneId` 为整片逐场提交。生成内容的工作由助手完成。

**常用参数**　以下参数在 CLI 和 MCP 中通用。请使用当前工程的真实 ID 和最新的 `revision`。

| 目的 | 调用方式 |
| --- | --- |
| 选句导演 | `studio_author` 传 `mode: "direct"`、`sceneId` 和 `lineIds`。所选 ID 必须属于同一场且未锁定。 |
| 只采纳部分分镜 | 完成导演的全部 `replies` 后，传入目标 ID 的非空子集 `acceptLineIds` 再预览。确认时保留此字段并加 `apply: true`。省略该字段会采纳全部目标。 |
| 本地检查 | `studio_audit` 传 `performance: true`，读取 `notes`。 |
| 助手审片 | `studio_author` 传 `mode: "review"`，可用 `sceneId` 限定范围，也可把完整创作参数和已完成的回复放入 `draft`。按提示生成 `{"notes":[{"lineId":"line-2","issue":"反应提前","suggestion":"下一句再给反应"}]}`，作为唯一一条 `replies` 重新提交并读取 `review.notes`。不传 `apply` 或 `confirm`。 |
| 配音预检 | `studio_dub` 传 `preflight: true`，查看 `preflight` 汇总和 `lines` 明细。预检与正式合成分两次执行。 |

</details>

### MCP 接入

支持 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 的本机客户端可直接连接 `http://127.0.0.1:3326/mcp`。自定义端口时，在「连接 AI 助手」里复制当前地址。

<details>
<summary><strong>stdio 配置与工具的读写范围</strong></summary>

将下方路径替换为仓库的实际绝对路径。HTTP 和 stdio 任选其一。

```json
{
  "mcpServers": {
    "starcurtain": {
      "command": "node",
      "args": ["C:/path/to/StarCurtain/mcp.mjs"]
    }
  }
}
```

CLI 与 stdio 优先读取环境变量 `STUDIO_PORT`，然后读取仓库 `.env` 中的端口，默认 3326。页面与代理同时编辑时，旧版本保存会被拒绝，可另存副本或刷新后合并修改。

代理可用 `studio_author` 获取本步提示、提交逐步回复和预览分镜。只有传入 `apply: true` 才会落盘。此工具由当前助手生成内容，不调用星幕配置的模型。MCP 不返回整份记忆库。开启 `useMemories` 后，相关片段会进入助手上下文。

代理可以用 `studio_voices` 列出音色，用 `studio_save` 保存角色的 `voiceId` 和工程的 `narratorVoiceId`。`studio_dub` 默认只预览计划，传入工程 ID、最新 `revision` 和可选的 `sceneId` 即可。仅整片支持 `exportMp4: true`，可同时指定 `height` 和 `fps`。确认用户授权后才传 `confirm: true` 执行。配音和导出一次只运行一个批量任务，使用 `studio_status` 查询，`studio_cancel` 停止。

</details>

## 实现逻辑

工程的核心是角色表 `actors` 和有顺序的场次 `scenes`。每场有背景和台词数组 `lines`。每句用 `speaker` 引用角色，用 `emotion` 选择差分，用 `motion`、`shot` 和 `reaction` 描述演出。素材以文件名引用，因此修改一张立绘能影响所有引用它的镜头。

### 跟着一句台词看时间轴

[车站示例](#做一段对白)的第二句是「你（思考）：要是坐过了站怎么办？」。解析器保留「思考」，本地导演规则选中景和点头。第一句旁白持续 2.147 秒，第二句就从 2.147 秒开始。

| 第二句的状态 | 本句时长 | 第三句开始 |
| --- | ---: | ---: |
| 未配音，按字数和标点估时 | 2.355 秒 | 4.502 秒 |
| 绑定一段 3 秒录音，默认留白 0.35 秒 | 3.350 秒 | 5.497 秒 |

后续镜头会整体顺延。绑定录音时，已锁定且足够长的镜头保留原时长。其余镜头按音频长度加句末停顿计算，优先使用导演指定的 `pause`，默认 0.35 秒。重新自动分镜时，未锁定的句子会按录音长度和句末语气重新计算留白。

<details>
<summary><strong>源码索引 · 从剧本解析到逐帧渲染</strong></summary>

| 环节 | 实现 | 如何处理 |
| --- | --- | --- |
| AI 编剧与导演 | [创作面板](public/author-panel.mjs) · [创作步骤](author.mjs) · [本机草稿](public/drafts.mjs) | 编剧先列大纲，逐幕创作。全片导演按场次和台词 ID 核对回复，逐场衔接表演，审阅后一次性应用。 |
| 分镜审片 | [可见性检查](public/screening.mjs) · [审片面板](public/review-panel.mjs) | 按勾选结果还原分镜，用预览舞台的同屏角色核对动作、听者反应、表情差分和时长。可另请助手审读，按台词 ID 定位建议。审片不写入工程。 |
| 助手接入 | [插件](plugins/starcurtain) · [CLI](cli.mjs) · [MCP](mcp.mjs) | 本机 HTTP、stdio 和命令行共用工具定义、参数校验及记忆过滤。由调用者生成创作回复，工作台校验并预览。 |
| 记忆检索 | [recall.mjs](public/recall.mjs) | 在当前工程里按中文相邻字、英文单词和命中词的稀有程度排序。勾选后，每一步只引用最多 6 条相关记忆。 |
| 解析与导演 | [director.mjs](public/director.mjs) | `parseScript` 识别场次、按姓名复用或新增角色，保留括号里的情绪提示。`autoDirect` 优先采用明确提示，再看用词、标点、说话顺序和上一镜。自动重排时跳过锁定句。 |
| 演出与时间 | [stage.mjs](public/stage.mjs) · [shared.mjs](public/shared.mjs) | `timeline` 累加每句秒数得到起止时间。`prepareStage` 确定出场角色和所需图片。`paint` 按当前时间绘制背景、立绘、动作和字幕，拖动进度条也能直接定位。 |
| 角色配音 | [计划](public/dubbing.mjs) · [批处理](dubbing.mjs) · [语音接口](voices.mjs) | 编辑器和 MCP 使用同一套筛选规则。按台词顺序提交音色、情绪和文本。每完成一句就检查工程版本并保存，遇到编辑冲突立即停止。 |
| 存储与校验 | [project.mjs](project.mjs) · [server.mjs](server.mjs) | 保存前检查角色引用、素材名、时长和版本。先写临时文件再替换。导出使用提交任务时的工程快照，后续编辑不会改变正在渲染的版本。 |
| 输出 | [render.mjs](public/render.mjs) · [export.mjs](export.mjs) · [native.py](native.py) | 无头浏览器按帧号除以帧率取样，共用预览绘制代码。FFmpeg 把逐句声音放在 48 kHz 音轨对应的绝对起点，空位保持静音。SRT 直接使用起止时间。原生包则把工程转换为立绘、场景和逐句对话。 |

</details>

## 数据与测试

星幕仅监听本机回环地址。请勿通过隧道或反向代理把端口公开到公网。

| 本地目录 | 保存内容 |
| --- | --- |
| `data/projects/` | 工程与场次数据 |
| `data/media/` | 立绘、背景和录音 |
| `data/exports/` | 导出的视频、字幕和工程包 |

备份时请一起复制工程和媒体目录。`data/` 和 `.env` 已从 Git 排除。仓库不包含 AnimaVN 本体、第三方角色素材、模型权重或私人配音。使用外部素材前请自行确认相应权利。

<details>
<summary><strong>运行测试与浏览器联调</strong></summary>

运行 `npm test` 验证解析、时间轴、MCP 及导出。设置环境变量 `STORYSTUDIO_TEST_VOICE` 指向一段已授权的 WAV 文件（超过一秒且首秒有声）可启用音视频集成测试。AnimaVN 回读测试会在检测到安装时运行。运行测试时可用 `node --env-file=.env --test test/*.test.mjs` 显式载入本机配置。

设置 `STORYSTUDIO_UI_TEST=1` 并安装 Playwright 和 Chromium（或指定 `CHROME_PATH`）可运行浏览器联调。测试使用临时工程和静音音频。安装版 AnimaVN 的配音测试使用隔离数据库，替换最终合成引擎，验证情绪匹配、缓存和逐句写回。

</details>

---

<p align="center">
  <a href="#快速体验">快速体验</a> · <a href="plugins/starcurtain/skills/story-director/SKILL.md">导演手册</a> · <a href="LICENSE">许可证 1.1</a>
</p>
