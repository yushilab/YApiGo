# 从源码构建

需要完整 JDK 21、Node.js 24 和 npm。命令在仓库根目录运行。

```sh
npm ci
npm run format:check
npm test
npm run package
```

测试与打包都会编译 Reader.java。Compile.java 通过 JDK 自带的 JavaCompiler 编译，目标字节码为 Java 21。成品写入当前目录的 yapigo-1.0.0.vsix，运行时无需安装 Node 依赖。

测试使用合成 Java 样例、回环 HTTP 模拟服务与模拟 VS Code API，不会访问真实 YApi。要回归测试已安装包，可把环境变量 INSTALLED 指向安装后的扩展目录再运行 node test.js。

## 本地调试与发布

执行 npm run compile，然后在 VS Code 中打开仓库，按 F5 选择扩展开发宿主。打开 examples/UserController.java 验证预览。测试上传请使用专用 YApi 测试项目。

GitHub Actions 在推送或拉取请求时构建并保存 VSIX 工件，不发布到扩展市场。GitHub Release 可附上构建出的 VSIX。当前扩展 ID 为 yushilab.yapigo，公开上架前需确认 Marketplace 发布者账户对 yushilab 有权限。更换 publisher 会改变扩展 ID。不得将发布凭据放入仓库。
