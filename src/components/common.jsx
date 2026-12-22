import React from 'react';
import { Banner, Pill, Table } from '@geotab/zenith';
import { DEVICE_STATUS, describeFields } from '../domain/fields.js';

export function Section({ title, description, actions, children, id }) {
  return <section className="hikv-section" aria-labelledby={id ? `${id}-title` : undefined}>
    {(title || actions) && <div className="hikv-section__head">
      <div>
        {title && <h2 id={id ? `${id}-title` : undefined} className="hikv-section__title">{title}</h2>}
        {description && <p className="hikv-section__description">{description}</p>}
      </div>
      {actions && <div className="hikv-section__actions">{actions}</div>}
    </div>}
    {children}
  </section>;
}

export function StatusPill({ status }) {
  const meta = DEVICE_STATUS[status] || { label: 'Sem status', tone: 'default' };
  return <Pill type={meta.tone}>{meta.label}</Pill>;
}

export function ErrorBanner({ error, onRetry, title = 'Falha ao carregar' }) {
  if (!error) return null;
  return <Banner type="error" header={title} action={onRetry ? { text: 'Tentar novamente', onClick: onRetry } : undefined}>
    {error.message || String(error)}
  </Banner>;
}

/** Tabela com colunas declaradas como [id, título, render(entidade)]. */
export function DataTable({ rows, columns, empty = 'Nenhum registro encontrado.', isLoading = false, ...props }) {
  return <Table
    {...props}
    isLoading={isLoading}
    entities={rows}
    columns={columns.map(([id, title, render]) => ({ id, title, meta: { multilineHeader: true }, columnComponent: { render } }))}
  >
    {!isLoading && rows.length === 0 && <Table.Empty description={empty} />}
  </Table>;
}

/** Lista definição/valor com todos os campos de um registro (inclusive desconhecidos). */
export function FieldList({ record, exclude = [], columns = 2 }) {
  const fields = describeFields(record).filter(([, , key]) => !exclude.includes(key));
  if (fields.length === 0) return <p className="hikv-muted">Sem dados.</p>;
  return <dl className="hikv-fields" style={{ '--hikv-field-columns': columns }}>
    {fields.map(([label, value, key]) => <div key={key} className="hikv-fields__item">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>)}
  </dl>;
}
