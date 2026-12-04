import { ESLint } from 'eslint';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { internalPackageAllowlist, permittedDevDependencies } from '../boundary-policy.mjs';

interface ScanInput {
  readonly path: string;
  readonly text: string;
}

type FindingRule =
  | 'bare-specifier'
  | 'leaves-src'
  | 'computed-import'
  | 'require-call'
  | 'import-equals-require'
  | 'triple-slash'
  | 'process-env'
  | 'date-now'
  | 'date-constructor'
  | 'fetch-call';

interface BoundaryFinding {
  readonly rule: FindingRule;
  readonly detail: string;
}

interface PackageNode {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function scanSource(input: ScanInput): BoundaryFinding[] {
  const source = ts.createSourceFile(
    input.path,
    input.text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const findings: BoundaryFinding[] = [];

  for (const ref of source.referencedFiles) {
    findings.push({ rule: 'triple-slash', detail: ref.fileName });
  }
  for (const ref of source.typeReferenceDirectives) {
    findings.push({ rule: 'triple-slash', detail: ref.fileName });
  }
  for (const ref of source.libReferenceDirectives) {
    findings.push({ rule: 'triple-slash', detail: ref.fileName });
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
        checkSpecifier(node.moduleSpecifier.text, specifierKind(node));
      }
    }
    if (ts.isImportEqualsDeclaration(node)) {
      findings.push({ rule: 'import-equals-require', detail: node.getText(source) });
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      if (argument !== undefined && ts.isStringLiteral(argument)) {
        checkSpecifier(argument.text, 'literal-import');
      } else {
        findings.push({ rule: 'computed-import', detail: node.getText(source) });
      }
    }
    if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        checkSpecifier(node.argument.literal.text, 'typeof-import');
      } else {
        findings.push({ rule: 'computed-import', detail: node.getText(source) });
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    ) {
      findings.push({ rule: 'require-call', detail: node.getText(source) });
    }
    if (isProcessEnv(node)) {
      findings.push({ rule: 'process-env', detail: node.getText(source) });
    }
    if (isDateNow(node)) {
      findings.push({ rule: 'date-now', detail: node.getText(source) });
    }
    if (isBareDateConstructor(node) || isReflectConstructBareDate(node)) {
      findings.push({ rule: 'date-constructor', detail: node.getText(source) });
    }
    if (isGlobalThisFetch(node)) {
      findings.push({ rule: 'fetch-call', detail: node.getText(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;

  function checkSpecifier(specifier: string, via: string): void {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const resolved = resolveRelative(input.path, specifier);
      const root = srcRootOf(input.path);
      if (root === null || (resolved !== root && !resolved.startsWith(`${root}/`))) {
        findings.push({ rule: 'leaves-src', detail: `${via}:${specifier}` });
      }
      return;
    }
    findings.push({ rule: 'bare-specifier', detail: `${via}:${specifier}` });
  }
}

function specifierKind(node: ts.ImportDeclaration | ts.ExportDeclaration): string {
  if (ts.isExportDeclaration(node)) {
    return node.exportClause === undefined ? 'export-star' : 'export-from';
  }
  return node.importClause?.isTypeOnly === true ? 'import-type' : 'static-import';
}

function isProcessObject(expression: ts.Expression): boolean {
  if (ts.isIdentifier(expression) && expression.text === 'process') return true;
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === 'globalThis' &&
    expression.name.text === 'process'
  );
}

function isProcessEnv(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text === 'env' && isProcessObject(node.expression);
  }
  if (ts.isElementAccessExpression(node)) {
    return (
      ts.isStringLiteral(node.argumentExpression) &&
      node.argumentExpression.text === 'env' &&
      isProcessObject(node.expression)
    );
  }
  return false;
}

function isDateNow(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Date' &&
    callee.name.text === 'now'
  ) {
    return true;
  }
  return (
    ts.isElementAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Date' &&
    ts.isStringLiteral(callee.argumentExpression) &&
    callee.argumentExpression.text === 'now'
  );
}

function isGlobalThisFetch(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'fetch' &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'globalThis'
  );
}

function isReflectConstructBareDate(node: ts.Node): boolean {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  if (node.expression.name.text !== 'construct') return false;
  if (
    !ts.isIdentifier(node.expression.expression) ||
    node.expression.expression.text !== 'Reflect'
  ) {
    return false;
  }
  const constructor = node.arguments[0];
  const args = node.arguments[1];
  return (
    constructor !== undefined &&
    ts.isIdentifier(constructor) &&
    constructor.text === 'Date' &&
    args !== undefined &&
    ts.isArrayLiteralExpression(args) &&
    args.elements.length === 0
  );
}

function isBareDateConstructor(node: ts.Node): boolean {
  return (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'Date' &&
    (node.arguments === undefined || node.arguments.length === 0)
  );
}

function srcRootOf(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/');
  if (normalized === 'src' || normalized.startsWith('src/')) return 'src';
  const marker = '/src/';
  const index = normalized.lastIndexOf(marker);
  if (index === -1) return null;
  return normalized.slice(0, index + '/src'.length);
}

function resolveRelative(filePath: string, specifier: string): string {
  const segments = filePath.replace(/\\/g, '/').split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return segments.join('/');
}

function runtimeDependencyViolations(
  graph: Readonly<Record<string, PackageNode>>,
  root: string,
  allowlist: readonly string[],
): string[] {
  const allowed = new Set(allowlist);
  const violations: string[] = [];
  const seen = new Set<string>();
  const queue = [root];
  while (queue.length > 0) {
    const name = queue.pop();
    if (name === undefined || seen.has(name)) continue;
    seen.add(name);
    const dependencies = graph[name]?.dependencies ?? {};
    for (const dependency of Object.keys(dependencies)) {
      if (!allowed.has(dependency)) violations.push(dependency);
      else queue.push(dependency);
    }
  }
  return violations;
}

function hasRule(
  findings: readonly BoundaryFinding[],
  rule: FindingRule,
  detail?: string,
): boolean {
  return findings.some(
    (finding) => finding.rule === rule && (detail === undefined || finding.detail.includes(detail)),
  );
}

describe('source boundary scan', () => {
  it('accepts the real src tree and a relative import inside src', () => {
    const files = readdirSync(path.join(PACKAGE_ROOT, 'src')).filter((name) =>
      name.endsWith('.ts'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const text = readFileSync(path.join(PACKAGE_ROOT, 'src', name), 'utf8');
      expect(scanSource({ path: `src/${name}`, text })).toEqual([]);
    }
    expect(
      scanSource({
        path: 'src/local.ts',
        text: "import { parseUtcInstant } from './instant.js';\nexport const value = parseUtcInstant;\n",
      }),
    ).toEqual([]);
    expect(
      scanSource({
        path: 'src/local.ts',
        text: "export const loaded = import('./instant.js');\n",
      }),
    ).toEqual([]);
  });

  it.each([
    '@aicaa/db',
    '@aicaa/domain',
    '@aicaa/ai',
    '@aicaa/ui',
    '@prisma/client',
    'next',
    'node:fs',
  ])('rejects a static import of %s', (specifier) => {
    const findings = scanSource({
      path: 'src/bad.ts',
      text: `import value from '${specifier}';\nexport const loaded = value;\n`,
    });
    expect(hasRule(findings, 'bare-specifier', specifier)).toBe(true);
  });

  it('rejects every prohibited import form', () => {
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "import type { Row } from '@aicaa/db';\n" }),
        'bare-specifier',
        'import-type:@aicaa/db',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export { Row } from '@aicaa/domain';\n" }),
        'bare-specifier',
        'export-from:@aicaa/domain',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export * from '@aicaa/ai';\n" }),
        'bare-specifier',
        'export-star:@aicaa/ai',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export const loaded = import('node:fs');\n" }),
        'bare-specifier',
        'literal-import:node:fs',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'src/bad.ts',
          text: "const name = './instant.js';\nexport const loaded = import(name);\n",
        }),
        'computed-import',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export const fs = require('node:fs');\n" }),
        'require-call',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "import fs = require('node:fs');\n" }),
        'import-equals-require',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export type Fs = typeof import('@aicaa/ui');\n" }),
        'bare-specifier',
        'typeof-import:@aicaa/ui',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'src/bad.ts',
          text: '/// <reference path="../outside.ts" />\nexport const value = 1;\n',
        }),
        'triple-slash',
        '../outside.ts',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'src/bad.ts',
          text: '/// <reference types="node" />\nexport const value = 1;\n',
        }),
        'triple-slash',
        'node',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "import value from '../package.json';\n" }),
        'leaves-src',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'packages/rocket-core/src/bad.ts',
          text: "export const loaded = import('../boundary-policy.mjs');\n",
        }),
        'leaves-src',
      ),
    ).toBe(true);
  });

  it('rejects process.env and Date.now()', () => {
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: 'export const home = process.env.HOME;\n' }),
        'process-env',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export const home = process['env'];\n" }),
        'process-env',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: 'export const now = Date.now();\n' }),
        'date-now',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: 'export const now = new Date();\n' }),
        'date-constructor',
      ),
    ).toBe(true);
  });

  it('rejects indirect clock, process, fetch, and constructor access', () => {
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: 'export const loaded = globalThis.fetch("/");\n' }),
        'fetch-call',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({ path: 'src/bad.ts', text: "export const now = Date['now']();\n" }),
        'date-now',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'src/bad.ts',
          text: 'export const home = globalThis.process.env.HOME;\n',
        }),
        'process-env',
      ),
    ).toBe(true);
    expect(
      hasRule(
        scanSource({
          path: 'src/bad.ts',
          text: 'export const now = Reflect.construct(Date, []);\n',
        }),
        'date-constructor',
      ),
    ).toBe(true);
    expect(
      scanSource({
        path: 'src/local.ts',
        text: 'const instant = new Date(0);\nexport const utc = Date.UTC(2026, 5, 15);\nexport const value = instant.getTime() + utc;\n',
      }),
    ).toEqual([]);
  });
});

describe('package boundary', () => {
  it('keeps an empty internal allowlist and the named dev dependency set', () => {
    expect([...internalPackageAllowlist]).toEqual([]);
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: unknown;
      peerDependencies?: unknown;
      optionalDependencies?: unknown;
      devDependencies?: unknown;
    };
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.peerDependencies).toBeUndefined();
    expect(pkg.optionalDependencies).toBeUndefined();
    expect(pkg.devDependencies).toEqual({ ...permittedDevDependencies });
  });

  it('rejects a forbidden declared dependency and a forbidden transitive dependency', () => {
    expect(
      runtimeDependencyViolations(
        { '@aicaa/rocket-core': { dependencies: { '@aicaa/db': 'workspace:*' } } },
        '@aicaa/rocket-core',
        internalPackageAllowlist,
      ),
    ).toContain('@aicaa/db');

    expect(
      runtimeDependencyViolations(
        {
          '@aicaa/rocket-core': { dependencies: { '@aicaa/allowed': '1.0.0' } },
          '@aicaa/allowed': { dependencies: { '@aicaa/db': 'workspace:*' } },
        },
        '@aicaa/rocket-core',
        ['@aicaa/allowed'],
      ),
    ).toContain('@aicaa/db');

    expect(
      runtimeDependencyViolations(
        { '@aicaa/rocket-core': { devDependencies: { '@aicaa/db': 'workspace:*' } } },
        '@aicaa/rocket-core',
        internalPackageAllowlist,
      ),
    ).toEqual([]);

    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      name: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(
      runtimeDependencyViolations(
        {
          [pkg.name]: {
            dependencies: pkg.dependencies ?? {},
            devDependencies: pkg.devDependencies ?? {},
          },
        },
        pkg.name,
        internalPackageAllowlist,
      ),
    ).toEqual([]);
  });
});

describe('eslint boundary', () => {
  it('rejects a prohibited import() in a synthetic source string', async () => {
    const eslint = new ESLint({ cwd: PACKAGE_ROOT });
    const results = await eslint.lintText(
      "export async function load() {\n  return import('@aicaa/db');\n}\n",
      { filePath: path.join(PACKAGE_ROOT, 'src/synthetic-boundary.ts') },
    );
    expect(results).toHaveLength(1);
    const messages = results[0]?.messages ?? [];
    expect(messages.some((message) => message.severity === 2)).toBe(true);
    expect(messages.map((message) => message.ruleId)).toContain('no-restricted-syntax');
  });

  it('rejects indirect fetch, Date access, process, and Reflect.construct in a synthetic source string', async () => {
    const eslint = new ESLint({ cwd: PACKAGE_ROOT });
    const results = await eslint.lintText(
      [
        'export const loaded = globalThis.fetch("/");',
        "export const now = Date['now']();",
        'export const home = globalThis.process.env.HOME;',
        'export const constructed = Reflect.construct(Date, []);',
        '',
      ].join('\n'),
      { filePath: path.join(PACKAGE_ROOT, 'src/synthetic-indirect.ts') },
    );
    const messages = results[0]?.messages ?? [];
    const text = messages.map((message) => message.message).join('\n');
    expect(messages.filter((message) => message.severity === 2).length).toBeGreaterThanOrEqual(4);
    expect(text).toContain('fetch is forbidden');
    expect(text).toContain('Date.now is forbidden');
    expect(text).toContain('process is forbidden');
    expect(text).toContain('new Date() with no arguments is forbidden');
  });
});
