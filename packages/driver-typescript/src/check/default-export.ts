import ts from "typescript";

const isDefault = (node: ts.Node) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false);

/**
 * Where `file` exports its default: `export default …`, a declaration with the `default` modifier or the specifier of
 * `export { … as default }`. The start of the file when it has none.
 */
export function defaultExportPosition(file: ts.SourceFile) {
  for (const statement of file.statements) {
    if (ts.isExportAssignment(statement) || isDefault(statement)) {
      return statement.getStart(file);
    }
    const specifier = defaultSpecifier(statement);
    if (specifier) {
      return specifier.getStart(file);
    }
  }
  return 0;
}

function defaultSpecifier(statement: ts.Statement) {
  if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) {
    return undefined;
  }
  return statement.exportClause.elements.find(({ name }) => name.text === "default");
}
