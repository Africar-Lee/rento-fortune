/**
 * Maps validator paths (like `tiles[3].district`) to 1-based line numbers in the
 * original JSON text, so check output can point at the exact line.
 * Assumes the text already parsed with JSON.parse.
 */
export function locateJsonPaths(text: string): Map<string, number> {
  const lines = new Map<string, number>();
  let pos = 0;
  let line = 1;

  const skipWs = () => {
    while (pos < text.length) {
      const ch = text[pos];
      if (ch === '\n') line++;
      else if (ch !== ' ' && ch !== '\t' && ch !== '\r') break;
      pos++;
    }
  };

  const readString = (): string => {
    // assumes text[pos] === '"'
    let out = '';
    pos++;
    while (pos < text.length && text[pos] !== '"') {
      if (text[pos] === '\\') {
        out += text[pos] + text[pos + 1];
        pos += 2;
      } else {
        out += text[pos++];
      }
    }
    pos++;
    return JSON.parse(`"${out}"`) as string;
  };

  const child = (parent: string, key: string) => (parent === '$' ? key : `${parent}.${key}`);

  const readValue = (path: string): void => {
    skipWs();
    if (!lines.has(path)) lines.set(path, line);
    const ch = text[pos];
    if (ch === '{') {
      pos++;
      skipWs();
      if (text[pos] === '}') {
        pos++;
        return;
      }
      for (;;) {
        skipWs();
        const keyLine = line;
        const key = readString();
        const keyPath = child(path, key);
        lines.set(keyPath, keyLine);
        skipWs();
        pos++; // ':'
        readValue(keyPath);
        lines.set(keyPath, keyLine);
        skipWs();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        pos++; // '}'
        return;
      }
    }
    if (ch === '[') {
      pos++;
      skipWs();
      if (text[pos] === ']') {
        pos++;
        return;
      }
      for (let i = 0; ; i++) {
        readValue(`${path}[${i}]`);
        skipWs();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        pos++; // ']'
        return;
      }
    }
    if (ch === '"') {
      readString();
      return;
    }
    // number, true, false, null
    while (pos < text.length && !/[\s,\]}]/.test(text[pos])) pos++;
  };

  readValue('$');
  return lines;
}

/** Line for a path, falling back to the closest existing parent path. */
export function lineForPath(lines: Map<string, number>, path: string): number | undefined {
  let p = path;
  for (;;) {
    const hit = lines.get(p);
    if (hit !== undefined) return hit;
    const cut = Math.max(p.lastIndexOf('.'), p.lastIndexOf('['));
    if (cut <= 0) return lines.get('$');
    p = p.slice(0, cut);
  }
}
