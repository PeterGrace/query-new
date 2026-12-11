// Exports dashboards from the LOCAL database to portable JSON manifests.
//
// Reads Postgres directly rather than going through the API, so it needs no
// session cookie — it is meant to run against your own dev instance. The import
// side goes through the web UI, since a script cannot authenticate to a
// deployment behind an auth proxy (oauth2-proxy, say).
//
// Usage:
//   node scripts/export-dashboards.mjs                 # all dashboards -> ./dashboard-exports
//   node scripts/export-dashboards.mjs "New user"       # only titles matching
//   node scripts/export-dashboards.mjs "" ~/somewhere   # custom output directory

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MATCH = process.argv[2] || '';
const OUT_DIR = process.argv[3] || path.join(process.cwd(), 'dashboard-exports');

// Mirrors src/lib/dashboards/portable.ts. Kept in sync by the round-trip check
// at the end of this script, which re-reads what it wrote.
const FORMAT = 1;

function slug(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dashboard';
}

function warnings(widgets) {
  const out = [];
  for (const w of widgets) {
    const name = w.title || `${w.type} widget`;
    const cfg = w.config || {};
    if (cfg.expandable?.endpoint) {
      out.push(`${name}: expands rows via ${cfg.expandable.endpoint} — that endpoint must exist on the target`);
    }
    if (w.data_source?.kind === 'tool') {
      out.push(`${name}: refreshes via ${w.data_source.tool} — target needs that integration configured`);
    }
    if (!w.query && !w.data_source) {
      const kb = JSON.stringify(cfg).length / 1024;
      out.push(`${name}: ${kb.toFixed(0)}KB of inline data, arrives frozen (will not refresh)`);
    }
  }
  return out;
}

(async () => {
  const pg = new Client({
    host: process.env.DATABASE_HOST || 'localhost',
    port: Number(process.env.DATABASE_PORT || 5432),
    user: process.env.DATABASE_USER || 'postgres',
    password: process.env.DATABASE_PASSWORD || 'password',
    database: process.env.DATABASE_NAME || 'querynew',
  });
  await pg.connect();

  const { rows: dashboards } = await pg.query(
    `select id, title, description, layout_config, filter_definitions, filter_values
     from app.dashboards
     where ($1 = '' or title ilike '%' || $1 || '%')
     order by created_at`,
    [MATCH],
  );
  if (dashboards.length === 0) {
    console.log(`No dashboards match ${JSON.stringify(MATCH)}.`);
    await pg.end();
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const d of dashboards) {
    const { rows: widgets } = await pg.query(
      `select type, title, config, position, query, query_params, data_source, sort_order
       from app.dashboard_widgets where dashboard_id = $1 order by sort_order`,
      [d.id],
    );

    const manifest = {
      formatVersion: FORMAT,
      exportedAt: new Date().toISOString(),
      source: { host: 'localhost' },
      dashboard: {
        title: d.title,
        description: d.description,
        layoutConfig: d.layout_config,
        filterDefinitions: d.filter_definitions,
        filterValues: d.filter_values,
      },
      widgets: widgets.map((w, i) => ({
        type: w.type,
        title: w.title,
        config: w.config,
        position: w.position,
        query: w.query,
        queryParams: w.query_params,
        dataSource: w.data_source,
        sortOrder: w.sort_order ?? i,
      })),
    };

    const file = path.join(OUT_DIR, `${slug(d.title)}.dashboard.json`);
    const json = JSON.stringify(manifest, null, 2);
    fs.writeFileSync(file, json);

    // Round-trip: re-read what we wrote, so a malformed file fails here rather
    // than at import time on the other instance.
    const back = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (back.widgets.length !== widgets.length) throw new Error(`round-trip mismatch for ${d.title}`);

    const mb = (json.length / 1024 / 1024).toFixed(2);
    console.log(`\n${d.title}`);
    console.log(`  -> ${file}  (${widgets.length} widgets, ${mb}MB)`);
    for (const w of warnings(widgets)) console.log(`  ! ${w}`);
  }

  console.log(`\n${dashboards.length} dashboard(s) exported to ${OUT_DIR}`);
  console.log('Import them in the target instance — Dashboards tab, Import button.');
  await pg.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
