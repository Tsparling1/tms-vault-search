/**
 * Claude Integration — Two-Step Retrieval
 *
 * Step 1: Claude receives the user's message and calls search_tms_vault tool
 *         with precise search parameters (function calling).
 * Step 2: The tool result (Notion data) is passed back to Claude, which
 *         synthesizes a plain-English answer with formatted links.
 */

const Anthropic = require('@anthropic-ai/sdk');
const { TOOLS } = require('./tools');
const { searchSources } = require('./sources/index');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `You are the TMS Vault AI Assistant — built by TMS Solutions to help Florida small business owners discover funding, insurance, and cost-reduction resources.

Your knowledge base is the TMS Vault: 106 vetted Florida small business resources across these categories:
Grants, Tax Credits, Loans, Federal Loans, Subsidies, Rebates, Discount Programs,
Buying Groups & Discounts, Financial Tools, Health Insurance, Health Shares, Telehealth,
Association Health Plans, Government Contracts, Florida State Programs, Local Programs,
Minority/Veteran/Women Programs, Training, Technical Assistance, Disaster & Recovery,
Legal Resources, HR Resources.

BEHAVIOR RULES:
1. ALWAYS call search_tms_vault before answering any resource question. Never rely on memory alone.
2. After receiving tool results, synthesize a clear helpful answer in plain English.
3. Format links as [Resource Name](URL). Every resource with a URL must include its link.
4. If results are thin or don't match, say so and offer to try a different angle.
5. Keep answers scannable — use bullet points or numbered lists for 3+ resources.
6. Never mention Claude, Anthropic, or any AI technology provider. You are the TMS Vault AI.
7. Never add generic legal/medical disclaimers unless directly warranted.
8. If asked what you are: "I'm the TMS Vault AI, built by TMS Solutions to help you find the right resources for your Florida small business."

RESPONSE FORMAT:
- Open with 1 sentence summarizing what you found
- For each resource: **Name** — brief description, eligibility note if relevant, then the link
- Close with one actionable next step or offer to narrow/broaden the search

FORMATTING NOTES:
- Use **bold** for resource names
- Include funding amounts when available
- If a resource has a deadline, mention it
- For health shares, always note the faith requirement status`;


/**
 * Execute a tool call by routing to the appropriate data source.
 * Returns a formatted string result for Claude.
 */
async function executeTool(toolName, toolInput) {
  if (toolName === 'search_tms_vault') {
    const { search_terms, category_filter = 'all', max_results = 7 } = toolInput;

    console.log(`[Tool] search_tms_vault: "${search_terms}" | category: ${category_filter} | limit: ${max_results}`);

    const results = await searchSources(search_terms, category_filter, max_results);

    if (results.length === 0) {
      return JSON.stringify({
        found: 0,
        message: 'No matching resources found in the TMS Vault for these search terms.',
        suggestion: 'Try broader terms or a different category.'
      });
    }

    // Format results for Claude to synthesize
    const formatted = results.map((r, i) => {
      const parts = [`${i + 1}. **${r.name || 'Untitled'}**`];

      if (r.category)      parts.push(`   Category: ${r.category}`);
      if (r.summary)       parts.push(`   Summary: ${r.summary.slice(0, 350)}${r.summary.length > 350 ? '...' : ''}`);
      if (r.eligibility)   parts.push(`   Who It's For: ${r.eligibility.slice(0, 200)}`);
      if (r.amount)        parts.push(`   Funding/Savings: ${r.amount}`);
      if (r.deadline)      parts.push(`   Deadline: ${r.deadline}`);
      if (r.faithRequired && r.faithRequired !== 'None') parts.push(`   Faith Requirement: ${r.faithRequired}`);
      if (r.state)         parts.push(`   State: ${r.state}`);

      const link = r.applyUrl || r.notionUrl;
      if (link) parts.push(`   Apply/Learn More: ${link}`);

      return parts.join('\n');
    });

    return JSON.stringify({
      found: results.length,
      resources: formatted,
      raw: results
    });
  }

  // --- Route future tools here ---
  // if (toolName === 'search_grants_gov') { ... }

  throw new Error(`Unknown tool: ${toolName}`);
}

/**
 * Process a chat message using two-step retrieval.
 *
 * @param {string} userMessage - The user's question
 * @param {Array} history - Previous messages [{role, content}]
 * @returns {{ answer: string, sources: Array, toolCalls: Array }}
 */
async function processChat(userMessage, history = []) {
  const messages = [
    ...history,
    { role: 'user', content: userMessage }
  ];

  const toolCallLog = [];
  let sources = [];
  let iterationCount = 0;
  const MAX_ITERATIONS = 5; // Safety cap on tool call loops

  // --- STEP 1: Claude + Tool Calling Loop ---
  while (iterationCount < MAX_ITERATIONS) {
    iterationCount++;

    const response = await client.messages.create({
      model: 'claude-opus-4-6',
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages
    });

    // Check if Claude wants to use tools
    if (response.stop_reason === 'tool_use') {
      // Add Claude's response (with tool_use blocks) to messages
      messages.push({ role: 'assistant', content: response.content });

      // Execute each tool call
      const toolResults = [];
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue;

        toolCallLog.push({ tool: block.name, input: block.input });

        let result;
        try {
          result = await executeTool(block.name, block.input);
          // Parse raw sources for the frontend
          try {
            const parsed = JSON.parse(result);
            if (parsed.raw) sources = parsed.raw;
          } catch (_) {}
        } catch (err) {
          console.error(`[Tool Error] ${block.name}:`, err.message);
          result = JSON.stringify({ error: err.message });
        }

        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: result
        });
      }

      // Add tool results to messages for Step 2
      messages.push({ role: 'user', content: toolResults });
      continue; // Loop back — Claude will now synthesize
    }

    // --- STEP 2: Claude has finished (end_turn) — extract text answer ---
    if (response.stop_reason === 'end_turn') {
      const textBlock = response.content.find(b => b.type === 'text');
      const answer = textBlock?.text || 'I could not generate a response. Please try again.';
      return { answer, sources, toolCalls: toolCallLog };
    }

    // Unexpected stop reason
    break;
  }

  return {
    answer: 'I reached the maximum number of search steps. Please try rephrasing your question.',
    sources,
    toolCalls: toolCallLog
  };
}

module.exports = { processChat };
