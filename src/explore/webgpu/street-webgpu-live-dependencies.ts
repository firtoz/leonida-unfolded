// A scene module contains many unrelated entry points. Rebuilding all of
// them after a local material edit can cost more than recreating the scene.
// Only narrow the set for edits inside existing WGSL function bodies. Use
// the original call graph: any new edge starts in an already changed body.
function functionBodies(code: string) {
  const text = code.replace(/\/\/[^\n\r]*/g, "");
  if (text.includes("/*") || /[^\x00-\x7f]/.test(text)) return;
  const bodies = new Map<string, string>();
  const functions = /\bfn\s+(\w+)\s*\([^{;]*\{/g;
  let rest = "",
    start = 0,
    match;
  while ((match = functions.exec(text))) {
    const from = functions.lastIndex;
    rest += text.slice(start, from);
    let depth = 1,
      end = from;
    for (; end < text.length && depth; end++) {
      if (text[end] === "{") depth++;
      if (text[end] === "}") depth--;
    }
    if (depth || bodies.has(match[1])) return;
    bodies.set(match[1], text.slice(from, end - 1));
    functions.lastIndex = end;
    start = end - 1;
  }
  return { rest: rest + text.slice(start), bodies };
}

export function changedShaderFunctions(before: string, after: string) {
  const a = functionBodies(before),
    b = functionBodies(after);
  if (!a || !b || a.rest !== b.rest) return;
  const changed = new Set<string>();
  const callers = new Map<string, Set<string>>();
  for (const [fn, body] of a.bodies) {
    if (body !== b.bodies.get(fn)) changed.add(fn);
    // Extra identifier matches only cause a conservative recompile.
    for (const name of body.match(/\w+/g) ?? []) {
      if (!a.bodies.has(name)) continue;
      if (!callers.has(name)) callers.set(name, new Set());
      callers.get(name)!.add(fn);
    }
  }
  for (const fn of changed) for (const caller of callers.get(fn) ?? []) changed.add(caller);
  return changed;
}
