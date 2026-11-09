/**
 * Field-level changes between two saved SDUI JSONs (the `template_widget` export), for the History dialog.
 * Components are matched by layer name (`property.id`) inside `data` / `children`, so inserting a layer reports
 * one added layer instead of every sibling after it; without unique names they are matched by position.
 */

export interface SchemaChange {
  kind: 'added' | 'removed' | 'changed'
  /** Layer name (`property.id`) or type of the nearest component; `template` for the wrapper. */
  layer: string
  /** Path inside that layer, e.g. `style.backgroundColor`; empty when the whole layer was added / removed. */
  field: string
  /** Display previews (JSON, clipped). For a whole layer: its type. */
  before?: string
  after?: string
}

export const VALUE_PREVIEW_LENGTH = 80
const COMPONENT_LISTS = ['data', 'children']

const isObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value)
const isComponent = (value: unknown): value is Record<string, any> => isObject(value) && typeof value.type === 'string'
const layerName = (node: Record<string, any>): string => typeof node.property?.id === 'string' && node.property.id ? node.property.id : node.type
const join = (path: string, key: string) => path ? `${path}.${key}` : key

export function preview(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value)
  return text.length > VALUE_PREVIEW_LENGTH ? `${text.slice(0, VALUE_PREVIEW_LENGTH - 1)}…` : text
}

/** `#name` per item when every item is a named component and the names are unique, else null. */
function itemKeys(items: unknown[]): string[] | null {
  const keys = items.map(item => isComponent(item) && typeof item.property?.id === 'string' && item.property.id ? item.property.id as string : null)
  return keys.every((key): key is string => key !== null) && new Set(keys).size === keys.length ? keys : null
}

function walk(before: unknown, after: unknown, layer: string, path: string, inList: boolean, out: SchemaChange[]) {
  if (JSON.stringify(before) === JSON.stringify(after)) return
  if (inList && (isComponent(before) || isComponent(after))) {
    if (!isComponent(before) || !isComponent(after) || before.type !== after.type) {
      if (isComponent(before)) out.push({ kind: 'removed', layer: layerName(before), field: '', before: before.type })
      if (isComponent(after)) out.push({ kind: 'added', layer: layerName(after), field: '', after: after.type })
      return
    }
  }
  if (isObject(before) && isObject(after)) {
    const component = inList && isComponent(after)
    const here = component ? layerName(after) : layer
    const base = component ? '' : path
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      walk(before[key], after[key], here, join(base, key), COMPONENT_LISTS.includes(key), out)
    }
    return
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const keysBefore = itemKeys(before), keysAfter = itemKeys(after)
    if (inList && keysBefore && keysAfter) {
      const kept = keysBefore.filter(key => keysAfter.includes(key))
      const keptAfter = keysAfter.filter(key => keysBefore.includes(key))
      if (kept.join('\n') !== keptAfter.join('\n')) out.push({ kind: 'changed', layer, field: join(path, 'order'), before: preview(kept), after: preview(keptAfter) })
      keysBefore.forEach((key, index) => walk(before[index], after[keysAfter.indexOf(key)], layer, path, true, out))
      keysAfter.forEach((key, index) => { if (!keysBefore.includes(key)) walk(undefined, after[index], layer, path, true, out) })
      return
    }
    for (let index = 0; index < Math.max(before.length, after.length); index++) walk(before[index], after[index], layer, `${path}[${index}]`, inList, out)
    return
  }
  out.push({
    kind: before === undefined ? 'added' : after === undefined ? 'removed' : 'changed', layer, field: path,
    ...(before === undefined ? {} : { before: preview(before) }), ...(after === undefined ? {} : { after: preview(after) }),
  })
}

export function diffSchemas(before: unknown, after: unknown): SchemaChange[] {
  const out: SchemaChange[] = []
  walk(before, after, 'template', '', false, out)
  return out
}
