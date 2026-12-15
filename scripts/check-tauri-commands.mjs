#!/usr/bin/env node
/**
 * Guard against frontend/Rust IPC command drift: every command name the
 * renderer invokes must be present in `generate_handler![...]`.
 *
 * This is intentionally a static check (no Windows/Tauri runtime needed). It
 * scans literal `invoke('...')` / `invokeTimed('...')` calls plus the small
 * exported command-constant maps, and compares them with the handler list.
 *
 * Exit codes: 0 = every frontend command is registered, 1 = drift found.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const MAIN_RS = join(ROOT, 'app/tauri/src-tauri/src/main.rs')

function registeredCommands() {
  const source = readFileSync(MAIN_RS, 'utf8')
  const match = source.match(/generate_handler!\[([\s\S]*?)\]/)
  if (!match) throw new Error('generate_handler![...] not found in main.rs')
  return new Set(
    match[1]
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => entry.split('::').pop().trim())
      .filter(Boolean),
  )
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, files)
    else if (entry.name.endsWith('.ts')) files.push(path)
  }
  return files
}

function frontendCommands() {
  const commands = new Set()
  const addMatches = (pattern, text) => {
    for (const match of text.matchAll(pattern)) commands.add(match[1])
  }
  for (const file of walk(join(ROOT, 'src'))) {
    const text = readFileSync(file, 'utf8')
    addMatches(/\binvoke(?:<[^>\n]*>)?\(\s*['"]([a-z0-9_]+)['"]/g, text)
    addMatches(/\binvokeTimed(?:<[^>\n]*>)?\(\s*['"]([a-z0-9_]+)['"]/g, text)
    addMatches(/\bconst\s+[A-Z0-9_]*_COMMAND\s*=\s*['"]([a-z0-9_]+)['"]/g, text)
    addMatches(/const\s+[A-Z0-9_]*_COMMAND\s*=\s*['"]([a-z0-9_]+)['"]/g, text)
    const hostConsent = text.match(/export const HOST_CONSENT_COMMANDS = \{([\s\S]*?)\}/)
    if (hostConsent) {
      addMatches(/:\s*['"]([a-z0-9_]+)['"]/g, hostConsent[1])
    }
  }
  return commands
}

const registered = registeredCommands()
const frontend = frontendCommands()
const missing = [...frontend].filter((name) => !registered.has(name)).sort()
const unreferenced = [...registered].filter((name) => !frontend.has(name)).sort()

console.log(`tauri commands: ${registered.size} registered, ${frontend.size} referenced by src/`)
if (unreferenced.length > 0) {
  console.log(`note: registered but not found by the static scan: ${unreferenced.join(', ')}`)
}
if (missing.length > 0) {
  console.error(`frontend invokes commands missing from generate_handler!: ${missing.join(', ')}`)
  process.exit(1)
}
console.log('ok: every frontend command name is registered in the Rust host')
