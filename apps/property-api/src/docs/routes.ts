import type { Express } from 'express';

export interface RouteInfo { method: string; path: string }

/** Express 4 stores a mount path as a regexp; recover the literal path (with {param} placeholders). */
function mountPath(layer: any): string {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let src: string = layer.regexp.source;
  src = src.replace(/^\^/, '');
  src = src.replace(/\\\/\?\(\?=\\\/\|\$\)$/, '');
  src = src.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, '{param}');
  return src.replace(/\\\//g, '/');
}

/** Enumerate every route actually registered on the Express app as METHOD + path-with-{params} (introspection, not a hand list). */
export function listRoutes(app: Express): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (stack: any[], prefix: string) => {
    for (const l of stack) {
      if (l.route) {
        for (const m of Object.keys(l.route.methods)) {
          out.push({ method: m.toUpperCase(), path: (prefix + l.route.path).replace(/:([A-Za-z]+)/g, '{$1}') });
        }
      } else if (l.name === 'router' && l.handle?.stack) {
        walk(l.handle.stack, prefix + mountPath(l));
      }
    }
  };
  walk((app as any)._router.stack, '');
  return out;
}
