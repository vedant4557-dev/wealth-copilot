import Redis from "ioredis";

const url = process.env.REDIS_URL ?? "redis://localhost:6379";

// Main client for get/set/cache
export const redis = new Redis(url, {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  retryStrategy: (times) => Math.min(times * 100, 3000),
});

// Dedicated subscriber client (blocks the connection)
export const redisSub = new Redis(url, { lazyConnect: true });

redis.on("error", (err) => console.error("[Redis]", err.message));
redisSub.on("error", (err) => console.error("[RedisSub]", err.message));

// ─── Cache helpers ────────────────────────────────────────────
export const cache = {
  get: async <T>(key: string): Promise<T | null> => {
    const val = await redis.get(key);
    return val ? (JSON.parse(val) as T) : null;
  },

  set: async <T>(key: string, value: T, ttlSeconds: number): Promise<void> => {
    await redis.setex(key, ttlSeconds, JSON.stringify(value));
  },

  del: async (...keys: string[]): Promise<void> => {
    if (keys.length) await redis.del(...keys);
  },

  invalidatePattern: async (pattern: string): Promise<void> => {
    const keys = await redis.keys(pattern);
    if (keys.length) await redis.del(...keys);
  },
};

// ─── TTL constants ────────────────────────────────────────────
export const TTL = {
  NAV:         60 * 5,       // 5 min
  ANALYTICS:   60 * 10,      // 10 min
  INSIGHTS:    60 * 30,      // 30 min
  FUND_SCORES: 60 * 60 * 6,  // 6 h
  AI_RESPONSE: 60 * 30,      // 30 min
  USER_PLAN:   60 * 15,      // 15 min
} as const;

// ─── Cache key builders ───────────────────────────────────────
export const cacheKey = {
  portfolio:    (id: string)           => `portfolio:${id}`,
  analytics:    (portfolioId: string)  => `analytics:${portfolioId}`,
  insights:     (userId: string)       => `insights:${userId}`,
  latestNav:    (isin: string)         => `nav:latest:${isin}`,
  fundScore:    (isin: string)         => `fund:score:${isin}`,
  goalScore:    (goalId: string)       => `goal:score:${goalId}`,
  userPlan:     (userId: string)       => `user:plan:${userId}`,
};
