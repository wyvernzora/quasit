import ts from "typescript";

const isExportedType = (statement: ts.Statement) =>
  (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
  ts.getModifiers(statement)?.length === 1 &&
  ts.getModifiers(statement)?.[0]?.kind === ts.SyntaxKind.ExportKeyword;

/** A type that can only describe data: no reference to a module, a value or anything outside the file. */
function inertType(node: ts.Node): boolean {
  if (ts.isImportTypeNode(node) || ts.isTypeQueryNode(node) || ts.isComputedPropertyName(node)) {
    return false;
  }
  return !ts.forEachChild(node, child => (inertType(child) ? undefined : true));
}

/** An interface as a type alias of the same members, which, unlike the interface, has an implicit index signature. */
function asTypeAlias(text: string, statement: ts.InterfaceDeclaration) {
  if (statement.heritageClauses ?? statement.typeParameters) {
    throw new Error("The converter wrote an extended interface");
  }
  return `export type ${statement.name.text} = {` + text.slice(statement.members.pos, statement.getEnd()) + ";";
}

function parseExportedTypes(text: string) {
  const file = ts.createSourceFile("types.d.ts", text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const problems = (file as unknown as { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (problems.length || !file.statements.every(statement => isExportedType(statement) && inertType(statement))) {
    throw new Error("The converter wrote something other than exported types");
  }
  return file;
}

function rootDeclaration(file: ts.SourceFile, root: string) {
  const declaration = file.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === root,
  );
  if (!declaration) {
    throw new Error("The converter named no root");
  }
  return declaration;
}

/** Each part's key, as the root names it, and the name of the type the converter wrote for it. */
function partNames(root: ts.InterfaceDeclaration) {
  const names = new Map<string, string>();
  for (const member of root.members) {
    const type = ts.isPropertySignature(member) ? member.type : undefined;
    if (!member.name || !ts.isIdentifier(member.name) || !type || !ts.isTypeReferenceNode(type)) {
      continue;
    }
    if (ts.isIdentifier(type.typeName) && !type.typeArguments) {
      names.set(member.name.text, type.typeName.text);
    }
  }
  return names;
}

const declaredName = (statement: ts.Statement) =>
  (statement as ts.InterfaceDeclaration | ts.TypeAliasDeclaration).name.text;

/** `text` without the statements `removed` picks, and with every other interface written as a type alias. */
function rewritten(text: string, file: ts.SourceFile, removed: (statement: ts.Statement) => boolean) {
  let result = text;
  for (const statement of [...file.statements].reverse()) {
    const remove = removed(statement);
    const replacement = remove ? "" : ts.isInterfaceDeclaration(statement) ? asTypeAlias(text, statement) : undefined;
    const start = remove ? statement.getFullStart() : statement.getStart();
    if (replacement !== undefined) {
      result = result.slice(0, start) + replacement + result.slice(statement.getEnd());
    }
  }
  return result;
}

/**
 * Check what the converter wrote and take it apart: every statement must be an exported interface or type alias of
 * data alone, so no text of a schema can have become code. The interface named `root` maps each part's key to the type
 * named for it; it is removed, and so is the part `context`, which only holds its name. Every other interface becomes
 * a type alias, so that a value of a closed type can be passed where an open object is expected.
 */
export function declarationParts(text: string, root: string) {
  const file = parseExportedTypes(text);
  const rootInterface = rootDeclaration(file, root);
  const names = partNames(rootInterface);
  const context = names.get("context");
  const kept = rewritten(text, file, statement => statement === rootInterface || declaredName(statement) === context);
  return { text: kept.trim() + "\n", names };
}
