# 从源码构建

需要完整 JDK 17 或 21、Node.js 24 和 npm。命令在仓库根目录运行。

```sh
npm ci
npm run format:check
npm test
npm run package
```

测试与打包都会编译 i18n.ts、spring.ts、Reader.java、Maven.java 和 Binary.java。Compile.java 通过 JDK 自带的 JavaCompiler 编译，目标字节码为 Java 17，CI 使用 JDK 17 和 21 验证。成品写入当前目录的 yapigo-<版本号>.vsix，运行时无需安装 Node 依赖。

测试使用合成 Java 样例、回环 HTTP 模拟服务与模拟 VS Code API，不会访问真实 YApi。要回归测试已安装包，可把环境变量 INSTALLED 指向安装后的扩展目录再运行 `node test.js`、`node regression.js`、`node maven-test.js`、`node jdk-test.js`、`node localization-test.js`、`node sync-test.js` 和 `node sync-test.js --zh-cn`。同步测试模拟两个 YApi 项目，验证差异、冲突、快照和失败重试。Maven 测试用 JDK 临时创建本地仓库与真实 JAR，无需 Maven。

## 维护界面翻译

命令标题和设置说明在 `package.json` 中引用 `%键名%`。在 `package.nls.json` 维护英文原文，同步更新 `package.nls.zh-cn.json` 和 `package.nls.zh-tw.json`。编辑器和资源管理器的右键菜单共用命令标题。右键菜单中的命令在各语言的标题里保留 `YApiGo:` 前缀，并省略 `category`，避免命令面板重复显示插件名。

运行时提示通过 `i18n.ts` 调用 VS Code 的 `l10n.t`。以完整英文模板为键，在 `l10n/bundle.l10n.zh-cn.json` 和 `l10n/bundle.l10n.zh-tw.json` 填写译文，保留 `{0}` 等参数。仅在展示时翻译状态，保留命令 ID、内部状态、接口数据和外部消息原文。

`node localization-test.js` 校验资源、参数、连接向导和 JDK 操作。`node sync-test.js --zh-cn` 验证中文按钮、同步报告和失败重试。手动检查时，在不同显示语言的扩展开发宿主中打开 Java 文件，检查命令面板、右键菜单和 JDK 操作提示。

## 本地调试与发布

执行 npm run compile，然后在 VS Code 中打开仓库，按 F5 选择扩展开发宿主。打开 examples/UserController.java 验证预览。测试上传请使用专用 YApi 测试项目。

## GitHub Actions 自动发布

常规提交与 PR 运行 ci.yml，完成测试和打包。release.yml 在 main 上手动运行或随该文件的修改运行时，只测试构建和 Marketplace OIDC 身份交换，不上传扩展，也不创建 Release。日常演练请选择 main，留空 confirm_tag。若已创建正式标签但推送未触发工作流，可在确认该版本尚未发布后，通过 workflow_dispatch 选择该标签并在 confirm_tag 中再次填写完整标签名。两个值以及 package.json 版本都匹配时才会正式发布。

### 发布一个正式版本

确保 main 已同步且工作区干净。先提交代码和 CHANGELOG.md，再执行以下命令。示例适用于允许直接推送 main 的维护者。

```sh
git switch main
git pull --ff-only
npm version patch
git push origin main
git push origin "refs/tags/$(git describe --tags --exact-match HEAD)"
```

也可以直接推送具体标签，例如从 1.0.2 升级后运行 `git push origin v1.0.3`。新功能用 minor，不兼容变更用 major。若 main 受保护，先将版本号变更合入 main，再给合入后的提交打标签。

- 只发布匹配 package.json 的稳定版本 vX.Y.Z。标签必须指向 main 历史中的提交，请限制版本标签的创建和修改权限。
- 构建任务检查扩展 ID、格式、测试和 VSIX 文件。发布任务校验 SHA-256 后使用 vsce --oidc 提交同一份安装包。微软受理后才创建 GitHub Release，自动生成说明并附上 VSIX 和 SHA256SUMS。微软后续的市场审核仍需等待。
- 发布者 yushilab 的 Trusted Publishing 策略必须匹配仓库 yushilab/YApiGo、工作流 release.yml、GitHub 环境 marketplace。无需 VSCE_PAT。只有 marketplace 任务申请 OIDC，只有 github-release 任务有仓库写入权限。不要将发布任务改成由 PR 触发。
- 若只有 GitHub Release 步骤失败，先检查是否已有同名草稿或部分附件，再选择 Re-run failed jobs。若微软已受理，请勿重复发布同版本或移动旧标签。代码修复后使用新版本。
- OIDC 检查使用锁文件指定的 vsce 内部交换模块。升级 vsce 后先在 main 手动验证。更换仓库名、工作流文件名或环境时，应同步更新微软信任策略。

可选测试变量 `YAPIGO_TEST_JDK8` 指向 Java 8 安装目录，`YAPIGO_TEST_REDHAT` 指向已解压的 Red Hat Java 扩展目录，`YAPIGO_TEST_MINI` 指向没有 jdk.compiler 的精简 Java 17+ 运行时。运行 `node jdk-test.js` 可验证回退及诊断。
