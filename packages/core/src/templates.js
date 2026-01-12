const TEMPLATE_RE = /\{([a-zA-Z_][\w-]*)(?:=([^}]+))?\}/g;

export function extractTemplateVars(command) {
  const vars = [];
  let match;
  while ((match = TEMPLATE_RE.exec(command)) !== null) {
    vars.push({
      name: match[1],
      defaultValue: match[2] ?? null
    });
  }
  return vars;
}

export function applyTemplate(command, values) {
  return command.replace(TEMPLATE_RE, (_, name, defaultValue) => {
    const value = values[name];
    if (value === undefined || value === null || value === '') {
      return defaultValue ?? '';
    }
    return value;
  });
}
