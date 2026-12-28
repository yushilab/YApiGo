import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.ZipFile;
import javax.xml.XMLConstants;
import javax.xml.parsers.*;
import org.w3c.dom.*;

// Offline subset of Maven's model. Never run a build or resolve a remote repository.
final class Maven {

  final Path root, repo;
  final Map<Path, Model> models = new HashMap<>();
  final Map<String, Path> modules = new LinkedHashMap<>();
  final List<Path> jars = new ArrayList<>(),
    sources = new ArrayList<>(),
    roots = new ArrayList<>();
  final Set<String> warnings = new LinkedHashSet<>();
  final DocumentBuilder xml;
  static final int LIMIT = 4 * 1024 * 1024;

  record Dep(
    String key,
    String version,
    String scope,
    String kind,
    String classifier,
    boolean optional,
    Set<String> exclusions
  ) {
    String id() {
      return key + ":" + kind + ":" + classifier;
    }
  }

  static final class Model {

    Map<String, String> props = new HashMap<>();
    Map<String, String> versions = new LinkedHashMap<>();
    Map<String, Dep> dependencies = new LinkedHashMap<>();
    String key, version;
  }

  static List<Element> children(Element e, String name) {
    List<Element> list = new ArrayList<>();
    if (e != null) for (
      Node n = e.getFirstChild();
      n != null;
      n = n.getNextSibling()
    ) if (
      n instanceof Element x && (name == null || name.equals(x.getLocalName()))
    ) list.add(x);
    return list;
  }

  static Element child(Element e, String name) {
    return children(e, name).stream().findFirst().orElse(null);
  }

  static String val(Element e, String name) {
    var x = child(e, name);
    return x == null ? "" : x.getTextContent().trim();
  }

  Element read(Path p) throws Exception {
    if (!Files.isRegularFile(p) || Files.size(p) > LIMIT) return null;
    try (var stream = Files.newInputStream(p)) {
      return xml.parse(stream).getDocumentElement();
    }
  }

  static String expand(String s, Map<String, String> props) {
    for (int i = 0; i < 24; i++) {
      int start = s.indexOf("${"),
        end = s.indexOf('}', start + 2);
      if (start < 0 || end < 0) break;
      String replacement = props.get(s.substring(start + 2, end));
      if (
        replacement == null || replacement.length() + s.length() > 8192
      ) break;
      s = s.substring(0, start) + replacement + s.substring(end + 1);
    }
    return s;
  }

  Path artifact(String key, String v, String suffix) {
    String[] ga = key.split(":", -1);
    if (
      ga.length != 2 || ga[0].startsWith(".") || ga[0].endsWith(".")
    ) return null;
    for (String part : List.of(ga[0], ga[1], v, suffix))
      if (
        !part.matches("[a-zA-Z0-9_.+-]+") ||
        part.contains("..") ||
        part.equals(".")
      ) return null;
    Path path = repo
      .resolve(ga[0].replace('.', '/'))
      .resolve(ga[1])
      .resolve(v)
      .resolve(ga[1] + "-" + v + suffix)
      .normalize();
    return path.startsWith(repo) ? path : null;
  }

  Path local(Path dir, String relative) {
    try {
      Path p = dir.resolve(relative).normalize();
      if (Files.isDirectory(p)) p = p.resolve("pom.xml");
      if (
        p.startsWith(root) &&
        p.getFileName().toString().equals("pom.xml") &&
        Files.isRegularFile(p) &&
        p.toRealPath().startsWith(root.toRealPath())
      ) return p;
    } catch (Exception ignored) {}
    return null;
  }

  Dep dependency(Element d, Model m) {
    var p = m.props;
    String key = expand(val(d, "groupId") + ":" + val(d, "artifactId"), p);
    var skip = new HashSet<String>();
    for (var ex : children(child(d, "exclusions"), "exclusion"))
      skip.add(expand(val(ex, "groupId") + ":" + val(ex, "artifactId"), p));
    String kind = expand(val(d, "type"), p);
    return new Dep(
      key,
      expand(val(d, "version"), p),
      expand(val(d, "scope"), p),
      kind.isEmpty() ? "jar" : kind,
      expand(val(d, "classifier"), p),
      "true".equals(val(d, "optional")),
      skip
    );
  }

  Model model(Path file, int depth) {
    if (file == null || depth > 24 || models.size() > 800) return null;
    if (models.containsKey(file)) return models.get(file);
    models.put(file, null);
    try {
      var e = read(file);
      if (e == null) return null;
      Model m = new Model();
      var p = m.props;
      var parent = child(e, "parent");
      if (parent != null) {
        String relative =
          child(parent, "relativePath") == null
            ? "../pom.xml"
            : val(parent, "relativePath");
        String key = val(parent, "groupId") + ":" + val(parent, "artifactId");
        Model base = relative.isEmpty()
          ? null
          : model(local(file.getParent(), relative), depth + 1);
        if (base == null || !key.equals(base.key)) base = model(
          artifact(key, val(parent, "version"), ".pom"),
          depth + 1
        );
        if (base != null) {
          p.putAll(base.props);
          m.versions.putAll(base.versions);
          m.dependencies.putAll(base.dependencies);
        }
        p.put(
          "project.parent.version",
          base == null ? val(parent, "version") : base.version
        );
        p.put("project.parent.groupId", val(parent, "groupId"));
      }
      for (var prop : children(child(e, "properties"), null))
        p.put(prop.getLocalName(), prop.getTextContent().trim());
      for (String name : List.of("groupId", "artifactId", "version")) {
        var raw = val(e, name);
        String value = expand(
          raw.isEmpty() ? p.getOrDefault("project.parent." + name, "") : raw,
          p
        );
        p.put("project." + name, value);
        p.put("pom." + name, value);
      }
      m.key = p.get("project.groupId") + ":" + p.get("project.artifactId");
      m.version = p.get("project.version");
      var managed = children(
        child(child(e, "dependencyManagement"), "dependencies"),
        "dependency"
      );
      var imported = new LinkedHashMap<String, String>();
      for (var item : managed) {
        Dep d = dependency(item, m);
        if (d.kind.equals("pom") && d.scope.equals("import")) {
          Model bom = model(artifact(d.key, d.version, ".pom"), depth + 1);
          if (bom != null) bom.versions.forEach(imported::putIfAbsent);
        }
      }
      m.versions.putAll(imported);
      for (var item : managed) {
        Dep d = dependency(item, m);
        if (!d.scope.equals("import")) m.versions.put(d.id(), d.version);
      }
      for (var item : children(child(e, "dependencies"), "dependency")) {
        Dep d = dependency(item, m);
        m.dependencies.put(d.id(), d);
      }
      models.put(file, m);
      return m;
    } catch (Exception ex) {
      warnings.add("Skipped unreadable Maven POMs.");
      return null;
    }
  }

  void reactor(Path pom, Set<Path> visited, int depth) throws Exception {
    if (
      pom == null || depth > 20 || visited.size() >= 256 || !visited.add(pom)
    ) return;
    Model m = model(pom, 0);
    if (m == null) return;
    modules.put(m.key + ":" + m.version, pom);
    for (var sub : children(child(read(pom), "modules"), "module"))
      reactor(
        local(pom.getParent(), expand(sub.getTextContent().trim(), m.props)),
        visited,
        depth + 1
      );
  }

  record Edge(Dep dep, Model owner, Set<String> excluded) {}

  void resolve(Path pom) {
    var project = model(pom, 0);
    if (project == null) return;
    roots.add(pom.getParent().resolve("src/main/java"));
    var queue = new ArrayDeque<Edge>();
    for (Dep d : project.dependencies.values())
      queue.add(new Edge(d, project, Set.of()));
    Set<String> seen = new HashSet<>();
    while (!queue.isEmpty()) {
      if (seen.size() >= 512) {
        warnings.add("Maven dependency limit reached. Some dependencies were skipped.");
        break;
      }
      var edge = queue.remove();
      Dep d = edge.dep;
      boolean direct = edge.owner == project;
      if (
        !List.of("jar", "bundle").contains(d.kind) ||
        edge.excluded.contains(d.key) ||
        (!direct && d.optional) ||
        !(
          d.scope.isEmpty() ||
          d.scope.equals("compile") ||
          d.scope.equals("runtime") ||
          (direct && d.scope.equals("provided"))
        ) ||
        !seen.add(d.id())
      ) continue;
      String v =
        direct && !d.version.isEmpty()
          ? d.version
          : project.versions.getOrDefault(
              d.id(),
              d.version.isEmpty()
                ? edge.owner.versions.getOrDefault(d.id(), "")
                : d.version
            );
      var local = modules.get(d.key + ":" + v);
      if (local != null && d.classifier.isEmpty()) roots.add(
        local.getParent().resolve("src/main/java")
      );
      else {
        Path jar = artifact(
          d.key,
          v,
          (d.classifier.isEmpty() ? "" : "-" + d.classifier) + ".jar"
        );
        if (jar == null) continue;
        if (Files.isRegularFile(jar)) jars.add(jar);
        var source = artifact(d.key, v, "-sources.jar");
        if (d.classifier.isEmpty() && Files.isRegularFile(source)) sources.add(
          source
        );
      }
      Model next = model(local != null ? local : artifact(d.key, v, ".pom"), 0);
      if (next == null) continue;
      var excluded = new HashSet<>(edge.excluded);
      excluded.addAll(d.exclusions);
      for (Dep sub : next.dependencies.values())
        queue.add(new Edge(sub, next, excluded));
    }
  }

  Maven(String[] args) throws Exception {
    var f = DocumentBuilderFactory.newNSInstance();
    f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
    f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
    f.setExpandEntityReferences(false);
    f.setXIncludeAware(false);
    xml = f.newDocumentBuilder();
    root = Path.of(args[1]).toAbsolutePath().normalize();
    Path home = Path.of(System.getProperty("user.home"));
    String configured = args[2];
    if (configured.isBlank()) try {
      configured = val(
        read(home.resolve(".m2/settings.xml")),
        "localRepository"
      );
    } catch (Exception ignored) {}
    configured = configured.replace("${user.home}", home.toString());
    repo = (
      configured.isBlank() || !Path.of(configured).isAbsolute()
        ? home.resolve(".m2/repository")
        : Path.of(configured)
    ).normalize();
    Path nearest = null;
    var visited = new HashSet<Path>();
    for (
      Path dir = Path.of(args[0]).toAbsolutePath().normalize().getParent();
      dir != null && dir.startsWith(root);
      dir = dir.getParent()
    ) {
      var pom = local(dir, "pom.xml");
      if (pom != null) {
        if (nearest == null) nearest = pom;
        reactor(pom, visited, 0);
      }
    }
    if (nearest != null) resolve(nearest);
  }

  final Map<Path, ZipFile> archives = new LinkedHashMap<>();
  Binary binary;

  Object lookup(String name, String top) throws Exception {
    if (
      !name.matches("[\\p{javaJavaIdentifierPart}.]+") ||
      !top.matches("[\\p{javaJavaIdentifierPart}.]+") ||
      top.contains("..") ||
      top.startsWith(".")
    ) return Map.of("classes", List.of());
    String entry = top.replace('.', '/') + ".java";
    for (var dir : roots) {
      Path file = dir.resolve(entry);
      if (
        Files.isRegularFile(file) &&
        file.toRealPath().startsWith(root.toRealPath()) &&
        Files.size(file) <= LIMIT
      ) return Map.of(
        "source",
        Files.readString(file),
        "file",
        file.toString()
      );
    }
    for (var path : sources) {
      try {
        if (!archives.containsKey(path)) archives.put(
          path,
          new ZipFile(path.toFile())
        );
        var zip = archives.get(path);
        var item = zip.getEntry(entry);
        if (item == null || item.getSize() > LIMIT) continue;
        try (var stream = zip.getInputStream(item)) {
          byte[] bytes = stream.readNBytes(LIMIT + 1);
          if (bytes.length <= LIMIT) return Map.of(
            "source",
            new String(bytes, java.nio.charset.StandardCharsets.UTF_8)
          );
        }
      } catch (IOException ignored) {
        warnings.add("Skipped damaged source JARs.");
      }
    }
    return bytecode(name);
  }

  Object bytecode(String name) throws Exception {
    if (!jars.isEmpty()) {
      if (binary == null) binary = new Binary(jars);
      return binary.lookup(name);
    }
    return Map.of("classes", List.of());
  }
}
