// VS Code loads the bundle for its display language. Standalone tools and tests
// use the same English templates without depending on the extension host.
type Argument = string | number | boolean;
type Localizer = { t(message: string, ...args: Argument[]): string };
let localizer: Localizer | undefined;

export function configureLocalization(api: Localizer | undefined) {
  localizer = api;
}

export function t(message: string, ...args: Argument[]): string {
  if (localizer) return localizer.t(message, ...args);
  return message.replace(/\{(\d+)\}/g, (key, index) =>
    index in args ? String(args[index]) : key,
  );
}
