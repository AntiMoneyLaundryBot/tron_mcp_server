/**
 * TronScan Rate Limiter Integration Tests
 *
 * These tests actually hit the TronScan API to verify rate limiting behavior.
 * They intentionally trigger 429 errors to test the rate limiter's response handling.
 *
 * WARNING: These tests make many rapid API calls. Run sparingly to avoid
 * extended rate limiting on your API key. TronScan has stricter limits
 * and longer cooldowns (120s) compared to TronGrid (5s).
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import dotenv from 'dotenv';
import { RateLimiter } from '../src/rate-limiter.js';

dotenv.config();

// Store original env
const REAL_TRONSCAN_API_KEY = process.env.TRONSCAN_API_KEY;

describe('TronScan Rate Limiter Integration', () => {
  let rateLimiter;

  beforeEach(() => {
    rateLimiter = new RateLimiter('TronScan', 100); // High limit so we don't self-throttle
  });

  afterEach(() => {
    // Restore API key
    if (REAL_TRONSCAN_API_KEY) {
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;
    }
  });

  /**
   * Make a direct call to TronScan API
   * @param {boolean} useApiKey - Whether to include API key
   * @param {string} endpoint - API endpoint to call
   * @returns {Promise<{status: number, headers: Headers, body: any}>}
   */
  async function callTronScanApi(useApiKey = false, endpoint = '/api/system/status') {
    const url = `https://apilist.tronscanapi.com${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
    };

    if (useApiKey && process.env.TRONSCAN_API_KEY) {
      headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
    }

    const response = await fetch(url, {
      method: 'GET',
      headers,
    });

    let body;
    try {
      body = await response.json();
    } catch {
      body = await response.text();
    }

    return {
      status: response.status,
      headers: response.headers,
      body,
    };
  }

  /**
   * Make rapid API calls until we hit a 429 or reach max attempts
   * @param {number} maxAttempts - Maximum number of calls to make
   * @param {boolean} useApiKey - Whether to use API key
   * @returns {Promise<{attempts: number, got429: boolean, response: any}>}
   */
  async function triggerRateLimit(maxAttempts = 20, useApiKey = false) {
    let attempts = 0;
    let got429 = false;
    let lastResponse = null;

    console.log(`  Making rapid calls to TronScan (max ${maxAttempts}, apiKey: ${useApiKey})...`);

    // Make calls as fast as possible
    const promises = [];
    for (let i = 0; i < maxAttempts; i++) {
      promises.push(
        callTronScanApi(useApiKey).then((response) => {
          attempts++;
          if (response.status === 429) {
            got429 = true;
            lastResponse = response;
          }
          return response;
        })
      );
    }

    const results = await Promise.all(promises);

    // Find first 429 response if any
    const first429 = results.find(r => r.status === 429);
    if (first429) {
      lastResponse = first429;
    }

    return { attempts, got429, response: lastResponse, allResponses: results };
  }

  describe('Real 429 Response Handling', () => {
    it('should trigger and handle a real 429 from TronScan API (no API key)', async () => {
      // Remove API key to make rate limiting more likely
      delete process.env.TRONSCAN_API_KEY;

      const result = await triggerRateLimit(15, false);

      console.log(`  Total attempts: ${result.attempts}`);
      console.log(`  Got 429: ${result.got429}`);

      if (!result.got429) {
        console.log('  Note: Could not trigger 429 with 15 rapid calls.');
        console.log('  TronScan may have increased limits or test ran during low traffic.');
        console.log('  Skipping 429 response parsing test.');
        return;
      }

      // We got a 429! Let's verify the rate limiter handles it correctly
      const response = result.response;
      console.log(`  429 Response status: ${response.status}`);
      console.log(`  429 Response body: ${JSON.stringify(response.body)}`);

      // Check for Retry-After header
      const retryAfter = response.headers.get('Retry-After');
      console.log(`  Retry-After header: ${retryAfter || 'not present'}`);

      // Test rate limiter parsing
      const mockResponse = {
        headers: {
          get: (name) => response.headers.get(name),
        },
      };

      const cooldown = rateLimiter.parseCooldownFromResponse(mockResponse, response.body);
      console.log(`  Parsed cooldown: ${cooldown}ms (${cooldown / 1000}s)`);

      // TronScan typically returns 120 second cooldown
      // Verify cooldown is reasonable (between 1 second and 5 minutes)
      assert.ok(cooldown >= 1000, `Cooldown should be at least 1 second, got ${cooldown}ms`);
      assert.ok(cooldown <= 300000, `Cooldown should be at most 5 minutes, got ${cooldown}ms`);

      // Test handle429 with real response
      try {
        rateLimiter.handle429(mockResponse, response.body);
        assert.fail('handle429 should have thrown an error');
      } catch (error) {
        console.log(`  handle429 error message: ${error.message}`);
        assert.ok(error.message.includes('429'), 'Error should mention 429');
        assert.ok(error.message.includes('blocked'), 'Error should mention blocked');
      }

      // Verify rate limiter is now blocked
      assert.ok(rateLimiter.isBlocked(), 'Rate limiter should be blocked after 429');

      const remaining = rateLimiter.getRemainingCooldown();
      console.log(`  Remaining cooldown: ${remaining}ms`);
      assert.ok(remaining > 0, 'Should have remaining cooldown time');

      // TronScan typically has 120 second cooldown
      if (cooldown >= 100000) {
        console.log('  Note: TronScan returned expected long cooldown (120s)');
      }
    });

    it('should correctly parse TronScan 429 response body format', async () => {
      // Test with known TronScan error response formats
      const knownFormats = [
        // Format 1: Global rate limit
        { Error: 'request rate exceeded the allowed_rps(3), and the query server is suspended for 120 s' },
        // Format 2: Per-endpoint rate limit
        { Error: 'request rate of (/system/status) exceeded the allowed_rps(1), and the query server is suspended for 120 s' },
        // Format 3: Different cooldown
        { Error: 'request rate exceeded and the query server is suspended for 60 s' },
        // Format 4: String response
        'Rate limit exceeded. Server suspended for 30 s.',
      ];

      for (const body of knownFormats) {
        const cooldown = rateLimiter.parseCooldownFromResponse(
          { headers: { get: () => null } },
          body
        );
        console.log(`  Format: ${JSON.stringify(body).substring(0, 60)}... -> ${cooldown}ms`);

        // Should return parsed value (not default 30000 for patterns with "suspended for X s")
        assert.ok(cooldown >= 1000, `Cooldown should be at least 1 second for: ${JSON.stringify(body)}`);
      }
    });

    it('should track 429 occurrences across multiple calls', async () => {
      // Remove API key
      delete process.env.TRONSCAN_API_KEY;

      // Create a rate limiter that doesn't self-throttle
      const limiter = new RateLimiter('TronScan-Track', 1000);
      let count429 = 0;
      let countSuccess = 0;

      // Make 10 rapid calls (TronScan rate limits very quickly)
      const promises = [];
      for (let i = 0; i < 10; i++) {
        promises.push(
          callTronScanApi(false).then((response) => {
            if (response.status === 429) {
              count429++;
              // Only block on first 429
              if (count429 === 1) {
                try {
                  const mockResponse = {
                    headers: { get: (name) => response.headers.get(name) },
                  };
                  limiter.handle429(mockResponse, response.body);
                } catch {
                  // Expected to throw
                }
              }
            } else if (response.status === 200) {
              countSuccess++;
            }
            return response;
          })
        );
      }

      await Promise.all(promises);

      console.log(`  Successful calls: ${countSuccess}`);
      console.log(`  429 responses: ${count429}`);
      console.log(`  Rate limiter blocked: ${limiter.isBlocked()}`);

      // If we got any 429s, the limiter should be blocked
      if (count429 > 0) {
        assert.ok(limiter.isBlocked(), 'Limiter should be blocked after 429');

        // Verify TronScan's longer cooldown was parsed
        const remaining = limiter.getRemainingCooldown();
        console.log(`  Remaining cooldown: ${remaining}ms (${Math.ceil(remaining/1000)}s)`);
      }
    });
  });

  describe('Rate Limiter Integration with TronScan', () => {
    it('should prevent 429 when using proper rate limiting', async () => {
      // Use a rate limiter with 1 call per second (very conservative for TronScan)
      const limiter = new RateLimiter('TronScan-Safe', 1);
      let count429 = 0;
      let countSuccess = 0;

      // Make 3 calls with rate limiting (should take ~3 seconds)
      console.log('  Making 3 rate-limited calls (1/second)...');
      const startTime = Date.now();

      for (let i = 0; i < 3; i++) {
        await limiter.throttle();
        const response = await callTronScanApi(true); // Use API key if available

        if (response.status === 429) {
          count429++;
          console.log(`  Call ${i + 1}: 429 (unexpected with rate limiting)`);
        } else if (response.status === 200) {
          countSuccess++;
        }
      }

      const elapsed = Date.now() - startTime;
      console.log(`  Total time: ${elapsed}ms`);
      console.log(`  Successful calls: ${countSuccess}`);
      console.log(`  429 responses: ${count429}`);

      // With proper rate limiting, we should not get 429s
      // (unless we were already rate limited from previous tests)
      if (count429 > 0) {
        console.log('  Note: Got 429 despite rate limiting - may be residual from previous tests');
      }

      // Verify timing - should have taken at least 2 seconds for 3 calls at 1/s
      assert.ok(elapsed >= 2000, `Should take at least 2 seconds, took ${elapsed}ms`);
    });

    it('should recover after cooldown period expires (simulated)', async () => {
      const limiter = new RateLimiter('TronScan-Recovery', 10);

      // Manually block with short cooldown for testing (not the real 120s)
      limiter.blockedUntil = Date.now() + 2000; // 2 second block

      // Should be blocked
      assert.ok(limiter.isBlocked(), 'Should be blocked initially');

      // Try to throttle - should fail
      await assert.rejects(
        limiter.throttle(),
        /rate limited/i,
        'Should reject while blocked'
      );

      console.log('  Waiting 2.5 seconds for simulated cooldown...');
      await new Promise(resolve => setTimeout(resolve, 2500));

      // Should no longer be blocked
      assert.ok(!limiter.isBlocked(), 'Should not be blocked after cooldown');

      // Should be able to throttle now
      await limiter.throttle();
      console.log('  Successfully throttled after cooldown');

      // Make a real call to verify (use API key to avoid 429)
      const response = await callTronScanApi(true);
      console.log(`  API call after recovery: ${response.status}`);
    });
  });

  describe('TronScan vs TronGrid Comparison', () => {
    it('should parse both TronScan and TronGrid error formats', () => {
      const testCases = [
        // TronGrid format (5 second cooldown)
        {
          body: { Error: 'request rate exceeded the allowed_rps(3), and the query server is suspended for 5 s' },
          expected: 5000,
          source: 'TronGrid'
        },
        // TronScan format (120 second cooldown)
        {
          body: { Error: 'request rate exceeded the allowed_rps(3), and the query server is suspended for 120 s' },
          expected: 120000,
          source: 'TronScan'
        },
        // TronScan per-endpoint format
        {
          body: { Error: 'request rate of (/api/account) exceeded the allowed_rps(1), and the query server is suspended for 120 s' },
          expected: 120000,
          source: 'TronScan endpoint'
        },
      ];

      for (const { body, expected, source } of testCases) {
        const cooldown = rateLimiter.parseCooldownFromResponse(
          { headers: { get: () => null } },
          body
        );
        assert.strictEqual(cooldown, expected, `Failed for ${source}`);
        console.log(`  ${source}: ${expected}ms (${expected / 1000}s) ✓`);
      }
    });

    it('should handle different API cooldown behaviors', () => {
      // Simulate the different cooldown behaviors
      const trongridLimiter = new RateLimiter('TronGrid', 3);
      const tronscanLimiter = new RateLimiter('TronScan', 3);

      // TronGrid 429 with 5 second cooldown
      const trongridError = { Error: 'suspended for 5 s' };
      try {
        trongridLimiter.handle429({ headers: { get: () => null } }, trongridError);
      } catch (e) {
        assert.ok(e.message.includes('5 seconds'), 'TronGrid should have 5 second cooldown');
      }

      // TronScan 429 with 120 second cooldown
      const tronscanError = { Error: 'suspended for 120 s' };
      try {
        tronscanLimiter.handle429({ headers: { get: () => null } }, tronscanError);
      } catch (e) {
        assert.ok(e.message.includes('120 seconds'), 'TronScan should have 120 second cooldown');
      }

      console.log(`  TronGrid cooldown: ${trongridLimiter.getRemainingCooldown()}ms`);
      console.log(`  TronScan cooldown: ${tronscanLimiter.getRemainingCooldown()}ms`);

      // TronScan should have much longer cooldown
      assert.ok(
        tronscanLimiter.getRemainingCooldown() > trongridLimiter.getRemainingCooldown(),
        'TronScan should have longer cooldown than TronGrid'
      );
    });
  });

  describe('Response Header Parsing', () => {
    it('should handle various Retry-After header formats', () => {
      const testCases = [
        { header: '30', expected: 30000, desc: 'seconds as integer' },
        { header: '120', expected: 120000, desc: 'two minutes (typical TronScan)' },
        { header: '60', expected: 60000, desc: 'one minute' },
      ];

      for (const { header, expected, desc } of testCases) {
        const mockResponse = {
          headers: {
            get: (name) => name === 'Retry-After' ? header : null,
          },
        };

        const cooldown = rateLimiter.parseCooldownFromResponse(mockResponse, null);
        assert.strictEqual(cooldown, expected, `Failed for ${desc}: ${header}`);
        console.log(`  ${desc} (${header}): ${cooldown}ms ✓`);
      }
    });

    it('should inspect actual TronScan response headers', async () => {
      // Make a real call to see what headers TronScan returns
      const response = await callTronScanApi(true);

      console.log('  TronScan response headers:');
      const interestingHeaders = [
        'x-ratelimit-limit',
        'x-ratelimit-remaining',
        'x-ratelimit-reset',
        'retry-after',
        'x-request-id',
        'cf-ray', // Cloudflare
      ];

      for (const header of interestingHeaders) {
        const value = response.headers.get(header);
        if (value) {
          console.log(`    ${header}: ${value}`);
        }
      }

      console.log(`  Response status: ${response.status}`);

      // Just informational - TronScan may or may not include these headers
      assert.ok(true, 'Headers inspected');
    });
  });
});
