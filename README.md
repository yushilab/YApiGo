# YApiGo

使用 VS Code 直接从 Spring MVC Java 源码生成 YApi 文档。插件在本地调用 JDK 编译器的语法解析功能，无需启动服务、执行 Maven、安装 Java 扩展或修改项目文件。仅在信任的工作区使用。

**VS Code 1.92+ · JDK 21+ · MIT**  |  [English](https://github.com/yushilab/YApiGo/blob/main/README.en.md) · [从源码构建](https://github.com/yushilab/YApiGo/blob/main/BUILD.md) · [参与贡献](https://github.com/yushilab/YApiGo/blob/main/CONTRIBUTING.md)

## 先在本地试用

从 [Releases](https://github.com/yushilab/YApiGo/releases) 获取已发布的 VSIX，或按构建指南自行打包。安装后在 VS Code 打开源码仓库，右键 `examples/UserController.java`，选择「YApiGo · 预览整个 Controller」。无需安装 Spring 或配置 Token，预览应包含以下两条路由。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/users/{id}` | 按编号查询用户 |
| POST | `/users/create` | 创建用户 |

## 首次使用

1. 在 VS Code 1.92 或以上版本中选择「扩展 → … → 从 VSIX 安装」，然后打开包含 Controller 与 DTO 源码的项目根目录。远程开发需在远程扩展宿主安装插件并提供 JDK。
2. 在终端运行 "java -version" 确认有 JDK 21 或更高版本。默认优先使用 JAVA_HOME，也可在用户设置中搜索 yapigo.javaPath 并填写 java 可执行文件完整路径，例如 C:\Java\jdk-21\bin\java.exe。需要包含 jdk.compiler 的完整 JDK。
3. 打开 Java 文件，将光标放在方法签名或方法体内，右键选择「YApiGo · 预览当前接口」。无需配置服务器，预览会打开临时 JSON 编辑器。修改预览不会影响上传。
4. 按 Ctrl+Shift+P 执行「YApiGo · 配置 YApi 连接」。例如文档网址为 https://yapi.example.com/project/123/interface/api，则服务根地址为 https://yapi.example.com，项目 ID 为 123。保留部署子路径。前缀一般留空，已在 YApi 公共路径中设置的部分不要重复填写。项目 Token 在 YApi 项目设置内取得。
5. 右键「YApiGo · 上传当前接口」或「YApiGo · 上传整个 Controller」。选分类，核对路径和警告后确认。资源管理器右键 Java 文件也可整类预览和上传。单个方法若声明多个路径或 HTTP 方法，会一起列出。
6. 首次使用请在测试项目操作。核对 YApi 中的路径、请求参数、返回字段及历史文档后再切换正式项目。可重新配置或用「YApiGo · 清除 YApi 连接」删除凭据。

## 上传与隐私

每个工作区一套连接，存储在 VS Code SecretStorage。原始 Java 源码只传给本机 JDK 子进程。联网只访问配置的服务。读取分类时按 YApi 协议使用 GET /api/interface/getCatMenu，查询参数包含 Token，可能进入服务器日志。建议只用可信 HTTPS 服务，限制日志和 Token 权限。分类接口不可用时可手动填已有分类的数字 ID。请勿将密码、敏感示例写进接口注释。

确认后按顺序 POST /api/interface/save，发送生成的文档、项目 ID、分类 ID 与 Token。标准 YApi 按 HTTP 方法与路径匹配，使用 dataSync=good，仍可能改写标题、字段、手工说明或分类。成功计数指服务返回成功，插件不回读验证。批量操作非事务，取消仅停止后续请求，失败不回滚。私有分支若禁用 Token 或修改接口，请联系管理员核对。

## 解析范围

- 支持直接声明的 GetMapping、PostMapping、PutMapping、PatchMapping、DeleteMapping 与明确指定 method 的 RequestMapping。识别常见参数绑定、表单文件、请求头、JavaDoc、部分 Swagger、校验与 Jackson 注解。
- 在已打开的工作区按 Java 文件名查找类型，支持常见继承、泛型、集合、枚举、record 和嵌套类。建议打开完整多模块根目录。每个类型最多查找 25 个同名文件，使用 UTF-8。
- 仅静态解析。无法获知运行时切面、全局响应包装、序列化策略、自动注入的租户请求头和 Lombok 生成的方法。JAR 内的 第三方 SDK 类型没有源码时会显示警告并保留空对象。MyBatis-Plus Page/IPage 缺少源码时使用常见字段估算。字段依赖校验分组或自定义注解时请手动核对。
- 不解析继承自接口的方法、组合注解、复杂动态路径、Kotlin、函数式路由。普通复杂查询对象仅按一层字段展开。整类按当前文件内直接声明的映射处理，多个控制器或重复路由会阻止整类上传。源文件有语法错误时先修复。上传前尤其要检查方法数和警告。
- 当前接口依据光标所在行定位。预览和上传会重新读取编辑器内容，包括尚未保存的修改。插件不会写入业务目录。


## License

[MIT](https://github.com/yushilab/YApiGo/blob/main/LICENSE) · YApiGo 是独立的社区项目。
