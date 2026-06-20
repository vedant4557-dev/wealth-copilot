/**
 * Monte Carlo simulation engine
 * Runs 10,000 simulations to compute goal corpus probability.
 * Pure math — no LLM involved. Fast, deterministic, repeatable.
 */

export interface MonteCarloInput {
  currentCorpus:     number;  // current invested value
  monthlyContrib:    number;  // monthly SIP
  targetCorpus:      number;  // goal target
  targetDate:        Date;    // goal deadline
  expectedAnnReturn: number;  // e.g. 0.12 for 12%
  stdDevOverride?:   number;  // optional volatility override
}

export interface MonteCarloResult {
  probability:    number;   // 0-100: % of simulations that hit target
  medianCorpus:   number;   // 50th percentile outcome
  p10Corpus:      number;   // pessimistic (10th percentile)
  p90Corpus:      number;   // optimistic  (90th percentile)
  targetCorpus:   number;
  monthsRemaining: number;
  requiredSip:    number;   // SIP needed for 90% probability
  shortfall:      number;   // medianCorpus - targetCorpus (negative = gap)
  simulations:    number;
}

const SIMULATIONS     = 10_000;
const MONTHS_PER_YEAR = 12;

// Historical Indian equity fund std deviation ≈ 18% annualised
const DEFAULT_STD_DEV = 0.18;

export function runMonteCarlo(input: MonteCarloInput): MonteCarloResult {
  const {
    currentCorpus,
    monthlyContrib,
    targetCorpus,
    targetDate,
    expectedAnnReturn,
    stdDevOverride,
  } = input;

  const now            = new Date();
  const monthsRemaining = Math.max(
    1,
    (targetDate.getFullYear() - now.getFullYear()) * 12 +
      (targetDate.getMonth() - now.getMonth())
  );

  const monthlyMeanReturn = expectedAnnReturn / MONTHS_PER_YEAR;
  const monthlyStdDev     = (stdDevOverride ?? DEFAULT_STD_DEV) / Math.sqrt(MONTHS_PER_YEAR);

  const finalCorpora: number[] = [];
  let successCount = 0;

  for (let sim = 0; sim < SIMULATIONS; sim++) {
    let corpus = currentCorpus;

    for (let m = 0; m < monthsRemaining; m++) {
      // Box-Muller transform: uniform → normal distribution
      const u1 = Math.random();
      const u2 = Math.random();
      const z  = Math.sqrt(-2 * Math.log(u1 + 1e-10)) * Math.cos(2 * Math.PI * u2);
      const monthlyReturn = monthlyMeanReturn + monthlyStdDev * z;

      corpus = corpus * (1 + monthlyReturn) + monthlyContrib;
      if (corpus < 0) corpus = 0; // floor at zero
    }

    finalCorpora.push(corpus);
    if (corpus >= targetCorpus) successCount++;
  }

  finalCorpora.sort((a, b) => a - b);

  const probability  = Math.round((successCount / SIMULATIONS) * 100);
  const medianCorpus = finalCorpora[Math.floor(SIMULATIONS * 0.5)];
  const p10Corpus    = finalCorpora[Math.floor(SIMULATIONS * 0.1)];
  const p90Corpus    = finalCorpora[Math.floor(SIMULATIONS * 0.9)];

  // Binary search for SIP required to achieve 90% probability
  const requiredSip = findRequiredSip({
    currentCorpus,
    targetCorpus,
    monthsRemaining,
    monthlyMeanReturn,
    monthlyStdDev,
    targetProbability: 90,
  });

  return {
    probability,
    medianCorpus,
    p10Corpus,
    p90Corpus,
    targetCorpus,
    monthsRemaining,
    requiredSip,
    shortfall:   medianCorpus - targetCorpus,
    simulations: SIMULATIONS,
  };
}

// Binary search for minimum SIP to hit target probability
function findRequiredSip(params: {
  currentCorpus:      number;
  targetCorpus:       number;
  monthsRemaining:    number;
  monthlyMeanReturn:  number;
  monthlyStdDev:      number;
  targetProbability:  number;
}): number {
  const {
    currentCorpus,
    targetCorpus,
    monthsRemaining,
    monthlyMeanReturn,
    monthlyStdDev,
    targetProbability,
  } = params;

  const ITERATIONS = 500; // fewer sims for the binary search inner loop
  let lo = 0;
  let hi = targetCorpus / Math.max(monthsRemaining, 1); // upper bound: full target / months
  let result = hi;

  for (let iter = 0; iter < 20; iter++) {
    const mid = (lo + hi) / 2;
    let hits  = 0;

    for (let s = 0; s < ITERATIONS; s++) {
      let corpus = currentCorpus;
      for (let m = 0; m < monthsRemaining; m++) {
        const u1 = Math.random();
        const u2 = Math.random();
        const z  = Math.sqrt(-2 * Math.log(u1 + 1e-10)) * Math.cos(2 * Math.PI * u2);
        corpus   = corpus * (1 + monthlyMeanReturn + monthlyStdDev * z) + mid;
        if (corpus < 0) corpus = 0;
      }
      if (corpus >= targetCorpus) hits++;
    }

    const prob = (hits / ITERATIONS) * 100;
    if (prob >= targetProbability) {
      result = mid;
      hi     = mid;
    } else {
      lo = mid;
    }
  }

  return Math.ceil(result / 100) * 100; // round up to nearest ₹100
}
