# 绘光 Huiguang Studio

在浏览器里用自己的 OpenAI API Key 生成和编辑图片。你可以先用低画质试构图，在原图上涂出想改动的位置，或将一组提示词交给 Batch API，稍后回来下载。

![绘光工作台。左侧是模型、提示词和出图费预估，右侧是预览、编辑和最近作品](docs/workspace.png)

## 下载一键启动版

从 [GitHub Releases](https://github.com/yourwjd123/huiguang-studio/releases/latest) 的 **Assets** 中下载适合电脑的文件。启动程序已经包含运行环境和全部界面资源，无需自行安装 Node.js、npm 或其他开发工具。GitHub 自动提供的 Source code 压缩包供开发者使用。

| 电脑 | 下载文件后缀 | 启动方法 |
| --- | --- | --- |
| Windows 10 / 11，Intel 或 AMD 处理器 | `Windows-x64.exe` | 双击文件，使用期间保留启动窗口 |
| Windows on Arm | `Windows-arm64.exe` | 双击文件 |
| Mac，Apple 芯片（M 系列） | `macOS-arm64.zip` | 解压后双击 `Huiguang Studio.app` |
| Mac，Intel 芯片 | `macOS-x64.zip` | 解压后双击 `Huiguang Studio.app` |
| Linux 桌面 | `Linux-x64.tar.gz` 或 `Linux-arm64.tar.gz` | 解压后双击 `Huiguang-Studio`，选择运行 |

启动后默认浏览器会打开绘光。点击右上角「配置 API Key」即可开始。出图和提示词优化需要联网及自己的 OpenAI API 额度。退出时点击右上角电源按钮，已导入的作品仍会保存在当前浏览器。关闭所有工作台标签页后，服务也会在空闲约 5 分钟后退出。

- 仅监听本机 `127.0.0.1`，通常是 [http://127.0.0.1:37671](http://127.0.0.1:37671)。端口被其他应用占用时会自动换用后续端口。浏览器按地址和端口区分作品库，换端口后可能看不到之前的作品。
- macOS 要求 13.5 或更高版本。Linux 需要 glibc 2.28 或更新版本、libatomic、桌面浏览器及 xdg-open。若文件管理器未保留执行权限，可在文件属性中勾选允许执行。
- Windows 程序未使用商业代码签名证书，macOS 应用采用本地签名，未经 Apple 公证。初次打开时系统可能显示安全提示。请从本仓库的发布页下载，可通过同一版本的 `SHA256SUMS.txt` 核对文件。
- 启动程序支持 `--version`、`--license` 和 `--no-open`（手动打开浏览器）。自行构建请参考[打包说明](packaging/README.md)。

## 从源码启动

安装 [Node.js](https://nodejs.org/) 22 或更新版本，下载并解压源码，在含有 `package.json` 的目录运行以下命令。项目只使用 Node.js 和浏览器内置功能，无需安装依赖或执行构建。

```sh
npm start
```

1. 打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)。未连接时可以浏览示例、试用画笔、调整参数和查看费用。
2. 点击右上角的「配置 API Key」，输入自己的 [OpenAI 项目密钥](https://platform.openai.com/api-keys)。不要使用组织管理密钥。连接时会读取模型列表，首次连接不会生成图片。
3. 选择模型与生成渠道，填写提示词，点击「出图费预估」核对金额。点击「生成图片」或按 Ctrl + Enter，macOS 使用 ⌘ + Enter。
4. 用完后点击「已连接」→「断开连接并清除密钥」。在运行服务的终端按 Ctrl + C 退出。

若端口被占用，可在启动前设置环境变量 `PORT`。例如在 macOS 或 Linux 上运行 `PORT=3200 npm start`。若网络要求通过已配置的系统代理出站，可在支持该选项的 Node.js 版本中使用 `node --use-env-proxy server/main.js`。

## 创作流程

| 你想做的事 | 在工作台中的操作 |
| --- | --- |
| 文生图 | 选择画面比例或自定义尺寸、画质和生成数量。每条提示词可生成 1 至 10 张，实时单张可开启渐进预览。 |
| 图片编辑 | 点击「继续编辑」，或上传、拖入、粘贴图片。第一张作为原图，还可加入最多 15 张参考图。涂抹需要改动的区域，写明哪些细节需要保留。 |
| 多轮修改 | 切换查看原图与结果，选中满意的一张后点击「以结果继续编辑」。每轮会使用所选图片作为新原图。 |
| 优化提示词 | 选择润色、扩写、英文翻译或从当前图片反推提示词。可附加要求、切换文本模型，替换后可撤销。 |
| 作品管理 | 在作品库中放大、收藏、复用、下载或删除作品。支持浅色和深色外观。 |

「高级设置」中可以选择 PNG、JPEG、WebP，调整压缩、透明背景和受支持模型的画面复杂度。透明背景需使用支持该能力的模型及 PNG 或 WebP。蒙版表示希望模型修改的区域，模型可能同时调整周围细节。

## 实时与批处理

| 渠道 | 工作台可选模型 | 何时取图 |
| --- | --- | --- |
| 实时 API | GPT Image 2.6 和 2.5 的 Sunburst、Flare，以及旧版 GPT Image 2 | 提交后在当前页面等待 |
| Batch API | GPT Image 2.5 Sunburst、Flare | 24 小时处理窗口内，任务可提前完成或部分超时 |

实际可用模型取决于 OpenAI 项目权限。模型列表中未找到的选项会标注「未列出」。如果受限密钥没有模型列表读取权限，确认拥有所需端点权限后，可选择按受限密钥连接。

批处理支持文生图和图片编辑。点击「添加下一条提示词」可在同一批次中提交至多 100 条指令，所有指令共用画面设置及编辑素材。工作台按每条指令的编号匹配结果。

- 提交成功后可以关闭页面。建议复制批次详情里的 ID。再次打开「批处理」时，可查看进度、取消任务，或用同一 OpenAI 项目通过 ID 找回绘光创建的批次。
- 结果可导入作品库并下载 ZIP。压缩包包含图片和 `prompts.json`。只凭 ID 在新设备上找回任务时，本机原有的提示词和参数可能缺失。
- 提交时将输入文件在 OpenAI 的有效期设为 48 小时，输出及错误文件设为自创建起 7 天。请及时保存结果。移除本机记录不会取消远端批次。
- 中止等待、批次取消或超时后，已处理的请求仍可能产生费用。工作台不会自动重发生成请求。网络中断时请先核对用量和批次状态。

## 费用和余额

「出图费预估」根据模型、画质、尺寸、渠道和总张数计算图片输出费用。例如，GPT Image 2.5 在 1536 × 1024 高画质下，单张预计消耗 1,372 个输出 token。按每百万输出 token 实时 30 美元、批处理 15 美元计算，分别约为 **$0.04116** 和 **$0.02058**。选用自动尺寸或自动画质时，实际配置由模型决定，生成前无法给出确定金额。

提示词、参考图及原图输入、流式中间预览和提示词优化另行计费。每张中间预览按 100 个图片输出 token 计。费率和支持的模型可能调整，请以 [OpenAI 定价](https://developers.openai.com/api/docs/pricing/) 和实际账单为准。

普通 API Key 无法通过公开接口读取组织的可用余额。「API 余额」可打开 [OpenAI 账单概览](https://platform.openai.com/settings/organization/billing/overview)。可手动记录当前美元余额，预估出图费超过该金额时，工作台会请你再次确认。手动记录只在当前页面内有效，不会同步或自动扣减。

## 数据和部署

- **密钥**由浏览器通过同源请求提交给运行绘光的 Node.js 服务，服务仅在内存里保存。浏览器通过 HttpOnly、SameSite=Strict 会话 Cookie 识别连接。空闲 60 分钟、服务重启或主动断开后需重新连接。批次页面自动更新进度也会续期。请只在自己信任的实例上输入密钥。
- **图片与提示词**在你主动调用相应功能时由服务发给 OpenAI。优化提示词使用 Responses API，并设置 `store: false`。只有选择反推时，优化功能才会发送当前图片。服务端不把密钥、图片或提示词写到项目文件中。OpenAI 对请求和批处理文件的处理遵循其 [数据政策](https://developers.openai.com/api/docs/guides/your-data/)。
- **作品库**及批次记录保存在当前来源的浏览器 IndexedDB 中，主题和收藏保存在 localStorage。上传的原图和参考图只临时用于当前创作。使用共用设备时，请留意切换密钥不会清除本地作品。清除站点数据、切换浏览器或改变端口之前，请先下载需要保留的作品。
- **上传限制**为单张不超过 15 MiB、最长边不超过 8192 像素、总像素不超过 3200 万。单图编码后的数据 URL 上限为 20 MiB，单次请求体上限为 48 MiB。批处理的编辑素材会随每条指令重复写入 JSONL，超过 190 MB 时需拆分。
- **服务**默认只监听本机。若在自己的服务器上运行，请在反向代理前增加身份验证、HTTPS 和访问限制，设置 `PUBLIC_ORIGIN` 为完整站点来源（如 `https://studio.example.org`，不带末尾斜线），按需设置 `HOST` 和 `PORT`。代理应支持流式响应和长请求，避免记录请求体。项目包含 Node.js 后端，单独托管静态文件无法使用生成接口。

## 开发与测试

```sh
npm test
```

测试使用本地模拟响应，不需要 API Key，不会向 OpenAI 发送付费请求。覆盖费用计算、参数校验、流式解析、批次乱序返回和部分失败、密钥轮换、会话过期及同源检查。

- [public/models.js](public/models.js) 维护模型、渠道、尺寸和费率。
- [public/app.js](public/app.js) 管理工作台交互。[public/pictures.js](public/pictures.js) 负责原图和蒙版，[public/storage.js](public/storage.js) 负责本地作品库。
- [server/main.js](server/main.js) 提供静态资源、会话和同源 API。[server/requests.js](server/requests.js) 校验请求，[server/openai.js](server/openai.js) 调用 OpenAI。

参考 [图像生成指南](https://developers.openai.com/api/docs/guides/image-generation/)、[Batch API 指南](https://developers.openai.com/api/docs/guides/batch/) 和 [示例图来源](docs/samples.md)。绘光是独立开发的个人工具。
