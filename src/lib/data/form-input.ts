/**
 * What a record form posts, as values to save. The form posts every field as `f:<apiName>`;
 * multi-select values repeat, and an unticked checkbox is only there as `cb:<apiName>`.
 */
export function formInput(form: FormData): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const key of new Set([...form.keys()])) {
    if (!key.startsWith('f:')) continue;
    const name = key.slice(2);
    const all = form.getAll(key).map(String);
    input[name] = form.get(`multi:${name}`) ? all.filter(Boolean) : all[all.length - 1];
  }
  const rt = String(form.get('recordTypeId') || '');
  if (rt) input.recordTypeId = rt;
  for (const key of form.keys()) if (key.startsWith('cb:')) input[key.slice(3)] = form.has(`f:${key.slice(3)}`);
  return input;
}
