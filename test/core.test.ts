import { describe, it, expect } from 'vitest';
import { whisperJson, forceCloseJson } from '../src/core';

describe('json-whisperer core parser', () => {

  // 1. Podstawa: Poprawny JSON powinien działać bez zmian
  it('should parse perfectly valid JSON', () => {
    const valid = `{"status": "success", "count": 42}`;
    const result = whisperJson(valid);
    expect(result).toEqual({ status: "success", count: 42 });
  });

  // 2. Największa zmora: Gaduła LLM (Markdown i tekst przed/po)
  it('should strip markdown blocks and conversational text', () => {
    const chattyLLM = `
      Jasne, oto wynik analizy:
      \`\`\`json
      {
        "name": "Finguin",
        "type": "Mascot"
      }
      \`\`\`
      Mam nadzieję, że pomogłem!
    `;
    const result = whisperJson(chattyLLM);
    expect(result).toEqual({ name: "Finguin", type: "Mascot" });
  });

  // 3. Brakujące bloki markdown (tylko tekst i surowy JSON)
  it('should extract JSON even without markdown formatting', () => {
    const sneakyLLM = `Here is your data: {"user_id": 123, "active": true} Contact me for more.`;
    const result = whisperJson(sneakyLLM);
    expect(result).toEqual({ user_id: 123, active: true });
  });

  // 4. Tablice na najwyższym poziomie (Arrays)
  it('should handle arrays correctly', () => {
    const arr = `Oto lista: \n[{"id": 1}, {"id": 2}]`;
    const result = whisperJson(arr);
    expect(result).toEqual([{ id: 1 }, { id: 2 }]);
  });

  // 5. Trailing Commas (Złowrogie przecinki na końcu)
  it('should fix trailing commas in objects and arrays', () => {
    const brokenComma = `{
      "items": [
        "apple",
        "banana",
      ],
      "valid": true,
    }`;
    const result = whisperJson(brokenComma);
    expect(result).toEqual({ items: ["apple", "banana"], valid: true });
  });

  // 6. Typowanie generyczne w TypeScript
  it('should support TypeScript generics', () => {
    interface Config { theme: string; version: number; }
    const configStr = `{"theme": "dark", "version": 2}`;
    const result = whisperJson<Config>(configStr);
    
    // Testujemy tylko zachowanie runtime, ale TS będzie pilnował typów w edytorze
    expect(result.theme).toBe("dark");
    expect(result.version).toBe(2);
  });

  // 7. Fallback dla kompletnych śmieci
  it('should return fallback value for unparseable garbage', () => {
    const garbage = `To jest po prostu tekst, nie ma tu żadnego JSON-a.`;
    const fallback = { error: true, data: [] };
    
    const result = whisperJson(garbage, { fallback });
    expect(result).toEqual(fallback);
  });

  // 8. Rzucanie wyjątku, jeśli brak fallbacku
  it('should throw an error if no fallback provided on garbage', () => {
    const garbage = `I'm sorry, as an AI model I cannot do that.`;
    
    expect(() => whisperJson(garbage)).toThrowError(/json-whisperer:/);
  });

});

describe('json-whisperer aggressive recovery (Streaming / Max Tokens)', () => {

  // 9. Ucięty JSON w połowie stringa (Max tokens reached)
  it('should aggressively recover cut-off string values', () => {
    const cutoff = `{"status": "ok", "message": "This string is unfinish`;
    // Włączenie flagi aggressive spowoduje próbę zamknięcia cudzysłowu i klamry
    const result = whisperJson(cutoff, { aggressive: true });
    
    expect(result).toHaveProperty('status', 'ok');
    expect((result as any).message).toBe("This string is unfinish");
  });

  // 10. Ucięty JSON w połowie obiektu
  it('should aggressively recover missing closing braces', () => {
    const cutoff = `{"data": {"user": {"id": 123, "name": "John"`;
    const result = whisperJson(cutoff, { aggressive: true });
    
    expect(result).toEqual({ data: { user: { id: 123, name: "John" } } });
  });

  // 11. Ucięty JSON w połowie tablicy
  it('should aggressively recover missing array brackets', () => {
    const cutoff = `{"items": [1, 2, 3`;
    const result = whisperJson(cutoff, { aggressive: true });
    
    expect(result).toEqual({ items: [1, 2, 3] });
  });

  // 12. Test funkcji pomocniczej (forceCloseJson) samodzielnie
  it('should properly count and force close brackets', () => {
    expect(forceCloseJson(`{"a": [1, 2`)).toBe(`{"a": [1, 2]}`);
    expect(forceCloseJson(`[{"a": 1}, {"b": 2`)).toBe(`[{"a": 1}, {"b": 2}]`);
  });

  // 13. Aggressive recovery: key exists but value was cut off
  it('should aggressively recover key with no value (null fill)', () => {
    const cutoff = `{"key": "value", "next":`;
    const result = whisperJson(cutoff, { aggressive: true });
    expect(result).toHaveProperty('key', 'value');
    expect((result as any).next).toBeNull();
  });

});

describe('json-whisperer LLM output normalisation', () => {

  // 14. Single-quoted JSON (Python-style, some LLM outputs)
  it('should parse single-quoted JSON', () => {
    const singleQuoted = `{'name': 'Alice', 'age': 30}`;
    const result = whisperJson(singleQuoted);
    expect(result).toEqual({ name: 'Alice', age: 30 });
  });

  // 15. Single quotes with apostrophes inside double-quoted values
  it('should not corrupt double-quoted strings when normalising single quotes', () => {
    const mixed = `{'msg': "What's up?", 'count': 1}`;
    const result = whisperJson(mixed);
    expect(result).toEqual({ msg: "What's up?", count: 1 });
  });

  // 16. JS-style line and block comments
  it('should strip JS-style comments', () => {
    const withComments = `{
      // server config
      "host": "localhost", // address
      /* port below */
      "port": 3000
    }`;
    const result = whisperJson(withComments);
    expect(result).toEqual({ host: 'localhost', port: 3000 });
  });

  // 17. Python-style True / False / None literals
  it('should normalise Python boolean and null literals', () => {
    const pythonLike = `{"enabled": True, "disabled": False, "value": None}`;
    const result = whisperJson(pythonLike);
    expect(result).toEqual({ enabled: true, disabled: false, value: null });
  });

  // 18. Python literals must not be replaced inside string values
  it('should not corrupt string values containing True/False/None', () => {
    const safe = `{"msg": "Set None to disable", "flag": False}`;
    const result = whisperJson(safe);
    expect(result).toEqual({ msg: 'Set None to disable', flag: false });
  });

});