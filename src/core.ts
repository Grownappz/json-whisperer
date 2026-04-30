export interface WhispererOptions {
  /** If true, attempt to aggressively close cut-off JSON (streaming / max_tokens scenarios) */
  aggressive?: boolean;
  /** Value to return on total failure instead of throwing */
  fallback?: any;
}

export function whisperJson<T = any>(dirtyInput: string, options: WhispererOptions = {}): T {
  if (!dirtyInput || typeof dirtyInput !== 'string') {
    if (options.fallback !== undefined) return options.fallback;
    throw new Error('json-whisperer: Input must be a non-empty string.');
  }

  let cleaned = dirtyInput.trim();

  const firstBrace = cleaned.search(/[{\[]/);
  if (firstBrace === -1) {
    if (options.fallback !== undefined) return options.fallback;
    throw new Error('json-whisperer: No JSON structure found in input.');
  }

  // Strip leading conversational text / markdown preamble
  cleaned = cleaned.substring(firstBrace);

  // Strip trailing text / markdown after the last closing bracket
  const lastCurly = cleaned.lastIndexOf('}');
  const lastSquare = cleaned.lastIndexOf(']');
  const lastValidIndex = Math.max(lastCurly, lastSquare);
  if (lastValidIndex !== -1) {
    cleaned = cleaned.substring(0, lastValidIndex + 1);
  }

  cleaned = stripComments(cleaned);
  cleaned = normalizeSingleQuotes(cleaned);
  cleaned = normalizePythonLiterals(cleaned);
  cleaned = cleaned.replace(/,(?=\s*[}\]])/g, '');

  try {
    return JSON.parse(cleaned) as T;
  } catch (error) {
    if (options.aggressive) {
      try {
        const forced = forceCloseJson(cleaned);
        return JSON.parse(forced) as T;
      } catch (_) {}
    }

    if (options.fallback !== undefined) return options.fallback;
    throw new Error(
      `json-whisperer: Failed to parse JSON.\nReason: ${(error as Error).message}\nCleaned: ${cleaned.substring(0, 200)}`
    );
  }
}

// Strip // line comments and block comments outside of string values
function stripComments(str: string): string {
  let result = '';
  let i = 0;
  let inString = false;
  let isEscaped = false;

  while (i < str.length) {
    const char = str[i];

    if (inString) {
      result += char;
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
      i++;
    } else if (char === '"') {
      inString = true;
      result += char;
      i++;
    } else if (char === '/' && str[i + 1] === '/') {
      while (i < str.length && str[i] !== '\n') i++;
    } else if (char === '/' && str[i + 1] === '*') {
      i += 2;
      while (i < str.length - 1 && !(str[i] === '*' && str[i + 1] === '/')) i++;
      i += 2;
    } else {
      result += char;
      i++;
    }
  }

  return result;
}

/** Convert single-quoted strings to double-quoted, safely handling escapes */
function normalizeSingleQuotes(str: string): string {
  let result = '';
  let i = 0;

  while (i < str.length) {
    if (str[i] === '"') {
      // Double-quoted string: copy verbatim including contents
      result += '"';
      i++;
      while (i < str.length) {
        const c = str[i];
        result += c;
        if (c === '\\') {
          i++;
          if (i < str.length) { result += str[i]; i++; }
        } else if (c === '"') {
          i++;
          break;
        } else {
          i++;
        }
      }
    } else if (str[i] === "'") {
      // Single-quoted string: re-emit as double-quoted
      result += '"';
      i++;
      while (i < str.length) {
        const c = str[i];
        if (c === '\\' && str[i + 1] === "'") {
          // Escaped single quote → just the apostrophe
          result += "'"; i += 2;
        } else if (c === '\\') {
          result += c; i++;
          if (i < str.length) { result += str[i]; i++; }
        } else if (c === '"') {
          // Bare double quote inside single-quoted string must be escaped
          result += '\\"'; i++;
        } else if (c === "'") {
          result += '"'; i++;
          break;
        } else {
          result += c; i++;
        }
      }
    } else {
      result += str[i];
      i++;
    }
  }

  return result;
}

/** Replace Python-style True/False/None with JSON equivalents, only outside strings */
function normalizePythonLiterals(str: string): string {
  let result = '';
  let i = 0;
  let inString = false;
  let isEscaped = false;

  while (i < str.length) {
    const char = str[i];

    if (inString) {
      result += char;
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
      i++;
    } else if (char === '"') {
      inString = true;
      result += char;
      i++;
    } else if (str.startsWith('True', i) && !/[a-zA-Z0-9_]/.test(str[i + 4] ?? '')) {
      result += 'true'; i += 4;
    } else if (str.startsWith('False', i) && !/[a-zA-Z0-9_]/.test(str[i + 5] ?? '')) {
      result += 'false'; i += 5;
    } else if (str.startsWith('None', i) && !/[a-zA-Z0-9_]/.test(str[i + 4] ?? '')) {
      result += 'null'; i += 4;
    } else {
      result += char;
      i++;
    }
  }

  return result;
}

/**
 * Attempt to force-close a truncated JSON string by analysing the open bracket stack.
 * Handles unclosed strings, missing values after a colon, and nested structures.
 */
export function forceCloseJson(str: string): string {
  let result = str;
  const stack: ('object' | 'array')[] = [];
  let inString = false;
  let isEscaped = false;

  for (let i = 0; i < str.length; i++) {
    const char = str[i];

    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
    } else {
      if (char === '"') inString = true;
      else if (char === '{') stack.push('object');
      else if (char === '}') stack.pop();
      else if (char === '[') stack.push('array');
      else if (char === ']') stack.pop();
    }
  }

  // Close any unclosed string literal
  if (inString) result += '"';

  // If we stopped right after a colon with no value, insert null
  if (result.trimEnd().endsWith(':')) result = result.trimEnd() + ' null';

  // Close open structures in reverse (LIFO)
  while (stack.length > 0) {
    result += stack.pop() === 'object' ? '}' : ']';
  }

  // Trailing commas may now appear before the brackets we just added
  result = result.replace(/,(?=\s*[}\]])/g, '');

  return result;
}
