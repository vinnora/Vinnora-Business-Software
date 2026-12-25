/** Record page widgets: defaults, labels and clean-up. Client-safe. */
import type { LayoutDefinition, LayoutWidget } from '@/lib/db/schema';

/** The page as it was before widgets could be arranged: stage path and app panels on top, activity on the side. */
export const DEFAULT_WIDGETS: LayoutWidget[] = [
  { id: 'w-path', type: 'path', column: 'top' },
  { id: 'w-apps', type: 'appPanels', column: 'top' },
  { id: 'w-activity', type: 'activity', column: 'side' },
];

/** Objects whose record page can show the route map. */
export const ROUTE_MAP_OBJECTS = ['FleetRoute'];

/** Built-in widgets an object's page offers besides the general ones. */
export const objectWidgets = (objectApi?: string): LayoutWidget['type'][] => (objectApi && ROUTE_MAP_OBJECTS.includes(objectApi) ? ['routeMap'] : []);

/** The defaults, with the route map on the side above Activity for routes. */
export function defaultWidgets(objectApi?: string): LayoutWidget[] {
  if (!objectWidgets(objectApi).includes('routeMap')) return DEFAULT_WIDGETS;
  const at = DEFAULT_WIDGETS.findIndex((w) => w.type === 'activity');
  return [...DEFAULT_WIDGETS.slice(0, at), { id: 'w-route', type: 'routeMap', column: 'side' }, ...DEFAULT_WIDGETS.slice(at)];
}

export const widgetsOf = (layout: Pick<LayoutDefinition, 'widgets'>, objectApi?: string): LayoutWidget[] => layout.widgets ?? defaultWidgets(objectApi);

export const WIDGET_INFO: Record<LayoutWidget['type'], { label: string; hint: string; once: boolean }> = {
  path: { label: 'Stage path', hint: 'The steps of the status or stage field, clickable to move on.', once: true },
  appPanels: { label: 'App panels', hint: 'Built-in panels of the apps for this object (stock, lines, payments…).', once: true },
  activity: { label: 'Activity', hint: 'Follow-ups, comments, files and field history.', once: true },
  routeMap: { label: 'Route map', hint: 'The start, the stops in between and the end, drawn like a map.', once: true },
  relatedRecord: { label: 'Linked record', hint: 'A card of the record a Link field points to, with the fields you pick.', once: false },
  text: { label: 'Text note', hint: 'Fixed text such as instructions or a checklist.', once: false },
};

/** Keeps valid widgets only: known types, each built-in once, one card per Link field, sane columns and sizes. */
export function cleanWidgets(list: unknown, linkFields: Map<string, string[]>, objectApi?: string): LayoutWidget[] {
  if (!Array.isArray(list)) return defaultWidgets(objectApi);
  const out: LayoutWidget[] = [];
  const seen = new Set<string>();
  const str = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
  for (const raw of list.slice(0, 20) as Record<string, unknown>[]) {
    const id = str(raw?.id, 40) || `w${out.length}`;
    const side = raw?.column === 'main' ? 'main' : 'side';
    switch (raw?.type) {
      case 'path':
      case 'appPanels':
        if (seen.has(raw.type)) continue;
        seen.add(raw.type);
        out.push({ id, type: raw.type, column: 'top' });
        break;
      case 'activity':
        if (seen.has('activity')) continue;
        seen.add('activity');
        out.push({ id, type: 'activity', column: side });
        break;
      case 'routeMap':
        if (seen.has('routeMap') || !objectWidgets(objectApi).includes('routeMap')) continue;
        seen.add('routeMap');
        out.push({ id, type: 'routeMap', column: side });
        break;
      case 'relatedRecord': {
        const field = str(raw.field, 60);
        const allowed = linkFields.get(field);
        if (!allowed || seen.has(`rel:${field}`)) continue;
        seen.add(`rel:${field}`);
        const fields = (Array.isArray(raw.fields) ? raw.fields : []).map((f) => str(f, 60)).filter((f, i, a) => allowed.includes(f) && a.indexOf(f) === i).slice(0, 8);
        out.push({ id, type: 'relatedRecord', column: side, field, fields, title: str(raw.title, 80) || undefined });
        break;
      }
      case 'text': {
        const body = str(raw.body, 2000);
        if (!body) continue;
        out.push({ id, type: 'text', column: side, title: str(raw.title, 80), body });
        break;
      }
    }
  }
  return out;
}
