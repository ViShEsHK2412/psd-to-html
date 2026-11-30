/** Dot path into a node, e.g. "x", "opacity", "text.content", "text.runs.0.fontSize". */
export type PropPath = string;

export function getPath(obj: unknown, path: PropPath): unknown {
  if (path === '') return obj;
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Returns a copy of `obj` with `path` set to `value`, copying only the objects along the path. */
export function setPath<T>(obj: T, path: PropPath, value: unknown): T {
  const [key, ...rest] = path.split('.');
  const container = (Array.isArray(obj) ? [...obj] : { ...(obj as object) }) as Record<string, unknown>;
  if (!rest.length) {
    if (value === undefined) delete container[key!];
    else container[key!] = value;
  } else {
    const child = container[key!];
    container[key!] = setPath(child ?? (/^\d+$/.test(rest[0]!) ? [] : {}), rest.join('.'), value);
  }
  return container as T;
}
