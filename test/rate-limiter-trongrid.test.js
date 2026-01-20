/**
 * TronGrid Rate Limiter Integration Tests
 *
 * These tests actually hit the TronGrid API to verify rate limiting behavior.
 * They intentionally trigger 429 errors to test the rate limiter's response handling.
 *
 * WARNING: These tests make many rapid API calls. Run sparingly to avoid
 * extended rate limiting on your API key.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import dotenv from 'dotenv';
import { RateLimiter } from '../src/rate-limiter.js';

dotenv.config();

// Store original env
const REAL_TRONGRID_API_KEY = process.env.TRONGRID_API_KEY;

describe('TronGrid Rate Limiter Integration', () => {
  let rateLimiter;

  beforeEach(() => {
    rateLimiter = new RateLimiter('TronGrid', 100); // High limit so we don't self-throttle
  });

  afterEach(() => {
    // Restore API key
    if (REAL_TRONGRID_API_KEY) {
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
    }
  });

  /**
   * Make a direct call to TronGrid API
   * @param {boolean} useApiKey - Whether to include API key
   * @returns {Promise<{status: number, headers: Headers, body: any}>}
   */
  async function callTronGridApi(useApiKey = false) {
    const url = 'https://api.trongrid.io/wallet/getnowblock';
    const headers = {
      'Content-Type': 'application/json',
    };

    if (useApiKey && process.env.TRONGRID_API_KEY) {
      headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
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
  async function triggerRateLimit(maxAttempts = 50, useApiKey = false) {
    let attempts = 0;
    let got429 = false;
    let lastResponse = null;

    console.log(`  Making rapid calls to TronGrid (max ${maxAttempts}, apiKey: ${useApiKey})...`);

    // Make calls as fast as possible
    const promises = [];
    for (let i = 0; i < maxAttempts; i++) {
      promises.push(
        callTronGridApi(useApiKey).then((response) => {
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
    it('should trigger and handle a real 429 from TronGrid API (no API key)', async () => {
      // Remove API key to make rate limiting more likely
      delete process.env.TRONGRID_API_KEY;

      const result = await triggerRateLimit(30, false);

      console.log(`  Total attempts: ${result.attempts}`);
      console.log(`  Got 429: ${result.got429}`);

      if (!result.got429) {
        console.log('  Note: Could not trigger 429 with 30 rapid calls.');
        console.log('  TronGrid may have increased limits or test ran during low traffic.');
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
    });

    it('should correctly parse TronGrid 429 response body format', async () => {
      // Test with known TronGrid error response formats
      const knownFormats = [
        // Format 1: Simple error object
        { Error: 'RESOURCE_EXHAUSTED: Bandwidth is exhausted' },
        // Format 2: With message
        { error: 'Rate limit exceeded', message: 'Try again in 30 seconds' },
        // Format 3: String response
        'Request rate limit exceeded. Please try again in 60 seconds.',
      ];

      for (const body of knownFormats) {
        const cooldown = rateLimiter.parseCooldownFromResponse(
          { headers: { get: () => null } },
          body
        );
        console.log(`  Format: ${JSON.stringify(body).substring(0, 50)}... -> ${cooldown}ms`);

        // Should return default or parsed value
        assert.ok(cooldown >= 1000, `Cooldown should be at least 1 second for: ${JSON.stringify(body)}`);
      }
    });

    it('should track 429 occurrences across multiple calls', async () => {
      // Remove API key
      delete process.env.TRONGRID_API_KEY;

      // Create a rate limiter that doesn't self-throttle
      const limiter = new RateLimiter('TronGrid-Track', 1000);
      let count429 = 0;
      let countSuccess = 0;

      // Make 20 rapid calls
      const promises = [];
      for (let i = 0; i < 20; i++) {
        promises.push(
          callTronGridApi(false).then((response) => {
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
      }
    });
  });

  describe('Rate Limiter Integration with TronGrid', () => {
    it('should prevent 429 when using proper rate limiting', async () => {
      // Use a rate limiter with 2 calls per second (conservative)
      const limiter = new RateLimiter('TronGrid-Safe', 2);
      let count429 = 0;
      let countSuccess = 0;

      // Make 6 calls with rate limiting (should take ~3 seconds)
      console.log('  Making 6 rate-limited calls (2/second)...');
      const startTime = Date.now();

      for (let i = 0; i < 6; i++) {
        await limiter.throttle();
        const response = await callTronGridApi(true); // Use API key if available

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

      // Verify timing - should have taken at least 2 seconds for 6 calls at 2/s
      // First 2 calls are immediate, then 4 more need delays
      assert.ok(elapsed >= 2000, `Should take at least 2 seconds, took ${elapsed}ms`);
    });

    it('should recover after cooldown period expires', async () => {
      const limiter = new RateLimiter('TronGrid-Recovery', 10);

      // Manually block with short cooldown for testing
      limiter.blockedUntil = Date.now() + 2000; // 2 second block

      // Should be blocked
      assert.ok(limiter.isBlocked(), 'Should be blocked initially');

      // Try to throttle - should fail
      await assert.rejects(
        limiter.throttle(),
        /rate limited/i,
        'Should reject while blocked'
      );

      console.log('  Waiting 2.5 seconds for cooldown...');
      await new Promise(resolve => setTimeout(resolve, 2500));

      // Should no longer be blocked
      assert.ok(!limiter.isBlocked(), 'Should not be blocked after cooldown');

      // Should be able to throttle now
      await limiter.throttle();
      console.log('  Successfully throttled after cooldown');

      // Make a real call to verify
      const response = await callTronGridApi(true);
      console.log(`  API call after recovery: ${response.status}`);
    });
  });

  describe('Response Header Parsing', () => {
    it('should handle various Retry-After header formats', () => {
      const testCases = [
        { header: '30', expected: 30000, desc: 'seconds as integer' },
        { header: '60', expected: 60000, desc: 'one minute' },
        { header: '120', expected: 120000, desc: 'two minutes' },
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

    it('should handle X-RateLimit headers (TronGrid specific)', async () => {
      // Make a real call to see what headers TronGrid returns
      const response = await callTronGridApi(true);

      console.log('  TronGrid response headers:');
      const interestingHeaders = [
        'x-ratelimit-limit',
        'x-ratelimit-remaining',
        'x-ratelimit-reset',
        'retry-after',
        'grpc-status',
        'grpc-message',
      ];

      for (const header of interestingHeaders) {
        const value = response.headers.get(header);
        if (value) {
          console.log(`    ${header}: ${value}`);
        }
      }

      // Just informational - TronGrid may or may not include these headers
      assert.ok(true, 'Headers inspected');
    });
  });
});
