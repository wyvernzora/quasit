import { basename } from 'node:path';

import ts from 'typescript';

// Count each importing file once, even if it aliases the same value several times.
function consumers(program, target) {
  const checker = program.getTypeChecker();
  const files = new Map();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile || file === target) continue;
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly || !clause.namedBindings) continue;
      if (checker.getSymbolAtLocation(statement.moduleSpecifier)?.valueDeclaration !== target)
        continue;
      const names = files.get(file) ?? new Set();
      const bindings = clause.namedBindings;
      if (ts.isNamespaceImport(bindings)) names.add('*');
      else
        for (const item of bindings.elements) {
          if (!item.isTypeOnly) names.add((item.propertyName ?? item.name).text);
        }
      files.set(file, names);
    }
  }
  return [...files.values()];
}

export default {
  meta: { type: 'problem', schema: [] },
  create(context) {
    if (basename(context.filename) !== 'constants.ts') return {};
    const { program, esTreeNodeToTSNodeMap } = context.sourceCode.parserServices;
    const imports = consumers(program, esTreeNodeToTSNodeMap.get(context.sourceCode.ast));
    return {
      'ExportNamedDeclaration > VariableDeclaration[kind="const"] > VariableDeclarator > Identifier.id'(
        node,
      ) {
        if (imports.filter((names) => names.has(node.name) || names.has('*')).length < 2) {
          context.report({
            node,
            message: 'Keep {{name}} in its consumer until two files import it.',
            data: { name: node.name },
          });
        }
      },
    };
  },
};
