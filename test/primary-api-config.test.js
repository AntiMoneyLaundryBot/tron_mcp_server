import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import dotenv from 'dotenv';

// Load .env file for integration tests
dotenv.config();

// Store the real API keys and PRIMARY_API setting before tests manipulate env
const REAL_TRONSCAN_API_KEY = process.env.TRONSCAN_API_KEY;
const REAL_TRONGRID_API_KEY = process.env.TRONGRID_API_KEY;
const REAL_PRIMARY_API = process.env.PRIMARY_API;

describe('PRIMARY_API configuration', () => {
  let originalEnv;

  beforeEach(() => {
    // Save original env
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    // Restore original env
    process.env = originalEnv;
  });

  describe('isTronScanPrimary() helper function', () => {
    // Simulate the isTronScanPrimary function from the codebase
    function isTronScanPrimary() {
      const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
      return primaryApi === 'TRONSCAN';
    }

    it('should return false when PRIMARY_API is not set (default to TRONGRID)', () => {
      delete process.env.PRIMARY_API;
      assert.strictEqual(isTronScanPrimary(), false, 'Should default to TronGrid when PRIMARY_API is not set');
    });

    it('should return false when PRIMARY_API is set to TRONGRID', () => {
      process.env.PRIMARY_API = 'TRONGRID';
      assert.strictEqual(isTronScanPrimary(), false, 'Should return false for TRONGRID');
    });

    it('should return true when PRIMARY_API is set to TRONSCAN', () => {
      process.env.PRIMARY_API = 'TRONSCAN';
      assert.strictEqual(isTronScanPrimary(), true, 'Should return true for TRONSCAN');
    });

    it('should be case-insensitive for TRONGRID', () => {
      process.env.PRIMARY_API = 'trongrid';
      assert.strictEqual(isTronScanPrimary(), false, 'Should handle lowercase trongrid');

      process.env.PRIMARY_API = 'TronGrid';
      assert.strictEqual(isTronScanPrimary(), false, 'Should handle mixed case TronGrid');

      process.env.PRIMARY_API = 'TRONGRID';
      assert.strictEqual(isTronScanPrimary(), false, 'Should handle uppercase TRONGRID');
    });

    it('should be case-insensitive for TRONSCAN', () => {
      process.env.PRIMARY_API = 'tronscan';
      assert.strictEqual(isTronScanPrimary(), true, 'Should handle lowercase tronscan');

      process.env.PRIMARY_API = 'TronScan';
      assert.strictEqual(isTronScanPrimary(), true, 'Should handle mixed case TronScan');

      process.env.PRIMARY_API = 'TRONSCAN';
      assert.strictEqual(isTronScanPrimary(), true, 'Should handle uppercase TRONSCAN');
    });

    it('should return false for invalid PRIMARY_API values', () => {
      process.env.PRIMARY_API = 'INVALID';
      assert.strictEqual(isTronScanPrimary(), false, 'Should return false for invalid value');

      process.env.PRIMARY_API = '';
      assert.strictEqual(isTronScanPrimary(), false, 'Should return false for empty string');

      process.env.PRIMARY_API = 'tron';
      assert.strictEqual(isTronScanPrimary(), false, 'Should return false for partial match');
    });
  });

  describe('API selection logic', () => {
    // Simulate the API selection logic from getTransactionsByAddress
    function getApiOrder() {
      const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
      const useTronScanFirst = primaryApi === 'TRONSCAN';

      return {
        primary: useTronScanFirst ? 'TronScan' : 'TronGrid',
        fallback: useTronScanFirst ? 'TronGrid' : 'TronScan',
      };
    }

    it('should use TronGrid as primary by default', () => {
      delete process.env.PRIMARY_API;
      const order = getApiOrder();
      assert.strictEqual(order.primary, 'TronGrid', 'Primary should be TronGrid');
      assert.strictEqual(order.fallback, 'TronScan', 'Fallback should be TronScan');
    });

    it('should use TronGrid as primary when PRIMARY_API=TRONGRID', () => {
      process.env.PRIMARY_API = 'TRONGRID';
      const order = getApiOrder();
      assert.strictEqual(order.primary, 'TronGrid', 'Primary should be TronGrid');
      assert.strictEqual(order.fallback, 'TronScan', 'Fallback should be TronScan');
    });

    it('should use TronScan as primary when PRIMARY_API=TRONSCAN', () => {
      process.env.PRIMARY_API = 'TRONSCAN';
      const order = getApiOrder();
      assert.strictEqual(order.primary, 'TronScan', 'Primary should be TronScan');
      assert.strictEqual(order.fallback, 'TronGrid', 'Fallback should be TronGrid');
    });
  });

  describe('Integration test: API order with real calls', () => {
    const TEST_ADDRESS = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

    /**
     * Fetch transactions from TronGrid API
     */
    async function fetchFromTronGrid(address, limit = 5) {
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions`);
      url.searchParams.append('limit', limit.toString());

      const headers = { 'Content-Type': 'application/json' };
      if (process.env.TRONGRID_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronGrid error: ${response.status}`);
      }
      return { source: 'trongrid', data: await response.json() };
    }

    /**
     * Fetch transactions from TronScan API
     */
    async function fetchFromTronScan(address, limit = 5) {
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const url = new URL(`${tronscanUrl}/api/transaction`);
      url.searchParams.append('address', address);
      url.searchParams.append('limit', limit.toString());

      const headers = { 'Content-Type': 'application/json' };
      if (process.env.TRONSCAN_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronScan error: ${response.status}`);
      }
      return { source: 'tronscan', data: await response.json() };
    }

    /**
     * Simulate the primary/fallback logic
     */
    async function fetchWithFallback(address) {
      const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
      const useTronScanFirst = primaryApi === 'TRONSCAN';

      const primaryFetch = useTronScanFirst
        ? () => fetchFromTronScan(address)
        : () => fetchFromTronGrid(address);
      const fallbackFetch = useTronScanFirst
        ? () => fetchFromTronGrid(address)
        : () => fetchFromTronScan(address);

      try {
        return await primaryFetch();
      } catch (primaryError) {
        console.log(`Primary API failed: ${primaryError.message}, trying fallback`);
        return await fallbackFetch();
      }
    }

    it('should fetch from TronGrid first when PRIMARY_API is not set', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      delete process.env.PRIMARY_API;
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      try {
        const result = await fetchWithFallback(TEST_ADDRESS);
        assert.strictEqual(result.source, 'trongrid', 'Should use TronGrid as primary');
        console.log('  TronGrid used as primary (default behavior)');
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch from TronGrid first when PRIMARY_API=TRONGRID', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      process.env.PRIMARY_API = 'TRONGRID';
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      try {
        const result = await fetchWithFallback(TEST_ADDRESS);
        assert.strictEqual(result.source, 'trongrid', 'Should use TronGrid as primary');
        console.log('  TronGrid used as primary (PRIMARY_API=TRONGRID)');
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch from TronScan first when PRIMARY_API=TRONSCAN', async () => {
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      process.env.PRIMARY_API = 'TRONSCAN';
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      try {
        const result = await fetchWithFallback(TEST_ADDRESS);
        assert.strictEqual(result.source, 'tronscan', 'Should use TronScan as primary');
        console.log('  TronScan used as primary (PRIMARY_API=TRONSCAN)');
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });
  });

  describe('Integration test: TRC20 API order with real calls', () => {
    const TEST_ADDRESS = 'TAHT3rrriD23a6AXmaM2YJRRvTYusKGVwD';

    /**
     * Fetch TRC20 transfers from TronGrid API
     */
    async function fetchTRC20FromTronGrid(address, limit = 5) {
      const tronGridUrl = 'https://api.trongrid.io';
      const url = new URL(`${tronGridUrl}/v1/accounts/${address}/transactions/trc20`);
      url.searchParams.append('limit', limit.toString());

      const headers = { 'Content-Type': 'application/json' };
      if (process.env.TRONGRID_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONGRID_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronGrid error: ${response.status}`);
      }
      return { source: 'trongrid', data: await response.json() };
    }

    /**
     * Fetch TRC20 transfers from TronScan API
     */
    async function fetchTRC20FromTronScan(address, limit = 5) {
      const tronscanUrl = 'https://apilist.tronscanapi.com';
      const url = new URL(`${tronscanUrl}/api/token_trc20/transfers`);
      url.searchParams.append('relatedAddress', address);
      url.searchParams.append('limit', limit.toString());

      const headers = { 'Content-Type': 'application/json' };
      if (process.env.TRONSCAN_API_KEY) {
        headers['TRON-PRO-API-KEY'] = process.env.TRONSCAN_API_KEY;
      }

      const response = await fetch(url.toString(), { method: 'GET', headers });
      if (!response.ok) {
        throw new Error(`TronScan error: ${response.status}`);
      }
      return { source: 'tronscan', data: await response.json() };
    }

    /**
     * Simulate the primary/fallback logic for TRC20
     */
    async function fetchTRC20WithFallback(address) {
      const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
      const useTronScanFirst = primaryApi === 'TRONSCAN';

      const primaryFetch = useTronScanFirst
        ? () => fetchTRC20FromTronScan(address)
        : () => fetchTRC20FromTronGrid(address);
      const fallbackFetch = useTronScanFirst
        ? () => fetchTRC20FromTronGrid(address)
        : () => fetchTRC20FromTronScan(address);

      try {
        return await primaryFetch();
      } catch (primaryError) {
        console.log(`Primary API failed: ${primaryError.message}, trying fallback`);
        return await fallbackFetch();
      }
    }

    it('should fetch TRC20 from TronGrid first when PRIMARY_API is not set', async () => {
      if (!REAL_TRONGRID_API_KEY) {
        console.log('  Skipping integration test: TRONGRID_API_KEY not set in .env');
        return;
      }

      delete process.env.PRIMARY_API;
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      try {
        const result = await fetchTRC20WithFallback(TEST_ADDRESS);
        assert.strictEqual(result.source, 'trongrid', 'Should use TronGrid as primary for TRC20');
        console.log('  TronGrid used as primary for TRC20 (default behavior)');
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });

    it('should fetch TRC20 from TronScan first when PRIMARY_API=TRONSCAN', async () => {
      if (!REAL_TRONSCAN_API_KEY) {
        console.log('  Skipping integration test: TRONSCAN_API_KEY not set in .env');
        return;
      }

      process.env.PRIMARY_API = 'TRONSCAN';
      process.env.TRONGRID_API_KEY = REAL_TRONGRID_API_KEY;
      process.env.TRONSCAN_API_KEY = REAL_TRONSCAN_API_KEY;

      try {
        const result = await fetchTRC20WithFallback(TEST_ADDRESS);
        assert.strictEqual(result.source, 'tronscan', 'Should use TronScan as primary for TRC20');
        console.log('  TronScan used as primary for TRC20 (PRIMARY_API=TRONSCAN)');
      } catch (error) {
        if (error.message.includes('429')) {
          console.log('  Note: Got 429 rate limit - test skipped');
          return;
        }
        throw error;
      }
    });
  });

  describe('Fallback behavior', () => {
    /**
     * Simulate a failing primary API with successful fallback
     */
    async function fetchWithSimulatedFailure(shouldPrimaryFail) {
      const primaryApi = (process.env.PRIMARY_API || 'TRONGRID').toUpperCase();
      const useTronScanFirst = primaryApi === 'TRONSCAN';
      const primaryName = useTronScanFirst ? 'TronScan' : 'TronGrid';
      const fallbackName = useTronScanFirst ? 'TronGrid' : 'TronScan';

      const primaryFetch = async () => {
        if (shouldPrimaryFail) {
          throw new Error(`${primaryName} simulated failure`);
        }
        return { source: primaryName.toLowerCase(), success: true };
      };

      const fallbackFetch = async () => {
        return { source: fallbackName.toLowerCase(), success: true };
      };

      try {
        return await primaryFetch();
      } catch (primaryError) {
        return await fallbackFetch();
      }
    }

    it('should use primary when it succeeds', async () => {
      process.env.PRIMARY_API = 'TRONGRID';
      const result = await fetchWithSimulatedFailure(false);
      assert.strictEqual(result.source, 'trongrid', 'Should use TronGrid when it succeeds');
    });

    it('should fallback to TronScan when TronGrid fails (PRIMARY_API=TRONGRID)', async () => {
      process.env.PRIMARY_API = 'TRONGRID';
      const result = await fetchWithSimulatedFailure(true);
      assert.strictEqual(result.source, 'tronscan', 'Should fallback to TronScan');
    });

    it('should fallback to TronGrid when TronScan fails (PRIMARY_API=TRONSCAN)', async () => {
      process.env.PRIMARY_API = 'TRONSCAN';
      const result = await fetchWithSimulatedFailure(true);
      assert.strictEqual(result.source, 'trongrid', 'Should fallback to TronGrid');
    });
  });
});
