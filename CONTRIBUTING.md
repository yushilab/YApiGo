# 参与 YApiGo

请先阅读 README 和 BUILD.md。缺陷修复请附最小复现，把匿名化的 Java 示例加入 test.js，验证修改前后的行为。新增映射规则时同时测试单方法、整类和无法解析的情况。

- Maven.java 解析离线 POM 和源码归档，Binary.java 用 JDK 符号 API 读取 class。依赖相关改动请在 maven-test.js 添加离线用例。
- Reader.java 使用 JDK 编译器树 API 提取声明与注释。禁止启用项目注解处理器或运行用户项目代码。
- core.js 负责本地类型查找、路径和 JSON Schema 推导。
- extension.js 负责 VS Code 命令、预览、确认以及凭据管理。
- yapi.js 负责 YApi 请求。所有写入都必须在用户确认后发生。

使用独立分支提交小范围变更。提交前执行 npm run format:check、npm test 和 npm run package。贡献按本仓库 MIT 许可证分发。
