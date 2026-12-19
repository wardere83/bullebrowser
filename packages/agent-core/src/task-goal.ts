// What the user is trying to get done, as opposed to the words they used.
//
// "Help me understand this grant" mentions a grant, but it asks for an
// explanation of one specific opportunity, not a search for new ones, and
// certainly not for its own sentence to be typed into a search engine. The
// goal decides how much browsing a task needs and what the final reply must
// contain.

/**
 * - 'understand': explain something specific (a grant, a page, a document, a requirement).
 * - 'prepare': help finish a piece of work (an application, a draft, a checklist, a plan).
 * - 'discover': find options the user does not have yet.
 * - 'operate': an explicit browser command (open, click, type, fill).
 */
export type TaskGoal = 'understand' | 'prepare' | 'discover' | 'operate';

const OPERATE = /^(?:(?:can|could|would) you\s+|please\s+)?(?:open|go to|navigate to|visit|click|tap|press|type|enter|fill(?: in| out)?|scroll|log ?in|sign (?:in|up)|download|list (?:the )?(?:tabs|links))\b/i;
const UNDERSTAND = /\b(?:help (?:me |us )?(?:to )?(?:understand|make sense of|figure out|interpret|break down|read through|go through|review|evaluate|assess|decide)|explain|break (?:it|this|that) down|walk (?:me|us) through|make sense of|what (?:does|do) (?:it|this|that|they|the \w+) (?:mean|require|fund|cover|say)|what (?:is|are) (?:this|that|these|the requirements|the rules|the criteria)|tell (?:me|us) (?:about|more about|what)|clarify|interpret|summari[sz]e|(?:am i|are we|is my (?:organi[sz]ation|business|nonprofit)|do (?:i|we)|would (?:i|we)) (?:eligible|qualify|a (?:good )?fit)|does (?:this|it|that) (?:fit|apply to|suit)|is (?:this|it|that) (?:a good fit|right for|worth))\b/i;
const PREPARE = /\b(?:help (?:me |us )?(?:to )?(?:apply|prepare|write|draft|finish|finali[sz]e|complete|plan|organi[sz]e|put together|respond|submit|get ready)|(?:prepare|draft|write|outline|plan)\s+(?:an?|the|my|our)\s+(?:application|proposal|narrative|budget|response|bid|letter|loi|plan|checklist|summary)|(?:make|build|create|give me)\s+(?:an?|the|my)\s+(?:checklist|timeline|plan|outline|draft)|what do (?:i|we) need to (?:submit|apply|prepare|do)|next steps|finali[sz]e|get (?:this|it|the application) (?:done|ready|submitted))\b/i;
// Looking for options the user does not have yet.
// A verb that starts a clause: "Explain binary search" is not a search request.
const DISCOVER = /(?:^|[,.;!?]\s*|\b(?:and|then|please|you|me|to)\s+)(?:find|search(?: for)?|look(?:ing)? for|discover|identify|recommend|suggest|list|show me|are there)\b|\bany (?:new |open |other )?(?:grants?|funding|opportunit\w*|rfps?)\b/i;
// Asking for options: "find grants for our youth programs", "any open RFPs",
// "find grants like this RFP", "find all grants on this page". The item named
// there is a constraint or an example, not the thing to explain.
const DISCOVER_OPTIONS = /\b(?:find|search(?: for)?|look(?:ing)? for|discover|identify|recommend|suggest|list|show me|are there|get me)\s+(?:me\s+|us\s+)?(?:(?:all|any|some|more|other|new|open|the|latest|current|best|relevant|available|similar)\s+)*(?:\w+\s+){0,2}?(?:grants|funding|funders|opportunities|programs|rfps|rfqs|solicitations|tenders|bids|contracts|fellowships|loans|options|awards)\b|\bany\s+(?:new\s+|open\s+|other\s+)?(?:grants?|funding|opportunit\w*|rfps?)\b|^(?:what|which)\s+(?:\w+\s+){0,2}?(?:grants|funding|funders|opportunities|programs|rfps|solicitations|fellowships|loans|awards)\s+(?:are|is|does|do|can|could|would|should|might|exist|fit|offer|fund|support|provide|accept|cover)\b(?!.*\b(?:this|that|these|those)\b)/i;
// "What is a 501(c)(3)?" or "How do I write a mission statement?" asks for an answer, not options.
const QUESTION = /^(?:what|why|how|who|whom|when|where|which|is|are|was|were|does|do(?!\s+not\b)|did|can|could|should|would|will|may|must)\b|\?\s*$/i;
// Funding is the subject, so the explanation covers eligibility, amount and deadline.
const FUNDING_SUBJECT = /\b(?:grants?|funding|funders?|rf[pqi]s?|nofos?|solicitations?|tenders?|fellowships?|awards?|forgivable\s+loans?|bids?|procurement|contract\s+opportunit\w*)\b/i;

// "this grant", "the RFP", a link or an attachment: one specific item.
const SPECIFIC_ITEM = /\b(?:this|that|the|these|those|my|our)\s+(?:\w+\s+){0,3}?(?:grants?|programs?|opportunit(?:y|ies)|rfps?|rfqs?|nofos?|solicitations?|notices?|funding|award|application|page|listing|document|pdf|guidelines|requirements|criteria|tender|bid|contract|fellowship)\b|\bhttps?:\/\/\S+|["“][^"”]{4,}["”]/i;

export function taskGoal(request: string): TaskGoal {
  const text = request.trim();
  if (OPERATE.test(text) && !UNDERSTAND.test(text) && !PREPARE.test(text)) return 'operate';
  if (DISCOVER_OPTIONS.test(text)) return 'discover';
  const specific = SPECIFIC_ITEM.test(text);
  // "Find grants and help me apply" still needs the options first; "find the
  // deadline for this grant" is a question about one item.
  const discovering = DISCOVER.test(text) && !specific;
  if (PREPARE.test(text) && !discovering) return 'prepare';
  if (UNDERSTAND.test(text) && !discovering) return 'understand';
  if (specific && !discovering) return 'understand';
  if (QUESTION.test(text) && !DISCOVER.test(text)) return 'understand';
  return 'discover';
}

/** Whether the request names one specific item rather than a category to search. */
export function referencesSpecificItem(request: string): boolean {
  return SPECIFIC_ITEM.test(request);
}

/** How the model should approach the request, added to its instructions. */
export function goalInstructions(request: string): string {
  const goal = taskGoal(request);
  const common = 'Work out what the user is trying to accomplish before acting, and do that. Never type or paste the user\'s message into a search engine or a page: when a search is needed, write a short, specific query yourself (the program, funder or topic and the fact you need).';
  if (goal === 'understand') {
    const start = `${common} This request asks you to help the user understand something specific. If it refers to "this" item, page or document, start with the page open in the browser, a link the user gave, or the attached document; search only for facts that are missing, and if you cannot tell which item is meant, ask.`;
    if (!FUNDING_SUBJECT.test(request)) return `${start} Then explain it in the chat in plain language, citing any pages read, and say what is still unknown. Opening pages is a means, not the answer.`;
    return `${start} Then answer in the chat in plain language, citing the pages read: what it funds and why, who may apply, the amount, the deadline and whether it is open, any match or cost share, what must be submitted and how it is reviewed, and how to apply. Give the status, amounts and dates exactly as the page states them, in full, and explain them in plain words alongside. Say whether and why it fits the user's organization, or what is still unknown, and end with concrete next steps. Opening pages is a means, not the answer.`;
  }
  if (goal === 'prepare') return `${common} This request asks you to help the user finish a piece of work. Read only what you need (the open page, an attachment, the official guidelines), then produce the deliverable itself in the chat: the checklist, timeline, outline, draft text or plan, tied to the source's actual requirements, with anything you could not verify marked. Do not stop at opening pages or describing what the user could do.`;
  if (goal === 'discover') return `${common} Find options that match what the user needs, then explain for each why it fits or what is unverified.`;
  return `${common} Carry out the requested browser action, then confirm the result.`;
}

// A greeting counts only before a request ("Hey Jude lyrics" is a search).
const GREETING = String.raw`(?:hi|hello|hey)[,!.\s]+(?=(?:can|could|would|will|please|i|help|explain|tell|walk|find|search|look|show)\b)`;
const CONVERSATIONAL = new RegExp(String.raw`^(?:${GREETING}|(?:can|could|would|will) you\b|please\b|i (?:want|need|would like)\b|i'?d like\b|let'?s\b|help (?:me|us)\b|explain\b|tell (?:me|us)\b|walk (?:me|us)\b)`, 'i');
const FILLER = [
  new RegExp(`^${GREETING}`, 'i'),
  /^(?:(?:can|could|would|will) you\s+(?:please\s+)?|please\s+|i (?:want|need|would like) (?:you )?to\s+|i'?d like (?:you )?to\s+|let'?s\s+)/i,
  /^(?:help (?:me |us )?(?:to )?(?:understand|find|figure out|make sense of|learn about|look (?:up|for)|search for|research|apply (?:for|to)|prepare (?:for)?|with)\s+|explain\s+|tell (?:me|us) (?:about|more about)\s+|walk (?:me|us) through\s+|look up\s+|search (?:the (?:web|internet) |online |google )?(?:for\s+)?|find (?:me\s+)?|show me\s+|what (?:is|are)\s+)/i,
  /^(?:the|a|an|this|that|these|those)\s+/i,
];

/**
 * A search query in the user's terms, without the conversation around them:
 * "Can you help me understand the NSF CAREER grant?" becomes
 * "NSF CAREER grant". Queries that are already terse pass through unchanged.
 */
export function focusedSearchQuery(query: string): string {
  let text = query.replace(/\s+/g, ' ').trim();
  // Only conversation is rewritten; "find my iphone" is already a query.
  if (!CONVERSATIONAL.test(text)) return text;
  for (let pass = 0; pass < 4; pass++) {
    const before = text;
    for (const pattern of FILLER) text = text.replace(pattern, '');
    if (text === before) break;
  }
  text = text.replace(/\s*(?:for me|for us|please|thanks?(?: you)?|in (?:plain|simple) (?:language|terms|english))[.!?\s]*$/i, '').replace(/[?!.\s]+$/, '').trim();
  return text.length >= 3 ? text : query.trim();
}
