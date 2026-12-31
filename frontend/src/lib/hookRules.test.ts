import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import ts from "typescript";

function getAllFiles(dir: string, exts: string[]): string[] {
  let res: string[] = [];
  for (const f of fs.readdirSync(dir)) {
    const full = path.join(dir, f);
    if (fs.statSync(full).isDirectory()) {
      res = res.concat(getAllFiles(full, exts));
    } else if (exts.some((e) => full.endsWith(e))) {
      res.push(full);
    }
  }
  return res;
}

function isHook(name: string): boolean {
  return /^use[A-Z0-9]/.test(name);
}

function hasReturn(stmt: ts.Statement): boolean {
  if (ts.isReturnStatement(stmt)) return true;
  if (ts.isIfStatement(stmt)) {
    return hasReturn(stmt.thenStatement) || (stmt.elseStatement ? hasReturn(stmt.elseStatement) : false);
  }
  if (ts.isBlock(stmt)) {
    return stmt.statements.some((s) => hasReturn(s));
  }
  return false;
}

interface HookViolation {
  file: string;
  funcName: string;
  hook: string;
  line: number;
  reason: string;
}

function findHookViolations(filePath: string, code: string): HookViolation[] {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);
  const violations: HookViolation[] = [];

  function checkCalls(
    node: ts.Node,
    funcName: string,
    sawReturn: boolean,
    returnLine: number,
    insideCond: boolean,
    condType: string,
  ) {
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      return;
    }

    let currentInsideCond = insideCond;
    let currentCondType = condType;
    if (
      ts.isIfStatement(node) ||
      ts.isConditionalExpression(node) ||
      ts.isSwitchStatement(node) ||
      ts.isIterationStatement(node, false)
    ) {
      currentInsideCond = true;
      currentCondType = ts.isIfStatement(node) ? "if statement" : "condition or loop";
    }

    if (ts.isCallExpression(node)) {
      const exp = node.expression;
      let calleeName = "";
      if (ts.isIdentifier(exp)) calleeName = exp.text;
      else if (ts.isPropertyAccessExpression(exp) && ts.isIdentifier(exp.name)) calleeName = exp.name.text;
      if (isHook(calleeName)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        if (sawReturn) {
          violations.push({
            file: filePath,
            funcName,
            hook: calleeName,
            line,
            reason: `Hook called on line ${line} after return statement on line ${returnLine}`,
          });
        } else if (currentInsideCond) {
          violations.push({
            file: filePath,
            funcName,
            hook: calleeName,
            line,
            reason: `Hook called inside ${currentCondType} on line ${line}`,
          });
        }
      }
    }

    ts.forEachChild(node, (c) => checkCalls(c, funcName, sawReturn, returnLine, currentInsideCond, currentCondType));
  }

  function checkFunction(node: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction, funcName: string) {
    if (!node.body || !ts.isBlock(node.body)) return;
    let sawReturn = false;
    let returnLine = 0;

    for (const stmt of node.body.statements) {
      checkCalls(stmt, funcName, sawReturn, returnLine, false, "");
      if (!sawReturn && hasReturn(stmt)) {
        sawReturn = true;
        returnLine = sf.getLineAndCharacterOfPosition(stmt.getStart()).line + 1;
      }
    }
  }

  function walk(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      let name = "anonymous";
      if (node.name && ts.isIdentifier(node.name)) name = node.name.text;
      else if (node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
        name = node.parent.name.text;
      }
      checkFunction(node, name);
    }
    ts.forEachChild(node, walk);
  }

  walk(sf);
  return violations;
}

describe("React Rules of Hooks static verification", () => {
  it("enforces no conditional hooks and no hooks after early returns across all frontend tsx files", () => {
    const srcDir = path.resolve(__dirname, "..");
    const files = getAllFiles(srcDir, [".tsx"]);
    expect(files.length).toBeGreaterThan(10);

    const allViolations: HookViolation[] = [];
    for (const file of files) {
      const code = fs.readFileSync(file, "utf8");
      const v = findHookViolations(file, code);
      if (v.length > 0) {
        allViolations.push(...v);
      }
    }

    if (allViolations.length > 0) {
      console.error("Hook violations detected:", allViolations);
    }
    expect(allViolations).toEqual([]);
  });
});
