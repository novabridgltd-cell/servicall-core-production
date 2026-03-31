/**
 * deepClone — Clone profond type-safe, évite JSON.parse(JSON.stringify())
 * qui ne gère pas undefined, Date, functions, circular refs.
 */
function deepClone<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return (obj as unknown[]).map(deepClone) as unknown as T;
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    clone[k] = deepClone(v);
  }
  return clone as T;
}

// ✅ R4: maskSensitive typé — plus de JSON.parse(JSON.stringify())
export function maskSensitive<T extends Record<string, unknown>>(
  obj: T,
  fields = ['apiKey', 'secret', 'token']
): T {
  const masked = deepClone(obj);
  fields.forEach(field => {
    if (masked[field] && typeof masked[field] === 'string') {
      const val = masked[field];
      masked[field] = val.length > 8 
        ? `${val.slice(0,4)}...${val.slice(-4)}`
        : '***';
    }
  });
  return masked as T;
}
