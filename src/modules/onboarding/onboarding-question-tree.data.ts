export interface SurveyOptionNode {
  id: string;
  number: number;
  title: string;
  subtitle?: string;
  tag?: string;
  nextNodeId: string;
  mapsToCategory?: string;
  mapsToStage?: string;
}

export interface SurveyScenarioNode {
  id: string;
  title: string;
  subtitle?: string;
  nextNodeId?: string;
}

export interface SurveyQuestionNode {
  id: string;
  type: 'question' | 'milestone';
  phase:
    | 'founder_profile'
    | 'idea_branch'
    | 'traction_branch'
    | 'viability_branch'
    | 'completion'
    | string;
  prompt: string;
  subtext?: string;
  milestoneBullets?: Array<{ title: string; subtitle: string }>;
  allowCustomInput?: boolean;
  customInputPlaceholder?: string;
  options: SurveyOptionNode[];
  customScenarios?: SurveyScenarioNode[];
  defaultNextNodeId: string;
}

export const ADAPTIVE_SURVEY_NODES: Record<string, SurveyQuestionNode> = {
  founder_starting_point: {
    id: 'founder_starting_point',
    type: 'question',
    phase: 'founder_profile',
    prompt: "Welcome! What are you starting with today?",
    subtext: 'We adapt your validation steps to where you are right now.',
    allowCustomInput: false,
    defaultNextNodeId: 'founder_primary_goal',
    options: [
      {
        id: 'own_idea',
        number: 1,
        title: 'My own business idea',
        subtitle: 'I have a specific concept I want to validate',
        nextNodeId: 'founder_primary_goal',
      },
      {
        id: 'multiple_ideas',
        number: 2,
        title: 'Choosing between a few ideas',
        subtitle: 'I want evidence to pick the strongest one',
        nextNodeId: 'founder_primary_goal',
      },
      {
        id: 'exploring_problem',
        number: 3,
        title: 'A customer problem space',
        subtitle: 'I know the audience/problem, not the exact product yet',
        nextNodeId: 'founder_primary_goal',
      },
    ],
  },

  founder_primary_goal: {
    id: 'founder_primary_goal',
    type: 'question',
    phase: 'founder_profile',
    prompt: "What is your #1 goal for this project?",
    allowCustomInput: false,
    defaultNextNodeId: 'founder_time_commitment',
    options: [
      {
        id: 'validate_demand',
        number: 1,
        title: 'Prove real customer demand',
        subtitle: 'Before investing months building the wrong thing',
        nextNodeId: 'founder_time_commitment',
      },
      {
        id: 'first_revenue',
        number: 2,
        title: 'Make my first paying customers',
        subtitle: 'Validate willingness to pay and pricing early',
        nextNodeId: 'founder_time_commitment',
      },
      {
        id: 'product_market_fit',
        number: 3,
        title: 'Reach product-market fit',
        subtitle: 'Sharpen value proposition and retention',
        nextNodeId: 'founder_time_commitment',
      },
      {
        id: 'full_time_or_funding',
        number: 4,
        title: 'Build a full-time or fundable startup',
        subtitle: 'Gather structured evidence for serious commitment',
        nextNodeId: 'founder_time_commitment',
      },
    ],
  },

  founder_time_commitment: {
    id: 'founder_time_commitment',
    type: 'question',
    phase: 'founder_profile',
    prompt: 'How much time will you dedicate to validating your idea?',
    allowCustomInput: false,
    defaultNextNodeId: 'milestone_intro',
    options: [
      {
        id: 'casual',
        number: 1,
        title: 'A few hours / month',
        subtitle: 'Exploring at a relaxed pace',
        tag: 'Casual',
        nextNodeId: 'milestone_intro',
      },
      {
        id: 'regular',
        number: 2,
        title: 'A few hours / week',
        subtitle: 'Consistent weekly validation sprints',
        tag: 'Regular',
        nextNodeId: 'milestone_intro',
      },
      {
        id: 'serious',
        number: 3,
        title: 'About an hour / day',
        subtitle: 'Focused daily customer discovery',
        tag: 'Serious',
        nextNodeId: 'milestone_intro',
      },
      {
        id: 'intense',
        number: 4,
        title: 'Several hours / day',
        subtitle: 'Full-speed execution',
        tag: 'Intense',
        nextNodeId: 'milestone_intro',
      },
    ],
  },

  milestone_intro: {
    id: 'milestone_intro',
    type: 'milestone',
    phase: 'founder_profile',
    prompt: "Building a business can feel overwhelming — so we break it into clear, evidence-backed phases.",
    subtext:
      'Next, we will ask a few adaptive questions about your idea so your hypotheses and experiments fit your exact situation.',
    milestoneBullets: [
      {
        title: 'Clarify your riskiest assumptions',
        subtitle: 'Separate Desirability, Feasibility, and Viability guesses',
      },
      {
        title: 'Run real-world customer tests',
        subtitle: 'Unbiased interview guides and demand tests for any business',
      },
      {
        title: '100% Free Validation Workspace',
        subtitle: 'Decide to Proceed, Pivot, or Stop with real-world proof',
      },
    ],
    options: [],
    defaultNextNodeId: 'idea_category',
  },

  idea_category: {
    id: 'idea_category',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'What type of business or product is {{ideaTopic}}?',
    allowCustomInput: true,
    customInputPlaceholder: 'e.g., bakery, café, retail shop, local service, or app...',
    defaultNextNodeId: 'current_stage',
    options: [
      {
        id: 'physical_product',
        number: 1,
        title: 'Shop, café, bakery, or physical product',
        subtitle: 'Bakery, coffee shop, retail store, food, handmade, or physical goods',
        mapsToCategory: 'physical_product',
        nextNodeId: 'current_stage',
      },
      {
        id: 'service',
        number: 2,
        title: 'Service, agency, studio, or community',
        subtitle: 'Offered directly to local clients, businesses, or members',
        mapsToCategory: 'service',
        nextNodeId: 'current_stage',
      },
      {
        id: 'software',
        number: 3,
        title: 'Software, website, or mobile app',
        subtitle: 'Web app, mobile app, AI tool, or online SaaS',
        mapsToCategory: 'software',
        nextNodeId: 'current_stage',
      },
      {
        id: 'marketplace',
        number: 4,
        title: 'Marketplace or multi-sided platform',
        subtitle: 'Connecting local or online buyers and sellers',
        mapsToCategory: 'marketplace',
        nextNodeId: 'current_stage',
      },
    ],
  },

  current_stage: {
    id: 'current_stage',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'What do you have so far?',
    allowCustomInput: false,
    defaultNextNodeId: 'problem_mechanism',
    options: [
      {
        id: 'just_an_idea',
        number: 1,
        title: 'Just an idea',
        subtitle: 'Concept stage — ready to test if the problem is real',
        mapsToStage: 'idea',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'some_research',
        number: 2,
        title: 'Some initial research done',
        subtitle: 'Looked at the market or talked to a couple of people',
        mapsToStage: 'problem_discovery',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'prototype_or_mvp',
        number: 3,
        title: 'A sample batch, mockup, or early version',
        subtitle: 'Test batch, pop-up stall, demo, or initial trial version',
        mapsToStage: 'mvp_testing',
        nextNodeId: 'prototype_maturity',
      },
      {
        id: 'live_product',
        number: 4,
        title: 'Open for business or taking orders',
        subtitle: 'Customers can buy, book, or use it right now',
        mapsToStage: 'early_traction',
        nextNodeId: 'active_user_count',
      },
    ],
  },

  // BRANCH A: For founders who selected sample / prototype / MVP
  prototype_maturity: {
    id: 'prototype_maturity',
    type: 'question',
    phase: 'traction_branch',
    prompt: 'How far along is your sample or early version?',
    allowCustomInput: true,
    customInputPlaceholder: 'Describe your current sample, stall, or prototype status...',
    defaultNextNodeId: 'problem_mechanism',
    options: [
      {
        id: 'clickable_mockup',
        number: 1,
        title: 'Menu, designs, or samples on paper only',
        subtitle: 'Sketches, recipes, menu, or mockups — no external sales yet',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'core_feature_self',
        number: 2,
        title: 'First test batch or demo (only I or friends tried it)',
        subtitle: 'Tested in small runs, zero paying outside customers yet',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'few_tried',
        number: 3,
        title: 'A few people have tried it',
        subtitle: 'Some early feedback exists',
        nextNodeId: 'active_user_count',
      },
      {
        id: 'regular_users',
        number: 4,
        title: 'Some people use it regularly',
        subtitle: 'Early recurring usage or orders',
        nextNodeId: 'active_user_count',
      },
    ],
  },

  active_user_count: {
    id: 'active_user_count',
    type: 'question',
    phase: 'traction_branch',
    prompt: 'About how many people use or test it regularly?',
    allowCustomInput: true,
    customInputPlaceholder: 'Enter your current user/customer count...',
    defaultNextNodeId: 'early_user_relationship',
    options: [
      {
        id: '1_to_5',
        number: 1,
        title: '1 to 5 people',
        subtitle: 'Mostly early testers or acquaintances',
        nextNodeId: 'early_user_relationship',
      },
      {
        id: '6_to_25',
        number: 2,
        title: '6 to 25 people',
        subtitle: 'A small early pilot group',
        nextNodeId: 'early_user_relationship',
      },
      {
        id: '26_to_100',
        number: 3,
        title: '26 to 100 people',
        subtitle: 'A real early user base',
        nextNodeId: 'early_user_relationship',
      },
      {
        id: 'more_than_100',
        number: 4,
        title: 'More than 100 people',
        subtitle: 'Meaningful active traction',
        nextNodeId: 'early_user_relationship',
      },
    ],
  },

  early_user_relationship: {
    id: 'early_user_relationship',
    type: 'question',
    phase: 'traction_branch',
    prompt: 'Who are those early users?',
    allowCustomInput: true,
    customInputPlaceholder: 'Describe who your current users are...',
    defaultNextNodeId: 'problem_mechanism',
    options: [
      {
        id: 'friends_family',
        number: 1,
        title: 'Friends or family',
        subtitle: 'People I know personally (high politeness bias risk)',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'industry_network',
        number: 2,
        title: 'Peers or contacts from my industry',
        subtitle: 'Target users from my professional network',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'strangers_organic',
        number: 3,
        title: 'Strangers who found it',
        subtitle: 'Came through outreach, posts, or search',
        nextNodeId: 'problem_mechanism',
      },
      {
        id: 'mostly_myself',
        number: 4,
        title: 'Mostly myself',
        subtitle: 'Plus maybe one other person',
        nextNodeId: 'problem_mechanism',
      },
    ],
  },

  // BRANCH B: Core Problem & Dynamic Task Clarification
  problem_mechanism: {
    id: 'problem_mechanism',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'What primary outcome does {{ideaTopic}} deliver for customers?',
    allowCustomInput: true,
    customInputPlaceholder: 'Describe the main problem it solves...',
    defaultNextNodeId: 'specific_pain_point',
    options: [
      {
        id: 'saves_time',
        number: 1,
        title: 'Saves people time on a painful task',
        subtitle: 'Automation, speed, or workflow convenience',
        nextNodeId: 'specific_pain_point',
      },
      {
        id: 'makes_money',
        number: 2,
        title: 'Helps them earn revenue or get clients',
        subtitle: 'Sales, leads, growth, or income generation',
        nextNodeId: 'specific_pain_point',
      },
      {
        id: 'reduces_cost_risk',
        number: 3,
        title: 'Reduces cost, waste, or expensive errors',
        subtitle: 'Savings, compliance, or quality assurance',
        nextNodeId: 'specific_pain_point',
      },
      {
        id: 'connects_or_educates',
        number: 4,
        title: 'Connects people, teaches, or improves daily life',
        subtitle: 'Marketplace access, learning, health, or community',
        nextNodeId: 'specific_pain_point',
      },
    ],
  },

  specific_pain_point: {
    id: 'specific_pain_point',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'What triggers {{targetCustomer}} to look for a solution right now?',
    allowCustomInput: true,
    customInputPlaceholder: 'Type the specific task or frustration...',
    defaultNextNodeId: 'founder_domain_connection',
    options: [
      {
        id: 'daily_bottleneck',
        number: 1,
        title: 'A repetitive daily or weekly bottleneck',
        subtitle: 'Wastes hours every single week',
        nextNodeId: 'founder_domain_connection',
      },
      {
        id: 'lost_revenue_clients',
        number: 2,
        title: 'Losing customers, orders, or income',
        subtitle: 'Directly hurts their bottom line',
        nextNodeId: 'founder_domain_connection',
      },
      {
        id: 'broken_existing_service',
        number: 3,
        title: 'Frustration with slow or overpriced providers',
        subtitle: 'Current options are unreliable or too complex',
        nextNodeId: 'founder_domain_connection',
      },
      {
        id: 'new_urgent_need',
        number: 4,
        title: 'A life, career, or business transition',
        subtitle: 'Urgent need they cannot ignore',
        nextNodeId: 'founder_domain_connection',
      },
    ],
  },

  founder_domain_connection: {
    id: 'founder_domain_connection',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'How close are you personally to {{targetCustomer}}?',
    allowCustomInput: true,
    customInputPlaceholder: 'Describe your connection to this audience...',
    defaultNextNodeId: 'existing_alternatives',
    options: [
      {
        id: 'own_target_user',
        number: 1,
        title: 'I experience this problem myself',
        subtitle: "I'm my own target user",
        nextNodeId: 'existing_alternatives',
      },
      {
        id: 'worked_in_industry',
        number: 2,
        title: 'I worked in this field in the past',
        subtitle: 'I have insider domain experience',
        nextNodeId: 'existing_alternatives',
      },
      {
        id: 'work_with_customers',
        number: 3,
        title: 'I work closely with these people',
        subtitle: 'As clients, colleagues, or partners',
        nextNodeId: 'existing_alternatives',
      },
      {
        id: 'outside_explorer',
        number: 4,
        title: 'No direct insider experience yet',
        subtitle: 'I spotted the opportunity from the outside',
        nextNodeId: 'existing_alternatives',
      },
    ],
  },

  existing_alternatives: {
    id: 'existing_alternatives',
    type: 'question',
    phase: 'idea_branch',
    prompt: 'How do people or competitors handle this problem today?',
    allowCustomInput: true,
    customInputPlaceholder: 'Name existing competitors or workarounds...',
    defaultNextNodeId: 'monetization_model',
    options: [
      {
        id: 'manual_spreadsheets',
        number: 1,
        title: 'DIY habits, notebooks, spreadsheets, or WhatsApp',
        subtitle: 'Customers piece things together manually today',
        nextNodeId: 'monetization_model',
      },
      {
        id: 'existing_fall_short',
        number: 2,
        title: 'Nearby shops, apps, or providers fall short',
        subtitle: 'Too expensive, inconvenient location, or poor quality',
        nextNodeId: 'monetization_model',
      },
      {
        id: 'big_players_dominate',
        number: 3,
        title: 'Big established players dominate',
        subtitle: 'Strong incumbents, aiming for an underserved niche',
        nextNodeId: 'monetization_model',
      },
      {
        id: 'not_looked_yet',
        number: 4,
        title: "I haven't researched competitors deeply yet",
        subtitle: 'Need to map existing alternatives first',
        nextNodeId: 'monetization_model',
      },
    ],
  },

  monetization_model: {
    id: 'monetization_model',
    type: 'question',
    phase: 'viability_branch',
    prompt: 'How do you plan to make money from it?',
    allowCustomInput: true,
    customInputPlaceholder: 'Describe your pricing or revenue model...',
    defaultNextNodeId: 'realistic_launch_target',
    options: [
      {
        id: 'subscription',
        number: 1,
        title: 'Monthly or annual subscription',
        subtitle: 'Recurring fee per user or business',
        nextNodeId: 'realistic_launch_target',
      },
      {
        id: 'freemium',
        number: 2,
        title: 'Free tier plus paid upgrade',
        subtitle: 'Freemium conversion model',
        nextNodeId: 'realistic_launch_target',
      },
      {
        id: 'one_time_or_per_order',
        number: 3,
        title: 'Per-order, retail counter sale, or per-project fee',
        subtitle: 'Customers pay per item, visit, order, or booking',
        nextNodeId: 'realistic_launch_target',
      },
      {
        id: 'undecided',
        number: 4,
        title: 'Not decided yet',
        subtitle: 'Still figuring out what customers will pay for',
        nextNodeId: 'realistic_launch_target',
      },
    ],
  },

  realistic_launch_target: {
    id: 'realistic_launch_target',
    type: 'question',
    phase: 'viability_branch',
    prompt: 'What is your realistic 30-day validation target?',
    allowCustomInput: true,
    customInputPlaceholder: 'Define your own 30-day validation milestone...',
    defaultNextNodeId: 'final_anything_else',
    options: [
      {
        id: '10_interviews',
        number: 1,
        title: 'Interview 10 real target customers',
        subtitle: 'Verify the problem is urgent before building',
        nextNodeId: 'final_anything_else',
      },
      {
        id: '10_paying_customers',
        number: 2,
        title: 'Get 10 paying customers or pre-orders',
        subtitle: 'Prove real people will pay with money',
        nextNodeId: 'final_anything_else',
      },
      {
        id: '50_pilot_signups',
        number: 3,
        title: 'Run a pop-up / pre-order batch for 25–50 locals',
        subtitle: 'Test real demand with a concrete sample, stall, or offer page',
        nextNodeId: 'final_anything_else',
      },
      {
        id: '1000_mrr',
        number: 4,
        title: 'Reach $1,000 in initial revenue',
        subtitle: 'Prove commercial viability and unit economics',
        nextNodeId: 'final_anything_else',
      },
    ],
  },

  final_anything_else: {
    id: 'final_anything_else',
    type: 'question',
    phase: 'completion',
    prompt: "Anything important we haven't covered?",
    allowCustomInput: true,
    customInputPlaceholder: 'Add any key constraint, niche detail, or note...',
    defaultNextNodeId: 'COMPLETED',
    options: [
      {
        id: 'ready_to_build_plan',
        number: 1,
        title: "Nothing more — build my validation roadmap",
        subtitle: 'Generate my brief, hypotheses, and first experiment',
        nextNodeId: 'COMPLETED',
      },
    ],
  },
};
