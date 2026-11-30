# 时间密度 Studio

时间密度 Studio 是面向微信公众号的 Windows 本地写作工作台。可以管理选题、写稿、查看版本、安排发布日历，并为文章生成公众号排版。

## 使用

- 在「文章工作室 → 排版」选择主题，预览、复制富文本或导出 HTML。
- 在「推送到公众号」生成封面并核对发布稿。配置自己的微信公众号接口凭据后，可手动推送到草稿箱。
- AI 功能使用你在设置中配置的提供方和 API 密钥。启用同步时，需要自己提供兼容的服务地址与账号。仓库包含桌面端同步功能。

## 开发

使用 Windows x64、Node.js 24、PowerShell 7 和 Python 3.11。若需要从源码编译 SQLite 原生模块，安装 Visual Studio Build Tools 的 C++ 桌面开发工具。

```powershell
npm ci
python -m pip install Pillow==12.2.0 PyInstaller==6.20.0
npm run build:publisher
npm run typecheck
npm test
npm run dev
```

Electron 下载或 SQLite ABI 不匹配时可运行 `npm run setup:electron`。用 `npm run pack:electron` 构建 Windows 应用目录。维护工具另需 .NET 10 SDK，签发更新前运行 `pwsh ./scripts/new-signing-key.ps1` 生成自己的密钥，再使用 `scripts/build-release.ps1` 构建。请保管好自己的私钥。

## 许可证

项目采用 [AGPL-3.0-or-later](LICENSE)。六套公众号主题来自甲木与摸鱼小李的 [gzh-design-skill](https://github.com/isjiamu/gzh-design-skill)，详见 [第三方声明](apps/studio/main/gzh-design/NOTICE)。
