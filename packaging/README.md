# Windows x64 轻量版打包

使用 Windows 10 或 11 x64、Node.js 24、npm 和 Windows 自带的 .NET Framework 编译器。在仓库根目录执行以下命令。

```powershell
npm test
npm ci --prefix packaging
npm run build --prefix packaging -- win-x64
node packaging/smoke.mjs packaging/dist
```

构建产物为 `packaging/dist/Huiguang-Studio-Lite-版本号-Windows-x64.exe`。构建缓存位于 `packaging/.build/`，可用 `HUIGUANG_BUILD` 指定其他目录。运行测试前请退出已打开的绘光，让出本机 37671 端口。测试使用临时用户目录，会联网下载并校验 Windows x64 运行环境，无需 OpenAI API Key。

## 运行方式

- [Launcher.cs](Launcher.cs) 编译为 x64 Windows GUI 程序，使用系统 .NET Framework，通过 `CreateNoWindow` 启动后台 Node.js 进程。浏览器地址只接受本机回环地址。
- [build.mjs](build.mjs) 把前端资源和服务代码打包进启动器。轻量版首次运行点击「开始」后，从 Node.js 官网下载固定版本的 ZIP，验证归档、可执行文件和许可的 SHA-256，仅提取 `node.exe` 和 `LICENSE`。应用和运行环境保存在当前用户的 `%LOCALAPPDATA%\Huiguang-Studio`。更新运行环境时一并更新 [runtime.json](runtime.json)，可核对[官方文件摘要](https://nodejs.org/dist/v26.15.1/SHASUMS256.txt)。
- [desktop.js](../server/desktop.js) 通过同源连接感知网页的关闭。最后一条连接断开 2.5 秒后关闭本地服务。浏览器未连入时，等待上限为 90 秒。自建服务不启用这个退出机制。
- `--version` 显示版本，`--license` 查看已安装的运行环境许可。`--no-open` 用于自动化测试，首次使用会自动执行「开始」，启动后不打开浏览器。`--offline` 禁止启动器下载运行环境。该选项不改变工作台向 OpenAI 发送请求的行为。

## 发布

后续升级仅构建和发布 Windows x64 轻量版。v1.2.0 是最后一个同时提供完整包的版本。

1. 更新根目录 `package.json` 的版本号。在 GitHub 新建同名 `v版本号` 的 Release 草稿。
2. 推送对应标签。[发布工作流](../.github/workflows/portable.yml) 在 Windows x64 上测试启动器，验证首次配置、重复启动、刷新、关页退出、离线重启、缓存校验和更新程序替换并重启。
3. 工作流把通过测试的文件上传到草稿，再从 GitHub 下载并比对 SHA-256。将摘要写入发布说明后发布草稿。也可以先在 main 上手动运行工作流，只构建和测试。
