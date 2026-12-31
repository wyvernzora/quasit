import ts from "typescript";

/** The one other file that a task may name. */
const ownTypes = "./types.js";

/** `declare global` and `declare module "name"`, whose members every file of a program sees. */
const isForAll = (node: ts.Node) =>
  ts.isModuleDeclaration(node) && (ts.isStringLiteral(node.name) || node.name.text === "global");

/** Text that could be the path of another file. Which use it has does not matter, since to be wrong costs only time. */
const isPath = (node: ts.Node) => ts.isStringLiteralLike(node) && /^[./]/.test(node.text) && node.text !== ownTypes;

/** Whether the code could reach the files of another task in the same program, or be seen from them. */
export function reachesOthers(source: string) {
  const file = ts.createSourceFile("/task.ts", source, ts.ScriptTarget.ES2022);
  const visit = (node: ts.Node): boolean => isForAll(node) || isPath(node) || ts.forEachChild(node, visit) === true;
  return file.referencedFiles.length > 0 || visit(file);
}
