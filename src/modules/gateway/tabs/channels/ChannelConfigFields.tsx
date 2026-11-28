import { useId, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ConfigHint, ConfigObject, ConfigSchema, ConfigValue } from './channel-api';

const record = (value: ConfigValue | undefined): ConfigObject | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
const typeOf = (value: ConfigValue | undefined) => Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value === 'number' ? 'number' : typeof value;
const nodeType = (schema: ConfigSchema) => (Array.isArray(schema.type) ? schema.type[0] : schema.type)
  ?? (schema.properties || schema.additionalProperties ? 'object' : schema.items ? 'array' : undefined);
const same = (left: ConfigValue | undefined, right: ConfigValue | undefined) => JSON.stringify(left) === JSON.stringify(right);
const passwordMarker = '__OPENCLAW_REDACTED__';
type Hints = Record<string, ConfigHint>;
const matchingHint = (hints: Hints, path: string[]) => {
  const key = path.join('.');
  if (hints[key]) return hints[key];
  let result: ConfigHint | undefined;
  let score = -1;
  for (const [pattern, hint] of Object.entries(hints)) {
    const segments = pattern.replaceAll('[]', '.*').split('.');
    if (segments.length !== path.length || !segments.every((value, index) => value === '*' || value === path[index])) continue;
    const names = segments.filter(value => value !== '*').length;
    if (names > score) { result = hint; score = names; }
  }
  return result;
};

function initial(schema: ConfigSchema): ConfigValue {
  if (schema.default !== undefined) return structuredClone(schema.default);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum?.length) return schema.enum[0] ?? null;
  if (schema.oneOf?.[0] || schema.anyOf?.[0]) return initial((schema.oneOf ?? schema.anyOf)![0]!);
  switch (nodeType(schema)) {
    case 'object': return {};
    case 'array': return [];
    case 'boolean': return false;
    case 'number':
    case 'integer': return schema.minimum ?? 0;
    case 'null': return null;
    default: return '';
  }
}

const fieldEntries = (schema: ConfigSchema, hints: Hints, path: string[]) =>
  Object.entries(schema.properties ?? {}).sort(([a], [b]) => (matchingHint(hints, [...path, a])?.order ?? 100) - (matchingHint(hints, [...path, b])?.order ?? 100));
type NodeProps = { schema: ConfigSchema; value?: ConfigValue; baseline?: ConfigValue; path: string[]; name: string;
  hints: Hints; onValue: (next: ConfigValue | undefined) => void; readOnly?: boolean; required?: boolean };

function ScalarInput({ schema, value, baseline, hint, onValue, id, readOnly }: Pick<NodeProps, 'schema' | 'value' | 'baseline' | 'onValue' | 'readOnly'> & { hint?: ConfigHint; id: string }) {
  if (schema.enum) {
    const choices = schema.enum;
    return <select id={id} value={String(choices.findIndex(entry => same(value, entry)))} disabled={readOnly}
      onChange={event => onValue(choices[Number(event.target.value)])}>
      <option value="-1">Usar valor predeterminado</option>
      {choices.map((entry, i) => <option key={i} value={i}>{String(entry)}</option>)}
    </select>;
  }
  const type = nodeType(schema);
  if (type === 'boolean') return <input id={id} type="checkbox" checked={(value ?? schema.default) === true} disabled={readOnly}
    onChange={event => onValue(event.target.checked)} />;
  if (type === 'number' || type === 'integer') {
    return <input id={id} type="number" value={typeof value === 'number' ? value : ''} disabled={readOnly}
      step={type === 'integer' ? 1 : 'any'} min={schema.minimum} max={schema.maximum}
      onChange={event => {
        const input = event.currentTarget;
        const number = input.valueAsNumber;
        const outsideRange = input.value !== '' && (schema.exclusiveMinimum !== undefined && number <= schema.exclusiveMinimum
          || schema.exclusiveMaximum !== undefined && number >= schema.exclusiveMaximum);
        input.setCustomValidity(outsideRange ? 'Elige un valor dentro del intervalo permitido.' : '');
        onValue(input.value === '' ? undefined : number);
      }} />;
  }
  if (type === 'string') {
    const secret = hint?.sensitive || baseline === passwordMarker;
    return <input id={id} type={secret ? 'password' : 'text'} autoComplete={secret ? 'new-password' : 'off'}
      placeholder={secret && baseline === passwordMarker ? 'Credencial guardada' : hint?.placeholder}
      value={typeof value === 'string' && value !== passwordMarker ? value : ''} disabled={readOnly}
      minLength={schema.minLength} maxLength={schema.maxLength} pattern={schema.pattern}
      onChange={event => onValue(secret && !event.target.value ? baseline : event.target.value)} />;
  }
  if (type === 'null') return <span id={id} className="channel-muted">Sin valor</span>;
  return <span id={id} className="channel-muted">Tipo de campo no disponible en este editor.</span>;
}

function ConfigNode(props: NodeProps) {
  const { schema, value, baseline, path, name, hints, onValue, required, readOnly } = props;
  const id = useId();
  const [newKey, setNewKey] = useState('');
  const hint = useMemo(() => matchingHint(hints, path), [hints, path]);
  const label = hint?.label ?? schema.title ?? name;
  const union = schema.oneOf ?? schema.anyOf ?? (Array.isArray(schema.type)
    ? schema.type.map(type => ({ ...schema, type })) : undefined);
  if (union?.length) {
    const index = union.findIndex(variant => variant.const !== undefined ? same(value, variant.const)
      : variant.enum ? variant.enum.some(entry => same(value, entry))
      : value === undefined || nodeType(variant) === typeOf(value) || nodeType(variant) === 'integer' && typeOf(value) === 'number');
    return <div className="channel-form-row"><label htmlFor={id}>{label}</label>
      <select id={id} value={index} disabled={readOnly} onChange={event => {
        const selected = union[Number(event.target.value)];
        if (selected) onValue(initial(selected));
      }}>
        {index < 0 && <option value={-1}>Elegir variante</option>}
        {union.map((variant, i) => <option key={i} value={i}>{variant.title ?? String(variant.const ?? nodeType(variant) ?? i + 1)}</option>)}
      </select>
      {index >= 0 && <ConfigNode {...props} schema={union[index]!} />}
    </div>;
  }
  const type = nodeType(schema);
  if (type === 'object') {
    const current = record(value) ?? {};
    const fields = fieldEntries(schema, hints, path);
    const spec = new Map(fields);
    const additional = typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined;
    const extras = Object.keys(current).filter(key => !spec.has(key));
    function update(key: string, next: ConfigValue | undefined) {
      const result = { ...current };
      if (next === undefined) delete result[key]; else result[key] = next;
      onValue(result);
    }
    return <details className="channel-config-group"><summary>{label}</summary>
      {(hint?.help || schema.description) && <p className="channel-muted">{hint?.help ?? schema.description}</p>}
      {fields.map(([key, child]) => <ConfigNode key={key} name={key} path={[...path, key]} schema={child}
        value={current[key]} baseline={record(baseline)?.[key]} hints={hints} required={schema.required?.includes(key)}
        onValue={next => update(key, next)} readOnly={readOnly} />)}
      {extras.map(key => additional ? <ConfigNode key={key} name={key} path={[...path, key]} schema={additional}
        value={current[key]} baseline={record(baseline)?.[key]} hints={hints} onValue={next => update(key, next)} readOnly={readOnly} />
        : <p className="channel-muted" key={key}>{key} · Ajuste conservado de Gateway</p>)}
      {additional && <div className="channel-actions">
        <input aria-label={`Nueva clave en ${label}`} value={newKey} disabled={readOnly} onChange={event => setNewKey(event.target.value)} />
        <button className="channel-button" type="button"
          disabled={readOnly || !/^[\w. :@+*/-]{1,100}$/u.test(newKey) || Object.hasOwn(current, newKey) || ['__proto__', 'constructor', 'prototype'].includes(newKey)}
          onClick={() => { update(newKey, initial(additional)); setNewKey(''); }}><Plus size={14} /> Añadir</button>
      </div>}
    </details>;
  }
  if (type === 'array' && schema.items) {
    const values = Array.isArray(value) ? value : [];
    const original = Array.isArray(baseline) ? baseline : [];
    const item = schema.items;
    return <fieldset className="channel-config-group"><legend>{label}</legend>
      {(hint?.help || schema.description) && <p className="channel-muted">{hint?.help ?? schema.description}</p>}
      {values.map((entry, index) => <div className="channel-array-row" key={index}>
        <ConfigNode schema={item} name={`${label} ${index + 1}`} path={[...path, String(index)]} value={entry} baseline={original[index]}
          hints={hints} required readOnly={readOnly} onValue={next => {
            if (next !== undefined) onValue(values.map((value, offset) => index === offset ? next : value));
          }} />
        <button type="button" className="channel-button icon" disabled={readOnly || values.length <= (schema.minItems ?? 0)} aria-label={`Quitar elemento ${index + 1} de ${label}`}
          onClick={() => onValue(values.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
      </div>)}
      <button type="button" className="channel-button" disabled={readOnly || values.length >= (schema.maxItems ?? Infinity)} onClick={() => onValue([...values, initial(item)])}>
        <Plus size={14} /> Añadir elemento
      </button>
    </fieldset>;
  }
  return <div className="channel-form-row">
    <div><label htmlFor={id}>{label}</label>{(hint?.help || schema.description) && <p className="channel-muted">{hint?.help ?? schema.description}</p>}</div>
    <div className="channel-actions">
      <ScalarInput schema={schema} value={value} baseline={baseline} hint={hint} onValue={onValue} id={id} readOnly={readOnly || schema.const !== undefined} />
      {!required && value !== undefined && <button type="button" className="channel-button icon"
        aria-label={`Restablecer ${label}`} disabled={readOnly} onClick={() => onValue(undefined)}><Trash2 size={14} /></button>}
    </div>
  </div>;
}

export function ChannelConfigFields({ schema, hints, path, value, baseline, onChange, readOnly, separateAccounts }: {
  schema: ConfigSchema; hints: Hints; path: string[]; value: ConfigObject; baseline: ConfigObject;
  onChange: (value: ConfigObject) => void; readOnly: boolean; separateAccounts: boolean;
}) {
  const fields = fieldEntries(schema, hints, path).filter(([key]) => !separateAccounts || key !== 'accounts');
  const advanced = fields.filter(([key]) => matchingHint(hints, [...path, key])?.advanced);
  function render([name, node]: [string, ConfigSchema]) {
    return <ConfigNode key={name} schema={node} name={name} path={[...path, name]} hints={hints}
      value={value[name]} baseline={baseline[name]} readOnly={readOnly} required={schema.required?.includes(name)}
      onValue={next => {
        const update = { ...value };
        if (next === undefined) delete update[name]; else update[name] = next;
        onChange(update);
      }} />;
  }
  return <div className="channel-config-fields">
    {fields.filter(([key]) => !matchingHint(hints, [...path, key])?.advanced).map(render)}
    {!!advanced.length && <details className="channel-config-group"><summary>Ajustes avanzados</summary>{advanced.map(render)}</details>}
    {fields.length === 0 && <p className="channel-muted">El plugin no ofrece campos de configuración para esta cuenta.</p>}
  </div>;
}
