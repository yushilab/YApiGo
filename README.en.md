# YApiGo

Generate YApi documentation from Java Spring controllers in VS Code. Preview a method or an entire controller locally before uploading. The extension uses the JDK compiler tree API and does not run the application or edit project files.

## Try it locally

1. Install the VSIX in VS Code 1.92+ with a full JDK 21+ available. Set `yapigo.javaPath` to the Java executable if necessary.
2. Open a trusted project folder. Right-click `examples/UserController.java` and choose **YApiGo · 预览整个 Controller** to preview two routes. The current UI is in Chinese.
3. Run **YApiGo · 配置 YApi 连接** to configure the service root URL, numeric project ID, optional path prefix and project token.
4. Right-click inside a method for **YApiGo · 上传当前接口**, or choose **YApiGo · 上传整个 Controller** for the whole file. Review the category and warnings before confirming.

Credentials are stored in VS Code SecretStorage. The YApi category request sends a token in the query string. Use HTTPS and protect access logs. Uploads can change existing documentation, and a partially completed batch is not rolled back. Test on a disposable project first.

Source-only type resolution cannot infer custom runtime serializers or classes available only in binary dependencies. Review schema warnings and request bindings carefully.

## Build

Use JDK 21 and Node.js 24. Run `npm ci`, `npm test`, then `npm run package`. The VSIX is written to the repository root.

[中文](README.md) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)
