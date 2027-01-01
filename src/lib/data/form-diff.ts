/**
 * What a person changed on a record form. The form holds every field, so sending all of them would put
 * back old values over changes someone else saved in the meantime. Client-safe.
 */

/** Values of each field on the form: `f:<name>` entries; an unticked checkbox (`cb:<name>`) is empty. */
export function formFields(fd: FormData): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith('cb:')) out[k.slice(3)] ??= [];
    else if (k.startsWith('f:')) (out[k.slice(2)] ??= []).push(String(v).replace(/\r\n/g, '\n'));
  }
  return out;
}

/**
 * The values the form opened with, from the page itself rather than what is typed now: someone may have
 * started typing before this script ran.
 */
export function openedFields(form: HTMLFormElement): Record<string, string[]> {
  const fd = new FormData();
  for (const el of form.elements) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) || el.disabled || !/^(f|cb):/.test(el.name)) continue;
    if (el instanceof HTMLSelectElement) fd.append(el.name, ([...el.options].find((o) => o.defaultSelected) ?? el.options[0])?.value ?? '');
    else if (el instanceof HTMLInputElement && el.type === 'checkbox') {
      if (el.defaultChecked) fd.append(el.name, el.value);
    } else fd.append(el.name, el.defaultValue);
  }
  return formFields(fd);
}

/** Takes the unchanged fields out of the form data, and adds what each changed one was before (`was:<name>`). */
export function keepChanges(fd: FormData, was: Record<string, string[]>): FormData {
  for (const [name, now] of Object.entries(formFields(fd))) {
    const old = was[name];
    if (old && old.length === now.length && old.every((v, i) => v === now[i])) {
      for (const k of ['f:', 'cb:', 'multi:']) fd.delete(k + name);
    } else if (old) fd.append(`was:${name}`, JSON.stringify(old));
  }
  return fd;
}
