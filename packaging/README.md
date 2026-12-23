# 构建本地启动版

在 Linux x64 上准备 Node.js 24、npm、curl、tar、xz、zip 和 unzip。在仓库根目录依次执行以下命令。

```sh
npm test
npm ci --prefix packaging
npm run build --prefix packaging
```

可通过 `npm run build --prefix packaging -- win-x64` 单独构建一个平台。可选值包括 `win-x64`、`win-arm64`、`darwin-x64`、`darwin-arm64`、`linux-x64` 和 `linux-arm64`。

构建脚本会下载 Node.js 26.15.1 LTS 的官方发行包，核对 [SHA-256](node-sha256.txt)，将服务端代码、静态界面资源和运行环境许可打入单文件程序。交叉构建时关闭快照和代码缓存。Windows 版本使用绘光图标，macOS 版本通过 apple-codesign 进行本地签名并校验代码页与资源。正式开发者签名和 Apple 公证需要另行配置。

缓存和中间文件保存在 `packaging/.build/`，可通过 `HUIGUANG_BUILD` 指定其他工作目录。交付文件位于 `packaging/dist/`。每次构建只为本次选择的平台写入校验清单。发布时请使用全新工作目录，以免混入历史版本。

## 验证和发布

将任一平台的安装包和对应的 `SHA256SUMS.txt` 放在同一个空目录中。在目标系统上运行 `node packaging/smoke.mjs 目录路径` 可校验文件、启动本机服务、检查首页和会话、模拟重复启动并验证退出。整个过程无需 API Key。

仓库的 [发布工作流](../.github/workflows/portable.yml) 在推送与版本号匹配的标签时运行。先为相同标签创建一份空的 GitHub Release 草稿。工作流会构建 6 个平台的文件，上传至草稿，并在匹配的系统上下载测试。确认结果后再发布草稿。工作流不会自动将草稿公开。

## 参考

- [Node.js 单文件应用](https://nodejs.org/docs/latest-v26.x/api/single-executable-applications.html)
- [Node.js 26.15.1 的官方校验清单](https://nodejs.org/dist/v26.15.1/SHASUMS256.txt)
- [apple-codesign 0.29.0](https://github.com/indygreg/apple-platform-rs/releases/tag/apple-codesign/0.29.0)
