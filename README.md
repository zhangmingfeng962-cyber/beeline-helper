# 芯位蜜线助手 · 看课与 AI 答题

[![版本](https://img.shields.io/github/v/release/zhangmingfeng962-cyber/beeline-helper)](https://github.com/zhangmingfeng962-cyber/beeline-helper/releases/latest)
[![构建与测试](https://github.com/zhangmingfeng962-cyber/beeline-helper/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangmingfeng962-cyber/beeline-helper/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

适用于 [芯位蜜线](https://www.beeline-ai.com/) 的 Tampermonkey 用户脚本。一个面板完成静音续播、跳过课件和文字题 AI 答题。

**[一键安装最新版](https://raw.githubusercontent.com/zhangmingfeng962-cyber/beeline-helper/main/dist/beeline-helper.user.js)** · [下载发布包](https://github.com/zhangmingfeng962-cyber/beeline-helper/releases/latest) · [中文使用说明](docs/安装与使用.md) · [反馈问题](https://github.com/zhangmingfeng962-cyber/beeline-helper/issues)

需要 Chrome / Edge 和 [Tampermonkey](https://www.tampermonkey.net/)。安装脚本后无需 Node.js，也无需下载源码。脚本免费、MIT 开源；AI API 按服务商用量收费，每位使用者自行配置密钥。

## 安装

1. 安装 Tampermonkey，按扩展提示允许用户脚本运行。
2. **禁用旧看课脚本和参考助手，只启用一个合并版。**
3. 点击上方“一键安装最新版”，在 Tampermonkey 页面点击安装。
4. 登录芯位蜜线，刷新课程学习页或作业题目页，左下角出现助手面板。

若链接只显示源码：复制全部内容，在 Tampermonkey 中添加新脚本，替换默认代码并按 `Ctrl+S` 保存；也可从 Releases 下载 `.user.js` 文件后导入 Tampermonkey。此文件不能作为 Windows 程序双击运行。

已有合并版请在**原条目**中替换代码、保存并刷新，保留密钥设置；不要先删除条目或清空网站会话存储。v2.0.4 加入 GitHub 更新地址，后续由 Tampermonkey 按更新设置检查版本。更新机制见 [Tampermonkey 文档](https://www.tampermonkey.net/documentation.php?locale=en&q=update_url)。

## 功能

| 功能 | 行为 |
| --- | --- |
| 静音看课 | 每节播放前静音并设为 1 倍速；优先续播当前未完成视频，随后按目录顺序播放。 |
| 目录识别 | 兼容普通课时和节标题直接作为视频的目录；排除隐藏重复目录，自动展开目标章节。 |
| 跳过课件 | 跳过 PDF、课件及其他文件，不伪造文件完成状态。 |
| 完整播放 | 网站显示 80% 完成后仍播放至结尾；结尾最多等待 15 秒确认完成标记。 |
| AI 答题 | 文字单选、多选、判断、填空、富文本主观题；按页面真实选项取值和填空顺序填写。 |
| 回读检查 | 保留已有答案，填写后切题回读整份作业；漏题、填写丢失或未知弹窗时暂停。 |
| 运行控制 | 开始、暂停、继续、停止；手动暂停视频不会抢播，手动切题或改答案会暂停答题。 |

**点击“开始答题”后，脚本会在整份作业回读通过后自动提交，并处理对应确认弹窗。** 回读只检查填写是否保留，不保证 AI 答案正确。需要自行审核答案时，请先手动处理作业内容。脚本不会自动重试结果不明的提交。

## AI 配置

1. 在 [DeepSeek 开放平台](https://platform.deepseek.com/) 获取自己的 API Key，并检查可用余额。
2. 打开助手的“设置”，填写密钥并保存，再点击“测试连接”。
3. 默认模型 `deepseek-flash`，深度思考默认关闭；模型名称可按账号可用模型修改。
4. 打开目标作业题目页后点击“开始答题”。看课功能无需配置密钥。

密钥保存在各自 Tampermonkey 脚本存储中，不发送到本仓库。AI 功能会把当前题干、选项、填空数量和已有部分填空内容发送到 **DeepSeek 官方接口**；不发送网站登录凭据。请勿在 Issues 中贴出密钥、登录凭据或包含个人信息的截图。

## 已知限制

- 当前仅处理正在打开的课程或作业，不自动进入其他课程；使用者需自行登录网站。
- 图片题、必须上传附件和无法识别的控件会暂停，需手动处理。
- 已有非空填空会保留；多选仅选一项时会重新分析。模型复核后仍只返回一项时暂停，需自行核对。
- 浏览器可能拒绝自动播放，按面板提示手动播放一次后继续。网站改版也可能需要更新适配。
- 视频课程刷新可恢复运行；答题刷新后需点击继续。提交结果不明时需在网站核对，脚本不会再次提交。
- 原有 55 项模拟回归测试已迁入本仓库。真实 DeepSeek 接口需由使用者配置自己的密钥后测试。

## 开发

开发环境使用 Node.js 24 或更高版本。运行中的用户脚本没有第三方运行依赖。

```sh
npm ci
npm run build
npm run verify
```

源码位于 `src/`，生成脚本位于 `dist/`，55 项回归测试位于 `tests/`。版本由 `package.json` 统一管理。修改源码后须重新构建并提交生成文件；CI 会检查源码与发布文件是否一致，并在每次主分支推送和 Pull Request 中运行回归测试。

此项目为独立用户脚本，与芯位或 DeepSeek 官方无隶属关系。请在你有权使用的课程中，按所在学校和平台规则使用。

## 许可

[MIT License](LICENSE)。欢迎提交问题和改进。
