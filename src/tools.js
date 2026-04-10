/**
 * Claude Tool Definitions
 *
 * These tools are passed to the Claude API for function calling.
 * Claude uses these to decide when and how to query the TMS Vault database.
 *
 * To add tools for new data sources (Grants.gov, SAM.gov, etc.),
 * add new tool objects to the TOOLS array below.
 */

const TOOLS = [
  {
    name: 'search_tms_vault',
    description: `Search the TMS Vault — a curated database of 106 Florida small business resources.

Categories available:
- Grant, Tax Credit, Loan, Federal Loans, Subsidy, Rebate
- Discount Program, Buying Groups and Discounts, Financial Tools
- Health Insurance, Health Share, Telehealth, Association Health Plan
- Government Contracts
- Florida State Programs, Local Programs
- Minority Veteran Women Programs
- Training, Training and Education, Technical Assistance
- Disaster and Recovery, Legal Resources, HR Resources

ALWAYS call this tool before answering any resource question.
Use precise search terms. Returns up to 10 resources with summaries, eligibility, funding amounts, and direct apply links.`,
    input_schema: {
      type: 'object',
      properties: {
        search_terms: {
          type: 'string',
          description: 'Key terms extracted from the user question. Be specific — e.g. "SBA microloan startup", "SBIR R&D grant", "health share no faith requirement", "SAM.gov government contract Florida".'
        },
        category_filter: {
          type: 'string',
          enum: [
            'all',
            'grant',
            'grants',
            'loan',
            'loans',
            'federal loans',
            'tax credit',
            'subsidy',
            'rebate',
            'discount program',
            'buying groups',
            'financial tools',
            'health insurance',
            'health share',
            'telehealth',
            'association health plan',
            'government contracts',
            'florida state programs',
            'local programs',
            'minority veteran women programs',
            'training',
            'training and education',
            'technical assistance',
            'disaster and recovery',
            'legal',
            'hr'
          ],
          description: 'Filter results by resource category. Use "all" when the query spans multiple categories or is unclear.'
        },
        max_results: {
          type: 'integer',
          description: 'Number of results to return. Use 5 for specific queries, 10 for broad "show me everything about X" queries.',
          minimum: 3,
          maximum: 10
        }
      },
      required: ['search_terms']
    }
  }

  // --- Future tools can be added here ---
  // {
  //   name: 'search_grants_gov',
  //   description: 'Search Grants.gov for federal grant opportunities...',
  //   input_schema: { ... }
  // },
  // {
  //   name: 'search_sam_gov',
  //   description: 'Search SAM.gov for federal contract opportunities...',
  //   input_schema: { ... }
  // }
];

module.exports = { TOOLS };
