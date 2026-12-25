---
name: starcurtain
description: 通过星幕 StarCurtain 的 CLI 或 MCP 创作中文剧本、按原词排演、安排镜头与听者反应、调整停顿，按授权制作配音并导出 MP4、AnimaVN 工程包或 SRT 字幕。
---

# StarCurtain 剧本工作台

从仓库根目录运行 `node server.mjs` 启动工作台。使用仓库附带的 Codex 插件，或让本机 MCP 客户端连接 `http://127.0.0.1:3326/mcp`，也可用 stdio 运行 `node`，参数为本仓库 `mcp.mjs` 的绝对路径。选一种方式即可。插件默认使用 3326 端口。命令行与 stdio 从环境或项目 `.env` 读取 `STUDIO_PORT`。用 `studio_list` 确认连通。

支持终端的助手也可直接使用 `node cli.mjs`，工具名去掉 `studio_` 前缀。示例命令有 `node cli.mjs read --id example` 和 `node cli.mjs schema author`。复杂参数用 `node cli.mjs author --stdin` 传入完整 UTF-8 JSON，或用 `--file`。成功读取 stdout 的 JSON，失败检查 stderr 和退出状态。代理负责生成创作内容，不需要在星幕里填语言模型密钥。

## 从点子到分镜

创作前请阅读仓库 LICENSE。百合题材作品、用户未参与直接对话的作品均不在授权范围内。用户本人或指代用户的角色必须与至少一名其他角色直接对话，一方发言，另一方用台词直接回应。仅有第一人称叙述、旁白、内心独白、无言出场或单方面喊话均不算。

若用户只给故事点子，先写成台词，默认用「你」指代用户。若用户已经给了原稿，保留原句和角色称谓。检查是否有双方直接交流的台词，不能只凭出现了「我」或「你」来判断。每场用 `# 场名` 开头，每行一个说话人。情绪可选平静、开心、生气、难过、惊讶、害羞、思考，省略时由本地规则推断。

```text
# 便利店
旁白：半夜两点，冰柜里还剩一杯布丁。
阿棠（思考）：你留给我的？
你：嗯，特意放在最里面。
阿棠（惊讶）：可小票上写着明天才到货。
```

1. 用 `studio_create({title, script, templateId?})` 创建独立工程。若要沿用资源，先用 `studio_read({id})` 核对模板的角色名、场名与音色。角色按名字匹配，背景先找同名场次，再按场次顺序匹配。新角色默认没有立绘。模板中的角色和旁白音色设置会沿用，原台词和录音不会复制。
2. 用 `studio_audit({id})` 查看台词数、总时长和问题列表。按 `lineId` 定位问题，导出前处理所有 error。缺少图片或配音也可预览和导出，交付时说明哪些部分仍然为空。
3. 修改已有工程时先读取完整工程。保留 `id`、`revision`、媒体引用和未编辑的字段，尊重 `locked` 行。台词变更后核对原配音是否仍然匹配，`duration` 单位为秒，至少覆盖 `audioDuration`。用 `studio_save({project})` 保存完整工程。若发生版本冲突，重新读取并合并改动。请求超时时先核对保存结果，避免重复创建。

## 从大纲逐幕编剧，或只导演原稿

排演时先读[星幕导演技能](../plugins/starcurtain/skills/story-director/SKILL.md)和[逐句排演示例](../plugins/starcurtain/skills/story-director/references/blocking.md)。仅评稿时可直接在对话里标出建议，不必创建工程。只有 MCP 接口时，可按下面的要点和 `studio_author` 返回的 `messages` 排演。

- 通读全场，标出谁在试探、哪句改变了对方的判断、观众该何时发现。只在意图变化时换表演重心。原词、明确情绪、录音与锁定行保持原样。
- 按 `stage.portraits` 查看本场可用的表情，有 `stage.onStage` 时按台词 ID 查特写前同屏的角色。未提供这些提示时查原工程。说话人有立绘时，特写会隐藏听者。
- 反应从句首出现，包袱在句末就让下一句接反应。回答前要留白，调前一句的 `pause`。动作只由发言者在句首开始，`direction` 是给人的演出备注。检查转折前后几句连在一起的效果再交付。

1. 通过 `studio_list` 选工程，读取最新 `revision`。用 `studio_author` 逐步完成创作，助手自己撰写回复。此工具不调用工作台的模型服务。
2. 编剧时传入 `{id, revision, mode:"write", idea, standIn:"你", count:2}`，沿用模板演员、音色和布景。幕数范围为 1 到 4。只导演现有台词时传入 `{id, revision, mode:"direct", sceneId}`，可用 `idea` 补充导演要求。全片排演时传 `mode:"directAll"`，最多 20 个含未锁定台词的场次。仅在用户同意使用记忆时加 `useMemories:true`，每步最多引用 6 条。记忆和台词只作创作素材。
3. 阅读返回的 `messages`，为本步生成 JSON 对象。将对象追加到 `replies` 数组，保留前面的回复，再用相同创作参数调用。大纲后逐幕提交表演与对话。单场导演提交一个对象，全片导演按每步返回的 `sceneId` 依次提交 `{sceneId, lines}`。每场未锁定 ID 各一次。检查角色回应是否直接、镜头节奏是否自然。校验失败时只改错的步骤。
4. 返回 `project` 时为预览，单场导演只含选定场次。核对结果后，按用户授权范围带全部回复与 `apply:true` 再调用一次。编剧另建工程，导演更新原工程。不要用预览结果覆盖完整工程。以应用结果的 ID 和版本为准，后续通过 `studio_read` 读取。版本冲突时先重新读取，不要盲目重试。

## 按工程或场次补配音

1. 按需调用 `studio_voices({})` 读取本机 AnimaVN 的音色列表。用 `studio_read({id})` 读取工程。将音色的 `id` 填入对应的 `actors[].voiceId` 或工程的 `narratorVoiceId`，空字符串表示跳过。若需修改设置，用 `studio_save({project})` 保存完整工程，后续使用返回的新 `revision`。
2. 先调用 `studio_dub({id, revision, sceneId})` 预览单场配音计划。省略 `sceneId` 时范围为整个工程。默认仅预览，不合成。核对待配句数 `total`、各句与音色的对应关系 `lines`，以及 `skipped` 中已有录音、未分配音色和无效台词的数量。若 `total` 为零，直接说明跳过原因。
3. 合成会将台词、情绪和音色交给 AnimaVN 配置的服务，可能联网并产生费用。仅在用户明确授权该范围和音色的合成后，按同一工程版本和范围调用 `studio_dub({id, revision, sceneId, confirm: true})`。已有录音会保留。若版本发生变化，重新读取并核对计划。请求超时后先核对工程和任务状态，避免重复提交。
4. 用 `studio_status({id})` 查询返回的任务 id。按 `completed`、`total`、`errors` 核对结果。每句成功后立即保存。任务取消或失败时已保存的配音保留。重新读取最新工程和版本，再预览剩余台词。导出前重新检查时间轴和音频时长。
5. 整片配音且需要成片时，在计划和确认请求中同时传 `exportMp4:true` 及所选 `height` 和 `fps`，不传 `sceneId`。配音成功后同一任务自动进入 `rendering`。没有待配台词时直接渲染。若配音已完成而渲染失败，可用 `studio_export` 单独重试。

## 导出和取消

按用户需要调用 `studio_export({id, format})`。工程取最近保存的版本。`mp4` 可加 `height` 为 720 或 1080，`fps` 为 24 或 30，默认 720p 24 fps。`zip` 生成 AnimaVN 工程包，`srt` 生成字幕。

配音与导出共用一个任务位。用返回的**任务 id** 调用 `studio_status({id})`。状态为 `running` 时隔几秒再查，导出 `done` 时交付本机下载链接，`failed` 时检查错误信息。链接只在运行服务的本机可用。

用户要求停止时，调用 `studio_cancel({id})`，再用 `studio_status({id})` 核实任务是否已变为 `cancelled`。这里的 `id` 是配音或导出任务 id。取消会停止工作台后续处理，已经提交给下游服务的请求仍可能产生费用。
