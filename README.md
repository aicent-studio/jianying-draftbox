<p align="center">
  <img src="images/app-icon.png" width="112" alt="剪映草稿盒">
</p>

<h1 align="center">剪映草稿盒</h1>

<p align="center">一键打包剪映草稿带到新电脑，打开即剪、免手动重链素材。</p>


![](images/app-screenshot.webp)

## 安装

适用于 **Windows 10 / 11（64 位）**，纯绿色单文件（约 5 MB），无需安装额外运行库。

1. 在 Releases 页面下载压缩包并解压；<a href="https://github.com/aicent-studio/jianying-draftbox/releases">下载软件</a>
2. 无需安装，直接双击解压后的 `剪映草稿盒.exe` 即可运行。

首次打开若触发 Windows SmartScreen 安全提示，确认下载来源后，点击「更多信息」→「仍要运行」即可。

## 使用

### 原电脑：打包草稿

1. 在剪映打开目标草稿，在右侧「草稿参数」点 **修改**，将导入素材改为 **复制至草稿** 后保存并退回首页（软件内也自带图文引导）
2. 打开剪映草稿盒，选中亮起绿点的草稿，按需勾选需要一起带走的自定义字体
3. 点击 **打包成压缩包**，选择保存位置，生成单个 `.zip` 草稿包

### 新电脑：一键导入

1. 打开剪映草稿盒，切到 **导入到剪映**，将收到的 `.zip` 直接拖入窗口（或点击选择）
2. 确认草稿名称与内置素材清单无误，点击 **一键导入到剪映**
3. 软件会自动解压草稿、安装随包字体并写入剪映索引，重开剪映即可直接剪辑

## 构建

| 命令 | 说明 |
| --- | --- |
| `cd src-tauri && cargo build --release` | 使用 MSVC 工具链构建单文件 `jianying-packer.exe` |
| `cd src-tauri && cargo +stable-x86_64-pc-windows-gnullvm build --release` | 使用 LLVM-MinGW 工具链构建（静态集成 WebView2Loader） |
| `pnpm install && pnpm dev` | 启动本地网页预览（`http://127.0.0.1:4319`） |
| `node scripts/generate-icon.mjs` | 重新生成应用图标（`icon.ico` 与各尺寸 PNG） |

## 代码结构

| 路径 | 作用 |
|---|---|
| `web/index.html` / `styles.css` | 界面结构与暗色主题样式 |
| `web/app.js` / `guide-svgs.js` | 打包/导入交互逻辑与内置图文引导 |
| `web/bridge.js` | Tauri 桌面端与本地网页端统一通信适配层 |
| `src-tauri/src/main.rs` | Tauri v2 入口、窗口外观、拖拽导入与全部原生命令 |
| `src-tauri/src/jianying.rs` | 剪映环境识别、草稿体检、原文件名还原与字体扫描 |
| `src-tauri/src/packager.rs` | 流式 ZIP64 打包解压引擎与草稿索引原子写入 |
| `src-tauri/src/winapi_utils.rs` | 进程检测、Windows 字体注册与剪贴板原生调用 |
| `src-tauri/vendor/` / `c_shims/` | LLVM-MinGW 静态链接 `WebView2LoaderStatic.lib` 兼容补丁 |
| `server/` | 本地网页开发预览用 Node.js 后端 |

## 开源协议

[MIT](LICENSE) © 2026 GGBOY。本软件免费开源，请勿付费购买；问题反馈请提 [Issues](https://github.com/aicent-studio/jianying-draftbox/issues)。
