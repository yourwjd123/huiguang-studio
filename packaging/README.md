# Windows x64 单文件打包

在 Linux x64 构建机上准备 Node.js 24、npm、curl、tar、xz 和 unzip。在仓库根目录执行以下命令。

```sh
npm test
npm ci --prefix packaging
npm run build --prefix packaging
```

构建脚本从 Node.js 官网下载 26.15.1 LTS，核对 [SHA-256](node-sha256.txt)。Linux x64 上的 Node.js 仅作为编译器使用。脚本将 Windows x64 运行环境、许可、服务端代码、界面和图片打包成一个 `packaging/dist/Huiguang-Studio-版本号-Windows-x64.exe`，并打印 SHA-256。

缓存和临时文件位于 `packaging/.build/`，也可通过 `HUIGUANG_BUILD` 指定其他目录。构建机无需 OpenAI API Key。程序内嵌了 Node.js 的许可文本，可用 `--license` 查看。

## 验证和发布

在 GitHub 新建与版本号匹配的 Release 草稿。推送对应的 `v版本号` 标签后，[发布工作流](../.github/workflows/portable.yml) 会构建 Windows x64 程序，只将这一个文件上传至草稿。Windows 验证任务会从草稿重新下载，核对文件摘要并测试启动、首页、会话、重复启动和退出。验证完成后，在发布说明里写入 SHA-256 并发布草稿。

也可在 Windows x64 本机执行 `node packaging/smoke.mjs 文件所在目录 SHA256值`。该验证脚本供开发使用，用户运行成品时无需安装 Node.js。

参考 [Node.js 单文件应用](https://nodejs.org/docs/latest-v26.x/api/single-executable-applications.html) 和 [Node.js 26.15.1 的官方校验清单](https://nodejs.org/dist/v26.15.1/SHASUMS256.txt)。
