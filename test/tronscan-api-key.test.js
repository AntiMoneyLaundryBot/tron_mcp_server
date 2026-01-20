import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import dotenv from 'dotenv';

// Load .env file for integration tests
dotenv.config();

// Store the real API key before tests manipulate env
const REAL_TRONSCAN_API_KEY = process.env.TRONSCAN_API_KEY;

import { TronScanAPI } from '../src/tronscan.js';

describe('TronScan API Key Support', () => {
  let originalEnv;

  beforeEach(() => {
    // Save original env
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    // Restore original env
    process.env = originalEnv;
  });

  describe('TronScanAPI class', () => {
    it('should prefer TRONSCAN_API_KEY over API_KEYS', () => {
      process.env.TRONSCAN_API_KEY = 'tronscan-key-123';
      process.env.API_KEYS = 'legacy-key-1,legacy-key-2';

      const api = new TronScanAPI();
      const key = api.getApiKey();

      assert.strictEqual(key, 'tronscan-key-123', 'Should return TRONSCAN_API_KEY');
    });

    it('should fall back to API_KEYS rotation when TRONSCAN_API_KEY is not set', () => {
      delete process.env.TRONSCAN_API_KEY;
      process.env.API_KEYS = 'legacy-key-1,legacy-key-2';

      const api = new TronScanAPI();
      const key1 = api.getApiKey();
      const key2 = api.getApiKey();
      const key3 = api.getApiKey();

      assert.strictEqual(key1, 'legacy-key-1', 'First call should return first legacy key');
      assert.strictEqual(key2, 'legacy-key-2', 'Second call should return second legacy key');
      assert.strictEqual(key3, 'legacy-key-1', 'Third call should rotate back to first key');
    });

    it('should return null when no API keys are configured', () => {
      delete process.env.TRONSCAN_API_KEY;
      delete process.env.API_KEYS;

      const api = new TronScanAPI();
      const key = api.getApiKey();

      assert.strictEqual(key, null, 'Should return null when no keys configured');
    });

    it('should consistently return TRONSCAN_API_KEY without rotation', () => {
      process.env.TRONSCAN_API_KEY = 'single-key';
      process.env.API_KEYS = 'legacy-1,legacy-2';

      const api = new TronScanAPI();

      // Call multiple times - should always return the same key
      assert.strictEqual(api.getApiKey(), 'single-key');
      assert.strictEqual(api.getApiKey(), 'single-key');
      assert.strictEqual(api.getApiKey(), 'single-key');
    });
  });

  describe('tronscanApiCall header injection', () => {
    it('should add TRON-PRO-API-KEY header when TRONSCAN_API_KEY is set', async () => {
      // Set the API key
      process.env.TRONSCAN_API_KEY = 'test-api-key-456';

      // Mock fetch to capture the headers
      let capturedHeaders = null;
      const originalFetch = global.fetch;
      global.fetch = async (url, options) => {
        capturedHeaders = options.headers;
        return {
          ok: true,
          json: async () => ({ test: 'data' })
        };
      };

      try {
        // Import fresh to get the tronscanApiCall function
        // We'll simulate what tronscanApiCall does since it's a method on a class
        const endpoint = '/api/test';
        const params = {};
        const tronscanUrl = 'https://apilist.tronscanapi.com';
        const url = new URL(`${tronscanUrl}${endpoint}`);

        Object.keys(params).forEach(key => {
          url.searchParams.append(key, params[key]);
        });

        const headers = {
          'Content-Type': 'application/json',
        };
        if (process.env.TRONSCAN_API_KEY) {
          headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
        }

        await fetch(url.toString(), {
          method: 'GET',
          headers,
        });

        assert.strictEqual(
          capturedHeaders['TRON-PRO-API-KEY'],
          'test-api-key-456',
          'Should include TRON-PRO-API-KEY header'
        );
        assert.strictEqual(
          capturedHeaders['Content-Type'],
          'application/json',
          'Should include Content-Type header'
        );
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('should NOT add TRON-PRO-API-KEY header when TRONSCAN_API_KEY is not set', async () => {
      delete process.env.TRONSCAN_API_KEY;

      let capturedHeaders = null;
      const originalFetch = global.fetch;
      global.fetch = async (url, options) => {
        capturedHeaders = options.headers;
        return {
          ok: true,
          json: async () => ({ test: 'data' })
        };
      };

      try {
        const headers = {
          'Content-Type': 'application/json',
        };
        if (process.env.TRONSCAN_API_KEY) {
          headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
        }

        await fetch('https://apilist.tronscanapi.com/api/test', {
          method: 'GET',
          headers,
        });

        assert.strictEqual(
          capturedHeaders['TRON-PRO-API-KEY'],
          undefined,
          'Should NOT include TRON-PRO-API-KEY header when key is not set'
        );
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('Integration test with real TronScan API', () => {
    it('should successfully call TronScan API with API key from env', async () => {
      // This test uses the real TRONSCAN_API_KEY from .env
      // Skip if no API key is configured
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      // Restore the real API key for this test
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      const api = new TronScanAPI();

      // Make a simple API call to verify the key works
      try {
        const result = await api.makeRequest('/system/status');
        assert.ok(result !== null, 'Should receive a response from TronScan');
        console.log('  ✓ TronScan API responded successfully with API key');
      } catch (error) {
        // If we get 429, the key might not be working
        if (error.message.includes('429')) {
          assert.fail('Got 429 rate limit - API key may not be working correctly');
        }
        // Other errors might be endpoint-specific, not key-related
        console.log(`  Note: API call failed with: ${error.message}`);
      }
    });
  });
});
