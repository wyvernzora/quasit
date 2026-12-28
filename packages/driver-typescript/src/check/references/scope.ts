import ts from "typescript";

import { assignedTo } from "./assignment.js";

const scopeMessage =
  "`arguments` and a direct `eval` reach the context through the scope rather than by its type, so neither is used: " +
  "name the parameters, and call a tool as `tools.name`";
const assignedMessage =
  "A function declaration of this file is never assigned, so that a call by its name reaches the function written " +
  "there; hold a function that changes in a variable instead";

/** The symbol the identifier `name` stands for as a value, also as the shorthand `{ name }` of an object literal. */
function valueSymbol(checker: ts.TypeChecker, name: ts.Identifier) {
  const { parent } = name;
  if (ts.isShorthandPropertyAssignment(parent) && parent.name === name) {
    return checker.getShorthandAssignmentValueSymbol(parent);
  }
  return checker.getSymbolAtLocation(name);
}

/**
 * What is wrong with the identifier `name`, used as a value in `file`, that no type would show, if anything. A module
 * is strict code, so `eval` and `arguments` are always the built-ins: a direct `eval` and `arguments` see the context
 * without any expression of its type. A function declaration is a binding an assignment could replace, with a function
 * that takes `any`, behind the name the reading follows.
 */
export function scopeProblem(checker: ts.TypeChecker, file: ts.SourceFile, name: ts.Identifier) {
  if (name.text === "eval" || name.text === "arguments") {
    return scopeMessage;
  }
  if (!assignedTo(name)) {
    return undefined;
  }
  const declarations = valueSymbol(checker, name)?.declarations ?? [];
  const declared = declarations.some(each => ts.isFunctionDeclaration(each) && each.getSourceFile() === file);
  return declared ? assignedMessage : undefined;
}
