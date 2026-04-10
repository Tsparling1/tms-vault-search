/**
 * Source Registry
 *
 * Modular data source system. Each source exports:
 *   - search(terms, category, limit) → Array of resource objects
 *   - healthCheck() → { ok, ... }
 *   - SOURCE_ID, SOURCE_NAME, SOURCE_DESCRIPTION
 *
 * To add a new source (e.g. Grants.gov, SAM.gov):
 *   1. Create src/sources/grants-gov.js following the same interface
 *   2. Import and add it to the SOURCES array below
 *   3. The tool definitions in src/tools.js will pick it up automatically
 *      if you extend the source_ids enum there.
 *
 * Example future sources:
 *   const grantsGov = require('./grants-gov');   // Grants.gov API
 *   const samGov = require('./sam-gov');          // SAM.gov contracts/opportunities
 *   const sba = require('./sba');                 // SBA loan programs
 */

const notionSource = require('./notion');

const SOURCES = [notionSource];

const SOURCE_MAP = Object.fromEntries(SOURCES.map(s => [s.SOURCE_ID, s]));

/**
 * Search across one or all registered sources.
 * @param {string} terms - Search keywords
 * @param {string} category - Category filter
 * @param {number} limit - Max results per source
 * @param {string[]} sourceIds - Which sources to query (default: all)
 */
async function searchSources(terms, category = 'all', limit = 8, sourceIds = null) {
  const targets = sourceIds
    ? sourceIds.map(id => SOURCE_MAP[id]).filter(Boolean)
    : SOURCES;

  const results = await Promise.allSettled(
    targets.map(source => source.search(terms, category, limit))
  );

  const merged = [];
  for (const result of results) {
    if (result.status === 'fulfilled') {
      merged.push(...result.value);
    }
  }

  return merged;
}

/**
 * Run health checks across all registered sources.
 */
async function healthCheckAll() {
  const checks = await Promise.allSettled(
    SOURCES.map(async source => ({
      id: source.SOURCE_ID,
      name: source.SOURCE_NAME,
      ...(await source.healthCheck())
    }))
  );

  return checks.map(r =>
    r.status === 'fulfilled' ? r.value : { id: 'unknown', ok: false, error: r.reason?.message }
  );
}

module.exports = { searchSources, healthCheckAll, SOURCES, SOURCE_MAP };
