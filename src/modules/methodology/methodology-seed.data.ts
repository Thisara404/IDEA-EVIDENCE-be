export const INITIAL_FRAMEWORKS = [
  {
    slug: 'customer-discovery-jtbd',
    version: 1,
    name: 'Customer Discovery & Jobs-to-be-Done (JTBD)',
    summary:
      'Uncover the real functional, emotional, and social jobs customers are trying to get done, and verify whether the problem is urgent and painful.',
    purpose:
      'Validate problem existence, urgency, frequency, and current customer workarounds before designing solutions.',
    whenToUse:
      'Use when customer problem severity or existing behavioral workarounds are unproven (Desirability).',
    targetDimensions: ['desirability'],
    applicableStages: ['idea', 'problem_discovery'],
    applicableCategories: [
      'software',
      'physical_product',
      'service',
      'marketplace',
      'retail',
      'other',
    ],
    actionableSteps: [
      'Define a narrow early-adopter customer profile with a clear triggering event.',
      'Conduct 10-12 non-leading behavioral interviews focusing on the last time they encountered the problem.',
      'Document what workarounds they paid for or built themselves, and what frustrated them most.',
      'Score whether at least 70% of interviewees actively tried to solve this problem in the last 30 days.',
    ],
    limitations: [
      'Does not prove willingness to pay a specific price point if only past struggles are discussed.',
      'Small convenience samples of friends/family produce false positives.',
    ],
    references: [
      'The Mom Test (Rob Fitzpatrick)',
      'Competing Against Luck / Jobs-to-be-Done (Clayton Christensen)',
    ],
    isActive: true,
  },
  {
    slug: 'value-proposition-canvas',
    version: 1,
    name: 'Value Proposition Canvas (Strategyzer)',
    summary:
      'Map customer pains, gains, and jobs directly against your pain relievers and gain creators to verify problem-solution fit.',
    purpose:
      'Ensure your proposed product or service directly addresses the highest-priority pains customers actually care about.',
    whenToUse:
      'Use when the problem is understood, but it is unclear whether customers value your specific solution approach.',
    targetDimensions: ['desirability'],
    applicableStages: ['problem_discovery', 'solution_validation'],
    applicableCategories: [
      'software',
      'physical_product',
      'service',
      'marketplace',
      'retail',
      'other',
    ],
    actionableSteps: [
      'List the top 3 customer pains and top 3 desired gains discovered from real interviews.',
      'Rank pains by severity and frequency using customer quotes.',
      'Present a concrete concept card or prototype demonstrating how your offer relieves the #1 pain.',
      'Measure whether prospects choose your value proposition over their existing alternative.',
    ],
    limitations: [
      'A canvas filled out without customer evidence is only a collection of founder guesses.',
    ],
    references: ['Value Proposition Design (Alex Osterwalder, Strategyzer)'],
    isActive: true,
  },
  {
    slug: 'smoke-test-demand-eoi',
    version: 1,
    name: 'Smoke Test & Expression-of-Interest (Demand Validation)',
    summary:
      'Test real market demand and willingness to pay using a concrete offer, landing page, pre-order, or letter of intent before building.',
    purpose:
      'Measure actual customer commitment (currency: money, time, or reputation) rather than verbal enthusiasm.',
    whenToUse:
      'Use when demand or pricing viability is uncertain and you need quantitative or commitment-backed evidence.',
    targetDimensions: ['viability', 'desirability'],
    applicableStages: ['solution_validation', 'mvp_testing', 'early_traction'],
    applicableCategories: [
      'software',
      'physical_product',
      'service',
      'marketplace',
      'retail',
      'other',
    ],
    actionableSteps: [
      'Craft a specific, priced offer with clear deliverables and a call-to-action (pre-order, deposit, LOI, or paid pilot).',
      'Put the offer in front of 20-50 qualified target customers via direct outreach or a focused landing page.',
      'Track conversion rate from offer view to concrete commitment.',
      'Follow up with non-converters to learn the primary objection (price, trust, timing, or lack of need).',
    ],
    limitations: [
      'Low traffic or poorly targeted channels can cause inconclusive results even for a viable product.',
    ],
    references: [
      'Testing Business Ideas (David Bland & Alex Osterwalder)',
      'Y Combinator Startup School — Demand Validation',
    ],
    isActive: true,
  },
  {
    slug: 'business-model-canvas',
    version: 1,
    name: 'Business Model Canvas & Unit Economics Check',
    summary:
      'Evaluate how customer acquisition, revenue streams, channels, key partners, and cost structures fit together into a viable business.',
    purpose:
      'Identify hidden viability risks in margins, acquisition cost, marketplace liquidity, or recurring retention.',
    whenToUse:
      'Use when core business model mechanics, pricing margins, or multi-sided marketplace incentives are uncertain.',
    targetDimensions: ['viability'],
    applicableStages: ['idea', 'solution_validation', 'mvp_testing'],
    applicableCategories: [
      'software',
      'physical_product',
      'service',
      'marketplace',
      'retail',
      'other',
    ],
    actionableSteps: [
      'Document how a single customer unit is acquired, served, and monetized.',
      'Estimate variable cost per delivery/transaction using real supplier or time quotes.',
      'Test the riskiest channel or pricing assumption with a small batch of real prospects.',
      'Verify gross margin covers acquisition effort before scaling.',
    ],
    limitations: [
      'Spreadsheet projections are not evidence; every key number must be backed by an external quote or test.',
    ],
    references: ['Business Model Generation (Alex Osterwalder & Yves Pigneur)'],
    isActive: true,
  },
  {
    slug: 'feasibility-concierge-prototype',
    version: 1,
    name: 'Concierge MVP & Feasibility Spike',
    summary:
      'Deliver the product or service manually behind the scenes (or verify suppliers/technical bottlenecks) to prove operational feasibility.',
    purpose:
      'Validate that you can actually deliver the promised outcome within acceptable cost, quality, regulatory, and time constraints.',
    whenToUse:
      'Use when technical, operational, fulfillment, or supplier feasibility is a high-impact unknown.',
    targetDimensions: ['feasibility'],
    applicableStages: ['solution_validation', 'mvp_testing'],
    applicableCategories: [
      'software',
      'physical_product',
      'service',
      'marketplace',
      'retail',
      'other',
    ],
    actionableSteps: [
      'Identify the single hardest technical, operational, or supplier bottleneck.',
      'Obtain 3 real supplier/partner quotes or run a manual concierge delivery for 3-5 real users.',
      'Measure actual turnaround time, defect/error rate, and unit delivery cost.',
      'Record bottlenecks that must be solved before automating.',
    ],
    limitations: [
      'Manual concierge delivery does not test high-volume scale, only unit-level delivery feasibility.',
    ],
    references: ['The Lean Startup (Eric Ries)', 'Testing Business Ideas (Strategyzer)'],
    isActive: true,
  },
];

export const INITIAL_EXPERIMENT_TEMPLATES = [
  {
    slug: 'customer_interview',
    version: 1,
    name: 'Customer Interview',
    description:
      'Structured, non-leading discovery interviews to investigate real customer behavior, past pain points, and existing workarounds.',
    bestForDimensions: ['desirability'],
    defaultObjectivePrompt:
      'Verify whether target customers experience the problem frequently and severely enough to actively seek a solution.',
    participantGuidance:
      '8-12 individuals matching your target audience who have encountered the problem context in the past 30 days.',
    defaultExecutionSteps: [
      'Recruit 8-12 target participants who match your specific customer segment (avoid close friends and family).',
      'Open by asking about their day-to-day workflow around the problem area without pitching {{idea}}.',
      'Ask concrete questions about the last time the problem happened, what it cost them, and how they handled it.',
      'Record verbatim quotes, frequency of occurrence, and current spend on workarounds in the Evidence Vault.',
    ],
    sampleQuestionsOrTasks: [
      'Tell me about the last time you had to deal with [problem area]. Walk me through what happened step by step.',
      'What was the hardest or most frustrating part of that experience?',
      'How are you currently handling this today, and how much time or money does that take you each month?',
      'Have you looked for other ways to solve this recently? Why did you choose (or reject) those options?',
    ],
    suggestedMetrics: [
      'Number of qualified participants interviewed',
      'Percentage of interviewees who experienced the problem in the last 30 days',
      'Number of interviewees currently spending money or significant time on a workaround',
    ],
    defaultSuccessCriteriaTemplate:
      'At least 7 out of 10 interviewed target customers describe an active workaround and confirm the problem occurred within the last 30 days.',
    requiredEvidenceGuidance:
      'Direct participant quotes, date of interview, participant role/context, and observed workaround behaviors.',
    typicalEffort: 'low' as const,
    isActive: true,
  },
  {
    slug: 'market_competitor_research',
    version: 1,
    name: 'Market and Competitor Research',
    description:
      'Structured investigation of existing alternatives, competitor pricing, customer complaints, and market benchmarks with cited sources.',
    bestForDimensions: ['desirability', 'viability', 'feasibility'],
    defaultObjectivePrompt:
      'Analyze existing alternatives and customer reviews to identify underserved gaps, pricing benchmarks, and switching barriers.',
    participantGuidance:
      '5-10 direct competitors, indirect workarounds, and public customer review channels (G2, Trustpilot, Reddit, forums, industry reports).',
    defaultExecutionSteps: [
      'Identify the top 5 direct competitors and top 3 non-product workarounds your target audience uses.',
      'Document pricing tiers, core promises, target segments, and delivery models for each alternative.',
      'Analyze at least 30 verified customer reviews or forum discussions to extract recurring complaints and unmet needs.',
      'Record cited source URLs, pricing figures, and recurring complaint patterns as External Research evidence.',
    ],
    sampleQuestionsOrTasks: [
      'What are the top 3 recurring 1-star to 3-star complaints customers post about existing alternatives?',
      'What price range are customers already paying for comparable solutions?',
      'What switching costs or lock-in prevent customers from leaving their current provider?',
    ],
    suggestedMetrics: [
      'Number of alternatives analyzed with verified pricing',
      'Number of independent customer reviews/complaints cataloged with source links',
      'Price benchmark range (min / median / max)',
    ],
    defaultSuccessCriteriaTemplate:
      'Identify a clear, recurring complaint pattern across at least 20 verified customer reviews that our value proposition directly resolves at a competitive price point.',
    requiredEvidenceGuidance:
      'External research records with cited URLs, competitor pricing tables, and verbatim customer review excerpts.',
    typicalEffort: 'low' as const,
    isActive: true,
  },
  {
    slug: 'problem_observation',
    version: 1,
    name: 'Problem Observation',
    description:
      'First-hand observation of customers performing their real task or workflow to spot friction, delays, and workarounds they forget to mention.',
    bestForDimensions: ['desirability', 'feasibility'],
    defaultObjectivePrompt:
      'Observe real customer behavior in context to measure actual workflow friction, errors, or delays.',
    participantGuidance:
      '5-8 target users observed live (in person or via screen-share) while performing the relevant activity.',
    defaultExecutionSteps: [
      'Arrange 5-8 shadowing or screen-share observation sessions with real target users.',
      'Ask the participant to perform their normal workflow while thinking aloud—do not intervene or coach them.',
      'Measure time spent on each step, tools switched between, and manual copy-paste or error-recovery steps.',
      'Log observed friction points and exact time/cost wasted as Participant Observation evidence.',
    ],
    sampleQuestionsOrTasks: [
      'Observation Checklist: How many minutes does the task take from start to finish?',
      'Observation Checklist: Where does the participant hesitate, make an error, or switch to a manual workaround?',
      'Debrief Question: You spent [X minutes] on [step]—how often do you have to do that each week?',
    ],
    suggestedMetrics: [
      'Number of live workflow observations completed',
      'Average time or steps required in current workflow',
      'Frequency of observed errors or manual workarounds',
    ],
    defaultSuccessCriteriaTemplate:
      'In at least 4 out of 6 observed sessions, participants lose more than 20% of task time to the specific friction point our idea targets.',
    requiredEvidenceGuidance:
      'Observation logs detailing participant context, measured task duration, and specific behavioral friction observed.',
    typicalEffort: 'medium' as const,
    isActive: true,
  },
  {
    slug: 'concept_prototype_testing',
    version: 1,
    name: 'Concept or Prototype Testing',
    description:
      'Put a clickable prototype, storyboard, physical mockup, or service walkthrough in front of target users to test comprehension and value fit.',
    bestForDimensions: ['desirability', 'feasibility'],
    defaultObjectivePrompt:
      'Verify whether target customers immediately understand the value proposition and can complete the core workflow with a prototype.',
    participantGuidance:
      '6-10 target customers evaluating a tangible prototype, mockup, or service brochure.',
    defaultExecutionSteps: [
      'Create a low-fidelity prototype, interactive mockup, or service walkthrough covering the core value proposition.',
      'Show the prototype to 6-10 target users and ask them to explain in their own words what it does and who it is for.',
      'Give them 2-3 realistic tasks to complete without hints and observe where they succeed or get confused.',
      'Ask how this compares to their current workaround and what would stop them from switching today.',
    ],
    sampleQuestionsOrTasks: [
      'Comprehension Check: Based on this first screen/page, what do you think this product/service does and how does it work?',
      'Task 1: Try to accomplish [core goal] using this prototype while thinking out loud.',
      'Comparison Check: Compared to how you currently handle this, what is better here, and what is missing or unconvincing?',
    ],
    suggestedMetrics: [
      'Percentage of participants who accurately explain the value proposition within 30 seconds',
      'Task completion rate without facilitator assistance',
      'Percentage of participants requesting follow-up access or a pilot',
    ],
    defaultSuccessCriteriaTemplate:
      'At least 75% of participants accurately understand the offer and complete the core task, and at least 50% ask to participate in a real pilot.',
    requiredEvidenceGuidance:
      'Task completion counts, comprehension notes, verbatim objection quotes, and usability barriers observed.',
    typicalEffort: 'medium' as const,
    isActive: true,
  },
  {
    slug: 'demand_willingness_to_pay',
    version: 1,
    name: 'Demand / Willingness-to-Pay Testing',
    description:
      'Test whether customers will make a real commitment (pre-order, deposit, paid pilot, or binding signup) when presented with a concrete priced offer.',
    bestForDimensions: ['viability', 'desirability'],
    defaultObjectivePrompt:
      'Validate commercial demand and price acceptance by measuring real customer commitments rather than hypothetical opinions.',
    participantGuidance:
      '20-100 qualified target prospects reached via direct outreach, pilot proposals, or a dedicated smoke-test offer page.',
    defaultExecutionSteps: [
      'Define a specific offer including price, deliverables, and timeline (e.g., paid pilot, pre-order deposit, or Letter of Intent).',
      'Present the offer to a defined cohort of qualified prospects (minimum 20 for B2B outreach or 100 for B2C landing page).',
      'Measure the exact number of prospects viewed, responses received, and concrete commitments completed.',
      'Interview at least 5 prospects who declined to document the primary pricing or trust objection.',
    ],
    sampleQuestionsOrTasks: [
      'Offer Pitch: We are launching a pilot for [Target Outcome] at [$Price] starting [Date]. Would you like to reserve one of the 5 pilot spots today?',
      'Decline Follow-up: What was the main reason this offer did not make sense for you right now—price, timing, trust, or not a priority?',
      'Price Anchoring: What budget or existing line item would a purchase like this come from?',
    ],
    suggestedMetrics: [
      'Total qualified prospects presented with the priced offer',
      'Conversion rate to concrete commitment (deposit, paid pilot, signed LOI, or checkout)',
      'Top 3 recorded reasons for declining the offer',
    ],
    defaultSuccessCriteriaTemplate:
      'At least 10-15% of qualified B2B prospects (or 3-5% of targeted landing page visitors) complete a concrete commitment at the target price.',
    requiredEvidenceGuidance:
      'Quantitative conversion counts (views vs. commitments) plus qualitative objection logs from non-converters.',
    typicalEffort: 'high' as const,
    isActive: true,
  },
];
