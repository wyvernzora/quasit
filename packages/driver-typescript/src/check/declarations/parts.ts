import ts from "typescript";

const exported = (statement: ts.Statement) =>
  (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
  ts.getModifiers(statement)?.length === 1 &&
  ts.getModifiers(statement)?.[0]?.kind === ts.SyntaxKind.ExportKeyword;

/** A type that can only describe data: no reference to a module, a value or anything outside the file. */
function inertType(node: ts.Node): boolean {
  if (ts.isImportTypeNode(node) || ts.isTypeQueryNode(node) || ts.isComputedPropertyName(node)) return false;
  return !ts.forEachChild(node, child => (inertType(child) ? undefined : true));
}

/** An interface as a type alias of the same members, which, unlike the interface, has an implicit index signature. */
function alias(text: string, statement: ts.InterfaceDeclaration) {
  if (statement.heritageClauses ?? statement.typeParameters)
    throw new Error("The converter wrote an extended interface");
  return `export type ${statement.name.text} = {` + text.slice(statement.members.pos, statement.getEnd()) + ";";
}

/**
 * Check what the converter wrote and take it apart: every statement must be an exported interface or type alias of
 * data alone, so no text of a schema can have become code. The interface named `root` maps each part's key to the type
 * named for it; it is removed, and so is the part `context`, which only holds its name. Every other interface becomes
 * a type alias, so that a value of a closed type can be passed where an open object is expected.
 */
export function declarationParts(text: string, root: string) {
  const file = ts.createSourceFile("types.d.ts", text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const problems = (file as unknown as { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (problems.length || !file.statements.every(statement => exported(statement) && inertType(statement)))
    throw new Error("The converter wrote something other than exported types");
  const top = file.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === root,
  );
  if (!top) throw new Error("The converter named no root");
  const names = new Map<string, string>();
  for (const member of top.members) {
    const type = ts.isPropertySignature(member) ? member.type : undefined;
    if (!member.name || !ts.isIdentifier(member.name) || !type || !ts.isTypeReferenceNode(type)) continue;
    if (ts.isIdentifier(type.typeName) && !type.typeArguments) names.set(member.name.text, type.typeName.text);
  }
  const context = names.get("context");
  let kept = text;
  for (const statement of [...file.statements].reverse()) {
    const name = (statement as ts.InterfaceDeclaration | ts.TypeAliasDeclaration).name.text;
    const removed = statement === top || name === context;
    const replaced = removed ? "" : ts.isInterfaceDeclaration(statement) ? alias(text, statement) : undefined;
    const start = removed ? statement.getFullStart() : statement.getStart();
    if (replaced !== undefined) kept = kept.slice(0, start) + replaced + kept.slice(statement.getEnd());
  }
  return { text: kept.trim() + "\n", names };
}
