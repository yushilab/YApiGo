import com.sun.source.util.JavacTask;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import javax.lang.model.element.*;
import javax.lang.model.util.*;
import javax.tools.*;

// Read class metadata with the JDK symbol reader. No reflection, annotation
// processors, source discovery or invocation of application code.
final class Binary {

  final Elements elements;

  Binary(List<Path> jars) throws Exception {
    var compiler = ToolProvider.getSystemJavaCompiler();
    var fm = compiler.getStandardFileManager(null, null, null);
    fm.setLocationFromPaths(StandardLocation.CLASS_PATH, jars);
    fm.setLocationFromPaths(StandardLocation.SOURCE_PATH, List.of());
    var file = new SimpleJavaFileObject(
      URI.create("string:///Probe.java"),
      JavaFileObject.Kind.SOURCE
    ) {
      public CharSequence getCharContent(boolean ignore) {
        return "package yapigo.probe;";
      }
    };
    var task = (JavacTask) compiler.getTask(
      null,
      fm,
      d -> {},
      List.of("-proc:none", "-parameters"),
      null,
      List.of(file)
    );
    task.parse();
    task.analyze();
    elements = task.getElements();
  }

  static Object value(AnnotationValue item) {
    var v = item.getValue();
    if (v instanceof List<?> list) return list
      .stream()
      .map(x -> value((AnnotationValue) x))
      .toList();
    if (v instanceof VariableElement e) return Map.of(
      "ref",
      e.getEnclosingElement() + "." + e.getSimpleName()
    );
    return v;
  }

  static Object annotations(Element e) {
    var all = new LinkedHashMap<String, Object>();
    for (var ann : e.getAnnotationMirrors()) {
      var args = new LinkedHashMap<String, Object>();
      ann
        .getElementValues()
        .forEach((k, v) -> args.put(k.getSimpleName().toString(), value(v)));
      all.put(
        ann.getAnnotationType().asElement().getSimpleName().toString(),
        args
      );
    }
    return all;
  }

  static Object field(VariableElement f) {
    return Map.of(
      "name",
      f.getSimpleName(),
      "type",
      f.getKind() == ElementKind.ENUM_CONSTANT
        ? f.getEnclosingElement().getSimpleName()
        : f.asType(),
      "a",
      annotations(f),
      "flags",
      f.getModifiers().toString(),
      "doc",
      "",
      "line",
      0
    );
  }

  Object lookup(String name) {
    var c = elements.getTypeElement(name);
    if (c == null || !elements.getModuleOf(c).isUnnamed()) return Map.of(
      "classes",
      List.of()
    );
    String pkg = elements.getPackageOf(c).getQualifiedName().toString();
    var o = new LinkedHashMap<String, Object>();
    o.put("name", name.substring(pkg.isEmpty() ? 0 : pkg.length() + 1));
    o.put("kind", c.getKind());
    o.put("a", annotations(c));
    o.put("doc", "");
    o.put(
      "vars",
      c.getTypeParameters().stream().map(Element::getSimpleName).toList()
    );
    o.put("interfaces", c.getInterfaces());
    String base = c.getSuperclass().toString();
    o.put(
      "base",
      c.getKind() != ElementKind.CLASS || base.equals("java.lang.Object")
        ? ""
        : base
    );
    var members = c.getEnclosedElements();
    var fields = ElementFilter.fieldsIn(members);
    o.put("fields", fields.stream().map(Binary::field).toList());
    var constants = new LinkedHashMap<String, Object>();
    for (var f : fields)
      if (f.getConstantValue() != null) constants.put(
        f.getSimpleName().toString(),
        f.getConstantValue()
      );
    o.put("constants", constants);
    var methods = new ArrayList<>();
    for (var m : ElementFilter.methodsIn(members)) {
      if (m.getAnnotationMirrors().isEmpty()) continue;
      methods.add(
        Map.of(
          "name",
          m.getSimpleName(),
          "type",
          m.getReturnType(),
          "a",
          annotations(m),
          "args",
          m.getParameters().stream().map(Binary::field).toList(),
          "doc",
          "",
          "start",
          0,
          "end",
          0
        )
      );
    }
    o.put("methods", methods);
    return Map.of(
      "pkg",
      pkg,
      "classes",
      List.of(o),
      "imports",
      List.of(),
      "staticImports",
      List.of(),
      "binary",
      true
    );
  }
}
