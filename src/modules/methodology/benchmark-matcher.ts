import { BenchmarkDimsMap } from '../../schemas';

export interface FormattedBenchmark {
  id: string;
  slug: string;
  name: string;
  group: 'it' | 'non_it';
  categoryTag: string;
  notes: string;
  sources: string[];
  dims: BenchmarkDimsMap;
  totalPercent: number;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
}

export interface IdeaMatchInput {
  title?: string;
  shortSummary?: string;
  category?: string;
  stage?: string;
  brief?: {
    rawDescription?: string;
    problemStatement?: string;
    targetAudience?: string;
    targetMarket?: string;
    valueProposition?: string;
    existingAlternatives?: string;
    revenueHypothesis?: string;
  } | null;
}

export interface MatchedBenchmark extends FormattedBenchmark {
  matchScore: number;
  matchReasons: string[];
}

export interface BenchmarkMatchResult {
  projectGroup: 'it' | 'non_it';
  inferredSectors: string[];
  recommended: MatchedBenchmark[];
  allRanked: MatchedBenchmark[];
  totalAvailable: number;
  itCount: number;
  nonItCount: number;
}

interface SectorDefinition {
  id: string;
  label: string;
  group: 'it' | 'non_it';
  keywords: string[];
}

const SECTORS: SectorDefinition[] = [
  // 6 Non-IT sectors
  {
    id: 'retail_fb',
    label: 'Retail & F&B',
    group: 'non_it',
    keywords: [
      'cafe',
      'coffee',
      'bakery',
      'restaurant',
      'food',
      'beverage',
      'f&b',
      'kitchen',
      'catering',
      'kiosk',
      'grocery',
      'supermarket',
      'shop',
      'store',
      'retail',
      'tea shop',
      'bubble tea',
      'juice',
      'pastry',
      'burger',
      'burrito',
      'dining',
      'outlet',
      'boutique',
      'foot traffic',
      'franchise',
    ],
  },
  {
    id: 'physical_mfg',
    label: 'Physical Products & Light Manufacturing',
    group: 'non_it',
    keywords: [
      'product',
      'manufacturing',
      'factory',
      'fmcg',
      'packaged',
      'packaging',
      'cosmetics',
      'skincare',
      'beauty',
      'apparel',
      'clothing',
      'fashion',
      'hardware',
      'device',
      'bottled',
      'snack',
      'yogurt',
      'brand',
      'wholesale',
      'shelf',
      'inventory',
      'cpg',
      'soap',
      'bottle',
      'shoe',
      'craft',
      'Batch',
    ],
  },
  {
    id: 'local_services',
    label: 'Local & B2B Services',
    group: 'non_it',
    keywords: [
      'service',
      'cleaning',
      'repair',
      'maintenance',
      'plumbing',
      'electrical',
      'salon',
      'barber',
      'spa',
      'laundry',
      'logistics',
      'courier',
      'moving',
      'staffing',
      'security',
      'agency',
      'consulting',
      'catering',
      'event',
      'contract',
      'route',
      'janitorial',
      'pest',
      'hvac',
      'auto',
      'garage',
    ],
  },
  {
    id: 'agriculture',
    label: 'Agriculture & Agri-processing',
    group: 'non_it',
    keywords: [
      'farm',
      'farming',
      'agriculture',
      'agri',
      'crop',
      'dairy',
      'milk',
      'poultry',
      'livestock',
      'fishery',
      'aquaculture',
      'organic',
      'spice',
      'tea',
      'coconut',
      'rice',
      'grain',
      'seed',
      'fertilizer',
      'greenhouse',
      'hydroponic',
      'harvest',
      'cold storage',
      'milling',
      'cooperative',
      'smallholder',
    ],
  },
  {
    id: 'healthcare_offline',
    label: 'Healthcare & Wellness',
    group: 'non_it',
    keywords: [
      'clinic',
      'medical',
      'health',
      'wellness',
      'dental',
      'dentist',
      'pharmacy',
      'diagnostic',
      'lab',
      'pathology',
      'physiotherapy',
      'therapy',
      'eyecare',
      'optical',
      'glasses',
      'hospital',
      'nursing',
      'patient',
      'nutrition',
      'gym',
      'fitness studio',
      'rehab',
    ],
  },
  {
    id: 'education_offline',
    label: 'Education & Training',
    group: 'non_it',
    keywords: [
      'training',
      'tuition',
      'tutoring',
      'academy',
      'institute',
      'vocational',
      'workshop',
      'coaching center',
      'school',
      'preschool',
      'daycare',
      'bootcamp',
      'language center',
      'skill',
      'certification',
      'driving school',
      'music school',
      'classroom',
    ],
  },

  // 6 IT sectors
  {
    id: 'b2b_saas',
    label: 'B2B SaaS & Productivity',
    group: 'it',
    keywords: [
      'saas',
      'b2b',
      'software',
      'crm',
      'erp',
      'workflow',
      'automation',
      'dashboard',
      'analytics',
      'project management',
      'collaboration',
      'scheduling',
      'calendar',
      'hr',
      'payroll',
      'ticketing',
      'helpdesk',
      'team',
      'enterprise',
      'subscription',
      'workspace',
      'slack',
      'notion',
      'zoho',
    ],
  },
  {
    id: 'consumer_apps',
    label: 'Consumer & Mobile Apps',
    group: 'it',
    keywords: [
      'mobile app',
      'ios',
      'android',
      'app',
      'consumer',
      'social',
      'messaging',
      'chat',
      'dating',
      'habit',
      'meditation',
      'fitness app',
      'language app',
      'gaming',
      'music',
      'video',
      'photo',
      'community app',
      'freemium',
      'notification',
    ],
  },
  {
    id: 'marketplaces',
    label: 'Marketplaces & On-Demand',
    group: 'it',
    keywords: [
      'marketplace',
      'two-sided',
      'platform',
      'booking',
      'on-demand',
      'dispatch',
      'ride',
      'rideshare',
      'delivery app',
      'freelance',
      'rental',
      'listing',
      'buyer',
      'seller',
      'vendor',
      'gig',
      'commission',
      'take rate',
      'escrow',
      'matching',
    ],
  },
  {
    id: 'fintech_ecom',
    label: 'FinTech & E-Commerce',
    group: 'it',
    keywords: [
      'fintech',
      'payment',
      'payments',
      'invoice',
      'invoicing',
      'checkout',
      'wallet',
      'banking',
      'lending',
      'credit',
      'remittance',
      'pos',
      'point of sale',
      'ecommerce',
      'e-commerce',
      'storefront',
      'shopify',
      'merchant',
      'tax',
      'accounting',
      'ledger',
    ],
  },
  {
    id: 'ai_devtools',
    label: 'AI & Developer Tools',
    group: 'it',
    keywords: [
      'ai',
      'artificial intelligence',
      'llm',
      'machine learning',
      'copilot',
      'agent',
      'chatbot',
      'api',
      'sdk',
      'developer',
      'devtools',
      'code',
      'coding',
      'cloud',
      'hosting',
      'devops',
      'database',
      'security',
      'cybersecurity',
      'infra',
      'cli',
      'design tool',
    ],
  },
  {
    id: 'vertical_ed_health_saas',
    label: 'EdTech, HealthTech & Vertical SaaS',
    group: 'it',
    keywords: [
      'edtech',
      'e-learning',
      'online course',
      'lms',
      'healthtech',
      'telemedicine',
      'telehealth',
      'ehr',
      'emr',
      'patient portal',
      'clinic software',
      'restaurant software',
      'salon software',
      'proptech',
      'real estate software',
      'legaltech',
      'insurtech',
      'vertical saas',
    ],
  },
];

const NON_IT_CATEGORIES = new Set([
  'physical_product',
  'service',
  'retail',
]);

const IT_CATEGORIES = new Set(['software', 'marketplace']);

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'he', 'in', 'is', 'it', 'its', 'of', 'on', 'or', 'our', 'own', 'so', 'that',
  'the', 'their', 'them', 'there', 'they', 'this', 'to', 'up', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'you', 'your',
  'idea', 'ideas', 'business', 'company', 'startup', 'founders', 'founder', 'customers',
  'customer', 'users', 'user', 'market', 'people', 'helps', 'help', 'using', 'used',
  'based', 'new', 'early', 'first', 'year', 'years', 'month', 'months', 'days',
  'more', 'most', 'very', 'high', 'good', 'best', 'only', 'also', 'over', 'into',
  'through', 'without', 'within', 'about', 'can', 'make', 'need', 'want', 'build',
  'near', 'around', 'using', 'local', 'small', 'launched', 'opened', 'started',
]);

const BUSINESS_MODEL_TERMS = [
  'subscription',
  'recurring',
  'commission',
  'marketplace',
  'wholesale',
  'b2b',
  'b2c',
  'retail',
  'preorder',
  'pre-order',
  'clinic',
  'delivery',
  'freemium',
  'waitlist',
  'franchise',
  'saas',
  'api',
  'ai',
  'contract',
  'retainer',
  'pos',
  'kiosk',
  'shelf',
  'grocer',
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9&-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasExactTerm(lowerText: string, term: string): boolean {
  const k = term.toLowerCase();
  if (k.includes(' ') || k.includes('&') || k.includes('-')) {
    return lowerText.includes(k);
  }
  const re = new RegExp(`\\b${escapeRegex(k)}s?\\b`, 'i');
  return re.test(lowerText);
}

function countKeywordHits(lowerText: string, keywords: string[]): number {
  let hits = 0;
  for (const kw of keywords) {
    if (hasExactTerm(lowerText, kw)) hits += 1;
  }
  return hits;
}

function scoreSectorsForText(
  lowerText: string,
  category?: string,
): Array<{ sector: SectorDefinition; hits: number }> {
  const results = SECTORS.map((sector) => {
    let hits = countKeywordHits(lowerText, sector.keywords);
    // Gentle tie-break boost from broad project.category
    if (category === 'retail' && sector.id === 'retail_fb') hits += 0.5;
    if (category === 'physical_product' && sector.id === 'physical_mfg') hits += 0.5;
    if (category === 'service' && sector.id === 'local_services') hits += 0.5;
    if (category === 'marketplace' && sector.id === 'marketplaces') hits += 0.5;
    if (category === 'software' && sector.id === 'b2b_saas') hits += 0.5;
    return { sector, hits };
  })
    .filter((r) => r.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  return results;
}

function inferProjectGroup(
  category: string | undefined,
  lowerText: string,
  sectorScores: Array<{ sector: SectorDefinition; hits: number }>,
): 'it' | 'non_it' {
  if (category && NON_IT_CATEGORIES.has(category)) {
    return 'non_it';
  }
  if (category && IT_CATEGORIES.has(category)) {
    return 'it';
  }
  // When category is 'other' or missing, infer from sector hits & IT/Non-IT keywords
  let itWeight = 0;
  let nonItWeight = 0;
  for (const s of sectorScores) {
    if (s.sector.group === 'it') itWeight += s.hits;
    else nonItWeight += s.hits;
  }
  if (nonItWeight > itWeight) return 'non_it';
  if (itWeight > nonItWeight) return 'it';
  return 'non_it';
}

export function rankBenchmarksForIdea(
  input: IdeaMatchInput,
  benchmarks: FormattedBenchmark[],
): BenchmarkMatchResult {
  const brief = input.brief || {};
  const ideaText = [
    input.title || '',
    input.shortSummary || '',
    brief.rawDescription || '',
    brief.problemStatement || '',
    brief.targetAudience || '',
    brief.targetMarket || '',
    brief.valueProposition || '',
    brief.existingAlternatives || '',
    brief.revenueHypothesis || '',
  ]
    .filter(Boolean)
    .join(' ');

  const lowerIdeaText = ideaText.toLowerCase();
  const ideaTokens = new Set(tokenize(ideaText));
  const ideaSectorScores = scoreSectorsForText(lowerIdeaText, input.category);
  const projectGroup = inferProjectGroup(
    input.category,
    lowerIdeaText,
    ideaSectorScores,
  );

  const primaryIdeaSector = ideaSectorScores[0]?.sector.id || null;
  const secondaryIdeaSectors = new Set(
    ideaSectorScores.slice(1, 3).map((s) => s.sector.id),
  );
  const inferredSectors = ideaSectorScores
    .filter((s) => s.sector.group === projectGroup || s.hits >= 2)
    .slice(0, 3)
    .map((s) => s.sector.label);

  const ideaModels = new Set(
    BUSINESS_MODEL_TERMS.filter((m) => hasExactTerm(lowerIdeaText, m)),
  );

  const isVeryEarlyStage =
    !input.stage ||
    input.stage === 'idea' ||
    input.stage === 'problem_discovery';
  const isValidationStage = input.stage === 'solution_validation';

  const ranked: MatchedBenchmark[] = benchmarks.map((b) => {
    const reasons: string[] = [];
    let score = 0;

    // 1. Group Alignment (max 30 pts)
    if (b.group === projectGroup) {
      score += 30;
      reasons.push(
        projectGroup === 'non_it'
          ? 'Matches Non-IT / real-world venture model'
          : 'Matches IT / software venture model',
      );
    } else {
      score += 6;
    }

    // 2. Sector Taxonomy Alignment (max 30 pts)
    const benchText = `${b.categoryTag || ''} ${b.name || ''} ${b.notes || ''}`.toLowerCase();
    const benchSectors = scoreSectorsForText(benchText);
    const benchSectorIds = new Set(benchSectors.map((s) => s.sector.id));

    // Also match directly on normalized categoryTag words
    const catLower = (b.categoryTag || '').toLowerCase();
    for (const sec of SECTORS) {
      if (catLower && sec.label.toLowerCase().split(/[&,/\s]+/).some((w) => w.length >= 3 && catLower.includes(w))) {
        benchSectorIds.add(sec.id);
      }
    }

    let sectorPts = 0;
    if (primaryIdeaSector && benchSectorIds.has(primaryIdeaSector)) {
      sectorPts = 30;
      const matchedLabel =
        SECTORS.find((s) => s.id === primaryIdeaSector)?.label || b.categoryTag;
      if (matchedLabel) {
        reasons.push(`Same sector: ${matchedLabel}`);
      }
    } else {
      let matchedSecondary: string | null = null;
      for (const secId of secondaryIdeaSectors) {
        if (benchSectorIds.has(secId)) {
          matchedSecondary =
            SECTORS.find((s) => s.id === secId)?.label || null;
          break;
        }
      }
      if (matchedSecondary) {
        sectorPts = 18;
        reasons.push(`Related sector: ${matchedSecondary}`);
      } else if (
        (input.category === 'retail' && catLower.includes('retail')) ||
        (input.category === 'physical_product' &&
          (catLower.includes('product') || catLower.includes('manufactur'))) ||
        (input.category === 'service' && catLower.includes('service')) ||
        (input.category === 'marketplace' && catLower.includes('marketplace')) ||
        (input.category === 'software' &&
          (catLower.includes('saas') || catLower.includes('software') || catLower.includes('app')))
      ) {
        sectorPts = 14;
        if (b.categoryTag) reasons.push(`Category fit: ${b.categoryTag}`);
      }
    }
    score += sectorPts;

    // 3. Direct Keyword & Business Model Overlap (max 25 pts)
    const benchTokens = new Set(tokenize(benchText));
    const overlappingTerms: string[] = [];
    for (const token of ideaTokens) {
      if (benchTokens.has(token)) {
        overlappingTerms.push(token);
      }
    }
    const benchModels = BUSINESS_MODEL_TERMS.filter(
      (m) => hasExactTerm(benchText, m) && ideaModels.has(m),
    );
    const tokenPts = Math.min(18, overlappingTerms.length * 4);
    const modelPts = Math.min(7, benchModels.length * 4);
    score += Math.min(25, tokenPts + modelPts);

    if (overlappingTerms.length > 0) {
      reasons.push(
        `Shared domain signals: ${overlappingTerms.slice(0, 2).join(', ')}`,
      );
    } else if (benchModels.length > 0) {
      reasons.push(`Similar revenue/model: ${benchModels[0]}`);
    }

    // 4. Stage Calibration & Admin Default Tie-breaker (max 15 pts)
    let stagePts = 5;
    if (isVeryEarlyStage && b.totalPercent >= 74 && b.totalPercent <= 93) {
      stagePts += 5;
    } else if (isValidationStage && b.totalPercent >= 82 && b.totalPercent <= 95) {
      stagePts += 5;
    } else if (!isVeryEarlyStage && !isValidationStage && b.totalPercent >= 88) {
      stagePts += 5;
    }
    if (b.isDefault && b.group === projectGroup) {
      stagePts += 5;
      if (reasons.length < 2) {
        reasons.push('Admin platform default benchmark');
      }
    }
    score += Math.min(15, stagePts);

    const clampedScore = Math.max(15, Math.min(99, Math.round(score)));

    return {
      ...b,
      matchScore: clampedScore,
      matchReasons: reasons.slice(0, 3),
    };
  });

  ranked.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (a.group === projectGroup && b.group !== projectGroup) return -1;
    if (b.group === projectGroup && a.group !== projectGroup) return 1;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
  });

  const sameGroupTop = ranked.filter((b) => b.group === projectGroup).slice(0, 4);
  const recommended =
    sameGroupTop.length >= 3
      ? sameGroupTop
      : [
          ...sameGroupTop,
          ...ranked
            .filter((b) => b.group !== projectGroup)
            .slice(0, 4 - sameGroupTop.length),
        ];

  return {
    projectGroup,
    inferredSectors,
    recommended,
    allRanked: ranked,
    totalAvailable: ranked.length,
    itCount: ranked.filter((b) => b.group === 'it').length,
    nonItCount: ranked.filter((b) => b.group === 'non_it').length,
  };
}
