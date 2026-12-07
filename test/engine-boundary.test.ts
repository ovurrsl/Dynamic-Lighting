import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'

import type { CapturedFrame, FrameListener, FrameSource } from '#lib/engine/frame-source'
import { BACKGROUND_PRIORITY, DEFAULT_STREAM_TIMEOUT_MS, PRIORITY_SLOTS } from '#lib/engine/priority'

const ENGINE_DIR = path.resolve(process.cwd(), 'lib/engine')

const FORBIDDEN_GLOBALS = new Set([
  'window',
  'document',
  'chrome',
  'navigator',
  'localStorage',
  'AudioContext',
  'OffscreenCanvas',
  'HTMLVideoElement',
  'HTMLCanvasElement',
  'fetch'
])

const FORBIDDEN_IMPORT_PREFIXES = [
  'react',
  'react-dom',
  'next',
  '#components/',
  '#lib/browser-capture',
  '#lib/web-serial',
  '#lib/audio-capture',
  '#lib/capture-gpu',
  '#lib/firmware-flasher'
] as const

function isForbiddenSpecifier (spec: string): boolean {
  return FORBIDDEN_IMPORT_PREFIXES.some((prefix) =>
    spec === prefix || spec.startsWith(`${prefix}/`) || (prefix.endsWith('/') && spec.startsWith(prefix))
  )
}

function collectDeclaredNamesInNode (node: ts.Node, out: Set<string>): void {
  if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) {
    if (ts.isIdentifier(node.name)) out.add(node.name.text)
  } else if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
    out.add(node.name.text)
  } else if (ts.isClassDeclaration(node) && node.name !== undefined) {
    out.add(node.name.text)
  }
}

function isDeclarationOrPropertyName (node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true
  if (ts.isPropertyDeclaration(parent) && parent.name === node) return true
  if (ts.isPropertySignature(parent) && parent.name === node) return true
  if (ts.isMethodDeclaration(parent) && parent.name === node) return true
  if (ts.isMethodSignature(parent) && parent.name === node) return true
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true
  if (ts.isVariableDeclaration(parent) && parent.name === node) return true
  if (ts.isParameter(parent) && parent.name === node) return true
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return true
  if (ts.isTypeAliasDeclaration(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeReferenceNode(parent)) return true
  return false
}

function findBoundaryViolations (file: string, sourceText: string): string[] {
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS)
  const violations: string[] = []
  const scopes: Array<Set<string>> = [new Set()]

  const isShadowed = (name: string): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]?.has(name)) return true
    }
    return false
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const mod = node.moduleSpecifier
      if (mod !== undefined && ts.isStringLiteral(mod) && isForbiddenSpecifier(mod.text)) {
        violations.push(`${file}: forbidden import "${mod.text}"`)
      }
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0]) &&
      isForbiddenSpecifier(node.arguments[0].text)
    ) {
      violations.push(`${file}: forbidden dynamic import "${node.arguments[0].text}"`)
    }

    const createsScope =
      ts.isBlock(node) ||
      ts.isFunctionLike(node) ||
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isSourceFile(node)

    if (createsScope) {
      const scope = new Set<string>()
      if (ts.isFunctionLike(node)) {
        for (const param of node.parameters) collectDeclaredNamesInNode(param, scope)
      }
      if (ts.isBlock(node) || ts.isSourceFile(node)) {
        for (const stmt of node.statements) {
          if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
              if (ts.isIdentifier(decl.name)) {
                scope.add(decl.name.text)
              } else if (ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) {
                for (const el of decl.name.elements) collectDeclaredNamesInNode(el, scope)
              }
            }
          } else {
            collectDeclaredNamesInNode(stmt, scope)
          }
        }
      }
      scopes.push(scope)
    }

    if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) {
      if (!isDeclarationOrPropertyName(node) && !isShadowed(node.text)) {
        violations.push(`${file}: forbidden global "${node.text}"`)
      }
    }

    ts.forEachChild(node, visit)

    if (createsScope) scopes.pop()
  }

  visit(sf)
  return violations
}

test('lib/engine contains zero DOM/browser globals or UI/browser imports', () => {
  const entries = fs.readdirSync(ENGINE_DIR).filter((name) => name.endsWith('.ts')).sort()
  assert.ok(entries.length >= 10, `expected engine modules in ${ENGINE_DIR}`)

  for (const file of entries) {
    const fullPath = path.join(ENGINE_DIR, file)
    const raw = fs.readFileSync(fullPath, 'utf8')
    const violations = findBoundaryViolations(file, raw)
    assert.deepEqual(violations, [], `${file} boundary violations`)
  }
})

test('PRIORITY_SLOTS and DEFAULT_STREAM_TIMEOUT_MS match the shared arbitration contract', () => {
  assert.deepEqual(PRIORITY_SLOTS, {
    OFF: 50,
    SOLID: 100,
    EFFECT: 110,
    AUDIO: 120,
    CAPTURE: 150,
    BACKGROUND: BACKGROUND_PRIORITY
  })
  assert.equal(PRIORITY_SLOTS.BACKGROUND, 255)
  assert.deepEqual(DEFAULT_STREAM_TIMEOUT_MS, { capture: 5000, video: 1000, audio: 1000 })
})

test('FrameSource contract supports transport-neutral frame subscription and cleanup', async () => {
  const listeners = new Set<FrameListener>()
  let running = false
  const source: FrameSource = {
    async start () {
      running = true
      return { ok: true }
    },
    stop () {
      running = false
    },
    isRunning () {
      return running
    },
    subscribe (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }

  const received: CapturedFrame[] = []
  const unsubscribe = source.subscribe((frame) => { received.push(frame) })
  const started = await source.start()
  assert.equal(started.ok, true)
  assert.equal(source.isRunning(), true)

  const frame: CapturedFrame = {
    width: 2,
    height: 1,
    rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]),
    timestampMs: 42
  }
  for (const listener of listeners) listener(frame)
  assert.equal(received.length, 1)
  assert.equal(received[0]?.timestampMs, 42)

  unsubscribe()
  for (const listener of listeners) listener(frame)
  assert.equal(received.length, 1)

  source.stop()
  assert.equal(source.isRunning(), false)
})
