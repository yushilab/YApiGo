<img src="assets/icon.png" alt="YApiGo" width="80" height="80">

# YApiGo

Preview a Spring endpoint in VS Code and publish it to YApi from the editor. Sync one method or an entire Java controller without running Spring Boot, changing your build, or adding documentation annotations.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=yushilab.yapigo) · [Download VSIX](https://github.com/yushilab/YApiGo/releases/latest) · [中文](README.md) · [Report an issue](https://github.com/yushilab/YApiGo/issues)

## Try a local preview

Use VS Code 1.92+ with a full JDK 21+. Open Quick Open with Ctrl+P or Cmd+P and run `ext install yushilab.yapigo`. The extension UI is in Chinese.

1. Open a trusted project folder containing both controllers and DTOs. The [sample controller](examples/UserController.java) works without a running server or a YApi token.
2. Right-click inside the create method and select **YApiGo · 预览当前接口**. The preview shows `POST /users/create`, a required string named `name`, and a response with integer `data.id` and string `data.name`.
3. Choose **YApiGo · 预览整个 Controller** to include `GET /users/{id}`. Upload reads the Java source again, including unsaved changes. Editing the JSON preview does not affect the upload.

## Publish to YApi

Run **YApiGo · 配置 YApi 连接** in the command palette. For a project at `https://yapi.example.com/project/123/interface/api`, use `https://yapi.example.com` as the server and `123` as the project ID. Preserve any deployment subpath. Leave the additional prefix empty unless the controller and YApi base path both omit it. Enter the project token from YApi settings.

Right-click a method for **上传当前接口** or a Java file for **上传整个 Controller**. Choose an existing category and review the routes and warnings. Try a test project first. A matching HTTP method and path can update an existing entry or change its category. Cancellation stops remaining requests without rolling back earlier uploads.

## Maven dependencies in 1.1.0

Open the Maven root folder. YApiGo looks for module sources, cached source JARs and compiled classes. Set **yapigo.mavenRepository** to an absolute path on the extension host to override the local repository in `~/.m2/settings.xml` or the default `~/.m2/repository`. No Maven command, dependency download, annotation processor or SDK initializer is run.

Common parent POMs, properties, BOM imports, dependency management and transitive dependencies are supported. Profiles, version ranges and dependency mediation are approximate. Use preview to check inherited controller methods, generic wrappers, nested collections and DTO fields. Binary metadata cannot recover stripped signatures or comments.

## Shortcuts and diagnostics

In the Java editor press Ctrl+Alt+Y (Cmd+Option+Y on macOS), release, then press P for preview or U for upload. Upload still requires confirmation. Search for YApiGo in the command palette to check the JDK, test project and category access without writes, or view the output channel. Public read access does not guarantee token validity or write access. After upload, choose **打开接口** to open a specific endpoint.

Routes support workspace constants, static imports, string concatenation and common regex constraints. Cookies use a placeholder header. Form fields and multipart files are separated from query parameters. Review mixed requests, non-JSON responses and multiple media types before upload.

## Limits and privacy

The JDK parser resolves common Spring MVC mappings, generics, records, collections and validation annotations from source and retained class metadata. Check estimated MyBatis-Plus and Spring Data pagination fields and runtime response wrappers manually. Composed annotations and dynamic routes are not supported. For remote workspaces, install the JDK on the extension host. Set `yapigo.javaPath` to the Java executable if needed.

Local previews do not contact YApi. Connection details use VS Code SecretStorage per workspace. Category lookup sends the token in a query string, which can appear in server logs. Use HTTPS and restrict log access. Upload sends generated documentation and credentials to your configured service. Run **YApiGo · 清除 YApi 连接** to remove the stored connection.

[Build](BUILD.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)
