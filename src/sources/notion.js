/**
 * Notion Data Source — TMS Vault Resource Library
 *
 * Database schema (live, verified):
 *   Program Name          (title)
 *   Category              (select)     — grants, loans, health insurance, health shares, government contracts, buying groups, cost reduction
 *   Plain English Summary (rich_text)  — human-readable description
 *   Who It Is For         (rich_text)  — eligibility
 *   Funding Amount or Savings Value (rich_text)
 *   How To Apply          (url)        — direct link
 *   State                 (select)     — Florida / national / etc.
 *   Status                (status)     — Active / Inactive / etc.
 *   Deadline              (date)
 *   Faith Requirement     (select)     — for health share programs
 *   Notes for Owner       (rich_text)  — internal notes
 *   Last Verified Date    (date)
 */

const { Client } = require('@notionhq/client');

const notion = new Client({ auth: process.env.NOTION_API_KEY });
const DATABASE_ID = process.env.NOTION_DATABASE_ID;

/**
 * Convert a Notion page into a clean, structured resource object.
 */
function formatPage(page) {
  const p = page.properties;

  const get = (propName, type) => {
    const prop = p[propName];
    if (!prop) return null;
    switch (type) {
      case 'title':     return prop.title?.map(t => t.plain_text).join('') || null;
      case 'rich_text': return prop.rich_text?.map(t => t.plain_text).join('') || null;
      case 'select':    return prop.select?.name || null;
      case 'url':       return prop.url || null;
      case 'date':      return prop.date?.start || null;
      case 'status':    return prop.status?.name || null;
      default:          return null;
    }
  };

  return {
    id:             page.id,
    notionUrl:      page.url,
    name:           get('Program Name',                   'title'),
    category:       get('Category',                       'select'),
    summary:        get('Plain English Summary',          'rich_text'),
    eligibility:    get('Who It Is For',                  'rich_text'),
    amount:         get('Funding Amount or Savings Value','rich_text'),
    applyUrl:       get('How To Apply',                   'url'),
    state:          get('State',                          'select'),
    status:         get('Status',                         'status'),
    deadline:       get('Deadline',                       'date'),
    faithRequired:  get('Faith Requirement',              'select'),
    ownerNotes:     get('Notes for Owner',                'rich_text'),
    lastVerified:   get('Last Verified Date',             'date'),
  };
}

/**
 * Build OR filter conditions for a search string.
 * Splits multi-word terms so each meaningful keyword gets its own condition,
 * since Notion's `contains` is an exact substring match.
 */
function textFilterConditions(searchTerms) {
  // Split into individual keywords; keep phrases of 4+ chars, drop stop words
  const stopWords = new Set(['small', 'business', 'florida', 'the', 'for', 'and', 'how', 'what', 'are', 'can']);
  const keywords = [...new Set(
    searchTerms
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(w => w.length >= 4 && !stopWords.has(w))
  )].slice(0, 5); // cap at 5 keywords to avoid huge filter payloads

  // Fall back to full phrase if no keywords extracted
  const terms = keywords.length > 0 ? keywords : [searchTerms];

  const conditions = [];
  for (const term of terms) {
    conditions.push(
      { property: 'Program Name',                    title:     { contains: term } },
      { property: 'Plain English Summary',           rich_text: { contains: term } },
    );
  }
  return conditions;
}

/**
 * Map a category string to a Notion select filter.
 * Handles common aliases (e.g. "health insurance" → exact Notion value).
 */
function buildCategoryFilter(category) {
  if (!category || category === 'all') return null;

  // Normalize to lowercase for matching
  const cat = category.toLowerCase();

  // Map common aliases → exact Notion select values
  const categoryMap = {
    // Grants / funding
    'grant':                    'Grant',
    'grants':                   'Grant',
    // Loans
    'loan':                     'Loan',
    'loans':                    'Loan',
    'federal loans':            'Federal Loans',
    'federal loan':             'Federal Loans',
    // Health
    'health insurance':         'Health Insurance',
    'health share':             'Health Share',
    'health shares':            'Health Share',
    'healthshare':              'Health Share',
    'telehealth':               'Telehealth',
    'association health plan':  'Association Health Plan',
    // Discounts / buying / cost reduction
    'buying groups':            'Buying Groups and Discounts',
    'buying group':             'Buying Groups and Discounts',
    'discount':                 'Discount Program',
    'discount program':         'Discount Program',
    'cost reduction':           'Discount Program',
    'cost-reduction':           'Discount Program',
    // Government contracts
    'government contracts':     'Government Contracts',
    'government contract':      'Government Contracts',
    'contracting':              'Government Contracts',
    // Tax
    'tax credit':               'Tax Credit',
    'tax':                      'Tax Credit',
    // Florida programs
    'florida':                  'Florida State Programs',
    'state programs':           'Florida State Programs',
    'local programs':           'Local Programs',
    // Other
    'training':                 'Training',
    'training and education':   'Training and Education',
    'technical assistance':     'Technical Assistance',
    'subsidy':                  'Subsidy',
    'rebate':                   'Rebate',
    'financial tools':          'Financial Tools',
    'minority':                 'Minority Veteran Women Programs',
    'veteran':                  'Minority Veteran Women Programs',
    'women':                    'Minority Veteran Women Programs',
    'disaster':                 'Disaster and Recovery',
    'recovery':                 'Disaster and Recovery',
    'legal':                    'Legal Resources',
    'hr':                       'HR Resources',
  };

  const notionValue = categoryMap[cat];
  if (!notionValue) return null;

  return { property: 'Category', select: { equals: notionValue } };
}

/**
 * Search the TMS Vault Notion database.
 *
 * Strategy:
 *   1. Run a filtered query using text fields + optional category
 *   2. If results < 3, fall back to client-side relevance scoring over all entries
 *
 * @param {string} searchTerms - Keywords to search for
 * @param {string} category - Category filter ('all' or specific category)
 * @param {number} limit - Max results (3–10)
 */
async function search(searchTerms, category = 'all', limit = 8) {
  const categoryFilter = buildCategoryFilter(category);
  const textConditions = textFilterConditions(searchTerms);

  // Flatten everything into a single top-level AND to stay within Notion's 2-level nesting limit:
  //   AND(
  //     status ∈ {Active, Needs Review},    ← top-level status filter
  //     [categoryFilter if present],         ← top-level category filter
  //     OR(title contains, summary contains, eligibility contains, ...)  ← one level deep
  //   )
  const andConditions = [
    // Status filter — one condition per status value (avoids extra nesting)
    {
      or: [
        { property: 'Status', status: { equals: 'Active' } },
        { property: 'Status', status: { equals: 'Needs Review' } },
      ]
    },
  ];

  if (categoryFilter) {
    andConditions.push(categoryFilter);
  }

  // Text search: OR across fields (1 level deep inside the top-level AND)
  if (textConditions.length === 1) {
    andConditions.push(textConditions[0]);
  } else {
    andConditions.push({ or: textConditions });
  }

  let filter = andConditions.length === 1 ? andConditions[0] : { and: andConditions };

  let results = [];

  try {
    const response = await notion.databases.query({
      database_id: DATABASE_ID,
      filter,
      page_size: Math.min(limit, 10),
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }]
    });
    results = response.results.map(formatPage);
  } catch (err) {
    console.warn('[Notion] Filtered query failed, falling back to text-only search:', err.message);
    try {
      // Strip status filter — just category + text
      const fallbackConditions = [];
      if (categoryFilter) fallbackConditions.push(categoryFilter);
      const textConds = textFilterConditions(searchTerms);
      fallbackConditions.push(textConds.length === 1 ? textConds[0] : { or: textConds });

      const fallbackFilter = fallbackConditions.length === 1
        ? fallbackConditions[0]
        : { and: fallbackConditions };

      const response = await notion.databases.query({
        database_id: DATABASE_ID,
        filter: fallbackFilter,
        page_size: Math.min(limit, 10),
      });
      results = response.results.map(formatPage);
    } catch (err2) {
      console.error('[Notion] Both queries failed:', err2.message);
      throw err2;
    }
  }

  // Fallback: client-side relevance scoring over entire database
  if (results.length < 3) {
    console.log(`[Notion] Only ${results.length} filtered results, running broad search`);
    try {
      const broadResponse = await notion.databases.query({
        database_id: DATABASE_ID,
        page_size: 100,
      });

      const terms = searchTerms.toLowerCase().split(/\s+/).filter(t => t.length > 2);

      const scored = broadResponse.results
        .map(page => {
          const r = formatPage(page);
          const text = [r.name, r.summary, r.eligibility, r.category, r.amount, r.ownerNotes]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          const score = terms.reduce((s, term) => s + (text.includes(term) ? 1 : 0), 0);
          return { r, score };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ r }) => r);

      // Merge, dedup by id
      const seen = new Set(results.map(r => r.id));
      for (const r of scored) {
        if (!seen.has(r.id)) {
          results.push(r);
          seen.add(r.id);
          if (results.length >= limit) break;
        }
      }
    } catch (broadErr) {
      console.warn('[Notion] Broad fallback failed:', broadErr.message);
    }
  }

  return results.slice(0, limit);
}

/**
 * Verify Notion connection and database accessibility.
 */
async function healthCheck() {
  try {
    const db = await notion.databases.retrieve({ database_id: DATABASE_ID });
    const sample = await notion.databases.query({ database_id: DATABASE_ID, page_size: 1 });
    return {
      ok: true,
      databaseName: db.title?.[0]?.plain_text || 'TMS Vault',
      hasEntries: sample.results.length > 0,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  search,
  healthCheck,
  SOURCE_ID:          'notion_tms_vault',
  SOURCE_NAME:        'TMS Vault (Notion)',
  SOURCE_DESCRIPTION: '106 Florida small business resources: grants, loans, health insurance, health shares, government contracts, buying groups, and cost reduction programs',
};
