// Reads a theme's source file without running it (ADR-028): what it imports, which globals and
// elements it uses, its styles and its text. It finds what a reviewer would have to look for by
// hand. It does not make hostile code harmless: a person reads the source as well.
import { forbiddenCss } from '@sb/theme-sdk/document';
import ts from 'typescript';

import { localeOf, isSource, templateKeyOf, type ThemeFiles } from './files.ts';
import type { ThemeIssue, ThemeIssueCode } from './issues.ts';

const PACKAGES = new Set(['@sb/theme-sdk', '@sb/theme-sdk/client', 'react', 'react-dom']);

/** What theme code never needs: the server's process, the network, and code made from text. */
const GLOBALS = new Set([
  ...['process', 'globalThis', 'global', 'self', 'top', 'parent', 'opener', 'frames'],
  ...['eval', 'Function', 'require', 'module', 'exports', '__dirname', '__filename', 'Buffer'],
  ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'RTCPeerConnection'],
  ...['Worker', 'SharedWorker', 'ServiceWorker', 'importScripts', 'WebAssembly', 'Deno', 'Bun'],
  ...['indexedDB', 'cookieStore', 'caches', 'Reflect', 'Proxy', 'AsyncFunction'],
]);

/** The browser's, for client components only. */
const BROWSER = new Set([
  ...['window', 'document', 'navigator', 'location', 'history'],
  ...['localStorage', 'sessionStorage'],
]);

/** Ordinary words among them, which a file may use as names of its own. */
const WORDS = new Set([
  ...['top', 'parent', 'self', 'global', 'module', 'frames', 'opener', 'caches'],
  ...['location', 'history'],
]);

/** Ways around the lists above, and ways to put HTML on a page. */
const PROPERTIES = new Set([
  ...['constructor', '__proto__', 'eval', 'fetch', 'sendBeacon', 'cookie', 'serviceWorker'],
  ...['write', 'writeln', 'parent', 'opener', 'frames', 'defaultView', 'contentWindow'],
]);
const HTML_PROPERTIES = new Set([
  ...['dangerouslySetInnerHTML', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcDoc'],
  ...['srcdoc', 'setHTMLUnsafe', 'createContextualFragment', 'parseFromString'],
]);

const ELEMENTS = new Set([
  ...['script', 'style', 'link', 'meta', 'base', 'title', 'html', 'head', 'body'],
  ...['iframe', 'frame', 'object', 'embed', 'img'],
]);

/** Attributes that are read out or shown. */
const TEXT_ATTRIBUTES = new Set(['alt', 'title', 'placeholder', 'aria-label', 'aria-description']);

const PHYSICAL_CSS =
  /(?:margin|padding|border)-(?:left|right)|(?<![-\w])(?:left|right)\s*:|text-align:\s*(?:left|right)|float\s*:/;
const PHYSICAL_STYLE = /^(?:(?:margin|padding|border)(?:Left|Right)\w*|left|right|float|cssFloat)$/;

const DISABLED = /@ts-(?:ignore|nocheck|expect-error)|eslint-disable|nosemgrep/;
/** Names of vocabularies, which nothing loads. */
const VOCABULARIES = /^https?:\/\/(?:www\.w3\.org|schema\.org)(?:\/|$)/;
const ADDRESS = /(?:https?|wss?|ftp):\/\/[^\s'"`)]*|(?:javascript|vbscript):|^\/\/\w[^\s'"`)]*/i;
const LETTER = /\p{L}/u;

/** The file a relative import names, from the theme's folder; `null` when it is not part of it. */
function resolved(files: ThemeFiles, from: string, specifier: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else if (part !== '.' && part !== '') parts.push(part);
  }
  const path = parts.join('/');
  const candidates = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`];
  const found = candidates.find((candidate) => Object.hasOwn(files, candidate)) ?? null;
  const known =
    found !== null &&
    (isSource(found) || localeOf(found) !== null || templateKeyOf(found) !== null);
  return known ? found : null;
}

/** The text of a template literal, a space in the place of each expression. */
function textOf(template: ts.TemplateLiteral): string {
  return ts.isNoSubstitutionTemplateLiteral(template)
    ? template.text
    : [template.head.text, ...template.templateSpans.map(({ literal }) => literal.text)].join(' ');
}

/** Whether the identifier names a value here, rather than a property, an attribute or a type. */
function isValue(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) return parent.name !== node;
  if (ts.isBindingElement(parent)) return parent.propertyName !== node;
  return !(
    ts.isTypeNode(parent) ||
    ts.isTypeElement(parent) ||
    ts.isQualifiedName(parent) ||
    ts.isInterfaceDeclaration(parent) ||
    ts.isTypeAliasDeclaration(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent)
  );
}

/** The words of `WORDS` that the file declares itself. */
function declaredWords(source: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isImportSpecifier(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      WORDS.has(node.name.text)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

const isClientFile = ({ statements }: ts.SourceFile): boolean =>
  statements.some(
    (statement) =>
      ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression) &&
      statement.expression.text === 'use client',
  );

export function checkSource(files: ThemeFiles, file: string): readonly ThemeIssue[] {
  const text = files[file] ?? '';
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const issues: ThemeIssue[] = [];
  const report = (at: number, code: ThemeIssueCode, detail: string): void => {
    const line = source.getLineAndCharacterOfPosition(at).line + 1;
    issues.push({ file, line, code, detail: detail.slice(0, 120) });
  };
  const at = (node: ts.Node, code: ThemeIssueCode, detail: string): void => {
    report(node.getStart(source), code, detail);
  };

  // `parseDiagnostics` is where the parser leaves its errors; TypeScript does not declare it.
  const { parseDiagnostics: broken = [] } = source as ts.SourceFile & {
    readonly parseDiagnostics?: readonly ts.DiagnosticWithLocation[];
  };
  for (const { start, messageText } of broken.slice(0, 5)) {
    report(start, 'syntax_error', ts.flattenDiagnosticMessageText(messageText, ' '));
  }
  // What cannot be read cannot be checked either.
  if (broken.length > 0) return issues;

  const client = isClientFile(source);
  const own = declaredWords(source);
  text.split('\n').forEach((line, index) => {
    const found = DISABLED.exec(line);
    if (found !== null) {
      issues.push({ file, line: index + 1, code: 'check_disabled', detail: found[0] });
    }
  });

  const checkImport = (node: ts.Node, specifier: ts.Node | undefined): void => {
    if (specifier === undefined || !ts.isStringLiteralLike(specifier)) {
      at(node, 'import_not_allowed', 'an address that is computed');
    } else if (!specifier.text.startsWith('.')) {
      if (!PACKAGES.has(specifier.text)) at(node, 'import_not_allowed', specifier.text);
    } else if (resolved(files, file, specifier.text) === null) {
      at(node, 'import_missing', specifier.text);
    }
  };
  const checkText = (node: ts.Node, value: string): void => {
    const address = ADDRESS.exec(value.trim());
    if (address !== null && !VOCABULARIES.test(address[0])) {
      at(node, 'external_address', address[0]);
    }
  };
  const checkProperty = (node: ts.Node, name: string): void => {
    if (HTML_PROPERTIES.has(name)) at(node, 'raw_html', name);
    else if (PROPERTIES.has(name)) at(node, 'global_not_allowed', name);
  };
  const checkIdentifier = (node: ts.Identifier): void => {
    const { text: name, parent } = node;
    if (own.has(name) || !isValue(node)) return;
    if (GLOBALS.has(name)) at(node, 'global_not_allowed', name);
    if (!BROWSER.has(name)) return;
    if (!client) at(node, 'global_not_allowed', `${name}, outside a client component`);
    else if (
      (name === 'window' || name === 'document') &&
      !ts.isPropertyAccessExpression(parent) &&
      !ts.isTypeOfExpression(parent)
    ) {
      at(node, 'computed_global', name);
    }
  };
  const checkElement = (node: ts.JsxOpeningLikeElement): void => {
    const name = node.tagName.getText(source);
    // The SDK's `Image` is a server component; a client component shows a picture it was given.
    if (ELEMENTS.has(name) && !(client && name === 'img')) {
      at(node, 'element_not_allowed', `<${name}>`);
    }
  };
  const checkAttribute = (node: ts.JsxAttribute): void => {
    const name = node.name.getText(source);
    const { initializer } = node;
    if (HTML_PROPERTIES.has(name)) at(node, 'raw_html', name);
    if (
      TEXT_ATTRIBUTES.has(name) &&
      initializer !== undefined &&
      ts.isStringLiteral(initializer) &&
      LETTER.test(initializer.text)
    ) {
      at(node, 'hard_coded_text', `${name}="${initializer.text}"`);
    }
    const styles =
      name === 'style' && initializer !== undefined && ts.isJsxExpression(initializer)
        ? initializer.expression
        : undefined;
    if (styles === undefined || !ts.isObjectLiteralExpression(styles)) return;
    for (const { name: property } of styles.properties) {
      const key = property?.getText(source) ?? '';
      if (PHYSICAL_STYLE.test(key)) at(node, 'physical_direction', key);
    }
  };
  const checkCall = (node: ts.CallExpression): void => {
    const { expression: callee, arguments: args } = node;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) checkImport(node, args[0]);
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText(source);
    if (name !== 'createElement' && name !== 'createElementNS') return;
    const element = args.find(ts.isStringLiteralLike);
    if (element === undefined || ELEMENTS.has(element.text)) {
      at(node, 'element_not_allowed', element?.text ?? 'an element that is computed');
    }
  };
  const checkStyles = (node: ts.TaggedTemplateExpression): void => {
    if (node.tag.getText(source) !== 'css') return;
    const css = textOf(node.template);
    const construct = forbiddenCss(css);
    if (construct !== null) at(node, 'css_not_allowed', construct);
    const physical = PHYSICAL_CSS.exec(css);
    if (physical !== null) at(node, 'physical_direction', physical[0]);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) checkImport(node, node.moduleSpecifier);
    else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined) checkImport(node, node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node)) {
      checkImport(node, ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined);
    } else if (ts.isExternalModuleReference(node)) checkImport(node, node.expression);
    else if (ts.isMetaProperty(node)) at(node, 'global_not_allowed', node.getText(source));
    else if (ts.isIdentifier(node)) checkIdentifier(node);
    else if (ts.isPropertyAccessExpression(node)) checkProperty(node.name, node.name.text);
    else if (ts.isPropertyAssignment(node)) checkProperty(node, node.name.getText(source));
    else if (ts.isJsxOpeningLikeElement(node)) checkElement(node);
    else if (ts.isJsxAttribute(node)) checkAttribute(node);
    else if (ts.isJsxText(node)) {
      if (LETTER.test(node.text)) at(node, 'hard_coded_text', node.text.trim());
    } else if (ts.isCallExpression(node)) checkCall(node);
    else if (ts.isTaggedTemplateExpression(node)) checkStyles(node);
    if (ts.isStringLiteralLike(node)) {
      checkText(node, node.text);
      // Reached by a name in brackets, as `value['constructor']` is.
      if (ts.isElementAccessExpression(node.parent)) checkProperty(node, node.text);
    } else if (ts.isTemplateExpression(node)) checkText(node, textOf(node));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return issues.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}
