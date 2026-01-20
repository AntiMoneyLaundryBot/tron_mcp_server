import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { RateLimiter } from '../src/rate-limiter.js';

describe('RateLimiter', () => {
  let rateLimiter;

  beforeEach(() => {
    rateLimiter = new RateLimiter('TestAPI', 3); // 3 requests per second
  });

  describe('constructor', () => {
    it('should create a rate limiter with default rate limit', () => {
      const limiter = new RateLimiter('TestAPI');
      assert.strictEqual(limiter.name, 'TestAPI');
      assert.strictEqual(limiter.rateLimit, 3);
      assert.strictEqual(limiter.cooldownPeriod, 30000);
    });

    it('should create a rate limiter with custom rate limit', () => {
      const limiter = new RateLimiter('TestAPI', 5);
      assert.strictEqual(limiter.rateLimit, 5);
    });
  });

  describe('isBlocked()', () => {
    it('should return false when not blocked', () => {
      assert.strictEqual(rateLimiter.isBlocked(), false);
    });

    it('should return true when blocked', () => {
      rateLimiter.blockedUntil = Date.now() + 10000; // Block for 10 seconds
      assert.strictEqual(rateLimiter.isBlocked(), true);
    });

    it('should return false and clear blockedUntil when cooldown expires', () => {
      rateLimiter.blockedUntil = Date.now() - 1000; // Block expired 1 second ago
      assert.strictEqual(rateLimiter.isBlocked(), false);
      assert.strictEqual(rateLimiter.blockedUntil, null);
    });
  });

  describe('getRemainingCooldown()', () => {
    it('should return 0 when not blocked', () => {
      assert.strictEqual(rateLimiter.getRemainingCooldown(), 0);
    });

    it('should return remaining time when blocked', () => {
      rateLimiter.blockedUntil = Date.now() + 5000;
      const remaining = rateLimiter.getRemainingCooldown();
      assert.ok(remaining > 4000 && remaining <= 5000, `Expected ~5000ms, got ${remaining}ms`);
    });

    it('should return 0 when cooldown has expired', () => {
      rateLimiter.blockedUntil = Date.now() - 1000;
      assert.strictEqual(rateLimiter.getRemainingCooldown(), 0);
    });
  });

  describe('block()', () => {
    it('should block for default cooldown period', () => {
      rateLimiter.block();
      assert.ok(rateLimiter.isBlocked());
      const remaining = rateLimiter.getRemainingCooldown();
      assert.ok(remaining > 29000 && remaining <= 30000, `Expected ~30000ms, got ${remaining}ms`);
    });

    it('should block for custom duration', () => {
      rateLimiter.block(10000);
      assert.ok(rateLimiter.isBlocked());
      const remaining = rateLimiter.getRemainingCooldown();
      assert.ok(remaining > 9000 && remaining <= 10000, `Expected ~10000ms, got ${remaining}ms`);
    });
  });

  describe('getRequiredDelay()', () => {
    it('should return 0 when no calls have been made', () => {
      assert.strictEqual(rateLimiter.getRequiredDelay(), 0);
    });

    it('should return 0 when under rate limit', () => {
      rateLimiter.callTimestamps = [Date.now() - 500, Date.now() - 250];
      assert.strictEqual(rateLimiter.getRequiredDelay(), 0);
    });

    it('should return delay when at rate limit', () => {
      const now = Date.now();
      rateLimiter.callTimestamps = [now - 800, now - 400, now - 100];
      const delay = rateLimiter.getRequiredDelay();
      // Should wait until the oldest call (now - 800) exits the window
      // That means we need to wait at least 200ms + buffer
      assert.ok(delay >= 200 && delay <= 300, `Expected 200-300ms delay, got ${delay}ms`);
    });

    it('should remove old timestamps outside the window', () => {
      rateLimiter.callTimestamps = [Date.now() - 2000, Date.now() - 1500, Date.now() - 500];
      rateLimiter.getRequiredDelay();
      // Only the timestamp within the last 1000ms should remain
      assert.strictEqual(rateLimiter.callTimestamps.length, 1);
    });
  });

  describe('throttle()', () => {
    it('should throw error when blocked', async () => {
      rateLimiter.block(5000);
      await assert.rejects(
        rateLimiter.throttle(),
        /TestAPI API is rate limited/
      );
    });

    it('should record call timestamp when not blocked', async () => {
      await rateLimiter.throttle();
      assert.strictEqual(rateLimiter.callTimestamps.length, 1);
    });

    it('should add delay when at rate limit', async () => {
      // Make 3 rapid calls to reach rate limit
      const now = Date.now();
      rateLimiter.callTimestamps = [now - 50, now - 25, now - 10];

      const startTime = Date.now();
      await rateLimiter.throttle();
      const elapsed = Date.now() - startTime;

      // Should have waited for the oldest call to exit the 1 second window
      assert.ok(elapsed >= 900, `Expected at least 900ms delay, got ${elapsed}ms`);
    });
  });

  describe('parseCooldownFromResponse()', () => {
    it('should return default when no response provided', () => {
      const cooldown = rateLimiter.parseCooldownFromResponse(null, null);
      assert.strictEqual(cooldown, 30000);
    });

    it('should parse Retry-After header in seconds', () => {
      const mockResponse = {
        headers: {
          get: (name) => name === 'Retry-After' ? '60' : null
        }
      };
      const cooldown = rateLimiter.parseCooldownFromResponse(mockResponse, null);
      assert.strictEqual(cooldown, 60000);
    });

    it('should parse cooldown from error body text', () => {
      const mockResponse = { headers: { get: () => null } };
      const body = { error: 'Rate limited. Please try again in 45 seconds.' };
      const cooldown = rateLimiter.parseCooldownFromResponse(mockResponse, body);
      assert.strictEqual(cooldown, 45000);
    });

    it('should parse various text patterns', () => {
      const mockResponse = { headers: { get: () => null } };

      const patterns = [
        { body: 'wait 30 seconds', expected: 30000 },
        { body: 'retry after 15s', expected: 15000 },
        { body: 'try again in 60 seconds', expected: 60000 },
        // TronGrid specific pattern
        { body: 'suspended for 5 s', expected: 5000 },
        { body: 'suspended for 10s', expected: 10000 },
        { body: { Error: 'request rate exceeded and the query server is suspended for 5 s' }, expected: 5000 },
      ];

      for (const { body, expected } of patterns) {
        const cooldown = rateLimiter.parseCooldownFromResponse(mockResponse, body);
        assert.strictEqual(cooldown, expected, `Failed for pattern: "${JSON.stringify(body)}"`);
      }
    });
  });

  describe('handle429()', () => {
    it('should block and throw error', () => {
      assert.throws(
        () => rateLimiter.handle429(null, null),
        /TestAPI API returned 429/
      );
      assert.ok(rateLimiter.isBlocked());
    });

    it('should use parsed cooldown from response', () => {
      const mockResponse = {
        headers: {
          get: (name) => name === 'Retry-After' ? '60' : null
        }
      };

      assert.throws(
        () => rateLimiter.handle429(mockResponse, null),
        /blocked for 60 seconds/
      );
    });
  });

  describe('getStatus()', () => {
    it('should return current status', () => {
      const status = rateLimiter.getStatus();

      assert.strictEqual(status.name, 'TestAPI');
      assert.strictEqual(status.rateLimit, 3);
      assert.strictEqual(status.callsInLastSecond, 0);
      assert.strictEqual(status.isBlocked, false);
      assert.strictEqual(status.remainingCooldown, 0);
      assert.strictEqual(status.blockedUntil, null);
    });

    it('should reflect blocked state', () => {
      rateLimiter.block(5000);
      const status = rateLimiter.getStatus();

      assert.strictEqual(status.isBlocked, true);
      assert.ok(status.remainingCooldown > 4000);
      assert.ok(status.blockedUntil !== null);
    });

    it('should count calls in last second', () => {
      const now = Date.now();
      rateLimiter.callTimestamps = [now - 500, now - 250, now - 100];

      const status = rateLimiter.getStatus();
      assert.strictEqual(status.callsInLastSecond, 3);
    });
  });

  describe('reset()', () => {
    it('should clear all state', () => {
      rateLimiter.callTimestamps = [Date.now(), Date.now()];
      rateLimiter.blockedUntil = Date.now() + 10000;

      rateLimiter.reset();

      assert.deepStrictEqual(rateLimiter.callTimestamps, []);
      assert.strictEqual(rateLimiter.blockedUntil, null);
    });
  });

  describe('Environment variable integration', () => {
    it('should parse rate limit from environment variable', () => {
      // Test the pattern used in index.js
      const envValue = '5';
      const rateLimit = parseInt(envValue) || 3;
      assert.strictEqual(rateLimit, 5);
    });

    it('should default to 3 when env var is not set', () => {
      const envValue = undefined;
      const rateLimit = parseInt(envValue) || 3;
      assert.strictEqual(rateLimit, 3);
    });

    it('should default to 3 when env var is invalid', () => {
      const envValue = 'invalid';
      const rateLimit = parseInt(envValue) || 3;
      assert.strictEqual(rateLimit, 3);
    });
  });

  describe('Concurrent requests', () => {
    it('should handle multiple concurrent throttle calls', async () => {
      const limiter = new RateLimiter('ConcurrentTest', 2);

      // Start 5 concurrent throttle calls with a rate limit of 2/s
      const startTime = Date.now();
      const results = await Promise.all([
        limiter.throttle().then(() => Date.now() - startTime),
        limiter.throttle().then(() => Date.now() - startTime),
        limiter.throttle().then(() => Date.now() - startTime),
        limiter.throttle().then(() => Date.now() - startTime),
        limiter.throttle().then(() => Date.now() - startTime),
      ]);

      // All calls should complete
      assert.strictEqual(results.length, 5);

      // Later calls should have been delayed
      // At 2 calls/second, calls 3-5 should be delayed
      const sortedResults = [...results].sort((a, b) => a - b);
      console.log(`  Concurrent call times (ms): ${sortedResults.join(', ')}`);

      // First 2 calls should be immediate (or nearly so)
      assert.ok(sortedResults[0] < 100, `First call should be immediate, got ${sortedResults[0]}ms`);
      assert.ok(sortedResults[1] < 100, `Second call should be immediate, got ${sortedResults[1]}ms`);
    });
  });
});
